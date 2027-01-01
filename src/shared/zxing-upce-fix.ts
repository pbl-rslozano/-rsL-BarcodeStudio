/**
 * Runtime fix for porting bugs in @zxing/library 0.21.x UPC-E decoding:
 *
 * 1. UPCEReader.decodeMiddle() returns a bare rowOffset (number), while
 *    UPCEANReader.decodeRow() destructures { rowOffset, resultString } from
 *    it. Every UPC-E decode therefore fails immediately.
 *
 * 2. UPCEANReader.decodeRow() validates the checksum through the *static*
 *    base checkChecksum(), so UPCEReader's override (which expands UPC-E to
 *    UPC-A first) is never invoked; the raw UPC-E digits are validated with
 *    the EAN-8 algorithm and fail.
 *
 * Both are corrected here. IMPORTANT: the static pattern tables
 * (L_AND_G_PATTERNS) are initialised when the UPCEANReader constructor first
 * runs and are only reachable through the prototype chain afterwards, so they
 * are resolved lazily at decode time — never captured at import time.
 */
import { NotFoundException } from '@zxing/library';
import { upceToUpca } from './check-digits';

// Deep CJS paths: resolvable by Node (main process / tests) and by esbuild
// (renderer bundle). The @zxing/library package has no "exports" restriction.
/* eslint-disable @typescript-eslint/no-var-requires */
const UPCEReaderModule = require('@zxing/library/cjs/core/oned/UPCEReader');
const AbstractUPCEANReaderModule = require('@zxing/library/cjs/core/oned/AbstractUPCEANReader');
const UPCEANReaderModule = require('@zxing/library/cjs/core/oned/UPCEANReader');

interface DecodeMiddleRow {
  getSize(): number;
}

export function installUpceFix(): void {
  const UPCEReader = UPCEReaderModule.default;
  const AbstractUPCEANReader = AbstractUPCEANReaderModule.default;
  const UPCEANReader = UPCEANReaderModule.default;
  if (!UPCEReader || UPCEReader.__upceFixed) return;

  const decodeDigit = AbstractUPCEANReader.decodeDigit;

  // ---- Fix 1: decodeMiddle returns { rowOffset, resultString } ----
  UPCEReader.prototype.decodeMiddle = function decodeMiddleFixed(
    this: unknown,
    row: DecodeMiddleRow,
    startRange: [number, number],
    _result: unknown,
  ): { rowOffset: number; resultString: string } {
    const counters = new Int32Array(4);
    const end = row.getSize();
    let rowOffset = startRange[1];
    let lgPatternFound = 0;
    let result = '';

    // Resolved lazily: the static pattern tables are built by the base-class
    // constructor (static inheritance), so read them at decode time.
    const L_AND_G_PATTERNS = UPCEReader.L_AND_G_PATTERNS as unknown as Int32Array[];
    const NUMSYS = UPCEReader.NUMSYS_AND_CHECK_DIGIT_PATTERNS as unknown as number[][];

    for (let x = 0; x < 6 && rowOffset < end; x++) {
      const bestMatch: number = decodeDigit.call(
        AbstractUPCEANReader,
        row,
        counters,
        rowOffset,
        L_AND_G_PATTERNS,
      );
      result += String.fromCharCode('0'.charCodeAt(0) + (bestMatch % 10));
      for (let i = 0; i < counters.length; i++) rowOffset += counters[i];
      if (bestMatch >= 10) lgPatternFound |= 1 << (5 - x);
    }

    // The parity pattern encodes both the number system and the check digit.
    for (let numSys = 0; numSys <= 1; numSys++) {
      for (let d = 0; d <= 9; d++) {
        if (lgPatternFound === NUMSYS[numSys][d]) {
          result = String(numSys) + result + String(d);
          return { rowOffset, resultString: result };
        }
      }
    }
    throw new NotFoundException();
  };

  // ---- Fix 2: checksum validation aware of UPC-E expansion ----
  // decodeRow calls the *static* UPCEANReader.checkChecksum. Wrap it so an
  // 8-character string is also validated as UPC-E (expanded to UPC-A) when
  // the plain EAN-8 validation fails.
  const UPCEANReaderCtor = UPCEANReader;
  const origCheck = UPCEANReaderCtor.checkChecksum;
  if (typeof origCheck === 'function') {
    UPCEANReaderCtor.checkChecksum = function checkChecksumPatched(
      this: unknown,
      s: string,
    ): boolean {
      if (typeof s === 'string' && s.length === 8 && /^[01]/.test(s)) {
        const expanded = upceToUpca(s[0], s.slice(1, 7));
        if (expanded !== null && expanded[11] === s[7]) {
          return true;
        }
      }
      return origCheck.call(this, s);
    };
  }

  // ---- Fix 3: decodeRow must use UPCEReader's end-guard pattern ----
  // The ported decodeRow() calls the *static* UPCEANReader.decodeEnd(row,
  // endStart) directly. In Java this is virtual dispatch to
  // UPCEReader.decodeEnd(), which matches the full 6-module UPC-E end guard
  // ('010101'); the base implementation matches only a 3-module '101' inside
  // the guard and then fails the trailing quiet-zone check. While a UPCEReader
  // instance runs decodeRow, temporarily re-point the static at the UPC-E
  // implementation (decodeRgba is synchronous, so no interleaving is possible).
  const origDecodeRow = UPCEANReader.prototype.decodeRow;
  if (typeof origDecodeRow === 'function') {
    UPCEANReader.prototype.decodeRow = function decodeRowPatched(
      this: unknown,
      rowNumber: number,
      row: unknown,
      hints: unknown,
    ) {
      if (!(this instanceof UPCEReader)) {
        return origDecodeRow.call(this, rowNumber, row, hints);
      }
      const self = this;
      const origStaticEnd = UPCEANReaderCtor.decodeEnd;
      UPCEANReaderCtor.decodeEnd = function (r: unknown, endStart: number) {
        return UPCEReader.prototype.decodeEnd.call(self, r, endStart);
      };
      try {
        return origDecodeRow.call(self, rowNumber, row, hints);
      } finally {
        UPCEANReaderCtor.decodeEnd = origStaticEnd;
      }
    };
  }

  (UPCEReader as { __upceFixed?: boolean }).__upceFixed = true;
}

// Apply on import.
installUpceFix();
