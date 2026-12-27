import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseAdvancesV6Workbook,
  processTabmisFiles,
  processDTKBFiles,
  applyDtkbToAdvances,
} from '../lib/processors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase-applet-config.json'), 'utf8'));

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const yearArg = args.find((a) => a.startsWith('--year='));
const fiscalYear = yearArg ? Number(yearArg.split('=')[1]) : 2026;
const dataDir = args.find((a) => !a.startsWith('--'));

if (!dataDir || !fs.existsSync(dataDir)) {
  console.error('Usage: node scripts/seed-v6-and-tabmis.mjs <dataDir> [--dry-run] [--year=2026]');
  console.error('Expected inside <dataDir>: tong_hop_du_tam_ung_v6.xlsm and tabmis/*.tsv');
  process.exit(1);
}

const v6Path = path.join(dataDir, 'tong_hop_du_tam_ung_v6.xlsm');
const tabmisDir = path.join(dataDir, 'tabmis');
const nv1Path = path.join(dataDir, 'nv1.xlsx');

if (!fs.existsSync(v6Path)) throw new Error(`Missing v6 baseline workbook: ${v6Path}`);
if (!fs.existsSync(tabmisDir)) throw new Error(`Missing tabmis directory: ${tabmisDir}`);

const projectId = firebaseConfig.projectId;
const databaseId = firebaseConfig.firestoreDatabaseId;
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
const MAX_CHUNK_BYTES = 900 * 1024;
const MAX_BACKUPS_PER_YEAR = 5;
const ADMIN_EMAIL = 'dzungnguyen1703@gmail.com';
const CHUNK_TYPES = ['meta', 'projects', 'vouchers', 'advances', 'compare'];

function getToken() {
  return process.env.CLOUDSDK_AUTH_ACCESS_TOKEN || execSync('gcloud auth print-access-token --quiet', { encoding: 'utf8' }).trim();
}

function toFsVal(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFsVal) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = toFsVal(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsVal(v) {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsVal);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsVal(val);
    return out;
  }
  return null;
}

function fromFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc.fields || {})) out[k] = fromFsVal(v);
  return out;
}

async function fsGet(token, collection, docId) {
  const res = await fetch(`${FS_BASE}/${collection}/${encodeURIComponent(docId)}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Goog-User-Project': projectId },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore GET ${collection}/${docId} failed (${res.status})`);
  return fromFsDoc(await res.json());
}

async function fsSet(token, collection, docId, fieldsObj) {
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj)) fields[k] = toFsVal(v);
  const res = await fetch(`${FS_BASE}/${collection}/${encodeURIComponent(docId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Goog-User-Project': projectId,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status}): ${(await res.text()).slice(0, 240)}`);
}

async function fsDelete(token, collection, docId) {
  const res = await fetch(`${FS_BASE}/${collection}/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}`, 'X-Goog-User-Project': projectId },
  });
  if (!res.ok && res.status !== 404) throw new Error(`Firestore DELETE ${collection}/${docId} failed (${res.status})`);
}

