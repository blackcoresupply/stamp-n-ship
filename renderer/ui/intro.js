// Launch intro: once per launch, about 1.1 s, any click or key skips it. Not shown with reduced motion
// or in scripted test runs (it is played there on purpose, for its screenshot).
import { $, reduceMotion } from './core.js';

const LENGTH_MS = 1100;

/** Plays the intro; resolves when it has gone. */
export function playIntro({ force = false } = {}) {
  const el = $('#intro');
  if (!el || (!force && reduceMotion())) return Promise.resolve();
  return new Promise(resolve => {
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      el.classList.add('out');
      document.removeEventListener('keydown', finish, true);
      el.removeEventListener('click', finish);
      setTimeout(() => { el.classList.add('hidden'); el.classList.remove('out', 'play'); resolve(); }, 240);
    };
    el.classList.remove('hidden'); void el.offsetWidth; el.classList.add('play');
    document.addEventListener('keydown', finish, true);
    el.addEventListener('click', finish);
    setTimeout(finish, LENGTH_MS);
  });
}
