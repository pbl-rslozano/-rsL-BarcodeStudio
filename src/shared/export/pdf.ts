/**
 * PDF and Illustrator-compatible .AI export (shared PDF-based engine).
 *
 * - PDF: print-ready vector output; bars are exact rectangles, text is real
 *   text (standard Helvetica, universally available — no embedding needed).
 * - AI: the same vector content written through the Illustrator-compatible
 *   PDF-based workflow: a structurally valid PDF with an Adobe-AI-style
 *   prolog comment block and document metadata identifying the workflow.
 *   Adobe Illustrator opens and edits such files as editable vector artwork.
 *   This is NOT a renamed file: the .ai writer adds the AI prolog comments
 *   and AI-oriented metadata on top of the full PDF structure.
 */
import { PDFDocument, StandardFonts, rgb, cmyk, grayscale, degrees, PDFFont, Color } from 'pdf-lib';
import type { BarcodeGeometry, ExportSettings } from '../types';
import { buildLayout, hexToRgb01, layoutOptionsFor, colorModeOf, luminance01, pathCmdsToSvg, type VectorExtras, type Layout } from './layout';
import { creatorString } from '../branding';

const MM_TO_PT = 72 / 25.4;

/** RGB from the hex colour, or DeviceCMYK when the export asks for CMYK (v1.2). */
function pdfColor(settings: ExportSettings, which: 'fg' | 'bg', hex: string): Color {
  const mode = colorModeOf(settings);
  if (mode === 'grayscale') return grayscale(luminance01(hex));
  if (mode === 'monochrome') return grayscale(which === 'fg' ? 0 : 1);
  if (mode === 'cmyk') {
    const v = (which === 'fg' ? settings.cmykFg : settings.cmykBg) ?? (which === 'fg' ? [0, 0, 0, 100] : [0, 0, 0, 0]);
    const k = (x: number) => Math.min(100, Math.max(0, Number(x) || 0)) / 100;
    return cmyk(k(v[0]), k(v[1]), k(v[2]), k(v[3]));
  }
  const c = hexToRgb01(hex);
  return rgb(c.r, c.g, c.b);
}

export interface PdfLikeResult {
  bytes: Uint8Array;
  notes: string[];
}

export async function exportPdfLike(
  geom: BarcodeGeometry,
  settings: ExportSettings,
  flavour: 'pdf' | 'ai',
  extras: VectorExtras = {},
): Promise<PdfLikeResult> {
  const layout = buildLayout(geom, layoutOptionsFor(settings));
  const extraNotes: string[] = [];

  const widthPt = layout.totalWidthMm * MM_TO_PT;
  const heightPt = layout.totalHeightMm * MM_TO_PT;

  const pdf = await PDFDocument.create();
  pdf.setTitle(titleFor(geom, settings));
  pdf.setSubject(`Barcode (${geom.symbology}) — encoded data: ${geom.encodedData}`);
  pdf.setKeywords(['barcode', geom.symbology, 'rsL Barcode Studio', 'rsLozano']);
  pdf.setProducer(creatorString());
  pdf.setCreator(
    flavour === 'ai'
      ? `${creatorString()} (Illustrator-compatible PDF-based .AI workflow)`
      : creatorString(),
  );
  pdf.setCreationDate(new Date());
  pdf.setModificationDate(new Date());

  const page = pdf.addPage([widthPt, heightPt]);

  // Background.
  if (!settings.transparentBackground) {
    page.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: pdfColor(settings, 'bg', layout.bgColor) });
  }

  // Bars — exact rectangles in PDF user space (points), origin bottom-left.
  const fgColor = pdfColor(settings, 'fg', layout.fgColor);
  for (const b of layout.bars) {
    page.drawRectangle({
      x: b.x * MM_TO_PT,
      y: heightPt - (b.y + b.h) * MM_TO_PT,
      width: b.w * MM_TO_PT,
      height: b.h * MM_TO_PT,
      color: fgColor,
    });
  }

  // Human-readable text — real, editable text in standard Helvetica, or
  // (v1.3) outlined glyph paths when the export asks for it.
  if (layout.texts.length > 0) {
    if (!drawOutlinedText(page, layout, settings, extras, heightPt, fgColor, extraNotes)) {
      const font: PDFFont = await pdf.embedFont(StandardFonts.Helvetica);
      for (const t of layout.texts) {
        const sizePt = t.fontSizeMm * MM_TO_PT;
        const textWidth = font.widthOfTextAtSize(t.text, sizePt);
        const dx = t.align === 'center' ? -textWidth / 2 : t.align === 'right' ? -textWidth : 0;
        // Clockwise visual rotation r ⇒ PDF counter-clockwise angle −r.
        const th = (-t.rotation * Math.PI) / 180;
        const xPt = t.x * MM_TO_PT + dx * Math.cos(th);
        const yPt = heightPt - t.y * MM_TO_PT + dx * Math.sin(th); // baseline
        page.drawText(t.text, { x: xPt, y: yPt, size: sizePt, font, color: fgColor, rotate: degrees(-t.rotation) });
      }
    }
  }

  let bytes = await pdf.save({ useObjectStreams: false });

  if (flavour === 'ai') {
    bytes = withAiMarkers(bytes, layout);
  }

  return {
    bytes,
    notes:
      flavour === 'ai'
        ? [
            'The .AI file uses the Illustrator-compatible PDF-based workflow (the same PDF-based structure Illustrator itself writes for PDF-compatible files): Illustrator opens it as editable vector artwork (bars, frame and text).',
            'Illustrator private editing data (native layers/history) is not embedded; re-saving from Illustrator restores full native features.',
            'SVG, PDF and EPS remain available as alternative reliable formats (EPS opens in Illustrator via the PostScript path).',
            ...layout.notes,
            ...extraNotes,
          ]
        : [...layout.notes, ...extraNotes],
  };
}

