# B&P Enterprises — Job Operations

One job record from request through invoicing: **Request a Job Number → Office Job Requests → Assign Job → Foreman daily reports → Office review → Accounting billing → Invoice draft → Sage Intacct (handoff designed, live transfer off).**

Stack: React + Vite + Fluent UI (client), Fastify + SQLite (`node:sqlite`) (server), Vitest (tests). Node 24.

## Run it

```
npm install
npm run dev        # API on :8787, web on :5173 (proxied)
npm test           # 50 tests: permissions, workflow, duplicates, Sage reconcile
npm run build && npm start   # production: one process serves the built app and the API
```

**Explore Demo** on the sign-in screen lists the sample logins. Every demo account uses the password `bp-demo-2026`: `office@demo.bp`, `manager@demo.bp`, `foremana@demo.bp`, `foremanb@demo.bp`, `accounting@demo.bp` (billing authority) and `admin@demo.bp`. They sign in to an isolated in-memory copy of sample data. **Reset demo** restores it. Demo mode does not exist when `NODE_ENV=production`: the routes return 404 and the server refuses to start with a demo database attached.

### Production settings

| Variable | Purpose |
|---|---|
| `NODE_ENV=production` | Turns demo access off, marks the session cookie `Secure` (serve over HTTPS). |
| `BP_DATA_DIR` / `BP_DB_PATH` / `BP_RECEIPT_DIR` | Where the database and private receipt files live. |
| `BP_BOOTSTRAP_ADMIN_EMAIL`, `BP_BOOTSTRAP_ADMIN_PASSWORD` | Creates the first admin on an empty database. Everyone else is added in **Users & Access**. |

## Who can see what (enforced on the server)

- **Foreman** — assigned jobs, and only their own reports, entries and receipts. Never rates, rate sheets or other foremen.
- **Account Manager** — requests job numbers and follows only the jobs they own: report status labels and report contents, no receipts, no pricing, no billing.
- **Office** — job requests, assigning jobs, rate sheets, accepting or returning *submitted* reports, closeout. Never a foreman's draft.
- **Accounting** — *accepted* reports only, for billing. Approving charges and invoices needs **billing authority**, which an admin grants per person.
- **Admin** — users, access and the audit trail. No access to report contents, receipts or billing.

A report is visible only to its author and to the account manager of its job. A draft is visible only to its author. Everything that is not visible returns "not found", so records cannot be discovered by guessing. Every assignment, submission, correction, approval and billing action is written to an append-only audit history.

## Key rules

- **Billing accuracy.** A charge is billed in the approved rate item's own unit. A foreman records *operating hours* separately from *billable hours or days*, and operating hours are never converted into days. A missing or mismatched quantity is sent to accounting. Possible double billing (repeat equipment with no unit number, the same equipment unit or employee overlapping across reports, repeat per diem, the same receipt file behind more than one expense) is flagged on the affected charge only; accounting can approve a legitimate one with a recorded reason, and unrelated charges keep moving. A daily package whose operating hours exceed what it covers is flagged for accounting, because B&P has not decided how T&M applies to the excess.
- **True billing status.** A charge reserved on an unsent draft shows *On Invoice Draft*. It is *Invoiced* only once Sage confirms.
- **Receipt upload recovery.** A receipt that fails to upload shows on its expense with Retry, Remove and Mark Receipt Pending. The report and all entries stay saved. *Waiting to send* appears only for a queued submission that can still go through; *Confirmed submitted* only after the server confirms.

- Customer sign-off (name, title, drawn signature) is required on every daily report.
- Rates are applied from the approved rate-sheet version **effective on the work date**, and the rate and quantity are preserved on each approved charge.
- A charge can sit on only one invoice draft; a repeated submission or invoice request with the same key returns the original instead of creating a second.
- Sage sends use a stable idempotency key. An uncertain result must be **reconciled** with Sage before any retry.

## Before going live

See the decisions list in the project hand-off: Sage Intacct mappings and invoice workflow, the official job-number source, production hosting (database and private receipt storage), and sign-in policy. Live Sage transfer stays disabled until those are confirmed.

Screenshots of the verified workflow are in [docs/screenshots](docs/screenshots).
