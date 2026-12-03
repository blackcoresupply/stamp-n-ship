// Stamp inventory: import La Poste sheets through the confirmation wizard, list and void stamps.
// Import rules unchanged from v0.2: no SD number, no import; every kind on a sheet is confirmed.
import { loadPdf, renderRegion } from '../lib/pdfx.js';
import { detectStamps, detectSeals, groupCells } from '../lib/stampsheet.js';
import { $, $$, S, esc, money, toast, plural, registerView, card, debounce, showSuccess } from './core.js';
import { refreshBanner } from './chrome.js';
import { loadSheets, checkCrops } from './sheets.js';
import { oldEnvelopesApi, checkOldEnvelopes } from './oldenvelopes.js';
import { assignAll, renderQueue, reselect } from './shipment-a.js';

export async function importStampFiles(files) {
  if (!files || !files.length) return;
  const staged = [];
  for (const f of files) {
    try {
      const doc = await loadPdf(f.bytes);
      const det = await detectStamps(doc);
      // The SD number is what makes a stamp unique in the database. A "stamp" without one could be a
      // copy of one already used (cut from a stamped envelope), so it is never imported.
      const usable = det.cells.filter(c => c.code);
      if (!usable.length && det.cells.length) {
        throw new Error('No stamp in this file has a readable SD number, so none can be imported safely. '
          + 'If it is a stamped envelope, it does not belong here. If it is a La Poste sheet, use the original '
          + 'PDF from laposte.fr (re-saving it in Preview destroys the text the app reads).');
      }
      await detectSeals(doc, usable);
      const dup = await api.stageSheet(f.name, f.bytes);
      staged.push({ f, doc, det, dup, groups: groupCells(usable, S.products) });
    } catch (e) {
      staged.push({ f, error: e.message });
    }
  }
  const decisions = await runImportWizard(staged);
  if (!decisions || !decisions.length) return;

  let total = 0;
  for (const d of decisions) {
    const byCell = new Map();
    for (const g of d.s.groups) { if (g.chosen) for (const c of g.cells) byCell.set(c, g.chosen); }
    const stamps = d.s.det.cells.filter(c => byCell.has(c)).map(c => {
      const pick = byCell.get(c);
      return { pageIndex: c.pageIndex, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h,
        code: c.code, productId: pick.productId, country: 'FR', costCents: pick.costCents };
    });
    if (!stamps.length) continue;
    try {
      const r = await api.commitSheet({
        filename: d.s.f.name, bytes: d.s.f.bytes, pageCount: d.s.doc.numPages,
        layout: d.s.groups.map(g => `${g.cells.length}x ${g.chosen ? g.chosen.productId : 'skipped'}`).join(', '),
        supplier: d.note || null, purchaseDate: new Date().toISOString().slice(0, 10), notes: null, stamps,
      });
      total += r.added;
      if (d.s.f.path) { try { await api.markDone(d.s.f.path, 'stamps'); } catch {} }
      if (r.skipped.length) toast(`${plural(r.skipped.length, 'stamp')} skipped: those SD numbers are already in inventory.`, true);
    } catch (e) { toast(`${d.s.f.name}: ${e.message}`, true); }
  }
  showSuccess(`${plural(total, 'stamp')} added`, 'Each one is checked before it can be used.');
  await checkCrops().catch(e => toast(`Could not check the new stamps: ${e.message}`, true));
  if (S.queue.length) { await assignAll(false); renderQueue(); reselect(); }
  await renderInventory();
}

/**
 * Confirms every distinct kind of stamp on every sheet before anything is imported.
 * A sheet often holds two products (untracked on top, tracked below), so each group gets its own screen.
 */
