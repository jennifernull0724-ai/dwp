import { join, resolve } from 'node:path';
import { createApp } from './app';
import { createCtx, createDiskReceiptStore } from './boot';
import { bootstrapAdmin, ensureDemoUsers } from './seed';

const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? 8787);
const dataDir = resolve(process.env.BP_DATA_DIR ?? 'data');

const live = createCtx({
  dbPath: process.env.BP_DB_PATH ?? join(dataDir, 'bp.sqlite'),
  receipts: createDiskReceiptStore(process.env.BP_RECEIPT_DIR ?? join(dataDir, 'receipts')),
  // Live Sage Intacct stays off until B&P confirms the job-number source, invoice workflow and mappings.
  sageEnabled: process.env.BP_SAGE_ENABLED === '1',
  demo: false,
});

if (process.env.BP_BOOTSTRAP_ADMIN_EMAIL && process.env.BP_BOOTSTRAP_ADMIN_PASSWORD) {
  const made = bootstrapAdmin(live, process.env.BP_BOOTSTRAP_ADMIN_EMAIL, process.env.BP_BOOTSTRAP_ADMIN_PASSWORD);
  if (made) console.log(`Created the first admin account: ${process.env.BP_BOOTSTRAP_ADMIN_EMAIL}`);
}

// Demo access: a separate database with logins only. Records people enter are kept between restarts. Refused outright in production.
const demoEnabled = !production && process.env.BP_ENABLE_DEMO !== '0';
const demo = demoEnabled
  ? createCtx({
      dbPath: process.env.BP_DEMO_DB_PATH ?? join(dataDir, 'demo.sqlite'),
      receipts: createDiskReceiptStore(process.env.BP_DEMO_RECEIPT_DIR ?? join(dataDir, 'demo-receipts')),
      demo: true,
    })
  : null;
if (demo) ensureDemoUsers(demo);

const app = createApp({ live, demo, production, staticDir: resolve('dist') });
app.listen({ port, host: '0.0.0.0' }).then(() => {
  console.log(`B&P Job Operations API on http://localhost:${port} (${production ? 'production' : 'development'}${demo ? ', demo enabled' : ''})`);
});
