import type { Disk } from '../shims/fs';

/** What a native shell gives the app. The browser version gives nothing. */
export interface Shell {
  kind: 'tauri' | 'capacitor' | 'web';
  /** Objects for the rsL Core Kit's createPlatform(). */
  platform: Record<string, unknown>;
  /** Opens the app's own SQLite file. */
  openSql?: () => Promise<unknown>;
  /** Desktop only: the real disk. */
  desktop?: {
    disk: Disk;
    documents: string;
    saveDialog(name: string, filter: { name: string; extensions: string[] }): Promise<string | null>;
    openDialog(filter: { name: string; extensions: string[] }): Promise<string | null>;
    folderDialog(start: string): Promise<string | null>;
    openPath(p: string): Promise<void>;
    reveal(p: string): Promise<void>;
    /** Writes the report to a file and opens it in the default browser. */
    openReport(html: string): Promise<void>;
    sweep(dirs: string[]): Promise<void>;
    onClose(handler: (e: { preventDefault(): void }) => Promise<void>): void;
    close(): void;
  };
  /** Phone and browser: gives a finished file to the person and returns where it is, or null when they cancelled. */
  deliver?(data: Uint8Array, name: string, mime: string): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  copy(text: string): Promise<void>;
}
