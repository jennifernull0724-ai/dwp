export type FailureKind = 'retryable' | 'permanent';

/**
 * A lost connection, a busy server or a timeout can succeed later, so the phone keeps the work queued and tries again.
 * A rejection (wrong file type, too large, report locked) will fail the same way every time, so it is shown to the
 * foreman to fix instead of being retried forever. Status 0 means the request never reached the server.
 */
export function classifyFailure(status: number): FailureKind {
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500 ? 'retryable' : 'permanent';
}
