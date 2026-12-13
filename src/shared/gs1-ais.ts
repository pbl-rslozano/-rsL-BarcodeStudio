/**
 * GS1 Application Identifier (AI) table and parser.
 * Curated, widely used subset of the GS1 General Specifications. Lengths follow
 * GS1 General Specifications release 24.0. Unknown AIs are reported as errors
 * (never silently passed through), per the "never reinterpret user data" rule.
 */
import { gs1Mod10CheckDigit } from './check-digits';

export interface AiSpec {
  ai: string;
  title: string;
  /** Exact fixed length, or max length for variable-length fields. */
  length: number;
  fixed: boolean;
  format: 'numeric' | 'alphanumeric' | 'date' | 'decimal';
  /** For 'decimal' AIs (31nn..36nn): total digits incl. decimal-indicator last digit. */
  decimalDigits?: number;
}

const fixed = (ai: string, title: string, length: number, format: AiSpec['format'] = 'numeric'): AiSpec =>
  ({ ai, title, length, fixed: true, format });

const variable = (ai: string, title: string, maxLength: number, format: AiSpec['format'] = 'alphanumeric'): AiSpec =>
  ({ ai, title, length: maxLength, fixed: false, format });

/** Measure AIs 31nn, 32nn, 33nn, 34nn, 35nn, 36nn: 6 fixed digits, last = decimal point position. */
function measure(prefix: string, title: string): AiSpec {
  return { ai: prefix, title, length: 6, fixed: true, format: 'decimal', decimalDigits: 6 };
}