function runImportWizard(staged) {
  return new Promise((resolve) => {
    const modal = $('#modal');
    const items = [];
    for (const s of staged) {
      if (s.error || !s.det || !s.det.cells.length || s.dup.alreadyImported) items.push({ s, g: null });
      else for (const g of s.groups) items.push({ s, g });
    }
    let i = 0, step = 'confirm', chosen = null;
    const close = () => {
      modal.className = 'modal hidden'; modal.innerHTML = '';
      const done = staged.filter(s => s.groups && s.groups.some(g => g.chosen));
      resolve(done.map(s => ({ s, note: s.note || null })));
    };
    const next = () => { i++; step = 'confirm'; chosen = null; if (i >= items.length) close(); else draw(); };
    const stop = '<span class="spacer"></span><button id="mCancel" class="quiet">Stop</button>';

    async function draw() {
      const { s, g } = items[i];
      const of = items.length > 1 ? ` (${i + 1} of ${items.length})` : '';
      modal.className = 'modal';

      if (!g) {
        const why = s.error ? esc(s.error)
          : s.dup && s.dup.alreadyImported
            ? `This exact sheet went in on ${esc(new Date(s.dup.existing.imported_at).toLocaleDateString())} as sheet #${s.dup.existing.id}. `
              + 'It is skipped, so none of its stamps can be used twice.'
            : 'No La Poste stamps in this PDF. If it is an envelope, it belongs in New shipment.';
        modal.innerHTML = card(`Nothing to import here${of}`, esc(s.f.name), `<div class="caution hard">${why}</div>`,
          `<button id="mSkip" class="primary big">OK</button>${stop}`);
        $('#mSkip').onclick = next; $('#mCancel').onclick = close;
        return;
      }

      const gi = s.groups.indexOf(g) + 1;
      const many = s.groups.length > 1
        ? `<div class="caution" style="margin:0 0 16px">This sheet holds ${s.groups.length} kinds of stamp. This is kind ${gi} of ${s.groups.length}; each is confirmed on its own.</div>` : '';
      const prod = S.products.find(p => p.id === (chosen || g.guess.productId));

      if (step === 'confirm') {
        modal.innerHTML = card(`Is this the right postage?${of}`, `${esc(s.f.name)} · ${plural(g.cells.length, 'stamp')} in this group`, `
          ${many}
          <div class="stamppv">
            <div class="shot"><canvas id="mShot"></canvas></div>
            <div class="evid"><dl>${g.guess.evidence.map(e => `<dt>${esc(e.label)}</dt><dd>${esc(e.value)}</dd>`).join('')}</dl></div>
          </div>
          <div class="verdict"><div class="q">Best match</div>
            <div class="a">${esc(prod ? prod.label : 'unknown')}
              <span class="price">${money(prod && prod.price_cents)}${prod && prod.tracked ? ' · tracked' : prod ? ' · not tracked' : ''}</span></div></div>
          ${g.guess.unreadable ? `<div class="caution">${esc(g.guess.unreadable)}</div>` : ''}
          ${s.det.geometryWarning ? `<div class="caution hard">${esc(s.det.geometryWarning)}</div>` : ''}
          ${s.det.missingCodes ? `<div class="caution hard">${plural(s.det.missingCodes, 'stamp')} on this sheet have no readable SD number and are left out. The SD number is what stops a stamp being used twice.</div>` : ''}
          ${s.det.duplicateCodes.length ? `<div class="caution hard">Duplicate SD numbers on this sheet: ${esc(s.det.duplicateCodes.join(', '))}</div>` : ''}
          <div class="codes">${esc(g.cells.map(c => c.code || '??').join('  '))}</div>`,
          `<button id="mYes" class="primary big">Yes, that's correct</button>
           <button id="mNo" class="big">No, it's something else</button>${stop}`, 'wide');
        // Wire the buttons before the preview renders, so an early click is never lost.
        $('#mYes').onclick = () => { chosen = g.guess.productId; step = 'details'; draw(); };
        $('#mNo').onclick = () => { step = 'choose'; draw(); };
        $('#mCancel').onclick = close;
        const c = g.cells[0];
        try { await renderRegion(s.doc, c.pageIndex, { x: c.x, y: c.y, w: c.w, h: c.h }, $('#mShot'), 230); } catch {}
        return;
      }

      if (step === 'choose') {
        const groups = [['domestic', 'France, domestic'], ['international', 'International']];
        modal.innerHTML = card('What is it then?', `${esc(s.f.name)} · ${plural(g.cells.length, 'stamp')}`, `
          <div class="picker">${groups.map(([sc, title]) => `<div class="grp">${title}</div>
            ${S.products.filter(p => p.scope === sc).map(p => `
              <label data-pid="${p.id}" class="${p.id === (chosen || g.guess.productId) ? 'on' : ''}">
                <input type="radio" name="pp" value="${p.id}" ${p.id === (chosen || g.guess.productId) ? 'checked' : ''}>
                <span class="nm">${esc(p.label)}${p.tracked ? ' · tracked' : ''}</span><span class="pr">${money(p.price_cents)}</span>
              </label>`).join('')}`).join('')}</div>`,
          `<button id="mUse" class="primary big">Use this</button><button id="mBack" class="big">Back</button>${stop}`);
        $$('#modal .picker label').forEach(l => { l.onclick = () => {
          $$('#modal .picker label').forEach(x => x.classList.remove('on'));
          l.classList.add('on'); chosen = l.dataset.pid;
        }; });
        $('#mUse').onclick = () => { chosen = chosen || ($('#modal input[name=pp]:checked') || {}).value || g.guess.productId; step = 'details'; draw(); };
        $('#mBack').onclick = () => { step = 'confirm'; draw(); };
        $('#mCancel').onclick = close;
        return;
      }

      modal.innerHTML = card('Last thing', `${esc(s.f.name)} · ${plural(g.cells.length, 'stamp')}`, `
        <div class="verdict" style="margin:0 0 24px"><div class="q">Importing as</div>
          <div class="a">${esc(prod ? prod.label : '')}
            <span class="price">${money(prod && prod.price_cents)}${prod && prod.tracked ? ' · tracked' : ' · not tracked'}</span></div></div>
        <label class="field"><span>Cost paid per stamp</span>
          <input id="mCost" placeholder="${prod ? (prod.price_cents / 100).toFixed(2) : ''}, leave empty to use this price"></label>
        <label class="field"><span>Supplier or note</span><input id="mNote" value="${esc(s.note || '')}" placeholder="laposte.fr"></label>`,
        `<button id="mImport" class="primary big">Confirm ${plural(g.cells.length, 'stamp')}</button>
         <button id="mBack" class="big">Back</button>${stop}`);
      $('#mBack').onclick = () => { step = 'confirm'; draw(); };
      $('#mCancel').onclick = close;
      $('#mImport').onclick = () => {
        const raw = $('#mCost').value.replace(',', '.').trim();
        const cents = raw ? Math.round(parseFloat(raw) * 100) : (prod ? prod.price_cents : null);
        if (raw && !Number.isFinite(cents)) return toast('That cost is not a number.', true);
        g.chosen = { productId: chosen || g.guess.productId, costCents: cents };
        s.note = $('#mNote').value.trim();
        next();
      };
    }

    if (!items.length) { resolve([]); return; }
    draw();
  });
}

