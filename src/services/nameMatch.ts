import type { Vendor } from '@prisma/client';
import { findPackSizes, PACK_PATTERNS } from './sizeCatalog/quantity.js';

/**
 * Pure fuzzy name-matching logic, split out of partMatch.ts so it can be
 * reused (e.g. by prisma/seed.ts's cross-catalog dedup) without pulling in
 * that file's `matchLineItems`, which touches the database (a second
 * PrismaClient instance is exactly the kind of thing a one-off script
 * shouldn't accidentally open against a connection-limited pooler).
 */
function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokens(s: string): Set<string> {
  return new Set(normalize(s).split(' ').filter((t) => t.length > 1));
}

/** Jaccard similarity of the word sets of two strings (0-1). */
export function similarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersection = 0;
  for (const t of ta) if (tb.has(t)) intersection++;
  const union = ta.size + tb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Minimum Jaccard score before a name match is considered at all. */
export const NAME_MATCH_FLOOR = 0.3;

/**
 * How far ahead of the runner-up the best candidate must be.
 *
 * Vendor part names are frequently near-duplicates that differ only in the spec
 * that matters — two goBILDA Yellow Jacket motors identical but for "19.2:1" vs
 * "26.9:1" score ~0.9 against each other. Picking the higher score in that
 * situation is a coin flip that silently writes the wrong part into inventory,
 * so an ambiguous match is reported as no match and left for the user to resolve
 * via PATCH /receipts/:id/lines/:lineId.
 */
export const AMBIGUITY_MARGIN = 0.05;

export interface NameCandidate {
  id: string;
  name: string;
}

/** Every standalone number in a string, normalized (so "6.0" and "6" agree). */
function extractNumbers(s: string): string[] {
  return (s.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(parseFloat(n)));
}

/**
 * Whether two part names carry the exact same multiset of numbers — bore
 * size, tooth count, gear ratio, RPM, length, whatever the spec is.
 *
 * Word-overlap similarity alone cannot tell "...280mm Pitch Length, 140
 * Tooth" from "...184mm Pitch Length, 92 Tooth": every other word is
 * identical, so two genuinely different SKUs (different belt lengths) score
 * as a near-perfect match. `pickBestNameMatch`'s AMBIGUITY_MARGIN guards
 * against picking the *wrong one* among several close candidates, but does
 * nothing when only one such variant happens to be in the candidate pool —
 * there's no ambiguity to detect, just a wrong match. Catalog dedup (unlike
 * interactive receipt-line matching, where a human can correct a bad match)
 * needs this stronger, mandatory second gate before ever treating a name
 * match as a true duplicate rather than a different-spec sibling.
 */
export function sameNumericSpec(a: string, b: string): boolean {
  const na = extractNumbers(a).sort();
  const nb = extractNumbers(b).sort();
  if (na.length !== nb.length) return false;
  return na.every((n, i) => n === nb[i]);
}

// Generic connective words that never distinguish one part from another, so
// they're dropped entirely rather than compared. Deliberately excludes
// articles ("a", "an", "the"): this catalog uses a bare trailing letter as a
// real, distinct model suffix — "Gear Motor Input Board A" vs "...Board B"
// vs "...Board D" are three different boards, not one board named three
// ways — so a stray "a" has to count as a real word, not get discarded as
// an article the way it would in ordinary prose.
const FILLER_WORDS = new Set([
  'with', 'to', 'and', 'or', 'for', 'of', 'in', 'on', 'at', 'by',
  'series', 'kit', 'kits', 'pack', 'set',
]);

/**
 * Word-frequency map of a name, skipping filler words and bare numbers.
 * Numbers are excluded here on purpose — `sameNumericSpec` above already
 * owns number comparison (it extracts and sorts every number in the string,
 * order-independent); duplicating that logic here with a different scheme
 * ("does this token look like a whole number") would just be two subtly
 * different definitions of "the same number" fighting each other.
 */