async function fsList(token, collection, pageSize = 100) {
  const res = await fetch(`${FS_BASE}/${collection}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Goog-User-Project': projectId },
  });
  if (!res.ok) throw new Error(`Firestore LIST ${collection} failed (${res.status})`);
  const d = await res.json();
  return (d.documents || []).map((doc) => ({ id: doc.name.split('/').pop(), data: fromFsDoc(doc) }));
}

function assertSize(label, str) {
  const bytes = Buffer.byteLength(str, 'utf8');
  console.log(`  SIZE ${label}: ${(bytes / 1024).toFixed(1)} KB (${bytes} bytes)`);
  if (bytes > MAX_CHUNK_BYTES) {
    throw new Error(`Chunk ${label} exceeds ${(MAX_CHUNK_BYTES / 1024).toFixed(0)} KB Firestore safety limit (${bytes} bytes)!`);
  }
  return bytes;
}

async function main() {
  const token = getToken();
  console.log(`Mode: ${dryRun ? 'DRY-RUN (no Firestore writes)' : 'LIVE RESEED'} | Project: ${projectId} | DB: ${databaseId} | Year: ${fiscalYear}`);

  // 1. Load existing live chunks to preserve projects/khv_ledger/vouchers/notes/thbc/investorOverrides
  const chunks = {};
  for (const cType of CHUNK_TYPES) {
    const doc = await fsGet(token, 'fiscalDatasets', `${fiscalYear}_${cType}`);
    if (!doc) throw new Error(`Missing existing live chunk fiscalDatasets/${fiscalYear}_${cType}`);
    chunks[cType] = JSON.parse(doc.payload || '{}');
  }

  const projects = chunks.projects?.projects || [];
  const khvLedgerRows = chunks.projects?.khv_ledger?.rows?.length || 0;
  console.log(`Existing live state: ${projects.length} projects, ${khvLedgerRows} khv_ledger rows, ${(chunks.vouchers?.c301_summary || []).length} c301 groups, ${(chunks.vouchers?.f53_summary || []).length} f53 groups.`);

  const codeToInvestor = {};
  for (const pj of projects) {
    if (pj.code && pj.investor) codeToInvestor[pj.code] = pj.investor;
  }
  const existingOverrides = { ...(chunks.advances?.investorOverrides || {}) };

  // 2. Parse v6 baseline workbook
  const v6Buf = fs.readFileSync(v6Path);
  const v6Res = parseAdvancesV6Workbook(
    { originalname: '1. Tong_hop_tam_ung_hoan_chinh-v6 - 7-12.xlsm', buffer: v6Buf },
    { fiscalYear, codeToInvestor, investorOverrides: existingOverrides, unit: 'nv1' }
  );
  console.log('Parsed v6 baseline:', JSON.stringify(v6Res.baseline));
  if (v6Res.baseline.totalOpenVnd !== 1438457341368) {
    throw new Error(`v6 totalOpenVnd mismatch: got ${v6Res.baseline.totalOpenVnd}, expected 1438457341368`);
  }
  if (v6Res.groups.length !== 146) {
    throw new Error(`v6 group count mismatch: got ${v6Res.groups.length}, expected 146`);
  }
  const missingInvCount = v6Res.groups.filter((g) => !g.investor || g.investor.includes('Chưa xác định')).length;
  console.log(`  v6 groups missing investor (editable inline in Tab 3): ${missingInvCount}`);
  console.log(`  v6 aux dedupKeys: ${(v6Res.aux?.dedupKeys || []).length}`);

  // 3. Parse Tabmis 6 TSV files
  const tsvNames = fs.readdirSync(tabmisDir).filter((n) => n.toLowerCase().endsWith('.tsv')).sort();
  if (!tsvNames.length) throw new Error(`No .tsv files in ${tabmisDir}`);
  const tsvFiles = tsvNames.map((name) => ({ originalname: name, buffer: fs.readFileSync(path.join(tabmisDir, name)) }));
  const tabmisRes = processTabmisFiles(tsvFiles, { fiscalYear });
  const unmappedKbnn = Object.values(tabmisRes.byKbnnSummary || {}).filter((x) => x.unit === 'unknown');
  console.log('Parsed Tabmis:', JSON.stringify({
    files: tsvNames,
    totalRows: tabmisRes.totalRows,
    nonZeroRows: tabmisRes.nonZeroRows,
    projects: Object.keys(tabmisRes.byProject || {}).length,
    unitProjects: Object.keys(tabmisRes.byUnitProject || {}).length,
    kbnns: Object.keys(tabmisRes.byKbnnSummary || {}).sort(),
    odaEntries: Object.keys(tabmisRes.odaByProject || {}).length,
    ckcTotalVnd: tabmisRes.ckcTotalVnd,
    totalTtVnd: tabmisRes.totalTtVnd,
    unmappedNonZero: unmappedKbnn.length,
  }));
  if (unmappedKbnn.length > 0) {
    throw new Error(`Found unmapped KBNN codes in Tabmis: ${unmappedKbnn.map((x) => x.kbnn).join(', ')}`);
  }

  // 4. Optional read-only check of post-cutoff NV1 DTKB vouchers (does NOT mutate v6 baseline!)
  if (fs.existsSync(nv1Path)) {
    const dtkbRes = processDTKBFiles([{ originalname: 'nv1.xlsx', buffer: fs.readFileSync(nv1Path) }]);
    const sim = applyDtkbToAdvances(
      { baseline: v6Res.baseline, groups: v6Res.groups, pendingReview: { missingHmTm: [], unmatchedYear: [], dcPending: [] }, investorOverrides: existingOverrides, auditEvents: [] },
      dtkbRes.advanceVouchers || [],
      { fiscalYear, cutoffDate: v6Res.baseline.maxVoucherDate, codeToInvestor, auxDedupKeys: v6Res.aux?.dedupKeys || [], trackedUnits: ['nv1'] }
    );
    console.log('Read-only NV1 post-cutoff DTKB preview (NOT applied to seed baseline):', JSON.stringify({
      cutoff: v6Res.baseline.maxVoucherDate,
      tu: sim.preview.appliedTu.length,
      tuVnd: sim.preview.appliedTu.reduce((s, x) => s + x.amtVnd, 0),
      hu: sim.preview.appliedHu.length,
      huVnd: sim.preview.appliedHu.reduce((s, x) => s + x.amtVnd, 0),
      nt: sim.preview.appliedNt.length,
      ntVnd: sim.preview.appliedNt.reduce((s, x) => s + x.amtVnd, 0),
      skippedDuplicates: sim.preview.skippedDuplicates,
      missingHmTm: sim.preview.missingHmTm.length,
      unmatchedYear: sim.preview.unmatchedYear.length,
      dcPending: sim.preview.dcPending.length,
    }));
  }

  // 5. Build target payloads (preserving projects, vouchers, thbc, notes, investorOverrides)
  const nowIso = new Date().toISOString();
  const nextAdvances = {
    baseline: v6Res.baseline,
    groups: v6Res.groups,
    pendingReview: { missingHmTm: [], unmatchedYear: [], dcPending: [] },
    investorOverrides: existingOverrides,
    auditEvents: [
      {
        ts: nowIso,
        kind: 'BASELINE',
        soCT: v6Res.baseline.sourceFile,
        hmTm: `${v6Res.baseline.openGroupCount} nhóm còn dư`,
        maNDKT: '',
        amtVnd: v6Res.baseline.totalOpenVnd,
        ngayCT: v6Res.baseline.refDate,
      },
    ],
    advance_summary: v6Res.advanceSummary,
  };
  const nextAux = v6Res.aux || { dedupKeys: [] };
  const tabmisMeta = {
    totalRows: tabmisRes.totalRows,
    nonZeroRows: tabmisRes.nonZeroRows,
    totalKhvVnd: tabmisRes.totalKhvVnd,
    totalTtVnd: tabmisRes.totalTtVnd,
    ckcTotalVnd: tabmisRes.ckcTotalVnd,
    files: tsvNames,
    updatedAt: nowIso,
  };
  const nextCompare = {
    ...(chunks.compare || {}),
    tabmis: tabmisRes.byProject || {},
    tabmisUnitProject: tabmisRes.byUnitProject || {},
    tabmisKbnn: tabmisRes.byKbnnSummary || {},
    tabmisOda: tabmisRes.odaByProject || {},
    tabmisMeta,
    thbc: chunks.compare?.thbc || {},
    notes: chunks.compare?.notes || {},
  };
  const nextMeta = {
    ...(chunks.meta || {}),
    meta: {
      ...(chunks.meta?.meta || {}),
      advance_ref_date: v6Res.baseline.refDate,
      advance_group_count: v6Res.advanceSummary.length,
      tabmis_status: 'loaded',
      last_uploads: {
        ...(chunks.meta?.meta?.last_uploads || {}),
        advances: {
          filename: v6Res.baseline.sourceFile,
          uploadedAt: nowIso,
          uploadedBy: ADMIN_EMAIL,
          groupCount: v6Res.advanceSummary.length,
          refDate: v6Res.baseline.refDate,
          totalOpenVnd: v6Res.baseline.totalOpenVnd,
          target: `fiscalDatasets/${fiscalYear}_advances`,
        },
        tabmis: {
          filename: tsvNames.join(', '),
          uploadedAt: nowIso,
          uploadedBy: ADMIN_EMAIL,
          projectCount: Object.keys(tabmisRes.byProject || {}).length,
          ckcTotalVnd: tabmisRes.ckcTotalVnd,
          target: `fiscalDatasets/${fiscalYear}_compare`,
        },
      },
    },
  };

  console.log('Checking Firestore document payload sizes (limit 900 KB):');
  const sAdv = JSON.stringify(nextAdvances);
  const sAux = JSON.stringify(nextAux);
  const sCmp = JSON.stringify(nextCompare);
  const sMeta = JSON.stringify(nextMeta);
  assertSize(`${fiscalYear}_advances`, sAdv);
  assertSize(`${fiscalYear}_advances_aux`, sAux);
  assertSize(`${fiscalYear}_compare`, sCmp);
  assertSize(`${fiscalYear}_meta`, sMeta);

  if (dryRun) {
    console.log('DRY-RUN PASSED: all invariants & chunk size checks succeeded. No writes performed.');
    return;
  }

  // 6. Backup existing year chunks before writing
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(chunks), 'utf8'), { level: 9 });
  const bkNow = Date.now();
  const bkId = `${fiscalYear}_${bkNow}_${crypto.randomBytes(2).toString('hex')}`;
  await fsSet(token, 'datasetBackups', bkId, {
    fiscalYear,
    createdAt: new Date(bkNow).toISOString(),
    createdBy: ADMIN_EMAIL,
    reason: 'Trước seed mốc gốc Dư tạm ứng v6 & Tabmis 6 TK (v2.3)',
    sizeBytes: gz.length,
    payloadGzipB64: gz.toString('base64'),
  });
  const allBk = await fsList(token, 'datasetBackups', 100);
  const forYear = allBk
    .filter((d) => Number(d.data.fiscalYear) === fiscalYear)
    .sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt)));
  for (const old of forYear.slice(MAX_BACKUPS_PER_YEAR)) {
    await fsDelete(token, 'datasetBackups', old.id);
  }
  console.log(`Created backup: datasetBackups/${bkId} (${(gz.length / 1024).toFixed(1)} KB gzipped).`);

  // 7. Write ONLY advances, advances_aux, compare, meta (preserve projects & vouchers)
  await fsSet(token, 'fiscalDatasets', `${fiscalYear}_advances`, {
    fiscalYear, chunkType: 'advances', updatedAt: nowIso, updatedBy: ADMIN_EMAIL, payload: sAdv,
  });
  await fsSet(token, 'fiscalDatasets', `${fiscalYear}_advances_aux`, {
    fiscalYear, chunkType: 'advances_aux', updatedAt: nowIso, updatedBy: ADMIN_EMAIL, payload: sAux,
  });
  await fsSet(token, 'fiscalDatasets', `${fiscalYear}_compare`, {
    fiscalYear, chunkType: 'compare', updatedAt: nowIso, updatedBy: ADMIN_EMAIL, payload: sCmp,
  });
  await fsSet(token, 'fiscalDatasets', `${fiscalYear}_meta`, {
    fiscalYear, chunkType: 'meta', updatedAt: nowIso, updatedBy: ADMIN_EMAIL, payload: sMeta,
  });

  // 8. Audit log
  const logId = `${bkNow}_${crypto.randomBytes(2).toString('hex')}`;
  await fsSet(token, 'auditLogs', logId, {
    ts: nowIso,
    action: 'SEED_V6_AND_TABMIS',
    actorEmail: ADMIN_EMAIL,
    actorRole: 'admin',
    fiscalYear,
    target: `fiscalDatasets/${fiscalYear}_{advances,advances_aux,compare,meta}`,
    summary: `Reseed mốc gốc v6 (${v6Res.baseline.groupCount} nhóm, ${v6Res.baseline.totalOpenVnd.toLocaleString('vi-VN')} đ) & Tabmis 6 TK (${Object.keys(tabmisRes.byProject || {}).length} mã DA, CKC ${tabmisRes.ckcTotalVnd.toLocaleString('vi-VN')} đ). Backup: ${bkId}`,
  });

  // 9. Read-back verification
  const chkAdv = JSON.parse((await fsGet(token, 'fiscalDatasets', `${fiscalYear}_advances`)).payload);
  const chkCmp = JSON.parse((await fsGet(token, 'fiscalDatasets', `${fiscalYear}_compare`)).payload);
  const chkAux = JSON.parse((await fsGet(token, 'fiscalDatasets', `${fiscalYear}_advances_aux`)).payload);
  const chkProj = JSON.parse((await fsGet(token, 'fiscalDatasets', `${fiscalYear}_projects`)).payload);
  console.log('READ-BACK VERIFIED:', JSON.stringify({
    advTotalOpenVnd: chkAdv.baseline?.totalOpenVnd,
    advGroups: chkAdv.groups?.length,
    advSummary: chkAdv.advance_summary?.length,
    auxDedupKeys: chkAux.dedupKeys?.length,
    tabmisProjects: Object.keys(chkCmp.tabmis || {}).length,
    tabmisUnitProjects: Object.keys(chkCmp.tabmisUnitProject || {}).length,
    tabmisKbnns: Object.keys(chkCmp.tabmisKbnn || {}).length,
    tabmisOda: Object.keys(chkCmp.tabmisOda || {}).length,
    tabmisCkcVnd: chkCmp.tabmisMeta?.ckcTotalVnd,
    preservedProjects: chkProj.projects?.length,
    preservedKhvLedgerRows: chkProj.khv_ledger?.rows?.length,
  }));
}

main().catch((err) => {
  console.error('SEED FAILED:', err.message);
  process.exit(1);
});