/** v1.3: draws HRI as filled glyph outlines; returns false when not requested / no font. */
function drawOutlinedText(
  page: import('pdf-lib').PDFPage,
  layout: Layout,
  settings: ExportSettings,
  extras: VectorExtras,
  heightPt: number,
  color: Color,
  notes: string[],
): boolean {
  if (!settings.outlineText || !extras.outline) return false;
  const all: string[] = [];
  for (const t of layout.texts) {
    const cmds = extras.outline(t, layout);
    if (!cmds) { notes.push('Outlined text was requested but the bundled font is unavailable — text was kept editable.'); return false; }
    all.push(pathCmdsToSvg(cmds, (n) => (Math.round(n * 1e5) / 1e5).toString()));
  }
  // drawSvgPath interprets y downwards from (x, y) — exactly the layout frame.
  page.drawSvgPath(all.join(''), { x: 0, y: heightPt, scale: MM_TO_PT, color, borderWidth: 0 });
  notes.push('Human-readable text converted to outlined paths (Liberation Sans) — no font needed.');
  return true;
}

/**
 * Illustrator-compatible PDF-based .AI workflow.
 *
 * Modern Illustrator .AI files with "Create PDF Compatible File" enabled are
 * PDF documents (the PDF interpreter is what Illustrator uses for them). This
 * writer therefore produces the purpose-built barcode PDF and injects the
 * Illustrator workflow markers as PDF comments immediately after the %PDF
 * header — legal anywhere in a PDF between objects, recognised by tooling
 * that looks for AI markers, and transparent to every PDF reader. The file
 * is NOT a renamed generic PDF: the document is constructed for Illustrator
 * (exact artwork MediaBox, editable vector paths, real text, no object
 * streams, AI document metadata, AI marker comments).
 */