function wordCounts(s: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of normalize(s).split(' ')) {
    if (!word || FILLER_WORDS.has(word) || /^\d+$/.test(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

/**
 * Whether two names agree on every non-filler, non-numeric word *and* its
 * exact count — not just which words are present.
 *
 * The count matters, not just presence: "Female / Female to Male JST
 * Y-Extension" and "Male / Male to Female JST Y-Extension" both contain
 * both words, so a presence-only check ("does each name contain 'male'? does
 * each contain 'female'?") sees them as identical — the actual difference is
 * that one says "Female" twice and "Male" once, the other the reverse
 * (opposite-gender cable ends, i.e. two different, incompatible products).
 * Counting words catches that, along with everything a fixed list of "known
 * distinguishing words" (encoder, color, duty class, rotation direction, ...)
 * caught before, *and* words no fixed list could ever enumerate in advance —
 * a differing proper name ("Whippersnapper Runt Rover™" vs "Junior Runt
 * Rover™", four separately-named kits in this catalog that all scored as a
 * match against one another before this fix) blocks a merge the same way a
 * spec word does, with no need to know in advance that "Whippersnapper" was
 * ever going to show up in a product name.
 */
export function sameQualifiers(a: string, b: string): boolean {
  const ca = wordCounts(a);
  const cb = wordCounts(b);
  if (ca.size !== cb.size) return false;
  for (const [word, count] of ca) if (cb.get(word) !== count) return false;
  return true;
}

/**
 * Pick the single best name match, or null when there isn't a clear winner.
 *
 * Pure and exported so the ambiguity rule can be tested directly, without a
 * database or a receipt.
 */
export function pickBestNameMatch(
  name: string,
  candidates: NameCandidate[],
): { id: string; confidence: number } | null {
  let best: { id: string; score: number } | null = null;
  let runnerUp = 0;

  for (const candidate of candidates) {
    const score = similarity(name, candidate.name);
    if (!best || score > best.score) {
      runnerUp = best ? best.score : runnerUp;
      best = { id: candidate.id, score };
    } else if (score > runnerUp) {
      runnerUp = score;
    }
  }

  if (!best) return null;
  if (best.score < NAME_MATCH_FLOOR) return null;
  if (best.score - runnerUp < AMBIGUITY_MARGIN) return null;

  return { id: best.id, confidence: Number(best.score.toFixed(2)) };
}

// ─────────────────────────── receipt lines ───────────────────────────
//
// Matching a receipt line has to be stricter than finding a similar name. The
// library is full of parts that differ in one number or one word, and it doesn't
// hold everything a store sells: goBILDA's M4 screws aren't in it, so "most
// similar" filed them as M3 screws. What a name *says* is compared instead.

/** Each store's own name, which it prints or leaves out as it likes. */
const OWN_NAME: Partial<Record<Vendor, string[]>> = {
  GOBILDA: ['gobilda', 'servocity'],
  REV: ['rev'],
  AXON: ['axon'],
  FERRA: ['ferra'],
  MELONBOTICS: ['melonbotics'],
  OFFSET: ['offset'],
  MATA: ['mata'],
  UXCELL: ['uxcell'],
};

/** Words that say which one of a product was bought, rather than which product. */
const OPTION_WORDS = new Set(
  (
    'mm cm m in ft x v a w awg size length color colour style option type title default tooth t ' +
    'black white red blue green yellow orange gray grey silver gold purple pink clear small medium large'
  ).split(' '),
);
/** Words that add nothing: "Axon MAX Servo MK2" is the Axon MAX MK2. */
const EMPTY_WORDS = new Set(['servo', 'robotics', 'ftc', 'frc', 'new', 'by', 'with', 'for', 'and', 'of', 'the']);

interface Statement {
  /** In order: "Threaded REV to Thru-Hole" is not "Thru-Hole REV to Threaded". */
  words: string[];
  /** In order too: "4mm Bore, 8mm OD" is not "8mm Bore, 4mm OD". */
  numbers: string[];
  /** Numbers that are part of a designation ("V3", "MK2"), not a size. */
  versions: string[];
  /** goBILDA's "5203 Series", which other listings of the part leave out. */
  series: string | null;
  packs: string;
}

function readStatement(name: string, vendor: Vendor): Statement {
  let text = name
    .toLowerCase()
    .replace(/[®™℠⌀]/g, '')
    .replace(/[×✕]/g, 'x')
    .replace(/["“”″]/g, ' in ')
    .replace(/([a-z])\+/g, '$1 plus ')
    .replace(/\bw\//g, ' with ');
  const packs = String(findPackSizes(text));
  for (const pattern of PACK_PATTERNS) text = text.replace(pattern, ' ');
  const series = text.match(/\b(\d{4})\s+series\b/)?.[1] ?? null;
  text = text.replace(/\b\d{4}\s+series\b/, ' ');

  const ignored = OWN_NAME[vendor] ?? [];
  const words: string[] = [];
  const numbers: string[] = [];
  for (const [atom] of text.matchAll(/[a-z]+|\d+\/\d+|\d*\.?\d+/g)) {
    // "8.0" and "8" are the same size.
    if (/\d/.test(atom)) numbers.push(atom.includes('/') ? atom : String(Number(atom)));
    else if (!EMPTY_WORDS.has(atom) && !ignored.includes(atom)) {
      words.push(atom.length > 3 ? atom.replace(/s$/, '') : atom);
    }
  }
  const versions = (text.match(/(?<![a-z\d])(?!x)[a-z]+\d+(?:\.\d+)?/g) ?? []) as string[];
  return { words, numbers, versions, series, packs };
}

/** What `line` has beyond `part`, or null if `part` has anything `line` doesn't. */
function beyond(line: string[], part: string[]): string[] | null {
  let at = 0;
  const extra = line.filter((item) => item !== part[at] || !++at);
  return at === part.length ? extra : null;
}

/**
 * How well a library part fits a receipt line, 0-1. Zero when the part's name
 * says anything the receipt doesn't, since that is exactly the doubt a person
 * should settle ("M3 screw" could be any of four lengths), or when the receipt
 * says anything more than which size or colour was picked.
 */
function fit(line: Statement, part: Statement, exactOnly: boolean): number {
  if (line.series && part.series && line.series !== part.series) return 0;
  if (part.packs && part.packs !== line.packs) return 0;
  if (line.versions.some((v) => !part.versions.includes(v))) return 0;

  const words = beyond(line.words, part.words);
  const numbers = beyond(line.numbers, part.numbers);
  if (!words || !numbers || words.some((w) => !OPTION_WORDS.has(w))) return 0;

  const extra = words.length + numbers.length + (line.packs === part.packs ? 0 : 1);
  if (extra === 0) return 1;
  const shared = part.words.length + part.numbers.length;
  return exactOnly ? 0 : Math.min(0.95, shared / (shared + extra / 2));
}

const PACK_SUFFIX = /-pk\d+$|-\d+pk$/;

export interface PartCandidate extends NameCandidate {
  sku: string | null;
}

/**
 * Finds the library part a receipt line is, or null when that isn't certain.
 *
 *  - The same SKU settles it (confidence 1).
 *  - A SKU that only the receipt or only the library writes with its pack size
 *    ("REV-41-1907" and "REV-41-1907-PK25") is the same product.
 *  - Otherwise the names have to agree, and a part known to have some other SKU is
 *    out of the running however alike its name is.
 *
 * Confidence 1 is only ever given for the same SKU or the same name, because the
 * size catalogs then trust the part's name over the receipt's.
 */
export function createPartMatcher(candidates: PartCandidate[], vendor: Vendor) {
  const parts = candidates.map((c) => ({
    id: c.id,
    sku: c.sku?.toLowerCase() ?? null,
    // The scraped pages that group several sizes have a made-up "parent-" SKU.
    ownSku: c.sku !== null && !c.sku.startsWith('parent'),
    statement: readStatement(c.name, vendor),
  }));

  return (item: { name: string; sku?: string }): { id: string; confidence: number } | null => {
    const sku = item.sku?.trim().toLowerCase();
    if (sku) {
      const exact = parts.find((p) => p.sku === sku);
      if (exact) return { id: exact.id, confidence: 1 };

      const bare = (s: string) => s.replace(/^parent-/, '').replace(PACK_SUFFIX, '');
      const same = parts.filter(
        (p) => p.sku && bare(p.sku) === bare(sku) && !(PACK_SUFFIX.test(p.sku) && PACK_SUFFIX.test(sku)),
      );
      if (same.length === 1) return { id: same[0].id, confidence: 0.95 };
    }

    const line = readStatement(item.name, vendor);
    let best = { id: '', score: 0 };
    let runnerUp = 0;
    for (const part of parts) {
      if (sku && part.ownSku) continue;
      // Any store's parts could be on an "Other" receipt, so only the very same
      // name will do there.
      const score = fit(line, part.statement, vendor === 'OTHER');
      if (score > best.score) {
        runnerUp = best.score;
        best = { id: part.id, score };
      } else if (score > runnerUp) runnerUp = score;
    }
    if (best.score < NAME_MATCH_FLOOR || best.score - runnerUp < AMBIGUITY_MARGIN) return null;
    return { id: best.id, confidence: Number(best.score.toFixed(2)) };
  };
}
