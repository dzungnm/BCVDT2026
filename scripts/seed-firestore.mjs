import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase-applet-config.json'), 'utf8'));
const seedPath = path.join(rootDir, 'data', 'seed_raw', 'bcvdt_2026_seed.json');

if (!fs.existsSync(seedPath)) {
  console.error('Missing seed file:', seedPath);
  process.exit(1);
}

const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const projectId = firebaseConfig.projectId;
const databaseId = firebaseConfig.firestoreDatabaseId;
const accessToken = execSync('gcloud auth print-access-token --quiet', { encoding: 'utf8' }).trim();

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = toFirestoreValue(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function upsertDoc(collection, docId, fieldsObj) {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/${collection}/${encodeURIComponent(docId)}`;
  const body = { fields: {} };
  for (const [k, v] of Object.entries(fieldsObj)) {
    body.fields[k] = toFirestoreValue(v);
  }
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-Goog-User-Project': projectId,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status}): ${errText.slice(0, 300)}`);
  }
}

const year = seed.meta.fiscal_year || 2026;
const now = new Date().toISOString();
const adminEmail = 'dzungnguyen1703@gmail.com';

const chunks = {
  meta: {
    meta: seed.meta,
    audit_stats: seed.audit_stats,
    seg_names: seed.seg_names,
    seg_values: seed.seg_values,
    investors_order: seed.investors_order,
    snapshots: seed.snapshots,
    source_breakdown: seed.source_breakdown,
  },
  projects: {
    projects: seed.projects,
    khv_rows: seed.khv_rows,
  },
  vouchers: {
    c301_summary: seed.c301_summary,
    c205a_rows: seed.c205a_rows,
    f53_summary: seed.f53_summary,
  },
  advances: {
    advance_summary: seed.advance_summary,
  },
  compare: {
    tabmis: {},
    thbc: {},
    notes: {},
  },
};

for (const [chunkType, obj] of Object.entries(chunks)) {
  const payload = JSON.stringify(obj);
  console.log(`Uploading fiscalDatasets/${year}_${chunkType} (${(Buffer.byteLength(payload) / 1024).toFixed(1)} KB)...`);
  await upsertDoc('fiscalDatasets', `${year}_${chunkType}`, {
    fiscalYear: year,
    chunkType,
    updatedAt: now,
    updatedBy: adminEmail,
    payload,
  });
}

console.log('Uploading accessControl/settings (RBAC users schema)...');
await upsertDoc('accessControl', 'settings', {
  users: [
    {
      email: adminEmail,
      name: 'Quản trị viên',
      role: 'admin',
      units: ['ALL'],
      active: true,
    },
  ],
  updatedAt: now,
});

console.log(`Seeded Firestore (${databaseId}) for fiscal year ${year} successfully!`);
