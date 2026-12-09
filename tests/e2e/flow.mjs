// Drives the real screens in Chromium against a server started with an isolated BP_DATA_DIR.
// Usage: BASE=http://localhost:8800 node tests/e2e/flow.mjs
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://localhost:8800';
const SHOTS = process.env.SHOTS ?? 'docs/screenshots';
mkdirSync(SHOTS, { recursive: true });
const csv = '/tmp/bp-e2e-rates.csv';
writeFileSync(csv, 'Item,Unit,Price,Code\nTrack Hoe,hr,185.50,EQ1\nFlatbed Truck,hr,95,EQ2\nForeman,hr,72.25,L1\nOperator,hr,68,L2\n');
const pdf = '/tmp/bp-e2e-ticket.pdf';
writeFileSync(pdf, '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

const browser = await chromium.launch();
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const desktop = { width: 1366, height: 820 };
const phone = { width: 390, height: 844 };
let shotNo = 0;

async function login(persona, viewport = desktop) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) console.log('HTTP', r.status(), r.request().method(), r.url().replace(BASE, '')); });
  page.on('pageerror', (e) => console.log('PAGEERROR', persona, e.message));
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Explore Demo' }).click();
  await page.locator('button.persona', { hasText: `${persona}@demo.bp` }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('header.appbar').waitFor();
  return { ctx, page };
}
const shot = async (page, name, full = false) => page.screenshot({ path: join(SHOTS, `${String(++shotNo).padStart(2, '0')}-${name}.png`), fullPage: full });
const tab = async (page, label, key) => { await page.getByRole('link', { name: new RegExp(label) }).click(); await page.waitForURL(new RegExp(`/queue/${key}`)); await settle(page); await page.waitForTimeout(300); };
const text = (page) => page.locator('body').innerText();
const settle = (page) => page.waitForLoadState('networkidle');

