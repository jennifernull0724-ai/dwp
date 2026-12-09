import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { openDb } from './db';
import type { Ctx } from './context';
import { createDiskReceiptStore, createMemoryReceiptStore } from './receipts';
import type { ReceiptStore } from './receipts';
import { createDisabledSage, createFakeSage } from './sage';
import type { SageGateway } from './sage';
import { AttemptLimiter } from './security';

export function createCtx(opts: { dbPath: string; receipts?: ReceiptStore; sage?: SageGateway; demo: boolean; sageEnabled?: boolean; now?: () => Date }): Ctx {
  if (opts.dbPath !== ':memory:') mkdirSync(dirname(opts.dbPath), { recursive: true });
  return {
    db: openDb(opts.dbPath),
    receipts: opts.receipts ?? createMemoryReceiptStore(),
    sage: opts.sage ?? (opts.demo ? createFakeSage() : createDisabledSage()),
    // Live Sage stays off in the demo, and in production until B&P confirms the mappings and workflow.
    sageEnabled: opts.demo ? false : (opts.sageEnabled ?? false),
    demo: opts.demo,
    limiter: new AttemptLimiter(),
    lookupLimiter: new AttemptLimiter(12),
    now: opts.now ?? (() => new Date()),
  };
}

export { createDiskReceiptStore };
