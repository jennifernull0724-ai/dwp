export interface SageInvoicePayload {
  idempotencyKey: string;
  invoiceNumber: string;
  billTo: string;
  po?: string;
  jobNumber: string;
  total: number;
  lines: { description: string; quantity: number; unit: string; rate: number; amount: number; sourceReport?: string }[];
}

export type SageSendResult =
  | { outcome: 'confirmed'; reference: string }
  | { outcome: 'rejected'; message: string }
  /** The request may or may not have been processed: timeout, dropped connection, 5xx. */
  | { outcome: 'uncertain'; message: string };

export type SageLookupResult = { found: true; reference: string } | { found: false } | { error: string };

/**
 * The seam to Sage Intacct. B&P must confirm the official job-number source, the invoice workflow
 * and the customer / job / item mappings before a live gateway is enabled.
 */
export interface SageGateway {
  readonly live: boolean;
  send(payload: SageInvoicePayload): Promise<SageSendResult>;
  /** Asks Sage whether a prior send with this idempotency key was processed. */
  lookup(idempotencyKey: string): Promise<SageLookupResult>;
}

/** Demo stand-in. Never talks to a real system. `faults` lets tests simulate a timeout after Sage committed. */
export function createFakeSage(): SageGateway & { faults: ('timeout-after-commit' | 'timeout-before-commit' | 'reject')[]; sent: Map<string, SageInvoicePayload> } {
  const sent = new Map<string, SageInvoicePayload>();
  const refs = new Map<string, string>();
  const faults: ('timeout-after-commit' | 'timeout-before-commit' | 'reject')[] = [];
  let n = 0;
  const commit = (p: SageInvoicePayload) => {
    if (!refs.has(p.idempotencyKey)) {
      refs.set(p.idempotencyKey, `SAGE-DEMO-${String(++n).padStart(5, '0')}`);
      sent.set(p.idempotencyKey, p);
    }
    return refs.get(p.idempotencyKey)!;
  };
  return {
    live: false,
    faults,
    sent,
    async send(p) {
      const fault = faults.shift();
      if (fault === 'reject') return { outcome: 'rejected', message: 'Sage rejected the invoice (demo).' };
      if (fault === 'timeout-before-commit') return { outcome: 'uncertain', message: 'Timed out waiting for Sage.' };
      const reference = commit(p);
      if (fault === 'timeout-after-commit') return { outcome: 'uncertain', message: 'Timed out waiting for Sage.' };
      return { outcome: 'confirmed', reference };
    },
    async lookup(key) {
      const reference = refs.get(key);
      return reference ? { found: true, reference } : { found: false };
    },
  };
}

/** Live transfers stay off until B&P completes the mapping and workflow decisions. */
export function createDisabledSage(): SageGateway {
  return {
    live: true,
    async send() {
      return { outcome: 'rejected', message: 'Live Sage Intacct transfer is not enabled yet.' };
    },
    async lookup() {
      return { error: 'Live Sage Intacct transfer is not enabled yet.' };
    },
  };
}