/** Status tag: an available stamp is only usable once its cut has been checked (audit N1). */
function stampTag(r) {
  if (r.status === 'available' && r.crop_verified === 0) {
    return `<span class="tag bad" title="${esc(r.crop_note || 'Its cut could not be proved clean.')}">refused</span>`;
  }
  if (r.status === 'available' && r.crop_verified == null) return '<span class="tag dim" title="Its cut is checked before first use">checking</span>';
  return `<span class="tag ${r.status === 'available' ? 'ok' : r.status === 'used' ? 'dim' : 'warn'}">${r.status}</span>`;
}

export async function renderInventory() {
  await loadSheets().catch(e => console.error('sheets', e));
  refreshBanner();
  const sum = await api.stampSummary();
  const low = Number(S.settings.low_stock_threshold || 5);
  $('#summaryTable').innerHTML = sum.length ? '' : `<div class="sum emptycard"><div class="nm">No postage yet</div>
      <p class="muted">Import a La Poste stamp sheet PDF. Each stamp on it is read, checked and added here.</p>
      <button class="small primary" data-import-now>Import stamps</button></div>`;
  $('#summaryTable').innerHTML += sum.map((r, i) => {
    const avail = r.available || 0, live = (r.total || 0) - (r.used || 0);
    return `<div class="sum${avail <= low ? ' low' : ''}" style="--i:${i}">
      <div class="nm">${esc(r.label)}</div>
      <div class="n">${avail}<small>available</small></div>
      <div class="meta">${r.refused ? `<span class="bad-ink">${r.refused} refused</span> · ` : ''}${r.unchecked ? `${r.unchecked} being checked · ` : ''}${r.reserved || 0} reserved · ${r.used || 0} used · ${money(avail * r.price_cents)} on hand${r.tracked ? ' · tracked' : ''}</div>
      <div class="meter${avail <= low ? ' low' : ''}"><i style="--v:${live ? avail / live : 0}"></i></div></div>`;
  }).join('');

  const imp = $('[data-import-now]');
  if (imp) imp.onclick = () => document.dispatchEvent(new CustomEvent('sns:import'));
  const rows = await api.stamps({ q: $('#stampSearch').value.trim() || undefined, status: $('#stampStatus').value || undefined });
  $('#invCount').textContent = `${plural(rows.length, 'stamp')} listed`;
  $('#stampTable').innerHTML = rows.length ? `<thead><tr><th>SD code</th><th>Postage</th><th>Status</th><th>Sheet</th>
      <th class="num">Cost</th><th>Used on</th><th></th></tr></thead><tbody>${rows.map(r => `
      <tr><td class="mono">${esc(r.code || '–')}</td><td>${esc(r.product_label || r.product_id)}</td>
      <td>${stampTag(r)}</td>
      <td class="muted mono file" title="${esc(r.sheet_filename || '')}">${esc(r.sheet_filename || '')}${r.status === 'available' && (r.old_warning === 1 || (r.old_warning == null && S.staleSheets && S.staleSheets.has(r.sheet_id))) ? ` <span class="tag warn" title="${r.bought_on ? `${r.bought_on_is_import_day ? 'Imported' : 'Bought'} on ${esc(r.bought_on)}. ` : ''}Online stamps usually last 6 months from purchase">Over 6 months</span>` : ''}</td><td class="num">${money(r.cost_cents)}</td>
      <td class="muted">${r.used_at ? new Date(r.used_at).toLocaleDateString() : '–'}</td>
      <td class="num">${r.status === 'available' ? `<button class="tiny" data-void="${r.id}">Void</button>`
          : r.status === 'void' || r.status === 'reserved' ? `<button class="tiny" data-restore="${r.id}">Restore</button>` : ''}</td>
      </tr>`).join('')}</tbody>`
    : ($('#stampSearch').value.trim() || $('#stampStatus').value)
      ? `<tbody><tr><td><div class="empty"><h3>No stamps match</h3><p class="muted">Nothing fits this search and status.</p></div></td></tr></tbody>`
      : `<tbody><tr><td><div class="empty"><h3>No stamps here</h3><p class="muted">Import a La Poste sheet, or drop its PDF anywhere in this window.</p></div></td></tr></tbody>`;
  $$('[data-void]').forEach(b => { b.onclick = async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Void?'; return; }
    const okd = await api.voidStamp(Number(b.dataset.void), 'manual');
    toast(okd ? 'Stamp voided. It will not be used.' : 'That stamp cannot be voided: it is in use or already printed.', !okd);
    renderInventory();
  }; });
  $$('[data-restore]').forEach(b => { b.onclick = async () => {
    const id = Number(b.dataset.restore);
    if (S.queue.some(r => r.status !== 'done' && r.stamps.some(st => st.id === id))) {
      return toast('That stamp is held by an envelope in New shipment. Remove the envelope there instead.', true);
    }
    const okd = await api.restoreStamp(id);
    toast(okd ? 'Stamp back in the available pool.' : 'Refused: that stamp has been printed on a shipment.', !okd);
    renderInventory();
  }; });
}

export function wireInventory() {
  registerView('inventory', renderInventory);
  const pick = async () => importStampFiles(await api.pickStampFiles());
  $('#btnImportStamps').onclick = pick;
  // Shown once the developer's api.oldEnvelopes exists.
  $('#btnOldEnvelopes').classList.toggle('hidden', !oldEnvelopesApi());
  $('#btnOldEnvelopes').onclick = () => checkOldEnvelopes(renderInventory);
  document.addEventListener('sns:import', pick);
  $('#stampSearch').oninput = debounce(renderInventory, 250);
  $('#stampStatus').onchange = renderInventory;
}