// 1. Role homes: every demo role signs in and sees empty records
const homes = { admin: 'People & Access', accounting: 'Job Requests', manager: 'Request a Job Number', whitehat: 'Request a Job Number', employee1: 'Create Daily Work Report', employee2: 'Create Daily Work Report' };
for (const [p, expect] of Object.entries(homes)) {
  const { ctx, page } = await login(p, p.startsWith('employee') ? phone : desktop);
  await settle(page);
  const t = await text(page);
  check(`${p} home opens (${expect})`, t.includes(expect));
  if (p === 'accounting') {
    for (const k of ['requests', 'open', 'closed', 'invoices', 'sheets']) {
      const c = (await page.getByTestId(`count-${k}`).innerText()).trim();
      check(`accounting ${k} count starts at 0`, c === '0', c);
    }
  }
  if (p === 'employee1') check('employee home has no browsable job list', !/\bBP-|Job #/.test(t) && t.includes('My Open Jobs'));
  await shot(page, `home-${p}`);
  await ctx.close();
}

// 2. Whitehat requests a job number
const wh = await login('whitehat');
await wh.page.getByRole('button', { name: 'Request a Job Number' }).click();
const p = wh.page;
await p.getByLabel('Customer company').fill('Union Pacific Railroad');
await p.getByLabel('Customer contact').fill('Pat Gomez');
await p.getByLabel('Customer phone').fill('555-0100');
await p.getByLabel('Customer email').fill('pat@up.example');
await p.getByLabel('Date of work').fill(new Date().toISOString().slice(0, 10));
await p.getByLabel('White Hat name').fill('Whitney Hale');
await p.getByRole('textbox', { name: 'Location' }).fill('Mile 12, Yard 4, Houston TX');
await p.getByLabel('Scope').fill('Clear derailment debris and restore track at yard 4.');
await p.getByLabel('Requested pricing').selectOption('Rate Sheet');
await p.getByLabel('Work type').selectOption({ label: 'ER' });
await p.getByLabel('Office location').selectOption('Other');
await p.getByRole('button', { name: 'Submit Request' }).click();
await p.waitForTimeout(500);
check('Other office location requires text', (await text(p)).toLowerCase().includes('office'));
await shot(p, 'request-validation');
await p.getByLabel('Other office location').fill('Houston');
await shot(p, 'request-form', true);
await p.getByRole('button', { name: 'Submit Request' }).click();
await p.waitForURL('**/my');
await settle(p);
await p.getByText('Union Pacific Railroad').first().waitFor();
check('request appears on requester home', (await text(p)).includes('Union Pacific Railroad'));
await shot(p, 'my-jobs-with-request');

// 3. Accounting: request more info, requester resubmits, import rate sheet, assign
const ac = await login('accounting');
const a = ac.page;
await tab(a, 'Job Requests', 'requests');
await a.locator('.list-row').first().click();
await a.getByLabel('Note to the requester').fill('Please confirm the PO and railroad contact.');
await a.getByRole('button', { name: 'Request More Information' }).click();
await settle(a);
check('request now Needs Information', (await text(a)).includes('Needs Information'));
await shot(a, 'accounting-request-more-info');

await p.reload(); await settle(p);
await p.getByRole('button', { name: 'Update and resubmit' }).click();
await p.waitForTimeout(500);
check('requester sees accounting note', (await text(p)).includes('confirm the PO'));
await p.getByLabel('Scope').fill('Clear derailment debris and restore track at yard 4. PO 7781 confirmed.');
await p.getByRole('button', { name: 'Update and Resubmit' }).click();
await p.waitForURL('**/my');
await a.reload(); await settle(a);
check('resubmitted request keeps its number', (await text(a)).includes('JR-'));
const reqNo = (await text(a)).match(/JR-\d+/)?.[0];
check('only one request exists after resubmit', (await a.locator('.list-row').count()) === 1);

// rate sheet import
await tab(a, 'Rate Sheets', 'sheets');
await a.getByRole('button', { name: 'Import Rate Sheet' }).click();
await a.locator('input[type=file]').setInputFiles(csv);
await settle(a);
await shot(a, 'rate-sheet-import-mapping');
await a.getByRole('button', { name: 'Preview lines' }).click();
await a.getByLabel('Sheet name').fill('UP Class I 2026');
await a.getByLabel('Effective date').fill('2026-01-01');
await a.getByRole('textbox', { name: 'Customer' }).fill('Union Pacific Railroad');
await shot(a, 'rate-sheet-import-preview', true);
await a.getByRole('button', { name: 'Save Rate Sheet' }).click();
await settle(a);
await a.waitForTimeout(600);
check('imported rate sheet is listed', (await text(a)).includes('UP Class I 2026'));
await shot(a, 'rate-sheets');

// assign
await tab(a, 'Job Requests', 'requests');
await a.locator('.list-row').first().click();
await a.getByLabel('Official job number').fill('JN-24001');
await a.getByLabel('Final pricing method').selectOption('Class I Rate Sheet');
await a.getByLabel('Rate sheet').selectOption({ label: 'UP Class I 2026' });
await shot(a, 'accounting-assign');
const assign = a.getByRole('button', { name: /Assign Job Number/ });
await assign.click();
await settle(a);
await a.waitForTimeout(600);
check('job number assigned', (await text(a)).includes('Job number assigned'));
await tab(a, 'Open Jobs', 'open');
await settle(a);
check('exactly one open job', (await a.locator('.list-row').count()) === 1);
check('open count is 1', (await a.getByTestId('count-open').innerText()).trim() === '1');
await shot(a, 'accounting-open-jobs');

// 4. Employee DWR
const e1 = await login('employee1', phone);
const e = e1.page;
await e.getByRole('button', { name: 'Create Daily Work Report' }).click();
await e.getByLabel('Job number').fill('JN-99999');
await e.getByRole('button', { name: 'Find job' }).click();
await settle(e);
check('wrong number does not find a job', (await text(e)).includes('No open job'));
await e.getByLabel('Job number').fill('JN-24001');
await e.getByRole('button', { name: 'Find job' }).click();
await e.getByLabel('Daily scope of work').waitFor();
await e.getByLabel('Daily scope of work').fill('Removed debris, reset 200 ft of track.');
await e.getByRole('button', { name: 'Add equipment' }).click();
await e.getByLabel('Description').first().fill('Track Hoe');
await e.getByLabel('Start time').first().fill('07:00');
await e.getByLabel('End time').first().fill('15:00');
await e.getByLabel('Total hours').first().fill('8');
await e.getByRole('button', { name: 'Add labor' }).click();
await e.getByLabel('Employee name').fill('Mike Dawson');
await e.getByLabel('Classification').selectOption('Foreman');
await e.getByLabel('Total hours').nth(1).fill('8');
await e.getByRole('button', { name: /Add Mob/ }).click();
await e.getByLabel('Transportation / equipment').fill('Lowboy to site');
await e.getByRole('spinbutton', { name: 'Hours', exact: true }).last().fill('1');
await e.getByRole('button', { name: 'Add material' }).click();
await e.getByLabel('Description').last().fill('Ballast');
await e.getByLabel('Quantity').fill('12');
await e.getByRole('button', { name: 'Add expense' }).click();
await e.getByLabel('Expense type').selectOption('Fuel');
await e.getByLabel('Vendor').fill('Shell');
await e.getByLabel('Amount').fill('142.18');
await e.getByLabel('Receipt Pending').check();
await shot(e, 'dwr-phone-form', true);
// supporting document
await e.locator('input[type=file]').first().setInputFiles(pdf);
await settle(e);
// try to submit unsigned
await e.getByRole('button', { name: 'Submit Report' }).click();
await e.waitForTimeout(600);
check('submit without signatures is refused', !(await e.url()).includes('/my-open') && /sign/i.test(await text(e)));
await shot(e, 'dwr-submit-blocked', true);
await e.getByRole('button', { name: 'Save Draft' }).click();
await settle(e);
await e.waitForTimeout(500);
// sign-off
async function sign(page, idx) {
  const c = page.locator('canvas').nth(idx);
  await c.scrollIntoViewIfNeeded();
  const b = await c.boundingBox();
  await page.mouse.move(b.x + 20, b.y + 30); await page.mouse.down();
  await page.mouse.move(b.x + 120, b.y + 60, { steps: 6 }); await page.mouse.move(b.x + 200, b.y + 25, { steps: 6 }); await page.mouse.up();
}
await sign(e, 0); await sign(e, 1);
const today = new Date().toISOString().slice(0, 10);
const names = e.getByLabel('Printed name');
await names.nth(0).fill('Mike Dawson'); await e.locator('input[type=date]').nth(1).fill(today);
await names.nth(1).fill('Pat Gomez'); await e.locator('input[type=date]').nth(2).fill(today);
await e.getByLabel('Railroad employee phone').fill('555-0100');
await shot(e, 'dwr-signoff', true);
await e.getByRole('button', { name: 'Submit Report' }).click();
await settle(e); await e.waitForTimeout(600);
const afterSubmit = await text(e);
check('signed report submits', /submitted/i.test(afterSubmit));
await shot(e, 'dwr-submitted', true);
check('submitted report is read-only', (await e.getByLabel('Daily scope of work').isDisabled()));
await e.goto(`${BASE}/my-open`); await settle(e);
check('employee sees the job in My Open Jobs', (await text(e)).includes('JN-24001'));
await shot(e, 'employee-my-open-jobs');
// add expense later
await e.getByRole('button', { name: 'Add Expense or Document' }).first().click();
await e.getByLabel('Expense type').selectOption('Lodging');
await e.getByLabel('Vendor').fill('Hampton Inn');
await e.getByLabel('Amount').fill('129');
await e.getByLabel('Receipt Pending').check();
await e.getByRole('button', { name: 'Add Expense' }).click();
await settle(e); await e.waitForTimeout(400);
await shot(e, 'add-expense-after-signing', true);

// employee2 cannot see it
const e2 = await login('employee2', phone);
await settle(e2.page);
check('other employee does not see the job', !(await text(e2.page)).includes('JN-24001'));
const direct = await e2.page.request.get(`${BASE}/api/jobs`);
check('other employee API job list is empty', (await direct.json()).jobs.length === 0);

// 5. Close job and invoice
await tab(a, 'Open Jobs', 'open');
await a.locator('.list-row').first().click();
await settle(a);
await shot(a, 'accounting-job-detail', true);
await a.getByRole('button', { name: 'Close Job' }).click();
await settle(a); await a.waitForTimeout(400);
await shot(a, 'accounting-job-closed', true);
await tab(a, 'Closed Jobs', 'closed');
await a.locator('.list-row').first().click();
await a.getByRole('button', { name: 'Prepare Invoice Draft' }).click();
await a.waitForURL('**/queue/invoices/**');
await settle(a);
await shot(a, 'invoice-draft', true);
check('invoice draft built', (await text(a)).includes('INV-'));
const body = await text(a);
check('equipment line priced from rate sheet', body.includes('Track Hoe') && body.includes('$1,484.00'));
check('labor line priced from rate sheet', body.includes('$578.00'));

// check unpriced lines gate sending
const unpriced = a.locator('text=no price yet');
if (await unpriced.count()) {
  // set a rate on the flagged lines
  const rows = a.locator('tr.sel');
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    const r = a.locator('tr.sel').first();
    await r.getByLabel('Rate').fill('50');
    await r.getByRole('button', { name: 'Save' }).click();
    await settle(a); await a.waitForTimeout(300);
  }
}
await shot(a, 'invoice-ready-for-approval', true);
await a.getByRole('button', { name: 'Send for Approval' }).click();
await settle(a); await a.waitForTimeout(400);
check('invoice now Pending Approval', /Pending Approval|Awaiting/i.test(await text(a)));
await shot(a, 'invoice-sent-for-approval', true);

