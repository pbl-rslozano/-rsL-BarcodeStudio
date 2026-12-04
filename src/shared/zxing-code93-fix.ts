/**
 * Bugfix for @zxing/library 0.21.x Code93Reader: the CHARACTER_ENCODINGS
 * table in the TypeScript port is missing the six U–Z pattern values
 * (0x196, 0x19A, 0x16C, 0x166, 0x136, 0x13A), which shifts every subsequent
 * mapping and makes Code 93 completely undecodable. The Java original has
 * the full 48-entry table; this patch restores it (same approach as
 * zxing-upce-fix.ts).
 */
import { Code93Reader } from '@zxing/library';

type Code93Static = {
  CHARACTER_ENCODINGS: number[];
  ASTERISK_ENCODING: number;
};

const FIXED_CHARACTER_ENCODINGS = [
  0x114, 0x148, 0x144, 0x142, 0x128, 0x124, 0x122, 0x150, 0x112, 0x10A, // 0-9
  0x1A8, 0x1A4, 0x1A2, 0x194, 0x192, 0x18A, 0x168, 0x164, 0x162, 0x134, // A-J
  0x11A, 0x158, 0x14C, 0x146, 0x12C, 0x116, 0x1B4, 0x1B2, 0x1AC, 0x1A6, // K-T
  0x196, 0x19A, 0x16C, 0x166, 0x136, 0x13A, // U-Z
  0x12E, 0x1D4, 0x1D2, 0x1CA, 0x16E, 0x176, // - . space $ / + %
  0x1AE, 0x126, 0x1DA, 0x1D6, 0x132, 0x15E, // abcd*
];

const cls = Code93Reader as unknown as Code93Static;
if (!cls.CHARACTER_ENCODINGS || cls.CHARACTER_ENCODINGS.length !== 48) {
  cls.CHARACTER_ENCODINGS = FIXED_CHARACTER_ENCODINGS;
  cls.ASTERISK_ENCODING = FIXED_CHARACTER_ENCODINGS[47];
}
