/** Node globals the shared export code expects; esbuild injects them where they are used. */
export { Buffer } from 'buffer';

export const FONT_PATH = '/~app/fonts/LiberationSans-Regular.ttf';
export const process = { env: { BARCODE_STUDIO_FONT: FONT_PATH } as Record<string, string | undefined>, pid: 1 };

const channel = new MessageChannel();
const waiting: Array<() => void> = [];
channel.port1.onmessage = () => waiting.shift()?.();
export function setImmediate(fn: () => void): void {
  waiting.push(fn);
  channel.port2.postMessage(0);
}