function withAiMarkers(pdfBytes: Uint8Array, layout: { totalWidthMm: number; totalHeightMm: number }): Uint8Array {
  const src = Buffer.from(pdfBytes);
  const headerEnd = src.indexOf('%PDF-');
  if (headerEnd < 0) return pdfBytes;
  // Skip past the %PDF-x.y header line (and pdf-lib's binary comment line).
  const lineEnd = src.indexOf(0x0a, headerEnd) + 1;
  let insertAt = lineEnd;
  if (src[insertAt] === 0x25) insertAt = src.indexOf(0x0a, insertAt) + 1;
  const markers =
    `%AI5_FileFormat 4.0\n` +
    `%AI3_ColorUsage: Color\n` +
    `%AI5_ArtSize: ${layout.totalWidthMm.toFixed(4)} ${layout.totalHeightMm.toFixed(4)}\n` +
    `%AI5_ArtFlags: 0 0 0 1 0 0 1 0 0\n` +
    `%AI5_TargetResolution: 800\n` +
    `%AI5_NumLayers: 1\n` +
    `%AI5_PageOrigin: 0.0000 0.0000\n`;
  const markerBytes = Buffer.from(markers, 'latin1');
  const len = markerBytes.length;

  // Keep the classic xref table valid: every object offset at or after the
  // insertion point shifts by the marker length, as does the startxref value.
  const sxWord = patchedIndexOfLast(src, 'startxref');
  if (sxWord < 0) return pdfBytes;
  let p = sxWord + 'startxref'.length;
  while (p < src.length && (src[p] === 0x20 || src[p] === 0x0a || src[p] === 0x0d)) p++;
  const digitsStart = p;
  while (p < src.length && src[p] >= 0x30 && src[p] <= 0x39) p++;
  const xrefOld = parseInt(src.toString('latin1', digitsStart, p), 10);
  if (!Number.isFinite(xrefOld)) return pdfBytes;
  if (src.toString('latin1', xrefOld, xrefOld + 4) !== 'xref') return pdfBytes;
  const digitsLen = p - digitsStart;

  const patched = Buffer.from(src);
  // Subsection header: "firstObj count" after 'xref\n'.
  let pos = xrefOld + 4;
  const ws = () => {
    while (pos < patched.length && (patched[pos] === 0x20 || patched[pos] === 0x0a || patched[pos] === 0x0d)) pos++;
  };
  ws();
  let numEnd = pos;
  while (numEnd < patched.length && patched[numEnd] >= 0x30 && patched[numEnd] <= 0x39) numEnd++;
  pos = numEnd; // firstObj (unused — subsection starts where it starts)
  ws();
  numEnd = pos;
  while (numEnd < patched.length && patched[numEnd] >= 0x30 && patched[numEnd] <= 0x39) numEnd++;
  const count = parseInt(patched.toString('latin1', pos, numEnd), 10);
  if (!Number.isFinite(count) || count < 0 || count > 1_000_000) return pdfBytes;
  pos = numEnd;
  ws();

  const ENTRY = 20;
  for (let i = 0; i < count; i++) {
    const e = pos + i * ENTRY;
    const off = parseInt(patched.toString('latin1', e, e + 10), 10);
    if (!Number.isFinite(off)) return pdfBytes;
    if (off >= insertAt) {
      patched.write(String(off + len).padStart(10, '0'), e, 'latin1');
    }
  }

  // Patch the startxref value (same digit width: offsets stay below 10^10).
  const newXref = String(xrefOld + len);
  if (newXref.length !== digitsLen) return pdfBytes;
  patched.write(newXref, digitsStart, 'latin1');

  // Splice the markers in.
  const out = new Uint8Array(patched.length + len);
  out.set(patched.subarray(0, insertAt), 0);
  out.set(markerBytes, insertAt);
  out.set(patched.subarray(insertAt), insertAt + len);
  return out;
}

function titleFor(geom: BarcodeGeometry, settings: ExportSettings): string {
  return `Barcode ${geom.symbology} — ${settings.fileName}`;
}

/**
 * Multi-page PDF (batch export): one page per barcode, each page sized to
 * its own artwork incl. quiet zones. Same exact vector rectangles and real
 * text as the single-page writer.
 */
export async function exportMultiPagePdf(
  geoms: BarcodeGeometry[],
  settings: ExportSettings,
): Promise<PdfLikeResult> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`rsL Barcode Studio batch — ${settings.fileName}`);
  pdf.setSubject(`Batch of ${geoms.length} barcodes`);
  pdf.setKeywords(['barcode', 'batch', 'rsL Barcode Studio', 'rsLozano']);
  pdf.setProducer(creatorString());
  pdf.setCreator(creatorString());
  pdf.setCreationDate(new Date());
  pdf.setModificationDate(new Date());
  const font: PDFFont = await pdf.embedFont(StandardFonts.Helvetica);

  for (const geom of geoms) {
    const layout = buildLayout(geom, {});
    const widthPt = layout.totalWidthMm * MM_TO_PT;
    const heightPt = layout.totalHeightMm * MM_TO_PT;
    const page = pdf.addPage([widthPt, heightPt]);

    if (!settings.transparentBackground) {
      page.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: pdfColor(settings, 'bg', layout.bgColor) });
    }
    const fgColor = pdfColor(settings, 'fg', layout.fgColor);
    for (const b of layout.bars) {
      page.drawRectangle({
        x: b.x * MM_TO_PT,
        y: heightPt - (b.y + b.h) * MM_TO_PT,
        width: b.w * MM_TO_PT,
        height: b.h * MM_TO_PT,
        color: fgColor,
      });
    }
    for (const t of layout.texts) {
      const sizePt = t.fontSizeMm * MM_TO_PT;
      const textWidth = font.widthOfTextAtSize(t.text, sizePt);
      let xPt = t.x * MM_TO_PT;
      if (t.align === 'center') xPt -= textWidth / 2;
      else if (t.align === 'right') xPt -= textWidth;
      const yPt = heightPt - t.y * MM_TO_PT;
      page.drawText(t.text, { x: xPt, y: yPt, size: sizePt, font, color: fgColor });
    }
  }

  const bytes = await pdf.save({ useObjectStreams: false });
  return { bytes, notes: [`Multi-page PDF with ${geoms.length} pages, one barcode per page.`] };
}

function patchedIndexOfLast(buf: Buffer, needle: string): number {
  for (let i = buf.length - needle.length; i >= 0; i--) {
    if (buf.toString('latin1', i, i + needle.length) === needle) return i;
  }
  return -1;
}
