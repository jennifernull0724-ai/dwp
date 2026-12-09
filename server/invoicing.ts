import { all, get } from './db';
import type { Ctx, JobRow, ReportRow } from './context';
import { round2 } from './context';
import { sheetForDate } from './routes/rateSheets';
import type { ItemRow } from './routes/rateSheets';
import { SHEET_METHODS } from '../shared/constants';
import { normalizeContent } from '../shared/report';

export interface DraftLine {
  kind: string;
  sourceKey: string;
  reportId: string | null;
  expenseId: string | null;
  description: string;
  quantity: number;
  unit: string;
  rate: number | null;
  amount: number;
  itemCode: string | null;
  flag: string | null;
  workDate: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

interface ExpenseSource {
  id: string;
  type: string;
  vendor: string;
  description: string;
  amount: number | null;
  days: number | null;
  employeeName: string;
}

/**
 * Builds invoice lines from the closed job's signed reports and the expenses added afterward.
 * Hours are priced from the rate sheet version in force on each report's work date; anything that cannot be priced
 * confidently is left unpriced and flagged for Accounting instead of guessed.
 */
export function buildDraftLines(ctx: Ctx, job: JobRow): DraftLine[] {
  const reports = all<ReportRow>(ctx.db, "SELECT * FROM reports WHERE job_id = ? AND status = 'Submitted' ORDER BY work_date, number", job.id);
  const lines: DraftLine[] = [];
  const bySheet = SHEET_METHODS.includes(job.approved_pricing) || job.approved_pricing === 'Time & Materials';
  const agreed = ['Won Bid', 'Other'].includes(job.approved_pricing);
  const daily = job.approved_pricing === 'Daily Rate';
  const itemFor = (reportDate: string): ItemRow[] => (job.rate_sheet_id && bySheet ? (sheetForDate(ctx.db, job.rate_sheet_id, reportDate)?.items ?? []) : []);

  const priced = (r: ReportRow, kind: string, entryId: string, description: string, hours: number, wanted: string[], flags: string[] = []): DraftLine => {
    const items = itemFor(r.work_date);
    const item = items.find((i) => wanted.some((w) => w && norm(i.description) === norm(w)));
    const base = { kind, sourceKey: `${r.id}:${entryId}`, reportId: r.id, expenseId: null, description: `${description} (${r.number})`, workDate: r.work_date };
    if (!bySheet || agreed || daily) return { ...base, quantity: hours, unit: 'hr', rate: null, amount: 0, itemCode: null, flag: agreed ? 'Included in the agreed price' : daily ? 'Included in the daily rate' : null, ...{ kind: `${kind}-info` } };
    if (!item) return { ...base, quantity: hours, unit: 'hr', rate: null, amount: 0, itemCode: null, flag: [...flags, 'No matching rate on the sheet'].join('; ') };
    if (item.unit === 'hr') return { ...base, quantity: hours, unit: 'hr', rate: item.rate, amount: round2(hours * item.rate), itemCode: item.code, flag: flags.join('; ') || null };
    if (item.unit === 'day') return { ...base, quantity: 1, unit: 'day', rate: item.rate, amount: round2(item.rate), itemCode: item.code, flag: [...flags, `Sheet bills per day; ${hours} hours worked. Confirm the days.`].join('; ') };
    return { ...base, quantity: hours, unit: 'hr', rate: null, amount: 0, itemCode: item.code, flag: [...flags, `Sheet unit is ${item.unit}, not hours. Set the quantity and rate.`].join('; ') };
  };

  const seenPeople = new Map<string, string>();
  const seenUnits = new Map<string, string>();
  const expenseSeen = new Map<string, string>();

  const expenseLine = (r: ReportRow | null, _jobId: string, x: ExpenseSource, workDate: string | null, viaExpenseId: string | null, label: string): DraftLine => {
    const sourceKey = viaExpenseId ? `expense:${viaExpenseId}` : `${r!.id}:${x.id}`;
    const base = { sourceKey, reportId: r?.id ?? null, expenseId: viaExpenseId, workDate };
    if (x.type === 'Per Diem') {
      const days = x.days ?? 0;
      const item = itemFor(workDate ?? '').find((i) => norm(i.description).includes('per diem'));
      const flag = seenPeople.has(`pd:${norm(x.employeeName)}:${workDate}`) ? 'Per diem for this person and day appears more than once' : null;
      seenPeople.set(`pd:${norm(x.employeeName)}:${workDate}`, label);
      if (agreed) return { ...base, kind: 'PerDiem-info', description: `Per diem: ${x.employeeName} (${label})`, quantity: days, unit: 'day', rate: null, amount: 0, itemCode: null, flag: 'Included in the agreed price' };
      if (!item) return { ...base, kind: 'PerDiem', description: `Per diem: ${x.employeeName} (${label})`, quantity: days, unit: 'day', rate: null, amount: 0, itemCode: null, flag: [flag, 'No per diem rate on the sheet'].filter(Boolean).join('; ') };
      return { ...base, kind: 'PerDiem', description: `Per diem: ${x.employeeName} (${label})`, quantity: days, unit: 'day', rate: item.rate, amount: round2(days * item.rate), itemCode: item.code, flag };
    }
    const amount = x.amount ?? 0;
    const sig = `${x.type}|${norm(x.vendor)}|${amount}|${workDate ?? ''}`;
    const dup = expenseSeen.get(sig);
    expenseSeen.set(sig, label);
    const desc = `${x.type}: ${x.vendor}${x.description ? ` — ${x.description}` : ''} (${label})`;
    if (agreed) return { ...base, kind: 'Expense-info', description: desc, quantity: 1, unit: 'ea', rate: null, amount: 0, itemCode: null, flag: 'Included in the agreed price' };
    // A repeat of the same expense is held at $0 until Accounting confirms it is not a double charge.
    if (dup) return { ...base, kind: 'Expense', description: desc, quantity: 1, unit: 'ea', rate: 0, amount: 0, itemCode: null, flag: `Possible duplicate of the ${x.type} entered on ${dup}. Held at $0 until you confirm.` };
    return { ...base, kind: 'Expense', description: desc, quantity: 1, unit: 'ea', rate: amount, amount: round2(amount), itemCode: null, flag: null };
  };

  for (const r of reports) {
    const c = normalizeContent(JSON.parse(r.content));
    for (const e of c.equipment) {
      const hours = e.billableHours ?? e.totalHours ?? 0;
      const flags: string[] = [];
      if (e.unitNumber) {
        const k = `${norm(e.unitNumber)}:${r.work_date}`;
        if (seenUnits.has(k)) flags.push(`Unit ${e.unitNumber} also appears on ${seenUnits.get(k)} for the same day`);
        seenUnits.set(k, r.number);
      }
      lines.push(priced(r, 'Equipment', e.id, `${e.description}${e.unitNumber ? ` #${e.unitNumber}` : ''}`, hours, [e.description, e.makeModel], flags));
    }
    for (const l of c.labor) {
      const hours = l.billableHours ?? l.totalHours ?? 0;
      const flags: string[] = [];
      const k = `${norm(l.employeeName)}:${r.work_date}`;
      if (seenPeople.has(k)) flags.push(`${l.employeeName} also appears on ${seenPeople.get(k)} for the same day`);
      seenPeople.set(k, r.number);
      lines.push(priced(r, 'Labor', l.id, `${l.classification || 'Labor'}: ${l.employeeName}`, hours, [l.classification], flags));
    }
    for (const m of c.mobDemob) {
      const hours = m.hours ?? 0;
      lines.push(priced(r, 'MobDemob', m.id, `${m.kind === 'Mob' ? 'Mobilization' : 'Demobilization'}: ${m.description}`, hours || (m.mileage ?? 0), [m.description], hours ? [] : [m.mileage ? 'Billed by mileage: confirm the sheet unit' : 'No hours or mileage entered']));
    }
    for (const m of c.materials) {
      const items = itemFor(r.work_date);
      const item = items.find((i) => norm(i.description) === norm(m.description));
      const base = { kind: 'Material', sourceKey: `${r.id}:${m.id}`, reportId: r.id, expenseId: null, description: `${m.description} (${r.number})`, workDate: r.work_date };
      const q = m.quantity ?? 0;
      if (!bySheet || agreed || daily) lines.push({ ...base, kind: 'Material-info', quantity: q, unit: m.unit, rate: null, amount: 0, itemCode: null, flag: agreed ? 'Included in the agreed price' : null });
      else if (item && item.unit === m.unit) lines.push({ ...base, quantity: q, unit: m.unit, rate: item.rate, amount: round2(q * item.rate), itemCode: item.code, flag: null });
      else lines.push({ ...base, quantity: q, unit: m.unit, rate: null, amount: 0, itemCode: item?.code ?? null, flag: item ? `Sheet unit is ${item.unit}, not ${m.unit}` : 'No matching rate on the sheet' });
    }
    for (const x of c.expenses) lines.push(expenseLine(r, job.id, x, r.work_date, null, r.number));
  }

  const extra = all<{ id: string; report_id: string | null; type: string; vendor: string | null; description: string | null; amount: number | null; days: number | null; employee_name: string | null; created_at: string }>(
    ctx.db,
    'SELECT * FROM expenses WHERE job_id = ? ORDER BY created_at',
    job.id,
  );
  for (const e of extra) {
    const r = e.report_id ? get<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE id = ?', e.report_id) ?? null : null;
    lines.push(expenseLine(r, job.id, { id: e.id, type: e.type, vendor: e.vendor ?? '', description: e.description ?? '', amount: e.amount, days: e.days, employeeName: e.employee_name ?? '' }, r?.work_date ?? e.created_at.slice(0, 10), e.id, `added ${e.created_at.slice(0, 10)}`));
  }

  if (agreed) {
    lines.unshift({ kind: 'Agreed', sourceKey: 'agreed', reportId: null, expenseId: null, description: `${job.approved_pricing}${job.pricing_terms ? `: ${job.pricing_terms}` : ''}`, quantity: 1, unit: 'ea', rate: job.pricing_amount, amount: round2(job.pricing_amount ?? 0), itemCode: null, flag: job.pricing_amount == null ? 'No agreed amount on the job' : null, workDate: null });
  }
  if (daily) {
    const days = new Set(reports.map((r) => r.work_date)).size;
    lines.unshift({ kind: 'Daily', sourceKey: 'daily', reportId: null, expenseId: null, description: `Daily rate${job.pricing_terms ? `: ${job.pricing_terms}` : ''}`, quantity: days, unit: 'day', rate: job.pricing_amount, amount: round2(days * (job.pricing_amount ?? 0)), itemCode: null, flag: job.pricing_amount == null ? 'No daily rate on the job' : 'Days are counted from signed reports. Confirm them.', workDate: null });
  }
  return lines;
}
