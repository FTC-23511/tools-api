/**
 * Reading a timing belt's size out of a product name.
 *
 * Covers the ways the usual suppliers write it: goBILDA's "2mm Pitch GT2 Timing
 * Belt (6mm Width, 184mm Pitch Length, 92 Tooth)", marketplace titles such as
 * "HTD 5M Timing Belt 450mm Closed Loop 15mm Width", and the industry part code
 * "225-3M-15" (length, pitch, width).
 */

/** The pitches the catalog is divided into, in display order. */
export const BELT_PITCHES = [
  { pitchMm: 2, label: 'GT2 (2mm)' },
  { pitchMm: 3, label: 'HTD3 (3mm)' },
  { pitchMm: 5, label: 'HTD5 (5mm)' },
] as const;

export interface BeltSpec {
  /** Null when it is a timing belt but the name doesn't say which pitch. */
  pitchMm: 2 | 3 | 5 | null;
  /** Tooth shape. 3mm belts come in both, and the two don't mesh perfectly. */
  profile: 'GT2' | 'HTD' | null;
  lengthMm: number | null;
  widthMm: number | null;
  teeth: number | null;
  /** Sold as a cut length rather than a closed loop. */
  openEnded: boolean;
}

const NOT_A_BELT =
  /\b(?:pulleys?|idlers?|clamps?|kits?|bundle|starter|tensioners?|sprockets?|barb|connectors?|tool|round\s+belts?|sanding|conveyor|serpentine|seat\s*belt|tool\s*belt)\b/i;
/** Real timing belts, but of a pitch that isn't one of the three tracked. */
const OTHER_PROFILE = /\b(?:MXL|XXL|XL|XH|T2\.5|T5|T10|AT5|AT10|S[2358]M|HTD[\s-]*(?:8|14)M?|(?:8|14)M)\b/;
const CODE = /\b(?:HTD\s*-?\s*)?(\d{2,5})\s*-\s*([235])(?:MGT|MR|GT|M)(?:\s*-\s*(\d{1,3}))?\b/i;

const number = (value: string | undefined) => (value === undefined ? null : Number(value));

function readPitch(text: string): 2 | 3 | 5 | null {
  const found = new Set<number>();
  const patterns = [
    /\b([235])(?:\.0)?\s*mm\s*(?:HTD\s*|GT2?\s*)?pitch\b/gi,
    /\bpitch\s*:?\s*([235])(?:\.0)?\s*mm\b/gi,
    /\bHTD[\s-]*([35])\s*(?:mm?)?\b/gi,
    /\b([35])\s*mm\s*HTD\b/gi,
    /\b([235])\s*M(?:GT|R)?\b(?!\s*(?:long|length|cut|roll|meters?))/g,
    /\b([235])GT\b/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.add(Number(match[1]));
  }
  // "GT2" names the profile, and means 2mm unless another pitch is spelled out.
  if (found.size === 0 && /\bGT-?2\b/i.test(text)) return 2;
  return found.size === 1 ? ([...found][0] as 2 | 3 | 5) : null;
}

function readWidth(text: string): number | null {
  // In "Length 450mm Width 15mm" the 450 sits right before "Width", so a figure
  // too big to be a belt width is passed over rather than believed.
  const candidates = [
    text.match(/\b(\d{1,3}(?:\.\d+)?)\s*mm\s*(?:belt\s*)?(?:wide|width)\b/i)?.[1],
    text.match(/\bwidth\s*:?\s*(\d{1,3}(?:\.\d+)?)\s*mm\b/i)?.[1],
    // "GT2-6-440MM" and "84mm-GT2-6": the pitch is always followed by the width.
    text.match(/\b(?:GT-?2|2GT)-(\d{1,2})(?![\d.])(?!\s*mm)/i)?.[1],
  ];
  return candidates.map(number).find((n) => n !== null && n <= 60) ?? null;
}