// 6. Requester approves without seeing rates
await wh.page.goto(`${BASE}/approvals`); await settle(wh.page);
await shot(wh.page, 'approvals-list');
await wh.page.locator('.list-row, a, button', { hasText: 'INV-' }).first().click();
await settle(wh.page);
const ap = await text(wh.page);
check('approver sees FINAL TOTAL', /final total/i.test(ap));
check('approver sees no rates', !ap.includes('$185.50') && !ap.includes('$72.25') && !/\bRate\b/.test(ap));
await shot(wh.page, 'approval-detail', true);
await wh.page.getByRole('button', { name: 'Approve', exact: true }).click();
await settle(wh.page); await wh.page.waitForTimeout(400);
await shot(wh.page, 'approval-approved');
await a.reload(); await settle(a);
const after = await text(a);
check('invoice Ready to Send after one approval', after.includes('Ready to Send'));
check('demo shows Sage disabled, no fake confirmation', after.includes('Live Sage Intacct is disabled') && !/confirmation|reference/i.test(after.replace('Live Sage Intacct is disabled', '')));
check('Send to Sage button disabled in demo', await a.getByRole('button', { name: 'Send to Sage Intacct' }).isDisabled());
await shot(a, 'invoice-ready-to-send', true);

// 7. Admin sees no pricing
const ad = await login('admin');
await ad.page.getByRole('link', { name: 'Jobs' }).click();
await settle(ad.page);
await shot(ad.page, 'admin-jobs');
await ad.page.locator('a', { hasText: 'JN-24001' }).click();
await settle(ad.page);
const adm = await text(ad.page);
check('admin job view hides rates and pricing', !adm.includes('$185.50') && !adm.includes('Class I Rate Sheet') && !adm.includes('$1,484'));
await shot(ad.page, 'admin-job-no-pricing', true);
const inv = await ad.page.request.get(`${BASE}/api/invoices`);
check('admin cannot read invoices', inv.status() === 403);
const sheets = await ad.page.request.get(`${BASE}/api/rate-sheets`);
check('admin cannot read rate sheets', sheets.status() >= 400);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
