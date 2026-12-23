/**
 * "Save before closing?" — asked by the window's close button, and by New, Open
 * and Recent projects before they replace unsaved work.
 * The main process owns the question, so the window can still be closed when
 * the page has stopped responding. No Electron imports: tested with node --test.
 */
export type CloseChoice = 'save' | 'discard' | 'cancel';

export interface CloseText { title: string; message: string; detail: string; save: string; discard: string; cancel: string }

export const DEFAULT_CLOSE_TEXT: CloseText = {
  title: 'rsL Barcode Studio',
  message: 'Save before closing?',
  detail: 'Your unsaved changes will be lost if you do not save them.',
  save: 'Save',
  discard: "Don't save",
  cancel: 'Cancel',
};

/** Translated text sent by the page; anything missing or invalid falls back to English. */
export function closeText(raw: unknown): CloseText {
  const src = (raw ?? {}) as Record<string, unknown>;
  const out = { ...DEFAULT_CLOSE_TEXT };
  for (const k of Object.keys(out) as Array<keyof CloseText>) {
    const v = src[k];
    if (typeof v === 'string' && v) out[k] = v.slice(0, 500);
  }
  return out;
}

export interface CloseGuardDeps {
  ask: () => Promise<CloseChoice>;
  /** Resolves true only when the project was written to disk. */
  save: () => Promise<boolean>;
  close: () => void;
}

export interface CloseGuard {
  setUnsaved(unsaved: boolean): void;
  /** The question for New / Open / Recent: 'discard' at once when nothing is unsaved, 'cancel' while one is already open. */
  question(): Promise<CloseChoice>;
  onClose(e: { preventDefault(): void }): Promise<void>;
}

export function createCloseGuard(deps: CloseGuardDeps): CloseGuard {
  let unsaved = false;
  let asking = false;
  const question = async (): Promise<CloseChoice> => {
    if (!unsaved) return 'discard';
    if (asking) return 'cancel';
    asking = true;
    try { return await deps.ask(); } finally { asking = false; }
  };
  return {
    setUnsaved(v) { unsaved = v; },
    question,
    async onClose(e) {
      if (!unsaved) return;
      e.preventDefault();
      try {
        const choice = await question();
        // While a save runs, closing again asks again: a save stuck on a lost drive must not trap the window.
        if (choice === 'cancel') return;
        if (choice === 'save' && !(await deps.save())) return;
        unsaved = false;
        deps.close();
      } catch {
        // Saving failed: keep the window (and the work) open.
      }
    },
  };
}
