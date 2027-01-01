/** Browser and installed web app (PWA). */
import { createPlatform } from '../kit';
import type { Shell } from './types';

export async function browserShell(): Promise<Shell> {
  const platform = createPlatform({});
  if ('serviceWorker' in navigator) void navigator.serviceWorker.register('sw.js').catch(() => undefined); // no offline copy, the app still works
  return {
    kind: 'web',
    platform: {},
    deliver: async (data, name, mime) => ((await platform.saveOrShare(data, name, mime)).ok ? name : null),
    openUrl: async (url) => {
      if (url.startsWith('mailto:')) location.href = url;
      else window.open(url, '_blank', 'noopener');
    },
    copy: (text) => navigator.clipboard.writeText(text),
  };
}
