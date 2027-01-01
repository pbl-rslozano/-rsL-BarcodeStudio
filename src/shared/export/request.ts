/** Handles one export request from the page: checks it, renders it and writes the file. Every shell uses this. */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { runExport, FORMAT_EXTENSIONS } from './exporter';
import type { RawFn } from '../geometry';
import type { ExportRequest, ExportResult, VerificationSummary } from '../types';
import { parseGs1Ais, cleanEncoderError } from '../gs1-ais';

const GS1_SYMBOLOGIES = new Set(['gs1-128', 'gs1datamatrix', 'databarexpanded']);

/** GS1 data from the page is checked again: elements must parse and match the encoded data exactly. */
function gs1RequestError(request: ExportRequest): string | undefined {
  const els = request.gs1Elements;
  if (!els || els.length === 0) return GS1_SYMBOLOGIES.has(request.symbology) ? 'GS1 data is missing its Application Identifiers.' : undefined;
  const parsed = parseGs1Ais(els.map((e) => `(${e.ai})${e.value}`).join(''));
  if (!parsed.ok) return parsed.errors.join(' ');
  if (parsed.raw !== request.encodedData) return 'GS1 elements do not match the encoded data. Edit the data again and re-export.';
  return undefined;
}

export async function handleExport(request: ExportRequest, rawFn: RawFn): Promise<{ ok: boolean; result?: ExportResult; verification?: VerificationSummary; error?: string }> {
  try {
    const gs1Err = gs1RequestError(request);
    if (gs1Err) return { ok: false, error: gs1Err };
    const out = await runExport({
      symbology: request.symbology,
      encodedData: request.encodedData,
      options: request.options,
      gs1Elements: request.gs1Elements,
      hrtPrefix: request.hrtPrefix,
      rawFn,
      settings: request.settings,
      verify: request.verify,
    });
    if (!request.settings.directory || !request.settings.fileName) return { ok: false, error: 'Choose a destination file first.' };
    const ext = FORMAT_EXTENSIONS[request.settings.format] ?? '';
    const fileName = request.settings.fileName.toLowerCase().endsWith(ext) ? request.settings.fileName : request.settings.fileName + ext;
    const dest = path.join(request.settings.directory, fileName);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, Buffer.from(out.bytes));
    out.result.path = dest;
    return { ok: true, result: out.result, verification: out.verification ?? undefined };
  } catch (err) {
    return { ok: false, error: cleanEncoderError(err instanceof Error ? err.message : String(err)) };
  }
}
