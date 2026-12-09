import type { ReactNode } from 'react';
import { MessageBar, MessageBarBody } from '@fluentui/react-components';

const TINT = new Set(['Returned', 'Held', 'Flagged', 'Uncertain', 'Declined', 'Waiting to send', 'Receipt Pending']);
const RED = new Set(['Submitted', 'Ready', 'Active', 'Open']);
const DARK = new Set(['Accepted', 'Approved', 'Sent', 'Assigned', 'Invoiced', 'Confirmed submitted']);

export function Chip({ children, tone }: { children: ReactNode; tone?: 'red' | 'tint' | 'dark' | 'outline' }) {
  const key = typeof children === 'string' ? children : '';
  const t = tone ?? (TINT.has(key) ? 'tint' : RED.has(key) ? 'red' : DARK.has(key) ? 'dark' : '');
  return <span className={`chip ${t}`}>{children}</span>;
}

export function Banner({ children, tone, title }: { children?: ReactNode; tone?: 'error' | 'info' | 'success' | 'warning'; title?: string }) {
  return (
    <MessageBar intent={tone ?? 'info'}>
      <MessageBarBody>
        {title && <strong>{title} </strong>}
        {children}
      </MessageBarBody>
    </MessageBar>
  );
}

export function ErrorList({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className="banner red" role="alert">
      <div>
        {messages.length === 1 ? (
          messages[0]
        ) : (
          <ul>
            {messages.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="muted" style={{ padding: 16 }}>{children}</div>;

export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="muted small">{label}</div>
      <div>{children || '—'}</div>
    </div>
  );
}

export function DocList({ docs }: { docs: { id: string; filename: string; docType: string; uploadedBy?: string }[] }) {
  if (!docs.length) return <div className="muted small">No documents.</div>;
  return (
    <ul className="file-list">
      {docs.map((d) => (
        <li key={d.id}>
          <span>
            <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer">
              {d.filename}
            </a>{' '}
            <span className="muted small">
              {d.docType}
              {d.uploadedBy ? ` · ${d.uploadedBy}` : ''}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
