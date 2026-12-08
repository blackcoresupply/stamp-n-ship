// The "next step" line (the owner's pick, 5 Dec, funnel plan item 13): after an envelope is made, one line points to
// Cardscale, never to a paper. It stays hidden while Cardscale is not live, uses no tracking tags, and its
// link is one main's site.open accepts. Plain Node: the hint resolves without a DOM.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { bcsNextStepFor } from '../renderer/vendor/bcs-tools/bcs-next-step.js';
import { BCS_TOOLS } from '../renderer/vendor/bcs-tools/bcs-tools-data.js';
import { BCS_NEXT_STEPS } from '../renderer/vendor/bcs-tools/bcs-next-step-data.js';

const require = createRequire(import.meta.url);
const { siteTarget } = require('../electron/site.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };

const HINT = 'sns-scans-cardscale';
const CURRENT = 'stamp-n-ship';
const memoryStore = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const withCardscale = (status) => BCS_TOOLS.map((t) => (t.id === 'cardscale' ? { ...t, status } : t));

const step = BCS_NEXT_STEPS[HINT];
check('the hint exists and points to Cardscale, not a paper', step && step.target.tool === 'cardscale' && !step.target.papers);
check('the hint is only for Stamp\'n\'ship', step && step.in.length === 1 && step.in[0] === CURRENT);

const hidden = bcsNextStepFor(HINT, CURRENT, { utm: false, storage: memoryStore(), tools: withCardscale('soon') });
check('hidden while Cardscale is coming soon', hidden === null);

const store = memoryStore();
const live = bcsNextStepFor(HINT, CURRENT, { utm: false, storage: store, tools: withCardscale('live') });
check('shows once Cardscale is live', live !== null);
check('links to Cardscale on the downloads page, no query string', live?.href === 'https://blackcoresupply.com/downloads/#cardscale', live?.href);
check('main\'s site.open accepts the link', siteTarget(live?.href) === 'https://blackcoresupply.com/downloads/#cardscale');
check('the words are the shared line, naming Cardscale', live?.text === step.text.en && /Cardscale/.test(live?.text ?? '') && live?.cta === step.cta.en, `${live?.text} / ${live?.cta}`);

store.setItem(`bcs-next-step:closed:${HINT}`, '1');
check('stays closed once the user closes it', bcsNextStepFor(HINT, CURRENT, { utm: false, storage: store, tools: withCardscale('live') }) === null);
check('never shows in another tool', bcsNextStepFor(HINT, 'inkdial', { utm: false, storage: memoryStore(), tools: withCardscale('live') }) === null);

const glue = fs.readFileSync(new URL('../renderer/ui/moretools.js', import.meta.url), 'utf8');
const print = fs.readFileSync(new URL('../renderer/ui/print.js', import.meta.url), 'utf8');
check('mounted with no tracking tags, through site.open', /hint: NEXT_STEP_HINT[\s\S]{0,120}utm: false/.test(glue) && glue.includes("NEXT_STEP_HINT = 'sns-scans-cardscale'"));
check('shown in the success panel after every envelope made', print.includes("mountNextStep(document.querySelector('#success .txt'))"));
check('no paper link anywhere in the app', !/bcsPaper(Link|Options)/.test(glue + print));

// The repo is public: no owner's first name in shipped or documented files (HQ's no-names rule).
const ownerName = new RegExp(['s', 'c', 'o', 't', 't'].join(''), 'i');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = `${dir}/${e.name}`;
  if (e.isDirectory()) return ['node_modules', 'dist', 'out', 'fixtures', '.git'].includes(e.name) ? [] : walk(p);
  return /\.(m?js|cjs|html|css|md|json)$/.test(e.name) ? [p] : [];
});
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const named = ['renderer', 'electron', 'docs', 'tools', 'build'].flatMap((d) => (fs.existsSync(`${root}/${d}`) ? walk(`${root}/${d}`) : []))
  .concat(['README.md', 'CLAUDE.md', 'package.json'].map((f) => `${root}/${f}`).filter((f) => fs.existsSync(f)))
  .filter((f) => ownerName.test(fs.readFileSync(f, 'utf8')));
check('no owner\'s first name in the repo', named.length === 0, named.map((f) => f.slice(root.length + 1)).join(', '));

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
