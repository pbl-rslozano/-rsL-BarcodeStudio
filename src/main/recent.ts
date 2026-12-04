/**
 * Recent-projects list, persisted in the user data directory.
 * The renderer/menu both consume it. Entries are deduplicated and capped.
 */
import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

const MAX_RECENTS = 10;

function recentsPath(): string {
  return path.join(app.getPath('userData'), 'recents.json');
}

export function getRecents(): string[] {
  try {
    const raw = fs.readFileSync(recentsPath(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === 'string').slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
}

export function addRecent(p: string): string[] {
  const list = [p, ...getRecents().filter((x) => x !== p)].slice(0, MAX_RECENTS);
  try {
    fs.mkdirSync(path.dirname(recentsPath()), { recursive: true });
    fs.writeFileSync(recentsPath(), JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // Persistence failures are non-fatal (portable profiles, read-only dirs).
  }
  return list;
}

export function removeRecent(p: string): string[] {
  const list = getRecents().filter((x) => x !== p);
  try {
    fs.writeFileSync(recentsPath(), JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // ignore
  }
  return list;
}
