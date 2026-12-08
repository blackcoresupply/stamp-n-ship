'use strict';
// Which tray the envelopes come from and what the printer is told they are (paper type), plus the
// printer's own paper size for the envelope, so the printer feeds and handles them as envelopes.
//   macOS and Linux: the printer's PPD (CUPS) names its options. A tray option is InputSlot or one
//   labelled "Paper Source"; a paper type option is MediaType or one labelled "Media Type". Some
//   drivers carry the same choices under two names (Epson: MediaType and EPIJ_Medi): both are set.
//   The paper size is the PPD size whose dimensions match the PDF page, either way round.
//   Windows: Chromium's print has no tray or paper type, so the printer's PrintTicket is changed
//   for the job (PageInputBin, PageMediaType) and put back right after; the original is saved to
//   a file first, so a crash mid-print is put right at the next launch (main).
// Only choices the printer itself lists are ever passed on. Kept free of Electron for the tests.

const TRAY_KEYS = ['InputSlot'];
const TYPE_KEYS = ['MediaType'];
const TRAY_LABEL = /^(paper source|input slot|source|paper feed|paper tray|tray|media source)$/i;
const TYPE_LABEL = /^(media type|paper type|media|type)$/i;
const SIZE_TOLERANCE_PT = 4;          // about 1.4 mm
const WIN_TRAY_FEATURES = ['PageInputBin', 'JobInputBin', 'DocumentInputBin'];
const WIN_TYPE_FEATURES = ['PageMediaType'];

/** PPD text: '<2F>' style hex escapes to characters, as in "CD<2F>DVD" -> "CD/DVD". */
const unhex = (s) => String(s).replace(/<([0-9A-Fa-f]{2,})>/g, (_, h) =>
  Buffer.from(h, 'hex').toString('latin1'));

/**
 * The options of a PPD: { options: [{ key, label, def, choices: [{ value, label }] }], sizes: [{ value, label, w, h }] }.
 * Only the main language's labels are read (lines like *fr.Translation are skipped).
 */
function parsePpd(text) {
  const options = [], sizes = [], byKey = new Map();
  let open = null;
  for (const line of String(text).split(/\r?\n/)) {
    let m;
    if ((m = /^\*OpenUI \*([^/:\s]+)(?:\/([^:]*))?:/.exec(line))) {
      open = { key: m[1], label: unhex(m[2] || m[1]).trim(), def: null, choices: [] };
      options.push(open); byKey.set(open.key, open);
    } else if ((m = /^\*CloseUI:/.exec(line))) {
      open = null;
    } else if ((m = /^\*Default([^:\s]+):\s*(\S+)/.exec(line)) && byKey.has(m[1])) {
      byKey.get(m[1]).def = m[2];
    } else if ((m = /^\*PaperDimension ([^/:\s]+)(?:\/([^:]*))?:\s*"([\d.]+)\s+([\d.]+)"/.exec(line))) {
      sizes.push({ value: m[1], label: unhex(m[2] || m[1]).trim(), w: Number(m[3]), h: Number(m[4]) });
    } else if (open && (m = /^\*([^\s/:.]+) ([^/:\s]+)(?:\/([^:]*))?:/.exec(line)) && m[1] === open.key) {
      open.choices.push({ value: m[2], label: unhex(m[3] || m[2]).trim() });
    }
  }
  return { options, sizes };
}

/** `lpoptions -p NAME -l` output, when no PPD can be read: keywords only, no sizes. */
function parseLpoptions(text) {
  const options = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([^/:\s]+)\/([^:]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    const words = m[3].trim().split(/\s+/).filter(Boolean);
    const def = (words.find(w => w.startsWith('*')) || '').slice(1) || null;
    options.push({ key: m[1], label: m[2].trim(), def, choices: words.map(w => w.replace(/^\*/, '')).map(v => ({ value: v, label: v })) });
  }
  return { options, sizes: [] };
}

const sameChoices = (a, b) => a.choices.length === b.choices.length
  && a.choices.every((c, i) => c.value === b.choices[i].value);

/** The first option of a kind and every other option with the same choices: { keys, choices, def } or null. */
function pick(options, keys, label) {
  const found = options.filter(o => o.choices.length > 1 && (keys.includes(o.key) || label.test(o.label.trim())));
  if (!found.length) return null;
  const main = found[0];
  return { keys: found.filter(o => sameChoices(o, main)).map(o => o.key), choices: main.choices, def: main.def };
}

