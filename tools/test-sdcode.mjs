// Audit H3/H4: one exact SD number format (14 digits + a digit or capital, measured on 96 real
// stamps), read the same way everywhere, and enforced in main. Plain Node (the main-process
// copy of the pattern is read from electron/db.js as text).
import fs from 'node:fs';
import { findSdCodes, readSdCode, normaliseSdCode, sdCodeIssue, SD_CODE_SOURCE } from '../renderer/lib/sdcode.js';

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const C = '99000159564600X';      // the real shape: 14 digits + a letter
const D = '990001595646017';      // or 14 digits + a digit

check('the pattern is the measured one', SD_CODE_SOURCE === '^[0-9]{14}[0-9A-Z]$');
check('a code in one piece', readSdCode([`SD : ${C}`]) === C);
check('a code ending in a digit', readSdCode([`SD : ${D}`]) === D);
check('as on real sheets: the date pieces that follow are not glued on', readSdCode([`SD : ${C}`, '02 12 2026']) === C);
check('as on real sheets: date in the same run, after a space', readSdCode([`SD : ${C} 02 12 2026`]) === C);
check('no colon, no space', readSdCode([`SD${C}`]) === C);
check('split over pieces with spaces inside (H4)', readSdCode(['SD : 99000159', '56 46', '00X']) === C);
check('split right after the label', readSdCode(['SD :', C]) === C);
check('lower-case label and full-width colon', readSdCode([`sd：${C}`]) === C);
check('text after the code in the next piece is not swallowed', readSdCode([`SD : ${C}`, 'LA POSTE']) === C);
check('14 characters is no code', readSdCode(['SD : 99000159564600']) === null);
check('16 characters running on is no code', readSdCode(['SD : 9900015956460012']) === null);
check('the old 17-character test shape is no code', readSdCode(['SD : 9900015956460000X']) === null);
check('a letter inside the number is no code', readSdCode(['SD : 990001A9564600X']) === null);
check('a split that overshoots 15 is no code', readSdCode(['SD : 99000159', '56460012', 'X']) === null);
check('two different codes on one stamp is no code', readSdCode([`SD : ${C}`, `SD : ${D}`]) === null);
check('the same code twice is still that code', readSdCode([`SD : ${C}`, `SD : ${C}`]) === C);
check('findSdCodes lists every code on a page', findSdCodes([`SD : ${C}`, 'x', `SD : ${D}`]).length === 2);
check('normalise: spaces removed, upper case', normaliseSdCode(' 9900 0159 5646 00x ') === C);
check('normalise: invalid gives null', normaliseSdCode('ABC') === null && normaliseSdCode(null) === null && normaliseSdCode('') === null);
check('why no code: nothing after a label is "missing"', sdCodeIssue(['FRANCE', 'Lettre verte']) === 'missing');
check('why no code: a number of another shape is "unrecognised"', sdCodeIssue(['SD : 9900015956460000X']) === 'unrecognised');
check('why no code: a good code has no issue', sdCodeIssue([`SD : ${C}`]) === null);

const dbSrc = fs.readFileSync(new URL('../electron/db.js', import.meta.url), 'utf8');
const m = dbSrc.match(/const SD_CODE_SOURCE = '([^']+)'/);
check('main and renderer use the same SD pattern', m && m[1] === SD_CODE_SOURCE, m ? m[1] : 'not found');

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
