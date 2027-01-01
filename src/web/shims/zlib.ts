/** node:zlib for the web build: the four synchronous calls the exporters use. */
import { Buffer } from 'buffer';
import pako from 'pako';

type Opts = { level?: number };
const opts = (o?: Opts) => ({ level: (o?.level ?? 6) as 6 });

const api = {
  deflateSync: (b: Uint8Array, o?: Opts) => Buffer.from(pako.deflate(b, opts(o))),
  inflateSync: (b: Uint8Array) => Buffer.from(pako.inflate(b)),
  deflateRawSync: (b: Uint8Array, o?: Opts) => Buffer.from(pako.deflateRaw(b, opts(o))),
  inflateRawSync: (b: Uint8Array) => Buffer.from(pako.inflateRaw(b)),
};
export default api;
