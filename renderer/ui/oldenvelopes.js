// Check old envelopes (developer's api.exposed, audit N11): scan a folder of envelopes printed before v0.3,
// find the stamps those files still hold that are unused here, and offer to void them. The app never
// deletes files. File names carry customers' names (audit N15), so the screen shows an order number or a
// position, never the name; codes by their last 4 characters.
import { $, esc, plural, toast, openModal, closeModal, card } from './core.js';

export const oldEnvelopesApi = () => (api.exposed && typeof api.exposed.check === 'function' ? api.exposed : null);

const LIVE = new Set(['available', 'reserved']);
const last4 = (code) => `…${String(code).slice(-4)}`;
/** 'Order 1000000001' when the file name starts with a Cardmarket order number, else 'Envelope file 3'. */
export const fileLabel = (f, i) => { const m = /^(\d{6,})/.exec(f.name || ''); return m ? `Order ${m[1]}` : `Envelope file ${i + 1}`; };

const INTRO = `<p>Envelopes printed before this version still hold the stamp sheet they were cut from, so the
  unused stamps on that sheet can be printed again from the file.</p>
  <p style="margin-top:8px">Choose the folder with your old envelope PDFs. The app only reads them.</p>`;

/**
 * The result screen; `actions` are { show(path), void(codes) -> result, done() }. Exported for test:ui.
 * `exposed`: stamps still unused here. `lockable`: stamps already voided by hand but not locked, so a restore or
 * re-import could bring them back (audit N20, N24). Both go to the void call, which locks them all.
 */
export function showResult(res, actions = {}) {
  const exposed = res.exposed || [], lockable = res.lockable || [];
  const lockSet = new Set(lockable);
  const files = (res.files || []).map((f, i) => ({
    ...f, label: fileLabel(f, i),
    live: (f.codes || []).filter(c => LIVE.has(c.status)),
    lock: (f.codes || []).filter(c => c.status === 'void' && lockSet.has(c.code)),
  })).filter(f => f.live.length || f.lock.length);
  const all = [...exposed, ...lockable];
  const unreadable = (res.files || []).filter(f => f.unreadable || f.error).length;
  const sub = `${plural(res.scanned || 0, 'file')} checked${unreadable ? `, ${unreadable} could not be read` : ''}`;
  if (!all.length) {
    openModal(card('Check old envelopes', sub, '<div class="msg ok">No old envelope holds a stamp you haven’t used. Nothing to do.</div>',
      '<span class="spacer"></span><button class="primary" id="oeDone" data-esc>Done</button>'));
    $('#oeDone').onclick = closeModal;
    return;
  }
  const count = (f) => [f.live.length ? plural(f.live.length, 'unused stamp') : '', f.lock.length ? `${f.lock.length} already voided` : ''].filter(Boolean).join(', ');
  const list = files.map((f, i) => `<li><div class="row"><span>${esc(f.label)}</span>
      <span class="muted">${count(f)}</span>
      <button class="small" data-oeshow="${i}">Show file</button></div>
      <div class="codes mono muted">${[...f.live.map(c => esc(last4(c.code))), ...f.lock.map(c => `${esc(last4(c.code))} (voided)`)].join('  ')}</div></li>`).join('');
  const liveFiles = files.filter(f => f.live.length).length;
  const headline = exposed.length
    ? `<div class="msg bad"><b>${plural(liveFiles, 'file')} still ${liveFiles === 1 ? 'holds' : 'hold'} ${plural(exposed.length, 'stamp')} you haven’t used.</b>
       Anyone with the files could print them.</div>` : '';
  const lockLine = lockable.length
    ? `<div class="msg info"><b>${plural(lockable.length, 'stamp')} on these files ${lockable.length === 1 ? 'is' : 'are'} already voided.</b>
       ${lockable.length === 1 ? 'It' : 'They'} will be locked too, so no restore or re-import can bring ${lockable.length === 1 ? 'it' : 'them'} back.</div>` : '';
  const label = exposed.length && lockable.length ? `Void ${plural(exposed.length, 'stamp')} and lock ${lockable.length}`
    : exposed.length ? `Void ${plural(exposed.length, 'stamp')}` : `Lock ${plural(lockable.length, 'stamp')}`;
  openModal(card(exposed.length ? 'Stamps still unused on old envelopes' : 'Voided stamps on old envelopes', sub,
    `${headline}${lockLine}
     <ul class="oe-list">${list}</ul>
     <h3 class="oe-h">What to do</h3>
     <ol class="oe-steps">
       <li><b>${exposed.length ? 'Void these stamps' : 'Lock these stamps'}.</b> They are taken out of stock for good, so the app never puts them on another envelope.</li>
       <li><b>Then deal with the files.</b> They still show the stamps: delete them, or keep them where nobody else can print them. The app never deletes files.</li>
     </ol>`,
    `<span class="spacer"></span><button class="quiet" id="oeLater" data-esc>Not now</button>
     <button class="primary" id="oeVoid">${label}</button>`, 'wide'));
  $('#oeLater').onclick = closeModal;
  document.querySelectorAll('[data-oeshow]').forEach(b => { b.onclick = () => (actions.show || (() => {}))(files[Number(b.dataset.oeshow)].path); });
  $('#oeVoid').onclick = () => {
    if ($('#oeVoid').dataset.armed !== '1') { $('#oeVoid').dataset.armed = '1'; $('#oeVoid').textContent = `${label}? This cannot be undone`; return; }
    $('#oeVoid').disabled = true;
    Promise.resolve((actions.void || (async () => ({ voided: exposed.length })))(all)).then((r) => {
      closeModal();
      const refused = (r && r.refused && r.refused.length) ? ` ${plural(r.refused.length, 'stamp')} could not be voided.` : '';
      const locked = lockable.length ? ` ${plural(lockable.length, 'voided stamp')} locked.` : '';
      toast(`${plural((r && r.voided) || 0, 'stamp')} voided.${locked}${refused} The files are untouched: delete them or keep them safe.`, !!refused);
      if (actions.done) actions.done();
    }).catch(e => { $('#oeVoid').disabled = false; toast(e.message, true); });
  };
}

/** The whole flow, from the Stamp inventory button. */
export function checkOldEnvelopes(onChanged) {
  const ex = oldEnvelopesApi();
  if (!ex) return;
  openModal(card('Check old envelopes', 'Find stamps that are on old files but still unused here', INTRO,
    '<button class="quiet" id="oeCancel" data-esc>Cancel</button><span class="spacer"></span><button class="primary" id="oeScan">Choose folder</button>'));
  $('#oeCancel').onclick = closeModal;
  $('#oeScan').onclick = async () => {
    $('#oeScan').disabled = true; $('#oeScan').textContent = 'Checking…';
    try {
      const res = await ex.check();
      if (!res) { closeModal(); return; }
      showResult(res, {
        show: (p) => api.revealOutput(p).catch(e => toast(e.message, true)),
        void: (codes) => ex.voidCodes(codes, 'Found on an old envelope file'),
        done: onChanged,
      });
    } catch (e) { closeModal(); toast(e.message, true); }
  };
}
