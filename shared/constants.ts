export const ROLES = ['admin', 'accounting', 'manager', 'whitehat', 'employee'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  accounting: 'Accounting',
  manager: 'Account Manager',
  whitehat: 'White Hat',
  employee: 'Employee',
};
/** Account Managers and White Hats share one page and one set of permissions. */
export const isRequesterRole = (r: Role) => r === 'manager' || r === 'whitehat';

export const REQUESTED_PRICING_METHODS = ['Rate Sheet', 'T&M', 'Bid'] as const;
export const APPROVED_PRICING_METHODS = ['Class I Rate Sheet', 'Published Rates', 'Time & Materials', 'Won Bid', 'Daily Rate', 'Other'] as const;
/** Methods that price from an approved rate sheet. */
export const SHEET_METHODS: readonly string[] = ['Class I Rate Sheet', 'Published Rates'];
/** Methods that need an agreed amount and terms. */
export const TERMS_METHODS: readonly string[] = ['Won Bid', 'Daily Rate', 'Other'];

export const WORK_TYPES = ['ER', 'Non-ER (Scheduled Work)'] as const;
export const OFFICE_LOCATIONS = ['Walls', 'Birmingham', 'Nashville', 'Jacksonville', 'Port Allen', 'Other'] as const;

export const EXPENSE_TYPES = [
  'Per Diem',
  'Equipment Rental',
  'Fuel',
  'Materials / Supplies',
  'Lodging',
  'Meals',
  'Tolls / Parking',
  'Disposal Fees',
  'Other',
] as const;
export type ExpenseType = (typeof EXPENSE_TYPES)[number];

export const DOCUMENT_TYPES = ['Receipt', 'Vendor Invoice', 'Rental Ticket', 'Delivery Ticket', 'Other'] as const;
export const LABOR_CLASSIFICATIONS = ['Foreman', 'Operator', 'Laborer', 'Flagger', 'Truck Driver', 'Mechanic', 'Other'] as const;

export const UNITS = ['hr', 'day', 'ea', 'mi', 'ton', 'lf', 'gal'] as const;

export type JobStatus = 'Open' | 'Closed';
export type RequestStatus = 'Submitted' | 'Needs Information' | 'Assigned';
export type ReportStatus = 'Draft' | 'Submitted';
export type InvoiceStatus = 'Draft' | 'Pending Approval' | 'Returned' | 'Ready to Send' | 'Sent';

export const RECEIPT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'] as const;
export const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;
