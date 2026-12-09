import type { ExpenseType } from './constants';

export interface EquipmentEntry {
  id: string;
  unitNumber: string;
  description: string;
  makeModel: string;
  mileage: number | null;
  startTime: string;
  endTime: string;
  mealMinutes: number | null;
  totalHours: number | null;
  billableHours: number | null;
  operatorName: string;
}

export interface LaborEntry {
  id: string;
  employeeName: string;
  classification: string;
  startTime: string;
  endTime: string;
  mealMinutes: number | null;
  totalHours: number | null;
  billableHours: number | null;
  comments: string;
}

export interface MobDemobEntry {
  id: string;
  kind: 'Mob' | 'Demob';
  description: string;
  startTime: string;
  endTime: string;
  mileage: number | null;
  hours: number | null;
  comments: string;
}

export interface MaterialEntry {
  id: string;
  description: string;
  quantity: number | null;
  unit: string;
}

export interface ExpenseEntry {
  id: string;
  type: ExpenseType | '';
  employeeName: string;
  days: number | null;
  vendor: string;
  description: string;
  amount: number | null;
  receiptPending: boolean;
}

export interface SignOff {
  bpSignature?: string;
  bpName: string;
  bpDate: string;
  rrSignature?: string;
  rrName: string;
  rrDate: string;
  rrPhone: string;
}

export interface ReportContent {
  scope: string;
  equipment: EquipmentEntry[];
  labor: LaborEntry[];
  mobDemob: MobDemobEntry[];
  materials: MaterialEntry[];
  expenses: ExpenseEntry[];
  signoff: SignOff;
}

export const MAX_SIGNATURE_CHARS = 300_000;
export const isSignatureData = (v: unknown): v is string => typeof v === 'string' && v.startsWith('data:image/png;base64,') && v.length <= MAX_SIGNATURE_CHARS;

export const emptyContent = (): ReportContent => ({
  scope: '',
  equipment: [],
  labor: [],
  mobDemob: [],
  materials: [],
  expenses: [],
  signoff: { bpName: '', bpDate: '', rrName: '', rrDate: '', rrPhone: '' },
});

/** Works on plain-HTTP phones where crypto.randomUUID is unavailable. */
export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** What is missing before a report can be submitted. A draft may be saved with any of this open. */
export function submissionIssues(c: ReportContent): string[] {
  const out: string[] = [];
  if (!c.scope.trim()) out.push('Describe the daily scope of work.');
  for (const e of c.equipment) {
    if (!e.description.trim()) out.push('Equipment: enter a description.');
    else if (!isNum(e.totalHours) || e.totalHours <= 0) out.push(`${e.description}: enter total hours.`);
  }
  for (const l of c.labor) {
    if (!l.employeeName.trim()) out.push('Labor: enter the employee name.');
    else if (!isNum(l.totalHours) || l.totalHours <= 0) out.push(`${l.employeeName}: enter total hours.`);
  }
  for (const m of c.mobDemob) {
    if (!m.description.trim()) out.push('Mob / Demob: describe the transportation or equipment.');
  }
  for (const m of c.materials) {
    if (!m.description.trim() || !isNum(m.quantity) || m.quantity <= 0) out.push('Materials: enter a description and quantity.');
  }
  for (const x of c.expenses) {
    if (!x.type) out.push('Expense: choose an expense type.');
    else if (x.type === 'Per Diem') {
      if (!x.employeeName.trim()) out.push('Per Diem: enter the employee.');
      if (!isNum(x.days) || x.days <= 0) out.push('Per Diem: enter the eligible days.');
    } else {
      if (!x.vendor.trim()) out.push(`${x.type}: enter the vendor.`);
      if (!isNum(x.amount) || x.amount < 0) out.push(`${x.type}: enter the amount.`);
    }
  }
  const s = c.signoff;
  if (!s.bpSignature) out.push('Sign-off: the B&P employee must sign.');
  if (!s.bpName.trim()) out.push('Sign-off: enter the B&P employee’s printed name.');
  if (!s.bpDate) out.push('Sign-off: enter the B&P signature date.');
  if (!s.rrSignature) out.push('Sign-off: the railroad employee must sign.');
  if (!s.rrName.trim()) out.push('Sign-off: enter the railroad employee’s printed name.');
  if (!s.rrDate) out.push('Sign-off: enter the railroad signature date.');
  if (!s.rrPhone.trim()) out.push('Sign-off: enter the railroad employee’s phone number.');
  return out;
}

/** Server-side guard for content that arrives over the wire. */
export function normalizeContent(raw: unknown): ReportContent {
  const r = (raw ?? {}) as Partial<ReportContent>;
  const arr = <T,>(v: T[] | undefined) => (Array.isArray(v) ? v : []);
  const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const id = (v: unknown) => str(v, 64) || newId();
  const so = (r.signoff ?? {}) as Partial<SignOff>;
  return {
    scope: str(r.scope, 8000),
    equipment: arr(r.equipment).map((e) => ({
      id: id(e.id),
      unitNumber: str(e.unitNumber, 60),
      description: str(e.description, 200),
      makeModel: str(e.makeModel, 120),
      mileage: num(e.mileage),
      startTime: str(e.startTime, 5),
      endTime: str(e.endTime, 5),
      mealMinutes: num(e.mealMinutes),
      totalHours: num(e.totalHours),
      billableHours: num(e.billableHours),
      operatorName: str(e.operatorName, 120),
    })),
    labor: arr(r.labor).map((e) => ({
      id: id(e.id),
      employeeName: str(e.employeeName, 120),
      classification: str(e.classification, 120),
      startTime: str(e.startTime, 5),
      endTime: str(e.endTime, 5),
      mealMinutes: num(e.mealMinutes),
      totalHours: num(e.totalHours),
      billableHours: num(e.billableHours),
      comments: str(e.comments),
    })),
    mobDemob: arr(r.mobDemob).map((e) => ({
      id: id(e.id),
      kind: e.kind === 'Demob' ? 'Demob' : 'Mob',
      description: str(e.description, 300),
      startTime: str(e.startTime, 5),
      endTime: str(e.endTime, 5),
      mileage: num(e.mileage),
      hours: num(e.hours),
      comments: str(e.comments),
    })),
    materials: arr(r.materials).map((e) => ({
      id: id(e.id),
      description: str(e.description, 300),
      quantity: num(e.quantity),
      unit: str(e.unit, 20) || 'ea',
    })),
    expenses: arr(r.expenses).map((e) => ({
      id: id(e.id),
      type: str(e.type, 40) as ExpenseType | '',
      employeeName: str(e.employeeName, 120),
      days: num(e.days),
      vendor: str(e.vendor, 160),
      description: str(e.description, 300),
      amount: num(e.amount),
      receiptPending: e.receiptPending === true,
    })),
    signoff: {
      bpSignature: isSignatureData(so.bpSignature) ? so.bpSignature : undefined,
      bpName: str(so.bpName, 120),
      bpDate: str(so.bpDate, 10),
      rrSignature: isSignatureData(so.rrSignature) ? so.rrSignature : undefined,
      rrName: str(so.rrName, 120),
      rrDate: str(so.rrDate, 10),
      rrPhone: str(so.rrPhone, 40),
    },
  };
}
