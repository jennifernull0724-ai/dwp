import { DatabaseSync } from 'node:sqlite';
import { existsSync, renameSync } from 'node:fs';

export type Db = DatabaseSync;
export type Row = Record<string, unknown>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','accounting','manager','whitehat','employee')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  job_id TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_job ON audit(job_id, id);

CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

-- One row per version of a sheet. Versions of the same sheet share a family_id; the version in force on a work date is the latest one effective by then.
CREATE TABLE IF NOT EXISTS rate_sheets (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  customer TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  effective_date TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (family_id, version)
);

CREATE TABLE IF NOT EXISTS rate_items (
  id TEXT PRIMARY KEY,
  sheet_id TEXT NOT NULL REFERENCES rate_sheets(id) ON DELETE CASCADE,
  code TEXT,
  description TEXT NOT NULL,
  unit TEXT NOT NULL,
  rate REAL NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS job_requests (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  requester_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('Submitted','Needs Information','Assigned')),
  company TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  work_date TEXT NOT NULL,
  location TEXT NOT NULL,
  scope TEXT NOT NULL,
  white_hat_name TEXT,
  requested_pricing TEXT NOT NULL,
  work_type TEXT NOT NULL,
  office_location TEXT NOT NULL,
  office_other TEXT,
  submission_key TEXT NOT NULL UNIQUE,
  info_note TEXT,
  job_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Every submission of a request, and every note Accounting sent back, in order. Nothing here is overwritten.
CREATE TABLE IF NOT EXISTS request_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL REFERENCES job_requests(id),
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('Submitted','Information requested','Resubmitted','Assigned')),
  note TEXT,
  snapshot TEXT,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  job_number TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL UNIQUE REFERENCES job_requests(id),
  status TEXT NOT NULL CHECK (status IN ('Open','Closed')),
  company TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  location TEXT NOT NULL,
  scope TEXT NOT NULL,
  work_date TEXT,
  work_type TEXT,
  office_location TEXT,
  white_hat_name TEXT,
  requester_id TEXT NOT NULL REFERENCES users(id),
  customer_po TEXT,
  requested_pricing TEXT,
  approved_pricing TEXT NOT NULL,
  rate_sheet_id TEXT REFERENCES rate_sheets(id),
  pricing_amount REAL,
  pricing_terms TEXT,
  billing_flag TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT
);

-- An employee (or helper) is linked to a job when they first save a draft under its number.
CREATE TABLE IF NOT EXISTS job_members (
  job_id TEXT NOT NULL REFERENCES jobs(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  linked_at TEXT NOT NULL,
  PRIMARY KEY (job_id, user_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  employee_id TEXT NOT NULL REFERENCES users(id),
  entered_by_id TEXT NOT NULL REFERENCES users(id),
  work_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Draft','Submitted')),
  content TEXT NOT NULL,
  submitted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (job_id, employee_id, work_date)
);

-- Expenses added after a report was signed. They link to the report without changing it.
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  report_id TEXT REFERENCES reports(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  entered_by_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  vendor TEXT,
  description TEXT,
  amount REAL,
  employee_name TEXT,
  days REAL,
  receipt_pending INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  report_id TEXT REFERENCES reports(id),
  entry_id TEXT,
  expense_id TEXT REFERENCES expenses(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  uploader_id TEXT NOT NULL REFERENCES users(id),
  doc_type TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS documents_job ON documents(job_id);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
  status TEXT NOT NULL CHECK (status IN ('Draft','Pending Approval','Returned','Ready to Send','Sent')),
  version INTEGER NOT NULL DEFAULT 1,
  total REAL NOT NULL DEFAULT 0,
  approved_version INTEGER,
  bill_to TEXT,
  po TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sage_ref TEXT,
  sage_note TEXT,
  sent_at TEXT
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  kind TEXT NOT NULL,
  source_key TEXT NOT NULL,
  report_id TEXT,
  expense_id TEXT,
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  rate REAL,
  amount REAL NOT NULL,
  item_code TEXT,
  flag TEXT,
  work_date TEXT,
  UNIQUE (invoice_id, source_key)
);

CREATE TABLE IF NOT EXISTS invoice_versions (
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  version INTEGER NOT NULL,
  total REAL NOT NULL,
  lines TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (invoice_id, version)
);

CREATE TABLE IF NOT EXISTS invoice_approvals (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  approver_id TEXT NOT NULL REFERENCES users(id),
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending','Approved','Returned','Cleared')),
  note TEXT,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_at TEXT
);
`;

/** A database made by an earlier release used different roles and tables. It is set aside, untouched, and a fresh one is started. */
function setAsideLegacy(path: string) {
  if (path === ':memory:' || !existsSync(path)) return;
  const probe = new DatabaseSync(path);
  let legacy = false;
  try {
    const row = probe.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as { sql: string } | undefined;
    legacy = !!row && row.sql.includes("'foreman'");
  } finally {
    probe.close();
  }
  if (!legacy) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(path + suffix)) renameSync(path + suffix, `${path}.legacy-${stamp}${suffix}`);
  }
}

export function openDb(path: string): Db {
  setAsideLegacy(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

export const all = <T = Row>(db: Db, sql: string, ...params: unknown[]): T[] =>
  db.prepare(sql).all(...(params as never[])) as unknown as T[];

export const get = <T = Row>(db: Db, sql: string, ...params: unknown[]): T | undefined =>
  db.prepare(sql).get(...(params as never[])) as unknown as T | undefined;

export const run = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).run(...(params as never[]));

/** Runs fn inside a write transaction; rolls back if it throws. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function nextCounter(db: Db, name: string): number {
  run(db, 'INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1', name);
  return get<{ value: number }>(db, 'SELECT value FROM counters WHERE name = ?', name)!.value;
}