/** { trays, types, sizes } from parsed printer options; trays and types are null when the printer has none. */
function mediaFromOptions(parsed) {
  const options = (parsed && parsed.options) || [];
  return { trays: pick(options, TRAY_KEYS, TRAY_LABEL), types: pick(options, TYPE_KEYS, TYPE_LABEL), sizes: (parsed && parsed.sizes) || [] };
}

/** The paper type to offer first: the printer's "Envelope" choice, or null. */
function suggestType(types) {
  if (!types) return null;
  const env = types.choices.filter(c => /envelope|enveloppe/i.test(c.label));
  return (env.find(c => /^(envelope|envelopes|enveloppe)$/i.test(c.label.trim())) || env[0] || {}).value || null;
}

/** The printer's paper size matching a PDF page of w x h points, either way round: its value or null. */
function matchPageSize(sizes, w, h) {
  const fits = (s) => (Math.abs(s.w - w) <= SIZE_TOLERANCE_PT && Math.abs(s.h - h) <= SIZE_TOLERANCE_PT)
    || (Math.abs(s.w - h) <= SIZE_TOLERANCE_PT && Math.abs(s.h - w) <= SIZE_TOLERANCE_PT);
  // A plain size before its variants (EnvC6 before EnvC6.NMgn), shortest name first.
  const match = (sizes || []).filter(fits).sort((a, b) => a.value.length - b.value.length)[0];
  return match ? match.value : null;
}

/** A chosen value, checked against the printer's own list; '' or null means the printer's setting. */
function checkChoice(kind, group, value, what) {
  if (value == null || value === '') return null;
  if (!group || !group.choices.some(c => c.value === value)) throw new Error(`This printer has no ${what} "${String(value).slice(0, 40)}". Pick one from the list.`);
  return value;
}

/** The extra `lp` options for a job: ['-o', 'InputSlot=Rear', ...]. Throws when a choice is not the printer's. */
function lpMediaArgs(media, { tray, type, pageSize } = {}) {
  const out = [];
  const t = checkChoice('tray', media.trays, tray, 'tray');
  const p = checkChoice('type', media.types, type, 'paper type');
  if (t) for (const k of media.trays.keys) out.push('-o', `${k}=${t}`);
  if (p) for (const k of media.types.keys) out.push('-o', `${k}=${p}`);
  if (pageSize) {
    if (!(media.sizes || []).some(s => s.value === pageSize)) throw new Error('This printer has no such paper size.');
    out.push('-o', `PageSize=${pageSize}`);
  }
  return out;
}

/** What the print window shows: { trays: [{ value, label }], types, defaultTray, defaultType, suggestedType }. */
function forWindow(media) {
  const list = (g) => (g ? g.choices.map(c => ({ value: c.value, label: c.label })) : []);
  return { trays: list(media.trays), types: list(media.types),
    defaultTray: media.trays ? media.trays.def : null, defaultType: media.types ? media.types.def : null,
    suggestedType: suggestType(media.types) };
}

/* ---- Windows: the printer's PrintTicket ---- */
// The printer name and choices reach PowerShell only through environment variables, never in the script text.
const PS_PRELUDE = `$ErrorActionPreference = 'Stop'
$psf = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework'
function Local($n) { ($n -split ':')[-1] }
$c = Get-PrintConfiguration -PrinterName $env:SNS_PRINTER
$caps = [xml]$c.PrintCapabilitiesXML
$ns = New-Object Xml.XmlNamespaceManager $caps.NameTable
$ns.AddNamespace('psf', $psf)
function CapFeature($name) { $caps.SelectNodes('//psf:Feature', $ns) | Where-Object { (Local $_.name) -eq $name } | Select-Object -First 1 }
`;

/** Lists the tray and paper type features: JSON { "<Feature>": [{ value, label }] }. */
const WIN_CAPS_SCRIPT = `${PS_PRELUDE}
$out = @{}
foreach ($f in @(${[...WIN_TRAY_FEATURES, ...WIN_TYPE_FEATURES].map(f => `'${f}'`).join(', ')})) {
  $feat = CapFeature $f
  if ($feat) {
    $out[$f] = @($feat.SelectNodes('psf:Option', $ns) | ForEach-Object {
      $d = $_.SelectNodes('psf:Property', $ns) | Where-Object { (Local $_.name) -eq 'DisplayName' } | Select-Object -First 1
      @{ value = $_.name; label = $(if ($d) { $d.InnerText.Trim() } else { Local $_.name }) } })
  }
}
$out | ConvertTo-Json -Depth 5 -Compress
`;

