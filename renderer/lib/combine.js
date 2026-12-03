// Postage arithmetic for one envelope: is what is on it enough, and if the stamp type you
// want is out of stock, which stamps you do have would add up to it.
//
// A stamp's value is the catalogue price of the product it was filed as.
// Whether La Poste accepts several online stamps on one letter in place of a single higher
// tier is NOT verified, which is why combining is off by default and always flagged for a
// human check when it is used.

/** Total value of a set of stamps (each carries price_cents from its product). */
export const postageValue = (stamps) => stamps.reduce((n, s) => n + (s.price_cents || 0), 0);

/**
 * Problems with the stamps on one envelope, as plain sentences. Empty means fine.
 * target: the product the envelope needs { price_cents, tracked, scope, label }
 * stamps: the stamps assigned [{ price_cents, tracked, scope, product_label }]
 * scope:  'domestic' | 'international' for this envelope
 */
export function postageProblems(target, stamps, scope) {
  const out = [];
  if (!stamps.length) return out;
  const wrong = stamps.filter(s => s.scope && scope && s.scope !== scope);
  if (wrong.length) {
    out.push(`${wrong.length === 1 ? 'A' : wrong.length} ${wrong[0].scope} stamp${wrong.length > 1 ? 's' : ''} `
      + `on a${scope === 'international' ? 'n international' : ' domestic'} envelope`);
  }
  if (target) {
    const have = postageValue(stamps);
    if (have < target.price_cents) {
      out.push(`Postage short: €${(have / 100).toFixed(2)} on the envelope, `
        + `${target.label} needs €${(target.price_cents / 100).toFixed(2)}`);
    }
    if (target.tracked && !stamps.some(s => s.tracked)) {
      out.push(`${target.label} is tracked but none of the stamps is a tracked product`);
    }
  }
  return out;
}

/**
 * Cheapest way to reach a price with stamps in stock.
 * target:    { price_cents, tracked, scope }
 * stock:     [{ product_id, price_cents, tracked, scope, available }]
 * maxStamps: hard cap on stamps per envelope (space on the envelope)
 * Returns [product_id, ...] (one entry per stamp) or null when nothing in stock reaches it.
 * Preference: least overpayment, then fewest stamps, then most tracked stamps.
 */
export function bestCombination(target, stock, maxStamps = 3) {
  const pool = stock.filter(p => p.scope === target.scope && p.available > 0 && p.price_cents > 0)
                    .sort((a, b) => b.price_cents - a.price_cents);
  let best = null;
  const pick = [];
  const left = new Map(pool.map(p => [p.product_id, p.available]));

  const consider = () => {
    const value = pick.reduce((n, p) => n + p.price_cents, 0);
    if (value < target.price_cents) return;
    if (target.tracked && !pick.some(p => p.tracked)) return;
    const score = [value - target.price_cents, pick.length, -pick.filter(p => p.tracked).length];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] &&
        (score[1] < best.score[1] || (score[1] === best.score[1] && score[2] < best.score[2])))) {
      best = { score, ids: pick.map(p => p.product_id) };
    }
  };

  // Non-increasing price order, so each multiset is visited once. Pool and caps are tiny.
  const walk = (from) => {
    if (pick.length) consider();
    if (pick.length >= maxStamps) return;
    for (let i = from; i < pool.length; i++) {
      const p = pool[i];
      if (!left.get(p.product_id)) continue;
      left.set(p.product_id, left.get(p.product_id) - 1); pick.push(p);
      walk(i);
      pick.pop(); left.set(p.product_id, left.get(p.product_id) + 1);
    }
  };
  walk(0);
  return best ? best.ids : null;
}
