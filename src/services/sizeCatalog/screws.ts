/**
 * Reading a screw's size out of a product name.
 *
 * Covers goBILDA's "Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 6mm
 * Length)", and marketplace titles such as "M3x10mm 304 Stainless Steel Hex
 * Socket Head Cap Screws" or "#6-32 x 1/2" Button Head". A name that gives more
 * than one possible size reads as not giving one, so that a person is asked.
 */

/** Head types in display order. An unrecognised head is listed after these. */
export const SCREW_HEADS = [
  { headType: 'SOCKET', label: 'Socket Head' },
  { headType: 'BUTTON', label: 'Button Head' },
  { headType: 'FLAT', label: 'Flat Head (Countersunk)' },
  { headType: 'PAN', label: 'Pan Head' },
  { headType: 'HEX', label: 'Hex Head' },
  { headType: 'SET', label: 'Set Screw (Grub)' },
  { headType: 'THREAD_FORMING', label: 'Thread-Forming' },
] as const;

export type ScrewHead = (typeof SCREW_HEADS)[number]['headType'];

export interface ScrewSpec {
  /** "M4", "M2.6", "6-32" or "1/4-20". Null when unstated or ambiguous. */
  thread: string | null;
  threadPitchMm: number | null;
  headType: ScrewHead | null;
  /** Inch lengths are converted. */
  lengthMm: number | null;
  material: string | null;
  finish: string | null;
}

/** Metric diameters and their thread pitches, the standard (coarse) one first. */
const METRIC_PITCHES: Record<string, number[]> = {
  '1': [0.25],
  '1.2': [0.25],
  '1.4': [0.3],
  '1.6': [0.35],
  '1.7': [0.35],
  '2': [0.4],
  '2.3': [0.4],
  '2.5': [0.45],
  '2.6': [0.45],
  '3': [0.5, 0.35],
  '3.5': [0.6],
  '4': [0.7, 0.5],
  '5': [0.8, 0.5],
  '6': [1, 0.75],
  '8': [1.25, 1, 0.75],
  '10': [1.5, 1.25, 1],
  '12': [1.75, 1.5, 1.25],
  '14': [2, 1.5],
  '16': [2, 1.5],
  '20': [2.5, 2, 1.5],
};

/** Real imperial threads, so "10-50" or a part number isn't taken for one. */
const IMPERIAL_THREADS = new Set(
  (
    '0-80 1-64 1-72 2-56 2-64 3-48 3-56 4-40 4-48 5-40 5-44 6-32 6-40 8-32 8-36 10-24 10-32 ' +
    '12-24 12-28 1/4-20 1/4-28 5/16-18 5/16-24 3/8-16 3/8-24 7/16-14 7/16-20 1/2-13 1/2-20'
  ).split(' '),
);

/** The pitch a metric screw has unless its listing says otherwise. */
export function standardPitchMm(thread: string): number | null {
  return (thread.startsWith('M') && METRIC_PITCHES[thread.slice(1)]?.[0]) || null;
}

/** Order threads metric first, then imperial, each thinnest first. */
export function compareThreads(a: string, b: string): number {
  const key = (thread: string) => {
    if (thread.startsWith('M')) return [0, Number(thread.slice(1)), 0];
    const [size, perInch = '0'] = thread.replace('#', '').split('-');
    const [top, bottom] = size.split('/').map(Number);
    // Numbered sizes step up 0.013" at a time from 0.060".
    return [1, bottom ? top / bottom : 0.06 + 0.013 * top, Number(perInch)];
  };
  const [ka, kb] = [key(a), key(b)];
  return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
}