export const AI_TABLE: Record<string, AiSpec> = {
  '00': fixed('00', 'Serial Shipping Container Code (SSCC)', 18),
  '01': fixed('01', 'Global Trade Item Number (GTIN)', 14),
  '02': fixed('02', 'GTIN of contained trade items', 14),
  '10': variable('10', 'Batch or lot number', 20),
  '11': fixed('11', 'Production date (YYMMDD)', 6, 'date'),
  '12': fixed('12', 'Due date (YYMMDD)', 6, 'date'),
  '13': fixed('13', 'Packaging date (YYMMDD)', 6, 'date'),
  '15': fixed('15', 'Best before date (YYMMDD)', 6, 'date'),
  '16': fixed('16', 'Sell by date (YYMMDD)', 6, 'date'),
  '17': fixed('17', 'Expiration date (YYMMDD)', 6, 'date'),
  '20': fixed('20', 'Internal product variant', 2),
  '21': variable('21', 'Serial number', 20),
  '22': variable('22', 'Consumer product variant', 29),
  '235': variable('235', 'TPX – Global Trade Item Number extension', 28),
  '240': variable('240', 'Additional product identification', 30),
  '241': variable('241', 'Customer part number', 30),
  '242': variable('242', 'Made-to-order variation number', 6, 'numeric'),
  '243': variable('243', 'Packaging component number', 20),
  '251': variable('251', 'Reference to source entity', 30),
  '253': variable('253', 'Global Document Type Identifier (GDTI)', 30), // 13 + <=17
  '254': variable('254', 'GLN extension component', 20),
  '255': variable('255', 'Global Coupon Number (GCN)', 25), // 13 + <=12
  '30': variable('30', 'Variable count of items', 8, 'numeric'),
  '3100': measure('3100', 'Net weight, kilograms'),
  '3101': measure('3101', 'Net weight, kilograms'),
  '3102': measure('3102', 'Net weight, kilograms'),
  '3103': measure('3103', 'Net weight, kilograms'),
  '3104': measure('3104', 'Net weight, kilograms'),
  '3105': measure('3105', 'Net weight, kilograms'),
  '3150': measure('3150', 'Net volume, litres'),
  '3151': measure('3151', 'Net volume, litres'),
  '3152': measure('3152', 'Net volume, litres'),
  '3153': measure('3153', 'Net volume, litres'),
  '3160': measure('3160', 'Net volume, cubic metres'),
  '3161': measure('3161', 'Net volume, cubic metres'),
  '3200': measure('3200', 'Net weight, pounds'),
  '3201': measure('3201', 'Net weight, pounds'),
  '3202': measure('3202', 'Net weight, pounds'),
  '3203': measure('3203', 'Net weight, pounds'),
  '3300': measure('3300', 'Logistic dimensions, width, metres'),
  '3301': measure('3301', 'Logistic dimensions, width, metres'),
  '3302': measure('3302', 'Logistic dimensions, width, metres'),
  '3303': measure('3303', 'Logistic dimensions, width, metres'),
  '3350': measure('3350', 'Logistic square feet'),
  '3400': measure('3400', 'Logistic dimensions, height / thickness, metres'),
  '3401': measure('3401', 'Logistic dimensions, height / thickness, metres'),
  '3402': measure('3402', 'Logistic dimensions, height / thickness, metres'),
  '3403': measure('3403', 'Logistic dimensions, height / thickness, metres'),
  '3500': measure('3500', 'Logistic dimensions, area, square inches'),
  '3600': measure('3600', 'Logistic dimensions, volume, quarts'),
  '37': variable('37', 'Count of trade items', 8, 'numeric'),
  '3900': variable('3900', 'Applicable amount payable', 15, 'numeric'),
  '3901': variable('3901', 'Applicable amount payable', 15, 'numeric'),
  '3902': variable('3902', 'Applicable amount payable', 15, 'numeric'),
  '3920': variable('3920', 'Applicable amount payable, single monetary area', 15, 'numeric'),
  '400': variable('400', 'Customer\'s purchase order number', 30),
  '401': variable('401', 'Global Identification Number for Consignment (GINC)', 30),
  '402': fixed('402', 'Global Shipment Identification Number (GSIN)', 17),
  '403': variable('403', 'Routing code', 30),
  '410': fixed('410', 'Ship to – Global Location Number', 13),
  '411': fixed('411', 'Bill to – Global Location Number', 13),
  '412': fixed('412', 'Purchased from – Global Location Number', 13),
  '413': fixed('413', 'Ship for – Global Location Number', 13),
  '414': fixed('414', 'Physical location – Global Location Number', 13),
  '415': fixed('415', 'Global Location Number of the invoicing party', 13),
  '417': fixed('417', 'Party – Global Location Number', 13),
  '420': variable('420', 'Ship to – postal code within a single postal authority', 20),
  '421': variable('421', 'Ship to – postal code with ISO country code', 12), // 3 + <=9
  '422': fixed('422', 'Country or region of origin', 3),
  '423': variable('423', 'Country or region of initial processing', 15), // 3..15
  '424': fixed('424', 'Country or region where processed', 3),
  '425': fixed('425', 'Country or region of disassembly', 3),
  '426': fixed('426', 'Country or region of full process', 3),
  '427': variable('427', 'Country of origin – subdivision', 3),
  '8003': variable('8003', 'Global Returnable Asset Identifier (GRAI)', 30), // 14 + <=16
  '8004': variable('8004', 'Global Individual Asset Identifier (GIAI)', 30),
  '8005': fixed('8005', 'Price per unit of measure', 6),
  '8008': variable('8008', 'Date and time of production', 20), // 8 + <=12
  '8017': fixed('8017', 'Global Service Relationship Number (GSRN – provider)', 18),
  '8018': fixed('8018', 'Global Service Relationship Number (GSRN – recipient)', 18),
  '8019': variable('8019', 'Chip Identification Number', 10),
  '8020': variable('8020', 'Payment slip reference number', 25),
  '90': variable('90', 'Mutually agreed between trading partners', 30),
  '91': variable('91', 'Company internal information', 90),
  '92': variable('92', 'Company internal information', 90),
  '93': variable('93', 'Company internal information', 90),
  '94': variable('94', 'Company internal information', 90),
  '95': variable('95', 'Company internal information', 90),
  '96': variable('96', 'Company internal information', 90),
  '97': variable('97', 'Company internal information', 90),
  '98': variable('98', 'Company internal information', 90),
  '99': variable('99', 'Company internal information', 90),
};

