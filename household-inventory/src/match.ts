// Forgiving name matching for spoken and typed references:
//   "the camping box"         -> container "Camping" (type box)
//   "utility room"            -> location "Basement utility room"
//   "passport" / "pasports"   -> item "Passports"
// Household scale (hundreds to a few thousand rows), so candidates are scored in memory.

const STOPWORDS = new Set(['the', 'a', 'an', 'my', 'our', 'your', 'of', 'some', 'all', 'that', 'this', 'those', 'these']);

/** Light English singularization: jackets -> jacket, boxes -> box, batteries -> battery. */
export function singular(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('ss') || w.endsWith('us') || w.endsWith('is')) return w;
  if (w.endsWith('s')) return w.slice(0, -1);
  return w;
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokens(s: string): string[] {
  return normalize(s)
    .split(' ')
    .filter((t) => t && !STOPWORDS.has(t))
    .map(singular);
}

function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** 0..1 similarity of two single tokens. */
function tokenSim(q: string, c: string): number {
  if (q === c) return 1;
  const min = Math.min(q.length, c.length);
  if (min >= 4) {
    const d = levenshtein(q, c, 2);
    if (d === 1) return 0.85;
    if (d === 2 && min >= 7) return 0.75;
  }
  if (q.length >= 3 && c.startsWith(q)) return 0.7; // "pass" -> "passport"
  if (c.length >= 4 && q.startsWith(c)) return 0.6;
  return 0;
}

function bestTokenMatches(from: string[], to: string[]): number[] {
  return from.map((f) => to.reduce((m, t) => Math.max(m, tokenSim(f, t)), 0));
}

/**
 * Score how well a query matches a candidate text, 0..1.
 * Rewards both a close overall match and the query being fully contained in the candidate
 * ("utility room" inside "Basement utility room"), slightly less than an exact match.
 */
export function score(query: string, candidate: string): number {
  const qn = tokens(query).join(' ');
  const cn = tokens(candidate).join(' ');
  if (!qn || !cn) return 0;
  if (qn === cn) return 1;
  const q = qn.split(' ');
  const c = cn.split(' ');
  const qToC = bestTokenMatches(q, c);
  const cToQ = bestTokenMatches(c, q);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const symmetric = (sum(qToC) + sum(cToQ)) / (q.length + c.length);
  const containment = sum(qToC) / q.length;
  // Spaces dropped by speech-to-text: "rainjackets" vs "rain jackets".
  const squashed = q.join('') === c.join('') ? 0.97 : 0;
  return Math.max(symmetric, containment * 0.9, squashed);
}

export interface Ranked<T> { value: T; score: number }

/** Best score across several texts for each candidate (e.g. "Camping" and "Camping box"), sorted desc. */
export function rank<T>(query: string, candidates: T[], texts: (c: T) => (string | null | undefined)[], weights?: number[]): Ranked<T>[] {
  return candidates
    .map((value) => {
      const t = texts(value);
      let s = 0;
      t.forEach((text, i) => {
        if (text) s = Math.max(s, score(query, text) * (weights?.[i] ?? 1));
      });
      return { value, score: s };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
}

export const ACCEPT = 0.8;       // confident enough to use without asking
export const MARGIN = 0.08;      // ...and clearly better than the runner-up
export const RELATED = 0.5;      // worth offering as "did you mean"

export type Resolution<T> =
  | { kind: 'match'; value: T; score: number }
  | { kind: 'ambiguous'; candidates: Ranked<T>[] }
  | { kind: 'none'; near: Ranked<T>[] };

export function resolve<T>(ranked: Ranked<T>[]): Resolution<T> {
  const [best, second] = ranked;
  if (best && best.score >= ACCEPT && (!second || best.score === 1 && second.score < 1 || best.score - second.score >= MARGIN)) {
    return { kind: 'match', value: best.value, score: best.score };
  }
  const near = ranked.filter((r) => r.score >= RELATED).slice(0, 5);
  // Only near-ties are offered as "which one?" choices.
  if (best && best.score >= ACCEPT) return { kind: 'ambiguous', candidates: near.filter((r) => r.score >= best.score - 0.15) };
  return { kind: 'none', near };
}
