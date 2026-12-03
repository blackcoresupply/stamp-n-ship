// The SD number printed on every online stamp, read the same way everywhere (detection, the
// stream scanner) and checked against one exact pattern (audit H3/H4).
//
// Format: exactly 15 characters, 14 digits then a digit or capital letter. Measured on 2 Dec 2026
// on 96 real stamps from 5 sheets (Lettre Verte, Lettre Verte Suivie and international
// products): every code had this shape (82 ending in a letter, 20 in a digit); the numbers were
// never written down (docs/NOTES.md, `node tools/sd-shape.mjs`). electron/db.js keeps its own
// copy (SD_CODE_SOURCE there) and test:sdcode keeps the two equal.
export const SD_CODE_SOURCE = '^[0-9]{14}[0-9A-Z]$';
export const SD_CODE = new RegExp(SD_CODE_SOURCE);
export const SD_LENGTH = 15;

const CODE_CHARS = /^[0-9A-Z]+$/;

/**
 * SD numbers in a list of text pieces in drawing order (pdf.js items, or decoded runs).
 * After an "SD" label (a colon allowed), whitespace-separated tokens of digits and capitals are
 * added, from the label's piece and then the next pieces, until they come to exactly 15
 * characters at the end of a token; whatever follows is not part of the code. Real sheets print
 * other digits ("DD DD DDDD") right after the code, so a token that would take the total past 15
 * means no code, never a guess. Every candidate must match the exact pattern. Returns [codes].
 */
export function findSdCodes(pieces) {
  const text = pieces.map(p => String(p).toUpperCase());
  const found = [];
  for (let i = 0; i < text.length; i++) {
    const re = /SD\s*[:：]?/g;
    let m;
    while ((m = re.exec(text[i]))) {
      const code = codeAfter(text, i, m.index + m[0].length);
      if (code) found.push(code);
    }
  }
  return found;
}

function codeAfter(text, i, from) {
  let s = '';
  for (let j = i; j < text.length; j++) {
    const tokens = (j === i ? text[j].slice(from) : text[j]).split(/\s+/).filter(Boolean);
    for (const t of tokens) {
      if (!CODE_CHARS.test(t)) return null;          // something else before the code is complete
      s += t;
      if (s.length === SD_LENGTH) return SD_CODE.test(s) ? s : null;
      if (s.length > SD_LENGTH) return null;         // runs on: ambiguous
    }
  }
  return null;
}

/** One stamp's SD number from its text pieces: the code if exactly one distinct code is found. */
export function readSdCode(pieces) {
  const codes = [...new Set(findSdCodes(pieces))];
  return codes.length === 1 ? codes[0] : null;
}

/** Normalise a code given by hand or another tool: strip spaces, upper case; null if invalid. */
export function normaliseSdCode(code) {
  const c = String(code ?? '').replace(/\s+/g, '').toUpperCase();
  return SD_CODE.test(c) ? c : null;
}

/**
 * Why a stamp has no code, for the import screen: 'missing' (no SD label or number found) or
 * 'unrecognised' (something follows the label but it is not a code of the shape we know).
 */
export function sdCodeIssue(pieces) {
  if (readSdCode(pieces)) return null;
  return pieces.some(p => /SD\s*[:：]?\s*[0-9A-Z]/i.test(String(p))) ? 'unrecognised' : 'missing';
}