/**
 * Parse raw data (with GS separators, or fully concatenated when a decoder
 * stripped FNC1 characters) into segments using longest-prefix AI matching and
 * fixed-length self-delimitation. Fixed-length AIs resume parsing immediately
 * after their value; GS characters delimit variable-length fields.
 */
function parseRawSegments(
  input: string,
  segments: Array<{ ai: string; value: string }>,
  errors: string[],
): void {
  let rest = input;
  while (rest.length > 0) {
    // A GS may sit right at a boundary (e.g. after a fixed-length element).
    if (rest[0] === GS) {
      rest = rest.slice(1);
      continue;
    }
    const gsIndex = rest.indexOf(GS);
    const chunk = gsIndex >= 0 ? rest.slice(0, gsIndex) : rest;

    // Resolve the AI by longest prefix (4, 3, then 2 digits).
    let ai: string | undefined;
    for (const len of [4, 3, 2]) {
      if (chunk.length >= len && /^\d+$/.test(chunk.slice(0, len)) && lookupAi(chunk.slice(0, len))) {
        ai = chunk.slice(0, len);
        break;
      }
    }
    if (!ai) {
      errors.push(`This part does not start with a valid Application Identifier: "${chunk.replace(GS, '<GS>')}".`);
      return;
    }
    const spec = lookupAi(ai)!;
    if (spec.fixed) {
      // Self-delimiting: exact length, parsing resumes right after the value.
      const value = chunk.slice(ai.length, ai.length + spec.length);
      const remainder = chunk.slice(ai.length + spec.length);
      segments.push({ ai, value });
      rest = remainder + (gsIndex >= 0 ? GS + rest.slice(gsIndex + 1) : '');
      continue;
    }
    // Variable-length: value extends to the next GS or the end.
    const value = chunk.slice(ai.length);
    segments.push({ ai, value });
    rest = gsIndex >= 0 ? rest.slice(gsIndex + 1) : '';
  }
}

export const GS = '\u001d'; // Group separator = FNC1 in the data payload

export interface ParsedGs1 {
  ok: boolean;
  elements: Array<{ ai: string; value: string; title: string; fixed: boolean; needsSeparator: boolean }>;
  raw: string; // canonical raw string with GS separators, FNC1 implied first for DM
  errors: string[];
}

/**
 * AIs whose value carries a GS1 mod-10 check digit, and how many leading
 * characters of the value it covers (the check digit is the last of them).
 * GS1 General Specifications 7.9.1; the same set bwip-js lints.
 */
const CHECK_DIGIT_SPAN: Record<string, number> = {
  '00': 18, '01': 14, '02': 14,
  '253': 13, '255': 13, '402': 17,
  '410': 13, '411': 13, '412': 13, '413': 13, '414': 13, '415': 13, '416': 13, '417': 13,
  '8003': 14, '8017': 18, '8018': 18,
};

/** GS1 AI encodable character set 82 (GS1 General Specifications figure 7.11-1). */
const CSET82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]*$/;

/**
 * Full year for a GS1 YY (General Specifications 7.12): within 49 years
 * ahead or 50 years back of the current year.
 */
