/**
 * Verification sample generator (build stages 5-7):
 *  1. Exports a representative sample of every symbology in every format to
 *     the configured output directory.
 *  2. Decodes the raster render of every sample and compares it with the
 *     original input (per-symbology normalisation).
 *  3. Writes verification-summary.json and a printable HTML report.
 *
 * Usage: node dist/tests/verify-samples.js [outputDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { computeGeometry } from '../shared/geometry';
import type { RawFn } from '../shared/geometry';
import { defaultOptionsFor } from '../shared/symbologies';
import { validate } from '../shared/validators';
import { runExport } from '../shared/export/exporter';
import { rawFnNode } from '../main/bwip-raw';
import type { SymbologyId, ExportFormatId, VerificationSummary } from '../shared/types';

const rawFn: RawFn = rawFnNode;

const OUT_DIR = process.argv[2] ?? path.join(process.cwd(), 'verify-samples-out');

const SAMPLES: Array<{ symbology: SymbologyId; data: string; label: string }> = [
  { symbology: 'ean13', data: '590123412345', label: 'Retail product (EAN-13)' },
  { symbology: 'ean8', data: '9638507', label: 'Small package (EAN-8)' },
  { symbology: 'upca', data: '012345678905', label: 'North American retail (UPC-A)' },
  { symbology: 'upce', data: '01234565', label: 'Compressed retail (UPC-E)' },
  { symbology: 'isbn', data: '978-0-306-41315-5', label: 'Books (ISBN)' },
  { symbology: 'issn', data: '2049-3630', label: 'Periodicals (ISSN)' },
  { symbology: 'code128', data: 'ABC-12345678', label: 'General linear (Code 128)' },
  { symbology: 'gs1-128', data: '(01)09506000134352(10)ABC123', label: 'Logistics (GS1-128)' },
  { symbology: 'code39', data: 'PART-4711', label: 'Industrial (Code 39)' },
  { symbology: 'itf14', data: '1234567890123', label: 'Carton (ITF-14)' },
  { symbology: 'ean14', data: '1234567890123', label: 'GTIN-14 (EAN-14)' },
  { symbology: 'sscc18', data: '12345678901234567', label: 'Shipping container (SSCC-18)' },
  { symbology: 'databaromni', data: '1234567890123', label: 'Point-of-sale (GS1 DataBar Omnidirectional)' },
  { symbology: 'databarstacked', data: '1234567890123', label: 'Small packs (GS1 DataBar Stacked)' },
  { symbology: 'databarlimited', data: '0123456789012', label: 'Healthcare (GS1 DataBar Limited)' },
  { symbology: 'databarexpanded', data: '(01)95012345678903(3103)000123', label: 'Coupons (GS1 DataBar Expanded)' },
  { symbology: 'code93', data: 'ITEM-93-ABC', label: 'Compact linear (Code 93)' },
  { symbology: 'code11', data: '123-456', label: 'Telecom (Code 11)' },
  { symbology: 'codabar', data: 'A1234D', label: 'Libraries (Codabar)' },
  { symbology: 'codabarr', data: 'B567890C', label: 'Libraries (Codabar rationalized)' },
  { symbology: 'inter2of5', data: '12345670', label: 'Distribution (Interleaved 2 of 5)' },
  { symbology: 'code25', data: '1234567', label: 'Legacy numeric (Standard 2 of 5)' },
  { symbology: 'matrix2of5', data: '1234567', label: 'Compact numeric (Matrix 2 of 5)' },
  { symbology: 'msi', data: '1234567', label: 'Shelf labels (MSI Plessey)' },
  { symbology: 'code16k', data: 'Code 16K sample 2026', label: 'Stacked ASCII (Code 16K)' },
  { symbology: 'code32', data: '12345678', label: 'Italian pharma (Code 32)' },
  { symbology: 'identcode', data: '56310243041', label: 'Deutsche Post (Identcode)' },
  { symbology: 'leitcode', data: '0123456789123', label: 'Deutsche Post (Leitcode)' },
  { symbology: 'pharmacode', data: '1234', label: 'Package control (Pharmacode)' },
  { symbology: 'pharmacode2', data: '12345', label: 'Package control (Pharmacode 2-track)' },
  { symbology: 'postnet', data: '12345678901', label: 'USPS (POSTNET)' },
  { symbology: 'planet', data: '12345678901', label: 'USPS (PLANET)' },
  { symbology: 'royalmail', data: 'LE283SS', label: 'UK post (RM4SCC)' },
  { symbology: 'qrcode', data: 'https://example.com/product/12345', label: 'Web link (QR Code)' },
  { symbology: 'datamatrix', data: 'SN-88234-2026-A', label: 'Part marking (Data Matrix)' },
  { symbology: 'gs1datamatrix', data: '(01)09506000134352(17)261231(10)ABC123', label: 'Healthcare (GS1 DataMatrix)' },
  { symbology: 'pdf417', data: 'PDF417 verification sample 2026', label: 'Documents (PDF417)' },
  { symbology: 'aztec', data: 'Aztec verification sample 2026', label: 'Tickets (Aztec Code)' },
];

const FORMATS: ExportFormatId[] = ['ai', 'svg', 'pdf', 'eps', 'dxf', 'png', 'jpeg', 'tiff'];

interface SampleRow {
  symbology: SymbologyId;
  label: string;
  encodedData: string;
  formats: Record<string, { ok: boolean; file?: string; bytes?: number; error?: string }>;
  verification?: VerificationSummary;
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rows: SampleRow[] = [];

  for (const sample of SAMPLES) {
    const options = defaultOptionsFor(sample.symbology);
    const v = validate(sample.symbology, sample.data, options);
    if (!v.ok) {
      rows.push({ symbology: sample.symbology, label: sample.label, encodedData: '', formats: {}, verification: { ok: false, message: v.errors[0].message, decoded: null, decodedFormat: null, expected: sample.data } });
      continue;
    }
    const g = computeGeometry({ symbology: sample.symbology, encodedData: v.encodedData, options, gs1Elements: v.gs1Elements, rawFn });
    const row: SampleRow = { symbology: sample.symbology, label: sample.label, encodedData: g.encodedData, formats: {} };

    for (const format of FORMATS) {
      const settings = {
        format,
        fileName: `${sample.symbology}-sample`,
        directory: OUT_DIR,
        dpi: 600,
        jpegQuality: 90,
        transparentBackground: false,
      };
      try {
        const out = await runExport({ symbology: sample.symbology, encodedData: v.encodedData, options, gs1Elements: v.gs1Elements, rawFn, settings, verify: format === 'png' });
        const ext = format === 'jpeg' ? '.jpg' : '.' + format;
        const file = path.join(OUT_DIR, `${sample.symbology}-sample${ext}`);
        fs.writeFileSync(file, Buffer.from(out.bytes));
        row.formats[format] = { ok: true, file, bytes: out.bytes.length };
        if (out.verification) row.verification = { ...out.verification, details: out.verification.details };
      } catch (err) {
        row.formats[format] = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    rows.push(row);
    const ver = row.verification;
    console.log(`${sample.symbology.padEnd(15)} export: ${Object.values(row.formats).every((f) => f.ok) ? 'OK  ' : 'FAIL'}  verify: ${ver ? (ver.ok ? 'PASS' : 'FAIL') : 'n/a'}${ver && !ver.ok ? ' — ' + ver.message : ''}`);
  }

  fs.writeFileSync(path.join(OUT_DIR, 'verification-summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2));

  const okCount = rows.filter((r) => r.verification?.ok).length;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>rsL Barcode Studio — export verification</title>
<style>body{font-family:'Segoe UI',Arial,sans-serif;max-width:900px;margin:32px auto;color:#111827}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #d1d5db;padding:6px 10px;font-size:13px;text-align:left}
th{background:#f3f4f6}.pass{color:#166534;font-weight:600}.fail{color:#b91c1c;font-weight:600}</style></head><body>
<h1>Export verification — ${new Date().toLocaleString()}</h1>
<p>Decoded-vs-input comparison of one sample per symbology (software decode simulation, ZXing engine).</p>
<table><tr><th>Symbology</th><th>Encoded data</th><th>All 8 formats</th><th>Decode verification</th></tr>
${rows.map((r) => `<tr><td>${r.symbology}<br><small>${r.label}</small></td><td><code>${r.encodedData}</code></td><td>${Object.values(r.formats).every((f) => f.ok) ? '<span class="pass">pass</span>' : '<span class="fail">fail</span>'}</td><td>${r.verification ? (r.verification.ok ? '<span class="pass">pass</span>' : `<span class="fail">fail</span> ${r.verification.message}`) : 'n/a'}</td></tr>`).join('\n')}
</table>
<p><b>${okCount}/${rows.length}</b> samples verified end-to-end. Note: software verification does not replace printing and scanning a physical sample.</p>
</body></html>`;
  fs.writeFileSync(path.join(OUT_DIR, 'verification-report.html'), html);
  console.log(`\nSamples + verification-summary.json + verification-report.html written to ${OUT_DIR}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
