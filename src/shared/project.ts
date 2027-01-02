/**
 * Versioned project files (.bsproj, JSON). Project files retain barcode type,
 * source data, settings and export preferences — separate from exported
 * artwork. The loader is version-aware so future versions can migrate older
 * projects safely.
 */
import type { ProjectFileV1, SymbologyId, BarcodeOptions, ExportSettings } from './types';
import { SYMBOLOGIES } from './symbologies';
import { defaultOptionsFor } from './symbologies';

export const PROJECT_SCHEMA = 'barcode-studio/project';
export const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = '.bsproj';

export function newProject(
  symbology: SymbologyId,
  data: string,
  options: BarcodeOptions,
  exportPreferences: Partial<ExportSettings> = {},
): ProjectFileV1 {
  const now = new Date().toISOString();
  return {
    schema: PROJECT_SCHEMA,
    version: PROJECT_VERSION,
    createdAt: now,
    updatedAt: now,
    symbology,
    data,
    options,
    exportPreferences,
  };
}

export type ParsedProject = { ok: true; project: ProjectFileV1; migratedFrom?: number } | { ok: false; error: string };

export function parseProject(json: string): ParsedProject {
  let obj: unknown;
  try {
    obj = JSON.parse(json);
  } catch {
    return { ok: false, error: 'This file is not a valid project file (JSON could not be read).' };
  }
  if (typeof obj !== 'object' || obj === null) {
    return { ok: false, error: 'This file is not a valid project file.' };
  }
  const p = obj as Record<string, unknown>;
  if (p.schema !== PROJECT_SCHEMA) {
    return { ok: false, error: 'This file was not created by rsL Barcode Studio (unrecognised schema).' };
  }
  const version = typeof p.version === 'number' ? p.version : 0;
  if (version > PROJECT_VERSION) {
    return { ok: false, error: `This project was created by a newer version of rsL Barcode Studio (format v${version}). Please update the application.` };
  }

  // v1 = current. Migration point: switch (version) { case 0: ... } for future formats.
  if (version === 1) {
    const proj = p as unknown as ProjectFileV1;
    if (!proj.symbology || !SYMBOLOGIES[proj.symbology]) {
      return { ok: false, error: 'The project refers to a barcode type this application does not support.' };
    }
    if (typeof proj.data !== 'string') {
      return { ok: false, error: 'The project data is missing or damaged.' };
    }
    // Merge options over defaults so projects from other machines stay complete.
    const options = { ...defaultOptionsFor(proj.symbology), ...(proj.options ?? {}) };
    return {
      ok: true,
      project: { ...proj, options, exportPreferences: proj.exportPreferences ?? {} },
    };
  }
  return { ok: false, error: `Unsupported project format version ${version}.` };
}

export function serializeProject(project: ProjectFileV1): string {
  return JSON.stringify({ ...project, updatedAt: new Date().toISOString() }, null, 2);
}
