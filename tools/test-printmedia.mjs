// Tray, paper type and paper size for printing envelopes (electron/printmedia.js). Synthetic PPDs and a
// synthetic Windows capabilities list: a vendor driver with its own option names (as Epson's), a generic
// one with InputSlot and MediaType, and lpoptions output when no PPD can be read. No printer is used.
//   node tools/test-printmedia.mjs
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../electron/printmedia.js');
const P = require('../electron/print.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

// A vendor driver: tray as "Paper Source" under its own name, paper type twice (vendor name and MediaType).
const VENDOR = `*PPD-Adobe: "4.3"
*OpenUI *VND_FdSo/Paper Source: PickOne
*DefaultVND_FdSo: 11
*VND_FdSo 11/Auto Select: ""
*VND_FdSo 2/Cassette 1: ""
*VND_FdSo 0/Rear Paper Feeder: ""
*fr.Translation VND_FdSo/Alimentation : ""
*CloseUI: *VND_FdSo
*OpenUI *VND_Medi/Media Type: PickOne
*DefaultVND_Medi: 0
*VND_Medi 0/Plain paper: ""
*VND_Medi 93/Envelope: ""
*VND_Medi 26/CD<2F>DVD: ""
*CloseUI: *VND_Medi
*OpenUI *VND_AuCS/Automatic Cassette Switching: PickOne
*VND_AuCS 0/Off: ""
*VND_AuCS 1/On: ""
*CloseUI: *VND_AuCS
*OpenUI *MediaType/MediaType: PickOne
*DefaultMediaType: 0
*MediaType 0/Plain paper: ""
*MediaType 93/Envelope: ""
*MediaType 26/CD<2F>DVD: ""
*CloseUI: *MediaType
*OpenUI *PageSize/Media Size: PickOne
*PageSize A4/A4: "<</PageSize[595.20 841.80]>>setpagedevice"
*PageSize EnvC6/Envelope C6: "<</PageSize[323.20 459.20]>>setpagedevice"
*CloseUI: *PageSize
*PaperDimension A4/A4: "595.20 841.80"
*PaperDimension EnvDL.NMgn/Envelope DL (Borderless): "311.80 623.60"
*PaperDimension EnvDL/Envelope DL: "311.80 623.60"
*PaperDimension EnvC6/Envelope C6: "323.20 459.20"
`;
// A generic driver: InputSlot and MediaType by their standard names, no envelope paper type.
const GENERIC = `*OpenUI *InputSlot/Input Slot: PickOne
*DefaultInputSlot: Tray1
*InputSlot Tray1/Tray 1: "<</MediaPosition 1>>setpagedevice"
*InputSlot Manual/Manual Feed: "<</MediaPosition 3>>setpagedevice"
*CloseUI: *InputSlot
*OpenUI *MediaType/Paper Type: PickOne
*DefaultMediaType: Plain
*MediaType Plain/Plain: ""
*MediaType Heavy/Heavy: ""
*CloseUI: *MediaType
`;

const C6 = { w: 162 * 72 / 25.4, h: 114 * 72 / 25.4 };   // the app's C6 page, landscape

// ---- a vendor PPD ----
const vendor = M.mediaFromOptions(M.parsePpd(VENDOR));
check('the vendor tray option is found by its label', vendor.trays && vendor.trays.keys.join() === 'VND_FdSo' && vendor.trays.def === '11');
check('tray choices keep their names', vendor.trays.choices.map(c => c.label).join('|') === 'Auto Select|Cassette 1|Rear Paper Feeder');
check('a translation line is not a choice', vendor.trays.choices.length === 3);
check('"Automatic Cassette Switching" is not taken for the tray', !vendor.trays.keys.includes('VND_AuCS'));
check('the paper type is set under both names the driver uses', vendor.types.keys.join() === 'VND_Medi,MediaType');
check('escaped characters in labels are read', vendor.types.choices.some(c => c.label === 'CD/DVD'));
check('Envelope is offered first as the paper type', M.suggestType(vendor.types) === '93');
check('the C6 page matches the printer\'s C6 envelope, turned', M.matchPageSize(vendor.sizes, C6.w, C6.h) === 'EnvC6');
check('the plain DL size is picked before its borderless variant', M.matchPageSize(vendor.sizes, 220 * 72 / 25.4, 110 * 72 / 25.4) === 'EnvDL');
check('a size the printer does not have matches nothing', M.matchPageSize(vendor.sizes, 300, 300) === null);
const args = M.lpMediaArgs(vendor, { tray: '0', type: '93', pageSize: 'EnvC6' });
check('lp gets the tray, the paper type twice and the size', args.join(' ') === '-o VND_FdSo=0 -o VND_Medi=93 -o MediaType=93 -o PageSize=EnvC6', args.join(' '));
check('"Printer\'s setting" adds nothing', M.lpMediaArgs(vendor, { tray: '', type: '' }).length === 0);
check('a tray the printer does not list is refused', /no tray/.test(throws(() => M.lpMediaArgs(vendor, { tray: '0 -o evil=1' })) || ''));
check('a paper type the printer does not list is refused', /no paper type/.test(throws(() => M.lpMediaArgs(vendor, { type: 'Glossy' })) || ''));
check('a paper size the printer does not list is refused', /no such paper size/.test(throws(() => M.lpMediaArgs(vendor, { pageSize: 'Huge' })) || ''));
const w = M.forWindow(vendor);
check('the print window gets lists, defaults and the suggestion', w.trays.length === 3 && w.types.length === 3 && w.defaultTray === '11' && w.suggestedType === '93');

// ---- the whole lp command ----
const lp = P.lpArgs({ printer: 'Office', copies: 1, files: ['/out/batch.pdf'], media: args });
check('lp: media options sit after actual size and before the file', lp.join(' ')
  === '-d Office -n 1 -o print-scaling=none -o fit-to-page=false -o VND_FdSo=0 -o VND_Medi=93 -o MediaType=93 -o PageSize=EnvC6 /out/batch.pdf');
check('lp: without media the command is as before', P.lpArgs({ printer: 'Office', copies: 1, files: ['/a.pdf'] }).join(' ')
  === '-d Office -n 1 -o print-scaling=none -o fit-to-page=false /a.pdf');

// ---- a generic PPD ----
const generic = M.mediaFromOptions(M.parsePpd(GENERIC));
check('InputSlot is the tray', generic.trays.keys.join() === 'InputSlot' && generic.trays.choices[1].label === 'Manual Feed');
check('MediaType is the paper type', generic.types.keys.join() === 'MediaType');
check('no envelope paper type means no suggestion', M.suggestType(generic.types) === null);
check('no paper sizes listed means no size is sent', M.matchPageSize(generic.sizes, C6.w, C6.h) === null);

// ---- no PPD: lpoptions ----
const lpo = M.mediaFromOptions(M.parseLpoptions('InputSlot/Paper Source: *Auto Tray1 Manual\nMediaType/Media Type: *Plain Envelope\nColorModel/Color: *RGB Gray\n'));
check('lpoptions: tray and paper type found, defaults read', lpo.trays.def === 'Auto' && lpo.trays.choices.length === 3 && lpo.types.choices[1].value === 'Envelope');
check('lpoptions: Envelope suggested', M.suggestType(lpo.types) === 'Envelope');

// ---- a printer with neither ----
const none = M.mediaFromOptions(M.parsePpd('*OpenUI *ColorModel/Color: PickOne\n*ColorModel RGB/Color: ""\n*ColorModel Gray/Gray: ""\n*CloseUI: *ColorModel\n'));
check('a printer without trays or paper types shows nothing', none.trays === null && none.types === null && M.forWindow(none).trays.length === 0);
check('and refuses a tray sent anyway', /no tray/.test(throws(() => M.lpMediaArgs(none, { tray: 'Rear' })) || ''));

// ---- Windows ----
const caps = JSON.stringify({
  PageInputBin: [{ value: 'psk:AutoSelect', label: 'Automatically Select' }, { value: 'ns0000:Rear', label: 'Rear Feed' }],
  PageMediaType: [{ value: 'psk:Plain', label: 'Plain Paper' }, { value: 'psk:EnvelopePlain', label: 'Envelope' }],
});
const win = M.mediaFromWindows(caps);
check('Windows: the input bin and media type features are read', win.trays.keys.join() === 'PageInputBin' && win.types.keys.join() === 'PageMediaType');
check('Windows: Envelope suggested', M.suggestType(win.types) === 'psk:EnvelopePlain');
check('Windows: the features to set', JSON.stringify(M.winFeatures(win, { tray: 'ns0000:Rear', type: 'psk:EnvelopePlain' }))
  === '{"PageInputBin":"ns0000:Rear","PageMediaType":"psk:EnvelopePlain"}');
check('Windows: nothing chosen changes nothing', Object.keys(M.winFeatures(win, {})).length === 0);
check('Windows: an option the printer does not list is refused', /no tray/.test(throws(() => M.winFeatures(win, { tray: 'psk:Other' })) || ''));
check('Windows: bad JSON means no options', M.mediaFromWindows('not json').trays === null);
check('Windows: JobInputBin is used when there is no PageInputBin', M.mediaFromWindows(JSON.stringify({
  JobInputBin: [{ value: 'psk:AutoSelect', label: 'Auto' }, { value: 'psk:Manual', label: 'Manual' }] })).trays.keys.join() === 'JobInputBin');
for (const [name, script] of [['capabilities', M.WIN_CAPS_SCRIPT], ['apply', M.WIN_APPLY_SCRIPT], ['restore', M.WIN_RESTORE_SCRIPT]]) {
  check(`Windows: the ${name} script takes the printer only from the environment`, script.includes('$env:SNS_PRINTER') && !/\$\{|`/.test(script));
}
check('Windows: the apply script saves the original before changing it',
  M.WIN_APPLY_SCRIPT.indexOf('WriteAllText($env:SNS_SAVE') < M.WIN_APPLY_SCRIPT.indexOf('Set-PrintConfiguration'));
check('Windows: PowerShell runs without the user profile, non-interactive', M.psArgs('x').slice(0, 2).join() === '-NoProfile,-NonInteractive');

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
