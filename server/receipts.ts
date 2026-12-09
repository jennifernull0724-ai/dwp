import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { MAX_RECEIPT_BYTES } from '../shared/constants';

/**
 * Receipt storage is private: files are only ever read through the API after an
 * authorization check. In production this should be a private object-storage bucket.
 */
export interface ReceiptStore {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | undefined>;
}

export function createMemoryReceiptStore(): ReceiptStore {
  const files = new Map<string, Buffer>();
  return {
    put: async (key, data) => void files.set(key, data),
    get: async (key) => files.get(key),
  };
}

export function createDiskReceiptStore(root: string): ReceiptStore {
  const base = resolve(root);
  const pathFor = (key: string) => {
    const p = resolve(join(base, key));
    if (!p.startsWith(base + sep)) throw new Error('Invalid storage key.');
    return p;
  };
  return {
    async put(key, data) {
      const p = pathFor(key);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, data, { mode: 0o600 });
    },
    async get(key) {
      const p = pathFor(key);
      return existsSync(p) ? readFileSync(p) : undefined;
    },
  };
}

/** Detects the real file type from its first bytes instead of trusting the upload. */
export function sniffMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp' && /heic|heix|mif1|msf1/.test(buf.subarray(8, 12).toString('latin1'))) {
    return 'image/heic';
  }
  return null;
}

export { MAX_RECEIPT_BYTES };