// Things that hold, take or come with a screw. "Set-Screw Hub" is a hub.
const NOT_A_SCREW = new RegExp(
  [
    String.raw`\b(?:lead|ball|power|acme|trapezoidal)[\s-]?screws?\b`,
    String.raw`\b(?:collars?|hubs?|pulleys?|sprockets?|gears?|pinions?|couplers?|couplings?|bearings?)\b`,
    String.raw`\b(?:stand-?offs?|spacers?|threaded\s+rods?|linkages?|inserts?|mounts?|brackets?|clamps?|knobs?)\b`,
    String.raw`\bwashers?\b(?![\s-]*head)`,
    String.raw`\b(?:wrench(?:es)?|(?:allen|hex)\s+keys?|tools?|gauges?|taps?(?!\s*bolts?))\b`,
    String.raw`\bscrew[\s-]?drivers?\b`,
    String.raw`\b(?:screw|bolt)s?[\s-](?:on|in|down|eyes?|hooks?|plates?|caps?|covers?|terminals?|holes?|jacks?|guns?|bits?|extractors?|anchors?|posts?|cutters?|patterns?|circles?|organizers?)\b`,
    String.raw`\b(?:eye|u|j|anchor)[\s-]?bolts?\b`,
    String.raw`\bterminal\s+blocks?\b`,
  ].join('|'),
  'i',
);
/** Sold with nuts, or in many sizes: neither is a count of one kind of screw. */
const MIXED = /\b(?:\w*nuts?|kits?|bundles?|variety)\b/i;
const ASSORTED = /\bassort(?:ed|ments?)\b/i;

const HEAD_WORDS = /\b(?:socket|button|pan|flat|countersunk)[\s-]?head\b|\b[SBF]HCS\b/i;

function readHead(text: string): ScrewHead | null {
  // These don't interchange with an ordinary screw whatever their head looks
  // like, so they are settled before looking at it.
  if (/\bshoulder\b|\bthumb|\bwing\b/i.test(text)) return null;
  if (/\bthread[\s-]?(?:forming|cutting|rolling)\b|\bself[\s-]?(?:tapping|threading|drilling)\b/i.test(text)) {
    return 'THREAD_FORMING';
  }
  if (/\b(?:set|grub)[\s-]?screws?\b/i.test(text)) return 'SET';

  // "Button Head Socket Cap Screw" is a button head: there, "socket" is the drive.
  const shapes: ScrewHead[] = [];
  if (/\bbutton[\s-]?(?:head|socket)\b|\bBHCS\b/i.test(text)) shapes.push('BUTTON');
  if (/\bflat[\s-]?(?:head|socket)\b|\bcounter[\s-]?sunk\b|\bCSK\b|\bFHCS\b/i.test(text)) shapes.push('FLAT');
  if (/\bpan[\s-]?(?:washer[\s-]?)?head\b/i.test(text)) shapes.push('PAN');
  if (shapes.length > 0) return shapes.length === 1 ? shapes[0] : null;

  if (/\bsocket[\s-]?(?:head|cap|screws?|bolts?)\b|\ballen[\s-]?(?:head|bolts?|screws?)\b|\bSHCS\b/i.test(text)) {
    return 'SOCKET';
  }
  if (/\b(?:socket|allen|internal)\b/i.test(text)) return null;
  return /\bhex(?:agon(?:al)?)?[\s-]?(?:flange[\s-]?)?(?:head|cap|bolts?)\b/i.test(text) ? 'HEX' : null;
}

function readMaterial(text: string): string | null {
  if (/\bstainless\b|\bSUS?\s?(?:304|316)\b/i.test(text)) {
    const grade = text.match(/\b(18-8)\b|(304|316)(?=L?\b)/i)?.[0];
    return grade ? `${grade} Stainless Steel` : 'Stainless Steel';
  }
  const materials: Array<[RegExp, string]> = [
    [/\balloy\s+steel\b/i, 'Alloy Steel'],
    [/\bcarbon\s+steel\b/i, 'Carbon Steel'],
    [/\bsteel\b/i, 'Steel'],
    [/\bnylon\b(?![\s-]*(?:patch|tip|lock))/i, 'Nylon'],
    [/\bbrass\b/i, 'Brass'],
    [/\btitanium\b/i, 'Titanium'],
    [/\balumini?um\b/i, 'Aluminum'],
  ];
  return materials.find(([re]) => re.test(text))?.[1] ?? null;
}

function readFinish(text: string): string | null {
  const finishes: Array<[RegExp, string]> = [
    [/\bblack[\s-]?oxid(?:e|ed|ized)\b/i, 'Black Oxide'],
    [/\bzinc\b|\bgalvani[sz]ed\b/i, 'Zinc-Plated'],
    [/\bnickel\b/i, 'Nickel-Plated'],
    [/\bblack\b/i, 'Black'],
  ];
  return finishes.find(([re]) => re.test(text))?.[1] ?? null;
}

