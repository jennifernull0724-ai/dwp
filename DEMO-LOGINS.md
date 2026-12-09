# Demo logins

These accounts exist **only in demo mode**, on isolated sample data. They do not exist in production, and no real B&P data is behind them.

**Password for every demo account: `bp-demo-2026`**

| Role | Name | Email | What to try |
|---|---|---|---|
| Office | Olivia Hart | `office@demo.bp` | Job Requests → Assign Job, review and return reports |
| Account Manager | Morgan Reed | `manager@demo.bp` | Job Tracker: request a job number, follow daily reports |
| Foreman A | Mike Dawson | `foremana@demo.bp` | My Jobs → Start Today's Report (best on a phone) |
| Foreman B | Rick Alvarez | `foremanb@demo.bp` | A second foreman on the same job |
| Accounting (billing authority) | Aaron Blake | `accounting@demo.bp` | Billing Review, invoice draft, send to demo Sage |
| Admin | Dana Cruz | `admin@demo.bp` | Users & Access, audit history |

## Open the demo

```
npm install
npm run dev
```

Then open http://localhost:5173, click **Explore Demo**, tap an account and **Sign in**.
**Reset demo** (top bar) restores the sample data.

## Real accounts

Production accounts are created by an admin under **Users & Access**. The first admin comes from the `BP_BOOTSTRAP_ADMIN_EMAIL` and `BP_BOOTSTRAP_ADMIN_PASSWORD` settings. Do not put real passwords in this repository.
