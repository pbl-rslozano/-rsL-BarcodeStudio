/** node:crypto for the web build: random bytes for temporary file names. */
import { Buffer } from 'buffer';

export default { randomBytes: (n: number) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n))) };