const PACK_WORD = String.raw`\s*-?\s*(?:packs?|pk|pcs?|pieces?|count|ct|sets?)\b`;
const INCH_NUMBER = String.raw`(?:\d+[\s-])?\d+\/\d+|\d*\.\d+|\d+`;
const INCH_UNIT = String.raw`(?:"|-?\s?inch(?:es)?\b|\s?in\b)`;

/** `12`, `.5`, `1/2` or `1-1/2`, in millimetres. */
function inchesToMm(value: string): number {
  const [, whole, top, bottom] = value.match(/^(?:(\d+)[\s-])?(\d+)\/(\d+)$/) ?? [];
  const inches = top ? Number(whole ?? 0) + Number(top) / Number(bottom) : Number(value);
  return Math.round(inches * 2540) / 100;
}

/** Tidy the many ways of typing the same size, and drop figures that aren't one. */
function normalizeSizes(text: string): string {
  return text
    .replace(/[×✕*]/g, 'x')
    .replace(/[“”″]|''/g, '"')
    .replace(/(\d|mm|")\s*x\s*(?=[\d.])/gi, '$1 x ')
    .replace(/"\s*\//g, '", ')
    // Material and strength grades, and standards ("A2-70", "12.9", "DIN 912").
    .replace(/\bA[24]-[78]0\b|\b18-8\b|\b(?:4\.8|8\.8|10\.9|12\.9)\b(?!\s*mm)|\bgrade\s*[\d.]+/gi, ' ')
    .replace(/\b(?:DIN|ISO|ANSI|ASME|JIS|GB)[\s\/-]*[A-Z]?\d+(?:[.-]\d+)*/gi, ' ')
    // Millimetres of something other than the screw's length.
    .replace(
      /\b[\d.]+\s*mm\s*(?:(?:thread|threaded|shank|shoulder|head)\s*(?:length|dia(?:meter)?|height|width)\b|(?:head|hex|allen)\s*size\b|(?:hex|allen)(?=\s*(?:[,)]|$))|width\b|wide\b|dia(?:meter)?\b|OD\b)/gi,
      ' ',
    )
    .replace(/\b(?:head|shank|shoulder|thread)\s*(?:length|dia(?:meter)?|height|width)\s*:?\s*[\d.]+\s*mm\b/gi, ' ');
}

/** Pull the thread out of the text, leaving `|` where it was. */
function takeThread(text: string) {
  const threads = new Set<string>();
  const pitches = new Set<number>();
  let unclear = false;

  let rest = text.replace(
    /\bM(\d{1,2}(?:\.\d)?)(?![\d.])(?:\s*[x,-]?\s*(\d?\.\d+|\d)(?![\d.\/])(?:\s*mm\b)?(?!\s*"|\s*in\b|\s*inch))?/gi,
    (match: string, size: string, after: string | undefined) => {
      const known = METRIC_PITCHES[String(Number(size))];
      if (!known) return match;
      threads.add(`M${Number(size)}`);
      if (after === undefined) return '|';
      if (known.includes(Number(after))) {
        pitches.add(Number(after));
        return '|';
      }
      // Not a pitch, so it is probably the length: leave it to be read as one.
      return `|${match.slice(size.length + 1)}`;
    },
  );
  rest = rest.replace(
    /(?<![\w.\/-])#?(\d{1,2}(?:\/\d{1,2})?)"?\s?-\s?(\d{2})(?!\d|\s*mm\b|\.\d)/gi,
    (match: string, size: string, perInch: string) => {
      const thread = `${size}-${perInch}`;
      if (!IMPERIAL_THREADS.has(thread)) return match;
      threads.add(thread);
      return '|';
    },
  );
  // Thread-forming screws are sold by plain diameter: "2.6mm Thread-Forming Screw".
  if (threads.size === 0) {
    rest = rest.replace(
      /\b(\d(?:\.\d)?)\s*mm\s*(?=thread[\s-]?forming\b)/gi,
      (match: string, size: string) => {
        if (!METRIC_PITCHES[String(Number(size))]) return match;
        threads.add(`M${Number(size)}`);
        return '|';
      },
    );
  }
  // "M3/4/5" lists three threads but only spells out the first.
  if (/\|\s*\/\s*\d/.test(rest)) unclear = true;

  rest = rest.replace(
    /\b(\d?\.\d+|\d)\s*mm\s*(?:thread\s*)?pitch\b|\bpitch\s*:?\s*(\d?\.\d+|\d)\s*mm\b/gi,
    (_match, before: string | undefined, after: string | undefined) => {
      pitches.add(Number(before ?? after));
      return ' ';
    },
  );

  const thread = threads.size === 1 && !unclear ? [...threads][0] : null;
  return {
    thread,
    threadPitchMm: thread?.startsWith('M') && pitches.size === 1 ? [...pitches][0] : null,
    stated: threads.size > 0,
    rest,
  };
}

/** Every length the text could mean. Anything but exactly one is no answer. */
function findLengths(rest: string, imperial: boolean): Set<number> {
  const numbers = (run: string, pattern: string) =>
    [...run.matchAll(new RegExp(pattern, 'g'))].map(([n]) => n);

  // Lists and ranges only put the unit on the last figure: "6/8/10mm", "6-20mm".
  const mm = new Set<number>();
  for (const [run] of rest.matchAll(
    /(?<![\w.])\d*\.?\d+(?:(?:\s*mm)?\s*(?:[\/,~&-]|to|and|or)\s*\d*\.?\d+)*\s*mm\b/gi,
  )) {
    for (const n of numbers(run, String.raw`\d*\.?\d+`)) mm.add(Number(n));
  }
  const inch = new Set<number>();
  const inchRun = `(?<![\\w.\\/])(?:${INCH_NUMBER})(?:\\s*(?:[,~&-]|to|and|or)\\s*(?:${INCH_NUMBER}))*${INCH_UNIT}`;
  for (const [run] of rest.matchAll(new RegExp(inchRun, 'gi'))) {
    for (const n of numbers(run, INCH_NUMBER)) inch.add(inchesToMm(n));
  }

  // "M3x10" and "6-32 x 1/2" leave the unit out, which the thread supplies.
  const bare = rest.match(
    imperial
      ? new RegExp(`\\|\\s*x\\s*(${INCH_NUMBER})(?![\\d.\\/]|\\s*mm\\b|${PACK_WORD})`, 'i')
      : new RegExp(
          `\\|\\s*x\\s*(\\d*\\.?\\d+(?:\\s*[\\/,~-]\\s*\\d*\\.?\\d+)*)(?![\\d.\\/]|${INCH_UNIT}|${PACK_WORD})`,
          'i',
        ),
  )?.[1];
  if (bare && imperial) inch.add(inchesToMm(bare));
  if (bare && !imperial) for (const n of numbers(bare, String.raw`\d*\.?\d+`)) mm.add(Number(n));

  // Listings often give both units; the one the thread is measured in is exact.
  const [first, second] = imperial ? [inch, mm] : [mm, inch];
  return first.size > 0 ? first : second;
}

/** A screw's size, or null if the name isn't a screw of one kind. */
export function parseScrewSpec(name: string): ScrewSpec | null {
  // What it fits comes after "for", and what is thrown in comes after "with".
  const own = name.split(/\bfor\b/i)[0];
  const subject = own.split(/\bwith\b/i)[0];
  if (NOT_A_SCREW.test(subject) || MIXED.test(own) || ASSORTED.test(name)) return null;

  const { thread, threadPitchMm, stated, rest } = takeThread(normalizeSizes(subject));
  // "Bolt" and "flat head" turn up in plenty of other names, so those need a
  // thread size beside them.
  const isScrew =
    /\b(?:set|grub)?screws?\b/i.test(subject) ||
    (stated && (/\bbolts?\b/i.test(subject) || HEAD_WORDS.test(subject)));
  if (!isScrew) return null;

  const lengths = findLengths(rest, thread !== null && !thread.startsWith('M'));
  // With no thread given, a lone "8mm" could as well be the diameter.
  const readable = stated || /\b(?:length|long)\b/i.test(rest);
  const [length] = lengths;
  return {
    thread,
    threadPitchMm,
    headType: readHead(subject),
    // Under 1.6mm is a pitch the table doesn't know, and over a metre a misread.
    lengthMm: readable && lengths.size === 1 && length >= 1.6 && length <= 1000 ? length : null,
    material: readMaterial(subject),
    finish: readFinish(subject),
  };
}