export function gs1FullYear(yy: number, now: Date = new Date()): number {
  const cur = now.getFullYear();
  const century = Math.floor(cur / 100) * 100;
  const diff = yy - (cur % 100);
  if (diff >= 51) return century - 100 + yy;
  if (diff <= -50) return century + 100 + yy;
  return century + yy;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Parse human-friendly "(AI)value(AI)value" input into validated GS1 elements.
 * Also accepts raw form with GS (0x1D) separators already embedded.
 */
export function parseGs1Ais(input: string): ParsedGs1 {
  const errors: string[] = [];
  const elements: ParsedGs1['elements'] = [];
  const trimmed = input.trim();

  if (trimmed.length === 0) {
    return { ok: false, elements, raw: '', errors: ['Enter at least one GS1 Application Identifier, for example (01)09506000134352.'] };
  }

  // Decide input mode.
  const parenMode = /^\s*\(/.test(trimmed);
  let segments: Array<{ ai: string; value: string }> = [];

  if (parenMode) {
    // (AI)value repeated. Validate strict structure.
    const re = /\((\d{2,4})\)/g;
    let match: RegExpExecArray | null;
    const positions: Array<{ ai: string; start: number; end: number }> = [];
    while ((match = re.exec(trimmed)) !== null) {
      positions.push({ ai: match[1], start: match.index, end: re.lastIndex });
    }
    if (positions.length === 0) {
      return { ok: false, elements, raw: '', errors: ['No Application Identifiers found. Use the (AI)value format, for example (01)09506000134352.'] };
    }
    // Check for stray text before the first AI.
    if (trimmed.slice(0, positions[0].start).trim().length > 0) {
      errors.push('Remove the text before the first Application Identifier — GS1 data must start with an (AI).');
    }
    for (let i = 0; i < positions.length; i++) {
      const seg = positions[i];
      const end = i + 1 < positions.length ? positions[i + 1].start : trimmed.length;
      const value = trimmed.slice(seg.end, end);
      segments.push({ ai: seg.ai, value });
    }
  } else {
    // Raw mode (GS-separated, or fully concatenated when a decoder stripped
    // FNC1 characters). Fixed-length AIs are self-delimiting per GS1: their
    // value consumes exactly `length` characters and the remainder is parsed
    // as the next element. Variable-length AIs extend to the next GS or end.
    parseRawSegments(trimmed, segments, errors);
  }

  // Validate each element against the table.
  for (const seg of segments) {
    const spec = lookupAi(seg.ai);
    if (!spec) {
      errors.push(`Application Identifier (${seg.ai}) is not in the supported GS1 table. Check the AI number, or use a supported AI.`);
      continue;
    }
    const value = seg.value;
    if (value.includes(GS)) {
      errors.push(`Unexpected separator inside Application Identifier (${seg.ai}).`);
      continue;
    }
    if (/[()]/.test(value)) {
      errors.push(parenMode
        ? `Application Identifier (${seg.ai}) ${spec.title}: "${value}" contains a bracket. Brackets mark Application Identifiers in this input, so a value cannot contain "(" or ")". Check for a mistyped AI, or remove the bracket from the value.`
        : `Application Identifier (${seg.ai}) ${spec.title} contains a bracket. "(" and ")" cannot be encoded by the GS1 encoder used here; remove them from the value.`);
      continue;
    }
    if (spec.format === 'numeric' || spec.format === 'date' || spec.format === 'decimal') {
      if (!/^\d*$/.test(value)) {
        errors.push(`Application Identifier (${seg.ai}) ${spec.title} must contain digits only.`);
        continue;
      }
    }
    if (spec.format === 'date') {
      const dateErr = validateGs1Date(value, seg.ai, spec.title);
      if (dateErr) { errors.push(dateErr); continue; }
    }
    if (spec.format === 'decimal' && value.length !== 6) {
      errors.push(`Application Identifier (${seg.ai}) ${spec.title} must be exactly 6 digits (the last digit sets the decimal position).`);
      continue;
    }
    if (spec.fixed && value.length !== spec.length) {
      errors.push(`Application Identifier (${seg.ai}) ${spec.title} must be exactly ${spec.length} digit${spec.length === 1 ? '' : 's'} — got ${value.length}.`);
      continue;
    }
    if (!spec.fixed && value.length > spec.length) {
      errors.push(`Application Identifier (${seg.ai}) ${spec.title} may be at most ${spec.length} characters — got ${value.length}.`);
      continue;
    }
    if (!spec.fixed && value.length === 0) {
      errors.push(`Application Identifier (${seg.ai}) ${spec.title} is empty.`);
      continue;
    }
    // Alphanumeric charset: printable ASCII only (superset check; per-AI charset
    // restrictions beyond this are documented in docs/LIMITATIONS.md).
    // eslint-disable-next-line no-control-regex
    if (spec.format === 'alphanumeric' && /[\x00-\x1f\x7f]/.test(value)) {
      errors.push(`Application Identifier (${seg.ai}) ${spec.title} contains control characters. Use printable characters only.`);
      continue;
    }
    if (spec.format === 'alphanumeric' && !CSET82.test(value)) {
      const bad = [...new Set([...value].filter((c) => !CSET82.test(c)))].map((c) => (c === ' ' ? 'space' : `"${c}"`)).join(', ');
      errors.push(`Application Identifier (${seg.ai}) ${spec.title} contains ${bad}. GS1 allows only letters A–Z / a–z, digits and ! " % & ' * + , - . / : ; < = > ? _ here.`);
      continue;
    }
    const span = CHECK_DIGIT_SPAN[seg.ai];
    if (span !== undefined && value.length >= span && /^\d+$/.test(value.slice(0, span))) {
      const expected = gs1Mod10CheckDigit(value.slice(0, span - 1));
      const got = value.charCodeAt(span - 1) - 48;
      if (expected !== got) {
        errors.push(`Application Identifier (${seg.ai}) ${spec.title}: the check digit should be ${expected}, not ${got}. Correct digit ${span} of this value.`);
        continue;
      }
    }
    // Fixed-length AIs do not need a trailing FNC1; variable-length ones do (unless last).
    elements.push({ ai: seg.ai, value, title: spec.title, fixed: spec.fixed, needsSeparator: !spec.fixed });
  }

  // Build canonical raw string: AI values concatenated; GS after variable-length
  // elements that are not last.
  let raw = '';
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    raw += el.ai + el.value;
    const isLast = i === elements.length - 1;
    if (!isLast && el.needsSeparator) raw += GS;
  }

  return { ok: errors.length === 0, elements, raw, errors };
}

/**
 * Measure AIs 310n–369n: title per 3-digit prefix (GS1 General Specifications
 * figure 3.2-1); n (0–5) is the number of decimal places in the 6-digit value.
 */
export const MEASURE_TITLES: Record<string, string> = {
  '310': 'Net weight, kilograms', '311': 'Length or first dimension, metres', '312': 'Width, diameter or second dimension, metres',
  '313': 'Depth, thickness, height or third dimension, metres', '314': 'Area, square metres', '315': 'Net volume, litres',
  '316': 'Net volume, cubic metres', '320': 'Net weight, pounds', '321': 'Length or first dimension, inches',
  '322': 'Length or first dimension, feet', '323': 'Length or first dimension, yards', '324': 'Width, diameter or second dimension, inches',
  '325': 'Width, diameter or second dimension, feet', '326': 'Width, diameter or second dimension, yards',
  '327': 'Depth, thickness, height or third dimension, inches', '328': 'Depth, thickness, height or third dimension, feet',
  '329': 'Depth, thickness, height or third dimension, yards', '330': 'Logistic weight, kilograms',
  '331': 'Logistic length or first dimension, metres', '332': 'Logistic width, diameter or second dimension, metres',
  '333': 'Logistic depth, thickness, height or third dimension, metres', '334': 'Logistic area, square metres',
  '335': 'Logistic volume, litres', '336': 'Logistic volume, cubic metres', '337': 'Kilograms per square metre',
  '340': 'Logistic weight, pounds', '341': 'Logistic length or first dimension, inches', '342': 'Logistic length or first dimension, feet',
  '343': 'Logistic length or first dimension, yards', '344': 'Logistic width, diameter or second dimension, inches',
  '345': 'Logistic width, diameter or second dimension, feet', '346': 'Logistic width, diameter or second dimension, yards',
  '347': 'Logistic depth, thickness, height or third dimension, inches', '348': 'Logistic depth, thickness, height or third dimension, feet',
  '349': 'Logistic depth, thickness, height or third dimension, yards', '350': 'Area, square inches', '351': 'Area, square feet',
  '352': 'Area, square yards', '353': 'Logistic area, square inches', '354': 'Logistic area, square feet', '355': 'Logistic area, square yards',
  '356': 'Net weight, troy ounces', '357': 'Net weight or volume, ounces', '360': 'Net volume, quarts', '361': 'Net volume, US gallons',
  '362': 'Logistic volume, quarts', '363': 'Logistic volume, US gallons', '364': 'Net volume, cubic inches', '365': 'Net volume, cubic feet',
  '366': 'Net volume, cubic yards', '367': 'Logistic volume, cubic inches', '368': 'Logistic volume, cubic feet', '369': 'Logistic volume, cubic yards',
};

// Table measure entries take their title from MEASURE_TITLES (single source).
for (const spec of Object.values(AI_TABLE)) {
  if (spec.format === 'decimal' && MEASURE_TITLES[spec.ai.slice(0, 3)]) spec.title = MEASURE_TITLES[spec.ai.slice(0, 3)];
}

/** Look up an AI, including dynamic 4-digit measure AIs (e.g. 3302) and amounts (390n / 392n). */
export function lookupAi(ai: string): AiSpec | undefined {
  if (AI_TABLE[ai]) return AI_TABLE[ai];
  // Measure AIs 310n..369n: 4 digits, the last (0..5) is the decimal-place count.
  const m = /^(3[1-6]\d)([0-5])$/.exec(ai);
  if (m && MEASURE_TITLES[m[1]]) {
    return { ai, title: MEASURE_TITLES[m[1]], length: 6, fixed: true, format: 'decimal', decimalDigits: 6 };
  }
  // Amount AIs 390n / 392n.
  const a = /^(39[02])(\d)$/.exec(ai);
  if (a) {
    return { ai, title: a[1] === '390' ? 'Applicable amount payable' : 'Applicable amount payable, single monetary area', length: 15, fixed: false, format: 'numeric' };
  }
  return undefined;
}

function validateGs1Date(value: string, ai: string, title: string): string | undefined {
  if (value.length !== 6) {
    return `Application Identifier (${ai}) ${title} must be 6 digits in YYMMDD format — got ${value.length}.`;
  }
  const yy = parseInt(value.slice(0, 2), 10);
  const mm = parseInt(value.slice(2, 4), 10);
  const dd = parseInt(value.slice(4, 6), 10);
  if (Number.isNaN(yy) || Number.isNaN(mm) || Number.isNaN(dd)) {
    return `Application Identifier (${ai}) ${title} must be 6 digits in YYMMDD format.`;
  }
  if (mm < 1 || mm > 12) {
    return `Application Identifier (${ai}) ${title}: month must be 01–12, got ${value.slice(2, 4)}.`;
  }
  // DD = 00 means "last day of the month" (GS1 General Specifications 7.12).
  if (dd === 0) return undefined;
  const year = gs1FullYear(yy);
  const max = daysInMonth(year, mm);
  if (dd > max) {
    return `Application Identifier (${ai}) ${title}: ${value.slice(4, 6)}/${value.slice(2, 4)}/${year} is not a real date — that month has ${max} days. Use 00 as the day for "end of month".`;
  }
  return undefined;
}

/**
 * Normalise a decoded GS1 string (as returned by a decoder: FNC1 shown as GS)
 * into the same element list used for input, so verification can compare
 * element-by-element instead of string-by-string.
 */
export function normalizeDecodedGs1(decoded: string): ParsedGs1 {
  // ZXing renders FNC1 as GS (0x1D). Strip a leading GS (GS1 DataMatrix FNC1 in
  // first position) and parse as raw form.
  let s = decoded.replace(/^\u001d/, '');
  // Some decoders render FNC1 in position 1 as "]" prefix codes; strip those.
  if (s.startsWith(']d2') || s.startsWith(']C1') || s.startsWith(']e0') || s.startsWith(']Q3')) {
    s = s.slice(3);
  }
  return parseGs1Ais(s);
}

/**
 * Turn a raw bwip-js / BWIPP error ("bwipp.GS1badChecksum#3251: AI 01: Bad
 * checksum") into plain text ("AI 01: Bad checksum"). Safety net only: the
 * parser above rejects the same data first with a fuller message.
 */
export function cleanEncoderError(message: string): string {
  return message.replace(/^(?:Error:\s*)?bwipp\.\w+#\d+:\s*/, '');
}