/**
 * Saves the printer's current PrintTicket to $env:SNS_SAVE, then sets the features in $env:SNS_FEATURES
 * (JSON { "<Feature>": "<option name>" }), copying each option from the capabilities with its namespace.
 */
const WIN_APPLY_SCRIPT = `${PS_PRELUDE}
$orig = $c.PrintTicketXML
[IO.File]::WriteAllText($env:SNS_SAVE, $orig)
$t = [xml]$orig
$tns = New-Object Xml.XmlNamespaceManager $t.NameTable
$tns.AddNamespace('psf', $psf)
$want = $env:SNS_FEATURES | ConvertFrom-Json
foreach ($p in $want.PSObject.Properties) {
  $feat = CapFeature $p.Name
  if (-not $feat) { throw "No feature $($p.Name)" }
  $opt = $feat.SelectNodes('psf:Option', $ns) | Where-Object { $_.name -eq $p.Value } | Select-Object -First 1
  if (-not $opt) { throw "No option $($p.Value)" }
  foreach ($n in @($feat, $opt)) {
    $pre = ($n.name -split ':')[0]
    if ($n.name -like '*:*' -and -not $t.DocumentElement.GetNamespaceOfPrefix($pre)) {
      $t.DocumentElement.SetAttribute("xmlns:$pre", $n.GetNamespaceOfPrefix($pre))
    }
  }
  $tf = $t.SelectNodes('//psf:Feature', $tns) | Where-Object { (Local $_.name) -eq $p.Name } | Select-Object -First 1
  if (-not $tf) {
    $tf = $t.CreateElement('psf', 'Feature', $psf); $tf.SetAttribute('name', $feat.name)
    [void]$t.DocumentElement.AppendChild($tf)
  }
  foreach ($old in @($tf.SelectNodes('psf:Option', $tns))) { [void]$tf.RemoveChild($old) }
  $copy = $t.ImportNode($opt, $true)
  foreach ($prop in @($copy.SelectNodes('psf:Property', $tns))) { [void]$copy.RemoveChild($prop) }
  [void]$tf.AppendChild($copy)
}
Set-PrintConfiguration -PrinterName $env:SNS_PRINTER -PrintTicketXml $t.OuterXml
'ok'
`;

/** Puts back the PrintTicket saved in $env:SNS_SAVE. */
const WIN_RESTORE_SCRIPT = `$ErrorActionPreference = 'Stop'
Set-PrintConfiguration -PrinterName $env:SNS_PRINTER -PrintTicketXml ([IO.File]::ReadAllText($env:SNS_SAVE))
'ok'
`;

/** The powershell.exe arguments for a script. */
const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script];

/** WIN_CAPS_SCRIPT's JSON -> the same { trays, types, sizes } shape as CUPS. */
function mediaFromWindows(json) {
  let caps = {};
  try { caps = JSON.parse(String(json || '{}')) || {}; } catch { caps = {}; }
  const group = (names) => {
    const name = names.find(n => Array.isArray(caps[n]) && caps[n].length > 1);
    if (!name) return null;
    return { keys: [name], choices: caps[name].filter(c => c && c.value).map(c => ({ value: String(c.value), label: String(c.label || c.value) })), def: null };
  };
  return { trays: group(WIN_TRAY_FEATURES), types: group(WIN_TYPE_FEATURES), sizes: [] };
}

/** The features to set for a Windows job: { PageInputBin: 'psk:...', ... }, {} when nothing is chosen. */
function winFeatures(media, { tray, type } = {}) {
  const out = {};
  const t = checkChoice('tray', media.trays, tray, 'tray');
  const p = checkChoice('type', media.types, type, 'paper type');
  if (t) out[media.trays.keys[0]] = t;
  if (p) out[media.types.keys[0]] = p;
  return out;
}

module.exports = {
  SIZE_TOLERANCE_PT, parsePpd, parseLpoptions, mediaFromOptions, suggestType, matchPageSize, lpMediaArgs, forWindow,
  WIN_CAPS_SCRIPT, WIN_APPLY_SCRIPT, WIN_RESTORE_SCRIPT, psArgs, mediaFromWindows, winFeatures,
};