function readLength(text: string, pitchMm: number | null, widthMm: number | null) {
  // Open-ended stock is quoted in metres.
  // A capital M after 2, 3 or 5 is a pitch ("5M"), so it only counts as metres
  // on other numbers.
  const metres =
    text.match(/\b(\d{1,3}(?:\.\d+)?)\s*(?:[Mm]eters?|[Mm]etres?|m)\b/) ??
    text.match(/\b(1\d|20)\s*M\b/);
  const openEnded =
    /\b(?:cut[\s-]?length|open[\s-]?(?:end(?:ed)?|loop)|roll)\b/i.test(text) ||
    (metres !== null && /meter|metre|\blong\b|\blength\b/i.test(text) && !/\d\s*mm\s*(?:pitch\s*)?length/i.test(text));
  if (openEnded && metres) return { lengthMm: Number(metres[1]) * 1000, openEnded };

  const plausible = (m: RegExpMatchArray | null) => (m && Number(m[1]) > 30 ? m : null);
  const labelled =
    plausible(text.match(
      /\b(\d{2,5}(?:\.\d+)?)\s*mm\s*(?:(?:pitch|inner|outer|closed|loop)\s*)*(?:length|long|circumference|perimeter|girth)\b/i,
    )) ??
    plausible(text.match(/\b(?:length|circumference|perimeter|girth)\s*:?\s*(\d{2,5}(?:\.\d+)?)\s*mm\b/i)) ??
    plausible(text.match(/\b(\d{2,5}(?:\.\d+)?)\s*mm\s*(?:closed|loop)\b/i));
  if (labelled) return { lengthMm: Number(labelled[1]), openEnded };

  // Otherwise the one millimetre figure that isn't the pitch or the width.
  // Two candidates means it can't be told from the name, so say so. Widths go
  // up to 30mm in practice, so anything smaller is not taken for a length.
  const rest = new Set(
    [...text.matchAll(/\b(\d{1,5}(?:\.\d+)?)\s*mm\b/gi)]
      .map((m) => Number(m[1]))
      .filter((n) => n !== pitchMm && n !== widthMm && n > 30),
  );
  return { lengthMm: rest.size === 1 ? [...rest][0] : null, openEnded };
}

/** A belt's size, or null if the name isn't a timing belt the catalog tracks. */
export function parseBeltSpec(name: string): BeltSpec | null {
  // "... Belt for 3D Printer Pulley" is a belt; judge only what it is, not what
  // it fits.
  const subject = name
    .split(/\bfor\b/i)[0]
    // uxcell's "Closed Loop Pulley Timing Belt" is a belt. "Timing Belt Pulley" isn't.
    .replace(/\bpulleys?\s+(?=(?:(?:timing|synchronous|drive|rubber)\s+)*belts?\b)/gi, '');
  if (NOT_A_BELT.test(subject) || OTHER_PROFILE.test(subject)) return null;

  const code = name.match(CODE);
  const saysBelt = /\bbelts?\b/i.test(subject.replace(/v-?\s?belt\s?guys/gi, ''));
  if (!saysBelt && !(code && /\bHTD\b|\bGT\b|\btiming\b/i.test(subject))) return null;

  const pitchMm = code ? (Number(code[2]) as 2 | 3 | 5) : readPitch(name);
  const mentionsProfile = /\b(?:GT-?2|[235]M?GT|HTD\d?)/i.test(name);
  // A plain "belt" with no timing vocabulary is more likely a V-belt or a strap.
  if (!saysBelt || (pitchMm === null && !mentionsProfile && !/\b(?:timing|synchronous)\b/i.test(name))) {
    if (!code) return null;
  }

  const widthMm = readWidth(name) ?? number(code?.[3]);
  const teeth = number(
    name.match(/\b(\d{2,4})\s*-?\s*(?:tooth|teeth|T)\b/i)?.[1] ??
      name.match(/\bteeth\s*:?\s*(\d{2,4})\b/i)?.[1],
  );
  let { lengthMm, openEnded } = code
    ? { lengthMm: Number(code[1]) as number | null, openEnded: false }
    : readLength(name, pitchMm, widthMm);
  // Pitch length is exactly teeth x pitch, so either one gives the other.
  if (lengthMm === null && teeth !== null && pitchMm !== null) lengthMm = teeth * pitchMm;

  const profile = /\bHTD\d?/i.test(name)
    ? 'HTD'
    : /\bGT-?2\b|\b[235]M?GT\b/i.test(name)
      ? 'GT2'
      : null;

  return { pitchMm, profile, lengthMm, widthMm, teeth, openEnded };
}
