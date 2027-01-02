import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  UNIT_LABELS,
  normalizeUnitCode,
  DEFAULT_REPORT_SOURCES,
  classifySourceCode,
  buildDcReview,
  computeAdvanceAgingFromLots,
  processGDNFiles,
  processDTKBFiles,
  aggregateGdnVouchers,
  aggregateDtkbVouchers,
  diffVoucherLedger,
  applyVoucherLedgerMerge,
  processTraCuuAndEnrich,
  processTabmisFiles,
  processTHBCFile,
  processAdvancesWorkbook,
  parseAdvancesV6Workbook,
  applyDtkbToAdvances,
  computePurgeEligibility,
  deriveAdvanceSummaryFromGroups,
  processKHVFile,
  rebuildProjectsFromLedger,
  fmtDateVN,
  fmtDateISO,
  cleanText,
} from './lib/processors.js';
import { buildEncryptedOfflineHtml } from './lib/offline-builder.js';
import { createBotController } from './lib/chat-bot.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firebaseConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8'));
const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId;
const DEFAULT_ADMIN_EMAIL = 'dzungnguyen1703@gmail.com';
const CHUNK_TYPES = ['meta', 'projects', 'vouchers', 'advances', 'compare'];
export const ALL_UNIT_IDS = ['nv1', 'nv3', 'nv4', 'gd1', 'gd2', 'gd3', 'gd4', 'gd5', 'gd6', 'gd7', 'gd8'];
export const DEFAULT_UNITS_META = Object.freeze([
  { id: 'ALL', label: 'Thái Nguyên' },
  { id: 'nv1', label: 'NV 1' },
  { id: 'nv3', label: 'NV 3' },
  { id: 'nv4', label: 'NV 4' },
  { id: 'gd1', label: 'PGD 1' },
  { id: 'gd2', label: 'PGD 2' },
  { id: 'gd3', label: 'PGD 3' },
  { id: 'gd4', label: 'PGD 4' },
  { id: 'gd5', label: 'PGD 5' },
  { id: 'gd6', label: 'PGD 6' },
  { id: 'gd7', label: 'PGD 7' },
  { id: 'gd8', label: 'PGD 8' },
]);
const ALL_UPLOAD_TYPES = ['khv', 'dtkb', 'gdn', 'advances', 'tabmis', 'thbc'];
export const ALL_TAB_KEYS = ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process', 'demo'];
export const ROLE_DEFAULT_TABS = {
  admin: [...ALL_TAB_KEYS],
  aggregator: ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process'],
  specialist: ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process'],
  leader: ['dashboard', 'reports', 'advances', 'docs'],
};
const MAX_BACKUPS_PER_YEAR = 5;
const STAGE_TTL_MS = 30 * 60 * 1000;
const MAX_STAGED_ITEMS = 15;

export function getAllowedTabsForUser(role, extraTabs = []) {
  if (role === 'admin') return [...ALL_TAB_KEYS];
  const base = ROLE_DEFAULT_TABS[role] || ROLE_DEFAULT_TABS.specialist;
  const extras = Array.isArray(extraTabs)
    ? extraTabs.map((t) => String(t).trim().toLowerCase()).filter((t) => ALL_TAB_KEYS.includes(t))
    : [];
  return Array.from(new Set([...base, ...extras]));
}

function canUserUpload(user, type) {
  if (!user) return false;
  if (user.isAdmin) return true;
  if (user.isAggregator && Array.isArray(user.allowedUploads) && user.allowedUploads.includes(type)) return true;
  return false;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

// ================= CRYPTOGRAPHIC FIREBASE ID TOKEN VERIFICATION (RS256) =================
let certCache = { certs: null, expiresAt: 0 };

async function getFirebaseCerts() {
  const now = Date.now();
  if (certCache.certs && now < certCache.expiresAt) return certCache.certs;
  const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('Failed to fetch Firebase signing certificates');
  const cc = res.headers.get('cache-control') || '';
  const maxAge = Number(cc.match(/max-age=(\d+)/)?.[1] || 3600);
  const certs = await res.json();
  certCache = { certs, expiresAt: now + maxAge * 1000 };
  return certs;
}

function b64urlToBuf(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

async function verifyFirebaseIdToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(b64urlToBuf(headerB64).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(payloadB64).toString('utf8'));

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported JWT algorithm');
  const certs = await getFirebaseCerts();
  const certPem = certs[header.kid];
  if (!certPem) throw new Error('Unknown signing key');

  const verified = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    certPem,
    b64urlToBuf(sigB64)
  );
  if (!verified) throw new Error('Invalid JWT signature');

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== PROJECT_ID) throw new Error('Invalid audience');
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) throw new Error('Invalid issuer');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing subject');
  if (!payload.exp || payload.exp <= nowSec) throw new Error('Token expired');
  if (payload.iat && payload.iat > nowSec + 300) throw new Error('Token issued in future');
  return payload;
}

// ================= AUTHENTICATED FIRESTORE REST CLIENT =================
let gcpTokenCache = { token: null, expiresAt: 0 };

async function getServiceAccessToken() {
  const now = Date.now();
  if (gcpTokenCache.token && now < gcpTokenCache.expiresAt) return gcpTokenCache.token;

  if (process.env.K_SERVICE) {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (!res.ok) throw new Error(`Metadata token fetch failed (${res.status})`);
    const d = await res.json();
    gcpTokenCache = { token: d.access_token, expiresAt: now + Math.max(60, (d.expires_in || 600) - 60) * 1000 };
    return d.access_token;
  }

  const token = execSync('gcloud auth print-access-token --quiet', { encoding: 'utf8' }).trim();
  gcpTokenCache = { token, expiresAt: now + 300_000 };
  return token;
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

const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`;

async function fsGet(collection, docId) {
  const token = await getServiceAccessToken();
  const res = await fetch(`${FS_BASE}/${collection}/${encodeURIComponent(docId)}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Goog-User-Project': PROJECT_ID },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore GET ${collection}/${docId} failed (${res.status})`);
  return fromFsDoc(await res.json());
}

async function fsSet(collection, docId, data) {
  const token = await getServiceAccessToken();
  const fields = {};
  for (const [k, v] of Object.entries(data)) fields[k] = toFsVal(v);
  const res = await fetch(`${FS_BASE}/${collection}/${encodeURIComponent(docId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Goog-User-Project': PROJECT_ID,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status})`);
  return fromFsDoc(await res.json());
}

async function fsDelete(collection, docId) {
  const token = await getServiceAccessToken();
  const res = await fetch(`${FS_BASE}/${collection}/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}`, 'X-Goog-User-Project': PROJECT_ID },
  });
  if (!res.ok && res.status !== 404) throw new Error(`Firestore DELETE ${collection}/${docId} failed (${res.status})`);
  return true;
}

async function fsListCollection(collection, pageSize = 200) {
  const token = await getServiceAccessToken();
  const res = await fetch(`${FS_BASE}/${collection}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Goog-User-Project': PROJECT_ID },
  });
  if (!res.ok) throw new Error(`Firestore LIST ${collection} failed (${res.status})`);
  const d = await res.json();
  return (d.documents || []).map((doc) => ({ id: doc.name.split('/').pop(), data: fromFsDoc(doc) }));
}

// ================= RBAC ACCESS CONTROL & AUDIT LOGS =================
let accessCache = { data: null, expiresAt: 0 };
const loginLogThrottle = new Map();
const normEmail = (e) => String(e || '').trim().toLowerCase();

export function hasFullUnitAccess(user) {
  if (!user) return false;
  if (user.isAdmin) return true;
  const units = Array.isArray(user.units) ? user.units : [];
  if (units.includes('ALL')) return true;
  // Riêng Tổng hợp và Lãnh đạo của NV 1 được xem toàn bộ Khu vực VII
  if ((user.isLeader || user.isAggregator) && units.includes('nv1')) return true;
  return false;
}

export function normalizeUsersList(raw) {
  const map = new Map();
  if (raw && Array.isArray(raw.users)) {
    for (const u of raw.users) {
      const email = normEmail(u.email);
      if (!email.includes('@')) continue;
      const role = ['admin', 'aggregator', 'leader', 'specialist'].includes(u.role) ? u.role : 'specialist';
      const units = Array.isArray(u.units) && u.units.length
        ? Array.from(new Set(u.units
            .map((x) => {
              const s = String(x || '').trim();
              return s.toUpperCase() === 'ALL' ? 'ALL' : s.toLowerCase();
            })
            .filter((x) => x === 'ALL' || ALL_UNIT_IDS.includes(x))))
        : (role === 'admin' ? ['ALL'] : ['nv1']);
      let allowedUploads = [];
      if (role === 'admin') allowedUploads = [...ALL_UPLOAD_TYPES];
      else if (role === 'aggregator') {
        const rawUp = Array.isArray(u.allowedUploads) ? u.allowedUploads : ['khv', 'dtkb'];
        allowedUploads = Array.from(new Set(rawUp.map((x) => String(x).trim().toLowerCase()).filter((x) => ALL_UPLOAD_TYPES.includes(x))));
      }
      const roleDefaults = ROLE_DEFAULT_TABS[role] || ROLE_DEFAULT_TABS.specialist;
      const extraTabs = role === 'admin'
        ? []
        : Array.from(new Set(
            (Array.isArray(u.extraTabs) ? u.extraTabs : [])
              .map((x) => String(x).trim().toLowerCase())
              .filter((x) => ALL_TAB_KEYS.includes(x) && !roleDefaults.includes(x))
          ));
      map.set(email, {
        email,
        name: String(u.name || email.split('@')[0]).slice(0, 120),
        role,
        units: role === 'admin' ? ['ALL'] : (units.length ? units : ['nv1']),
        allowedUploads,
        extraTabs,
        active: u.active !== false,
      });
    }
  } else if (raw) {
    // Auto-migrate legacy { adminEmails, allowedEmails }
    const admins = new Set((raw.adminEmails || []).map(normEmail));
    for (const e of [...(raw.adminEmails || []), ...(raw.allowedEmails || [])]) {
      const email = normEmail(e);
      if (!email.includes('@')) continue;
      const isAdm = admins.has(email);
      map.set(email, {
        email,
        name: isAdm ? 'Quản trị viên' : email.split('@')[0],
        role: isAdm ? 'admin' : 'specialist',
        units: isAdm ? ['ALL'] : ['nv1'],
        allowedUploads: isAdm ? [...ALL_UPLOAD_TYPES] : [],
        extraTabs: [],
        active: true,
      });
    }
  }
  // Always protect DEFAULT_ADMIN_EMAIL as active admin
  map.set(DEFAULT_ADMIN_EMAIL, {
    email: DEFAULT_ADMIN_EMAIL,
    name: map.get(DEFAULT_ADMIN_EMAIL)?.name || 'Quản trị viên',
    role: 'admin',
    units: ['ALL'],
    allowedUploads: [...ALL_UPLOAD_TYPES],
    extraTabs: [],
    active: true,
  });
  return Array.from(map.values());
}

export const DASHBOARD_CHART_KEYS = ['stack', 'source', 'timeseries', 'pct', 'highlights', 'heatmap', 'unitComp', 'slowProjects'];
export const DEFAULT_DASHBOARD_VISIBILITY = Object.freeze({
  stack: true,
  source: true,
  timeseries: true,
  pct: true,
  highlights: true,
  heatmap: true,
  unitComp: true,
  slowProjects: true,
});

export function normalizeDashboardVisibility(raw) {
  const out = {};
  for (const k of DASHBOARD_CHART_KEYS) {
    out[k] = raw && typeof raw === 'object' && typeof raw[k] === 'boolean' ? raw[k] : true;
  }
  return out;
}

export function normalizeReportSources(list) {
  if (!Array.isArray(list)) return [...DEFAULT_REPORT_SOURCES];
  const cleaned = Array.from(new Set(list.map((x) => cleanText(x).replace(/^0+/, '')).filter((x) => /^\d{1,4}$/.test(x) && x !== '0')));
  return cleaned.length ? cleaned.sort((a, b) => Number(a) - Number(b)) : [...DEFAULT_REPORT_SOURCES];
}

async function getAccessControl() {
  const now = Date.now();
  if (accessCache.data && now < accessCache.expiresAt) return accessCache.data;
  const raw = await fsGet('accessControl', 'settings');
  const users = normalizeUsersList(raw);
  const allowedReportSources = Array.isArray(raw?.allowedReportSources) && raw.allowedReportSources.length
    ? normalizeReportSources(raw.allowedReportSources)
    : [...DEFAULT_REPORT_SOURCES];
  const dashboardVisibility = normalizeDashboardVisibility(raw?.dashboardVisibility);
  const data = { users, allowedReportSources, dashboardVisibility, updatedAt: raw?.updatedAt || new Date().toISOString() };
  if (!raw || !Array.isArray(raw.users)) {
    await fsSet('accessControl', 'settings', data);
  }
  accessCache = { data, expiresAt: now + 30_000 };
  return data;
}

async function logAudit({ action, actorEmail, actorRole, fiscalYear = null, target = '', summary = '' }) {
  try {
    const now = Date.now();
    const id = `${now}_${crypto.randomBytes(3).toString('hex')}`;
    await fsSet('auditLogs', id, {
      timestamp: new Date(now).toISOString(),
      action: String(action || '').slice(0, 64),
      actorEmail: normEmail(actorEmail),
      actorRole: String(actorRole || '').slice(0, 32),
      fiscalYear: fiscalYear ? Number(fiscalYear) : 0,
      target: String(target || '').slice(0, 120),
      summary: String(summary || '').slice(0, 400),
    });
  } catch (err) {
    console.warn('Audit log write failed:', err.message);
  }
}

async function authenticateRequest(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Vui lòng đăng nhập để truy cập dữ liệu BCVDT.'), { status: 401 });
  }
  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(authHeader.slice(7).trim());
  } catch (_e) {
    throw Object.assign(new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.'), { status: 401 });
  }
  const email = normEmail(decoded.email);
  const ac = await getAccessControl();
  const entry = ac.users.find((u) => normEmail(u.email) === email);
  if (!entry || entry.active === false) {
    throw Object.assign(
      new Error(`Tài khoản ${email} chưa được cấp quyền hoặc đã bị khóa. Liên hệ Quản trị viên.`),
      { status: 403 }
    );
  }
  const extraTabs = entry.role === 'admin' ? [] : (Array.isArray(entry.extraTabs) ? entry.extraTabs : []);
  const user = {
    uid: decoded.sub,
    email,
    name: decoded.name || entry.name || email,
    role: entry.role,
    units: entry.units,
    allowedUploads: entry.role === 'admin' ? [...ALL_UPLOAD_TYPES] : (entry.allowedUploads || []),
    extraTabs,
    allowedTabs: getAllowedTabsForUser(entry.role, extraTabs),
    isAdmin: entry.role === 'admin',
    isAggregator: entry.role === 'aggregator',
    isLeader: entry.role === 'leader',
    isSpecialist: entry.role === 'specialist',
  };
  const lastLog = loginLogThrottle.get(email) || 0;
  if (Date.now() - lastLog > 15 * 60 * 1000) {
    loginLogThrottle.set(email, Date.now());
    logAudit({ action: 'LOGIN', actorEmail: email, actorRole: user.role, target: 'auth', summary: 'Đăng nhập hệ thống BCVDT' });
  }
  return user;
}

// ================= DATA LOADING, SCOPING & BACKUPS =================
function recomputeSourceBreakdown(projects, c301, scopeUnit = 'nv1') {
  const sb = { xdcb: 0, ht: 0, dat: 0, xoso: 0, tpcp: 0, duphong: 0, oda: 0, vaylai: 0, other: 0, ctmtqg: 0 };
  const pList = scopeUnit === 'ALL'
    ? projects
    : projects.filter((p) => (p.unit || 'nv1') === scopeUnit || (scopeUnit === 'nv1' && Boolean(p.linkedFromKhvLedger)));
  const cList = scopeUnit === 'ALL' ? c301 : c301.filter((v) => (v.u || 'nv1') === scopeUnit);
  for (const p of pList) {
    for (const k of ['xdcb', 'ht', 'dat', 'xoso', 'tpcp', 'duphong', 'oda', 'vaylai', 'other']) {
      if (p.src?.[k]) sb[k] = Number((sb[k] + p.src[k]).toFixed(4));
    }
  }
  sb.ctmtqg = Number(
    cList
      .filter((v) => v.s?.[7] && !['0', '00', '000', '0000'].includes(v.s[7]))
      .reduce((a, v) => a + (Number(v.a) || 0), 0)
      .toFixed(4)
  );
  return sb;
}

export function syncDisbursementsFromVouchers(projects = [], vouchers = {}, fiscalYear = 2026, opts = {}) {
  const {
    mode = 'khv-sync',
    uploadedUnits = null,
    capFilter = '2',
    allowedSources = DEFAULT_REPORT_SOURCES,
    applyDc = true,
  } = opts;
  const yrStr = String(fiscalYear);
  const prevYrStr = String(fiscalYear - 1);
  const unitFilter = uploadedUnits ? new Set(uploadedUnits) : null;
  const allowedSourceSet = Array.isArray(allowedSources)
    ? new Set(allowedSources.map((x) => cleanText(x).replace(/^0+/, '')).filter(Boolean))
    : null;
  const matchesCap = (rawCap) => {
    const cap = String(rawCap ?? '').trim();
    return !capFilter || !cap || cap === capFilter;
  };
  const matchesSource = (rawSrc) => {
    if (!allowedSourceSet) return true;
    const srcNorm = String(rawSrc ?? '').trim().replace(/^0+/, '');
    if (!srcNorm || srcNorm === '0') return false;
    return allowedSourceSet.has(srcNorm);
  };

  // Shared KHV map across ALL units: determines whether a project has only KHV kéo dài (khv25) or only current-year KHV (khv26)
  const sharedKhvMap = new Map();
  for (const p of projects || []) {
    const code = String(p?.code || '').trim();
    if (!code) continue;
    if (!sharedKhvMap.has(code)) sharedKhvMap.set(code, { khv26: 0, khv25: 0 });
    const hk = sharedKhvMap.get(code);
    hk.khv26 += Number(p.khv26) || 0;
    hk.khv25 += Number(p.khv25) || 0;
  }

  const vMap = new Map();
  const c301OdaKeys = new Set();

  const ensureEntry = (u, c, n) => {
    const unit = u || 'nv1';
    const code = String(c || '').trim();
    const key = `${unit}|${code}`;
    if (!vMap.has(key)) {
      vMap.set(key, { u: unit, c: code, n: n || code, tt25: 0, tt26: 0, tt26_dat: 0, tt26_khac: 0, src: {} });
    }
    return vMap.get(key);
  };
  const resolveYearBucket = (code, vYear) => {
    const hk = sharedKhvMap.get(String(code || '').trim());
    if (hk) {
      if (hk.khv26 <= 1e-6 && hk.khv25 > 1e-6) return '25';
      if (hk.khv25 <= 1e-6 && hk.khv26 > 1e-6) return '26';
    }
    return String(vYear) === yrStr ? '26' : '25';
  };
  const applyAmt = (g, amt, vYear, bkt) => {
    if (!Number.isFinite(amt) || Math.abs(amt) < 1e-12) return;
    g.src[bkt] = Number(((g.src[bkt] || 0) + amt).toFixed(6));
    if (resolveYearBucket(g.c, vYear) === '26') {
      g.tt26 = Number((g.tt26 + amt).toFixed(6));
      if (bkt === 'dat') g.tt26_dat = Number((g.tt26_dat + amt).toFixed(6));
      else g.tt26_khac = Number((g.tt26_khac + amt).toFixed(6));
    } else {
      g.tt25 = Number((g.tt25 + amt).toFixed(6));
    }
  };

  // NOTE: C302 (c302_rows) is strictly for Dư tạm ứng 3-6-9 and MUST NOT be summed into Tab 1 / Tab 2 disbursements.
  for (const v of vouchers?.c301_summary || []) {
    if (!v?.c || !matchesCap(v.s?.[2]) || !matchesSource(v.s?.[9])) continue;
    const u = v.u || 'nv1';
    const srcNorm = String(v.s?.[9] || '').trim().replace(/^0+/, '');
    if (srcNorm === '53' || srcNorm === '54') {
      c301OdaKeys.add(`${u}|${String(v.c).trim()}|${srcNorm}|${String(v.y || '')}`);
    }
    applyAmt(ensureEntry(u, v.c, v.n), Number(v.a) || 0, v.y, classifySourceCode(v.s?.[9]) || 'other');
  }
  const cyDecisions = vouchers?.cross_year_decisions || {};
  const processedDcC205aKeys = new Set();

  const applyDirectDecision = (v, kind, targetAction) => {
    const u = v.u || 'nv1';
    const code = String(v.c || '').trim();
    if (!code) return;
    const rawAmt = Number(v.a) || 0;
    const signedDelta = kind === 'C205a' ? (rawAmt > 0 ? -rawAmt : rawAmt) : rawAmt;
    const bkt = classifySourceCode(v.srcCode || v.s?.[9]) || 'other';
    const g = ensureEntry(u, code, v.n);
    g.src[bkt] = Number(((g.src[bkt] || 0) + signedDelta).toFixed(6));
    if (targetAction === 'tt26') {
      g.tt26 = Number((g.tt26 + signedDelta).toFixed(6));
      if (bkt === 'dat') g.tt26_dat = Number((g.tt26_dat + signedDelta).toFixed(6));
      else g.tt26_khac = Number((g.tt26_khac + signedDelta).toFixed(6));
    } else if (targetAction === 'tt25') {
      g.tt25 = Number((g.tt25 + signedDelta).toFixed(6));
    }
  };

  if (applyDc !== false) {
    for (const v of vouchers?.dc_rows || []) {
      if (!v?.c) continue;
      const key = crossYearVoucherKey({ ...v, kind: 'DC' });
      const dec = cyDecisions[key];
      if (dec?.action === 'skip' || dec?.action === 'delete') {
        processedDcC205aKeys.add(key);
        continue;
      }
      if (dec?.action === 'tt26' || dec?.action === 'tt25') {
        applyDirectDecision(v, 'DC', dec.action);
        processedDcC205aKeys.add(key);
        continue;
      }
      if (!matchesCap(v.s?.[2]) || !matchesSource(v.s?.[9])) continue;
      const code = String(v.c).trim();
      const hk = sharedKhvMap.get(code);
      const isKdOnly = Boolean(hk && hk.khv26 <= 1e-6 && hk.khv25 > 1e-6);
      const hasKdPrevYr = Boolean(hk && hk.khv25 > 1e-6 && String(v.y) === prevYrStr);
      if (String(v.y) !== yrStr && !isKdOnly && !hasKdPrevYr) continue;
      applyAmt(ensureEntry(v.u, code, v.n), Number(v.a) || 0, v.y, classifySourceCode(v.s?.[9]) || 'other');
      processedDcC205aKeys.add(key);
    }
  }
  for (const v of vouchers?.c205a_rows || []) {
    if (!v?.c) continue;
    const key = crossYearVoucherKey({ ...v, kind: 'C205a' });
    const dec = cyDecisions[key];
    if (dec?.action === 'skip' || dec?.action === 'delete') {
      processedDcC205aKeys.add(key);
      continue;
    }
    if (dec?.action === 'tt26' || dec?.action === 'tt25') {
      applyDirectDecision(v, 'C205a', dec.action);
      processedDcC205aKeys.add(key);
      continue;
    }
    // Keep default C205a strictly same-year; cross-year C205a requires explicit user approval.
    if (String(v.y) !== yrStr || !matchesCap(v.s?.[2]) || !matchesSource(v.s?.[9])) continue;
    const rawAmt = Number(v.a) || 0;
    const signedDelta = rawAmt > 0 ? -rawAmt : rawAmt;
    applyAmt(ensureEntry(v.u, v.c, v.n), signedDelta, v.y, classifySourceCode(v.s?.[9]) || 'other');
    processedDcC205aKeys.add(key);
  }
  for (const v of vouchers?.f53_summary || []) {
    if (!v?.c || !matchesCap(v.cap) || !matchesSource(v.t)) continue;
    const u = v.u || 'nv1';
    const code = String(v.c).trim();
    const srcNorm = String(v.t || '').trim().replace(/^0+/, '');
    const y = String(v.y || '');
    if (c301OdaKeys.has(`${u}|${code}|${srcNorm}|${y}`)) continue;
    applyAmt(ensureEntry(u, code, v.n), Number(v.a) || 0, y, classifySourceCode(srcNorm) || 'other');
  }

  // Fallback for standalone cross_year_vouchers entries not already present in dc_rows / c205a_rows (prevents double-counting)
  for (const v of vouchers?.cross_year_vouchers || []) {
    if (!v?.c) continue;
    const key = crossYearVoucherKey(v);
    if (processedDcC205aKeys.has(key)) continue;
    const dec = cyDecisions[key];
    if (!dec || (dec.action !== 'tt26' && dec.action !== 'tt25')) continue;
    applyDirectDecision(v, v.kind || 'DC', dec.action);
  }

  const realInvestorByCode = new Map();
  for (const op of projects || []) {
    const c = String(op?.code || '').trim();
    if (c && op.investor && !isFakeUnitInvestor(op.investor)) {
      realInvestorByCode.set(c, op.investor);
    }
  }

  const remaining = new Map(vMap);
  const pgdCodes = new Set();
  for (const op of projects || []) {
    if ((op.unit || 'nv1') !== 'nv1' && op.code) pgdCodes.add(String(op.code).trim());
  }
  for (const g of vMap.values()) {
    if (g.u !== 'nv1' && g.c) pgdCodes.add(g.c);
  }
  let syncedCount = 0;
  let resetCount = 0;
  let addedCount = 0;
  const warnings = [];

  const nextProjects = (projects || []).map((orig) => {
    const p = { ...orig };
    const u = p.unit || 'nv1';
    const code = String(p.code || '').trim();
    const key = code ? `${u}|${code}` : '';
    const inScope = !unitFilter || unitFilter.has(u);

    if (!code || !inScope) return p;

    if (vMap.has(key)) {
      const g = vMap.get(key);
      remaining.delete(key);
      if (p.manualDisb === true) {
        warnings.push({
          kind: 'MANUAL_PROTECTED',
          unit: u,
          code,
          name: p.name || code,
          prevTt26: Number(p.tt26) || 0,
          voucherTt26: g.tt26,
          prevTt25: Number(p.tt25) || 0,
          voucherTt25: g.tt25,
          note: p.manualDisbNote || 'Dự án cần nhập số thủ công — giữ nguyên số hiện có, cần rà soát bổ sung',
        });
        return p;
      }
      const prevTt26 = Number(p.tt26) || 0;
      const prevTt25 = Number(p.tt25) || 0;
      const changed =
        Math.abs(prevTt26 - g.tt26) > 1e-6 ||
        Math.abs(prevTt25 - g.tt25) > 1e-6 ||
        Math.abs((Number(p.tt26_dat) || 0) - g.tt26_dat) > 1e-6 ||
        Math.abs((Number(p.tt26_khac) || 0) - g.tt26_khac) > 1e-6 ||
        JSON.stringify(p.src || {}) !== JSON.stringify(g.src);
      if (g.tt26 < prevTt26 - 0.01 || g.tt25 < prevTt25 - 0.01) {
        warnings.push({
          kind: 'DISB_DROPPED',
          unit: u,
          code,
          name: p.name || code,
          prevTt26,
          voucherTt26: g.tt26,
          prevTt25,
          voucherTt25: g.tt25,
          note: 'Số chứng từ giảm so với số hiện tại — kiểm tra xem dự án có nhập thủ công không',
        });
      }
      p.tt25 = g.tt25;
      p.tt26 = g.tt26;
      p.tt26_dat = g.tt26_dat;
      p.tt26_khac = g.tt26_khac;
      p.src = { ...g.src };
      if (changed) syncedCount++;
      return p;
    }

    if (mode === 'publish-dtkb') {
      if (p.manualDisb === true) {
        warnings.push({
          kind: 'MANUAL_PROTECTED',
          unit: u,
          code,
          name: p.name || code,
          prevTt26: Number(p.tt26) || 0,
          voucherTt26: 0,
          prevTt25: Number(p.tt25) || 0,
          voucherTt25: 0,
          note: p.manualDisbNote || 'Dự án cần nhập số thủ công — không xóa số hiện có',
        });
        return p;
      }
      if (u === 'nv1' && pgdCodes.has(code)) {
        const hadDisb =
          Math.abs(Number(p.tt25) || 0) > 1e-6 ||
          Math.abs(Number(p.tt26) || 0) > 1e-6;
        if (hadDisb) {
          warnings.push({
            kind: 'PGD_BACKED_PRESERVED',
            unit: u,
            code,
            name: p.name || code,
            prevTt26: Number(p.tt26) || 0,
            voucherTt26: 0,
            prevTt25: Number(p.tt25) || 0,
            voucherTt25: 0,
            note: 'Dự án có chứng từ ở PGD trực thuộc (vd: Ban phía Bắc -> PGD 4) — giữ nguyên số hiện có',
          });
        }
        return p;
      }
      const hadDisb =
        Math.abs(Number(p.tt25) || 0) > 1e-6 ||
        Math.abs(Number(p.tt26) || 0) > 1e-6 ||
        Object.keys(p.src || {}).length > 0;
      if (hadDisb) {
        p.tt25 = 0;
        p.tt26 = 0;
        p.tt26_dat = 0;
        p.tt26_khac = 0;
        p.src = {};
        resetCount++;
      }
    }
    return p;
  });

  if (mode === 'publish-dtkb' || mode === 'publish-gdn') {
    for (const g of remaining.values()) {
      if (unitFilter && !unitFilter.has(g.u)) continue;
      if (mode === 'publish-gdn') {
        const hasOda = Math.abs(g.src.oda || 0) > 1e-9 || Math.abs(g.src.vaylai || 0) > 1e-9;
        if (!hasOda) continue;
      }
      nextProjects.push({
        row: 0,
        name: g.n || g.c,
        code: g.c,
        investor: realInvestorByCode.get(g.c) || 'Chưa xác định CĐT',
        cat: '',
        khv26: 0,
        tt26: g.tt26,
        khv25: 0,
        tt25: g.tt25,
        khv26_dat: 0,
        khv26_khac: 0,
        tt26_dat: g.tt26_dat,
        tt26_khac: g.tt26_khac,
        note: '',
        src: { ...g.src },
        unit: g.u,
        outsideKhv: g.u !== 'nv1',
      });
      addedCount++;
    }
  }

  const totalTt26 = Number(nextProjects.reduce((s, p) => s + (Number(p.tt26) || 0), 0).toFixed(2));
  const totalTt25 = Number(nextProjects.reduce((s, p) => s + (Number(p.tt25) || 0), 0).toFixed(2));
  return { projects: nextProjects, syncedCount, resetCount, addedCount, totalTt26, totalTt25, warnings };
}

export function crossYearVoucherKey(v) {
  return [
    String(v?.kind || 'DC').trim(),
    String(v?.u || 'nv1').trim(),
    String(v?.voucherYear || v?.y || '').trim(),
    String(v?.c || '').trim(),
    String(v?.srcCode || v?.s?.[9] || '').trim().replace(/^0+/, ''),
    Math.round((Number(v?.a) || 0) * 10000),
  ].join('|');
}

export function isFakeUnitInvestor(inv) {
  const s = String(inv || '').trim();
  if (!s) return true;
  return /^(?:đơn vị\s+)?(?:pgd|phòng giao dịch|kv\s*vii|kbnn)\b/i.test(s) || /\(chưa gắn khv\)/i.test(s);
}

/**
 * Consolidate duplicate NV1 + PGD rows for the same 7-digit project code so that:
 * 1) Every project has a REAL Chủ đầu tư (never "PGD số X (Chưa gắn KHV)" or "Đơn vị PGD số X").
 * 2) When a project has KHV (on NV1) and real payment at a PGD (and no separate real NV1 vouchers),
 *    the KHV + investor are merged onto the paying PGD unit (1 unique record, 0 duplicates).
 * 3) Explicit unit set on KHV/KHVKD ledger rows always determines which unit holds the KHV.
 */
export function consolidateProjectsByDisbursementUnit(projects = [], vouchers = {}, khvLedger = null, khvkdLedger = null) {
  const explicitUnitByCode = new Map();
  for (const ldg of [khvLedger, khvkdLedger]) {
    for (const r of ldg?.rows || []) {
      const code = String(r?.code || '').trim();
      const u = normalizeUnitCode(r?.unit);
      if (code && u) explicitUnitByCode.set(code, u);
    }
  }

  // Detect which units have real vouchers per code (c301_summary, dc_rows, c205a_rows, f53_summary)
  const voucherUnitsByCode = new Map();
  const addVoucherUnit = (list) => {
    for (const v of list || []) {
      const code = String(v?.c || '').trim();
      const u = v?.u || 'nv1';
      if (!code || Math.abs(Number(v?.a) || 0) <= 1e-6) continue;
      if (!voucherUnitsByCode.has(code)) voucherUnitsByCode.set(code, new Set());
      voucherUnitsByCode.get(code).add(u);
    }
  };
  addVoucherUnit(vouchers?.c301_summary);
  addVoucherUnit(vouchers?.dc_rows);
  addVoucherUnit(vouchers?.c205a_rows);
  addVoucherUnit(vouchers?.f53_summary);

  const byCode = new Map();
  const noCode = [];
  for (const orig of projects || []) {
    const p = { ...orig };
    const code = String(p.code || '').trim();
    if (!code) {
      if (isFakeUnitInvestor(p.investor)) p.investor = 'Chưa xác định CĐT';
      noCode.push(p);
      continue;
    }
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(p);
  }

  const out = [];
  let mergedCount = 0;
  let cleanedInvestorCount = 0;

  for (const [code, list] of byCode.entries()) {
    const realInv = list.find((x) => x.investor && !isFakeUnitInvestor(x.investor))?.investor || 'Chưa xác định CĐT';
    const realName = list.find((x) => x.name && x.name !== code)?.name || list[0].name || code;
    const explicitUnit = explicitUnitByCode.get(code) || '';

    for (const item of list) {
      if (isFakeUnitInvestor(item.investor) && item.investor !== realInv) {
        item.investor = realInv;
        cleanedInvestorCount++;
      }
      if (!item.name && realName) item.name = realName;
    }

    if (list.length === 1) {
      const single = list[0];
      if (explicitUnit) single.unit = explicitUnit;
      if ((single.khv26 || 0) > 0 || (single.khv25 || 0) > 0) single.outsideKhv = false;
      out.push(single);
      continue;
    }

    // Multiple rows for the same code (typically nv1 holding KHV + gdX holding real payment)
    const nv1Row = list.find((x) => (x.unit || 'nv1') === 'nv1');
    const pgdRows = list.filter((x) => (x.unit || 'nv1') !== 'nv1');
    const vUnits = voucherUnitsByCode.get(code) || new Set();
    const nv1HasRealVouchers = vUnits.has('nv1');

    if (nv1Row && pgdRows.length === 1 && !nv1HasRealVouchers) {
      // Single paying PGD and NV1 only held the KHV / stale seed copy -> merge into 1 record at the paying unit!
      const target = { ...pgdRows[0] };
      target.unit = explicitUnit || target.unit;
      target.investor = realInv;
      target.name = realName;
      target.khv26 = Number(((target.khv26 || 0) + (nv1Row.khv26 || 0)).toFixed(6));
      target.khv25 = Number(((target.khv25 || 0) + (nv1Row.khv25 || 0)).toFixed(6));
      target.khv26_dat = Number(((target.khv26_dat || 0) + (nv1Row.khv26_dat || 0)).toFixed(6));
      target.khv26_khac = Number(((target.khv26_khac || 0) + (nv1Row.khv26_khac || 0)).toFixed(6));
      target.khv_by_src = (nv1Row.khv_by_src && Object.keys(nv1Row.khv_by_src).length) ? { ...nv1Row.khv_by_src } : (target.khv_by_src || {});
      target.outsideKhv = (target.khv26 <= 0 && target.khv25 <= 0);
      target.linkedFromKhvLedger = false;
      out.push(target);
      mergedCount++;
      continue;
    }

    // Paid in 2+ units simultaneously: keep each unit's payment row, put KHV on explicitUnit (or nv1Row)
    if (explicitUnit) {
      const totKhv26 = Number(list.reduce((s, x) => s + (Number(x.khv26) || 0), 0).toFixed(6));
      const totKhv25 = Number(list.reduce((s, x) => s + (Number(x.khv25) || 0), 0).toFixed(6));
      const totDat = Number(list.reduce((s, x) => s + (Number(x.khv26_dat) || 0), 0).toFixed(6));
      const totKhac = Number(list.reduce((s, x) => s + (Number(x.khv26_khac) || 0), 0).toFixed(6));
      const khvSrc = list.find((x) => x.khv_by_src && Object.keys(x.khv_by_src).length)?.khv_by_src || {};
      const host = list.find((x) => (x.unit || 'nv1') === explicitUnit) || list[0];
      for (const item of list) {
        if (item === host) {
          item.khv26 = totKhv26;
          item.khv25 = totKhv25;
          item.khv26_dat = totDat;
          item.khv26_khac = totKhac;
          item.khv_by_src = { ...khvSrc };
          item.outsideKhv = false;
        } else {
          item.khv26 = 0; item.khv25 = 0; item.khv26_dat = 0; item.khv26_khac = 0; item.khv_by_src = {};
        }
        out.push(item);
      }
    } else {
      for (const item of list) out.push(item);
    }
  }

  const ledgerCodeSet = new Set();
  for (const ldg of [khvLedger, khvkdLedger]) {
    for (const r of ldg?.rows || []) {
      const c = String(r?.code || '').trim();
      if (c) ledgerCodeSet.add(c);
    }
  }
  const hasLedger = ledgerCodeSet.size > 0;
  let prunedCount = 0;
  const cleanedOut = out.filter((p) => {
    const code = String(p?.code || '').trim();
    const isAllZero =
      Math.abs(Number(p.khv26) || 0) <= 1e-6 &&
      Math.abs(Number(p.khv25) || 0) <= 1e-6 &&
      Math.abs(Number(p.tt26) || 0) <= 1e-6 &&
      Math.abs(Number(p.tt25) || 0) <= 1e-6;
    if (isAllZero && !p.manualDisb && hasLedger && code && !ledgerCodeSet.has(code)) {
      prunedCount++;
      return false;
    }
    return true;
  });

  const sortedProjects = [...cleanedOut, ...noCode].sort(compareProjectCodeAsc);
  return { projects: sortedProjects, mergedCount, cleanedInvestorCount, prunedCount };
}

export function compareProjectCodeAsc(a, b) {
  const ca = String(a?.code ?? a?.maDA ?? a?.c ?? '').trim();
  const cb = String(b?.code ?? b?.maDA ?? b?.c ?? '').trim();
  if (ca && !cb) return -1;
  if (!ca && cb) return 1;
  if (ca && cb && ca !== cb) {
    const cmp = ca.localeCompare(cb, 'en', { numeric: true });
    if (cmp !== 0) return cmp;
  }
  const na = String(a?.name ?? a?.tenDA ?? a?.n ?? '');
  const nb = String(b?.name ?? b?.tenDA ?? b?.n ?? '');
  const nCmp = na.localeCompare(nb, 'vi');
  if (nCmp !== 0) return nCmp;
  return String(a?.unit ?? a?.u ?? '').localeCompare(String(b?.unit ?? b?.u ?? ''));
}

const KHVKD_CANONICAL_INVESTOR_MAP = new Map([
  ['bql cac du an von nuoc ngoai', 'Ban Quản lý các dự án vốn nước ngoài'],
  ['bql cac khu cong nghiep thai nguyen', 'Ban quản lý các khu công nghiệp Thái Nguyên'],
  ['bqlda dtxd cac cong trinh dan dung va cong nghiep tinh thai nguyen', 'Ban Quản lý dự án đầu tư xây dựng các công trình dân dụng và công nghiệp tỉnh'],
  ['bqlda dtxd cong trinh giao thong va nong nghiep tinh thai nguyen', 'Ban Quản lý dự án đầu tư xây dựng công trình giao thông và nông nghiệp tỉnh'],
]);

function normalizeKhvKdInvestorName(name) {
  const s = String(name || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  const k = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  return KHVKD_CANONICAL_INVESTOR_MAP.get(k) || s;
}

export function ensureKhvKdLedgerDecisions(khvkdLedger) {
  if (!khvkdLedger || !Array.isArray(khvkdLedger.rows)) return khvkdLedger;
  if (Array.isArray(khvkdLedger.decisions) && khvkdLedger.decisions.length > 0) return khvkdLedger;
  const colId = 'd_1';
  return {
    ...khvkdLedger,
    decisions: [{ id: colId, label: 'KHV Kéo dài', isCtmtqg: false }],
    rows: khvkdLedger.rows.map((r) => ({
      ...r,
      investor: normalizeKhvKdInvestorName(r.investor) || r.investor || '',
      amounts: { [colId]: Number(r.total) || 0 },
    })),
  };
}

export function applyKhvKdLedgerToProjects(khvkdLedger, existingProjects = []) {
  const byCodeKd = new Map();
  const byCodeMeta = new Map();
  const missingCodeRows = [];
  for (const r of khvkdLedger?.rows || []) {
    const code = String(r?.code || '').trim();
    const total = Number(r?.total) || 0;
    const unit = normalizeUnitCode(r?.unit);
    const normInv = normalizeKhvKdInvestorName(r?.investor);
    if (code) {
      byCodeKd.set(code, Number(((byCodeKd.get(code) || 0) + total).toFixed(6)));
      const prev = byCodeMeta.get(code) || {};
      byCodeMeta.set(code, {
        name: prev.name || r.name || code,
        investor: (prev.investor && !isFakeUnitInvestor(prev.investor)) ? prev.investor : (normInv || 'Chưa xác định CĐT'),
        unit: unit || prev.unit || '',
      });
    } else if (r.name || Math.abs(total) > 1e-9) {
      missingCodeRows.push(r);
    }
  }

  const touched = new Set();
  const nextProjects = (existingProjects || []).map((orig) => {
    const p = { ...orig };
    const code = String(p.code || '').trim();
    if (code && byCodeKd.has(code)) {
      if (!touched.has(code)) {
        p.khv25 = byCodeKd.get(code);
        const meta = byCodeMeta.get(code);
        if (meta?.unit) p.unit = meta.unit;
        const missingOrFakeInv = !p.investor || p.investor === 'Chưa xác định CĐT' || isFakeUnitInvestor(p.investor);
        const isKhvKdOnly = (Number(p.khv26) || 0) <= 0;
        if (meta?.investor && meta.investor !== 'Chưa xác định CĐT' && (missingOrFakeInv || isKhvKdOnly)) {
          p.investor = meta.investor;
        }
        if (p.khv25 > 0) p.outsideKhv = false;
        touched.add(code);
      } else {
        p.khv25 = 0;
      }
    } else if (byCodeKd.size > 0) {
      // Reset stale khv25 for projects removed from the latest khvkd file
      p.khv25 = 0;
    }
    return p;
  });

  for (const [code, kdVal] of byCodeKd.entries()) {
    if (touched.has(code)) continue;
    const meta = byCodeMeta.get(code) || {};
    nextProjects.push({
      row: 0,
      name: meta.name || code,
      code,
      investor: meta.investor || 'Chưa xác định CĐT',
      cat: '',
      khv26: 0, tt26: 0, khv25: kdVal, tt25: 0,
      khv26_dat: 0, khv26_khac: 0, tt26_dat: 0, tt26_khac: 0,
      khv_by_src: {}, note: '', src: {},
      unit: meta.unit || 'nv1',
      outsideKhv: false,
    });
  }

  const totalKhv25 = Number(nextProjects.reduce((s, p) => s + (Number(p.khv25) || 0), 0).toFixed(2));
  return { projects: nextProjects, totalKhv25, matchedCodes: touched.size, addedCodes: byCodeKd.size - touched.size, missingCodeCount: missingCodeRows.length };
}

export function scopeDatasetForUser(merged, user) {
  const isAdmin = Boolean(user?.isAdmin);
  const isLeader = Boolean(user?.isLeader);

  if (!user || isAdmin) {
    return merged;
  }

  // Mục 8.3: Chi tiết đối chiếu Tabmis (6 tài khoản, CKC, GDN 9.5, 3-6-9 chéo) CHỈ hiển thị cho Admin.
  const baseSanitized = {
    ...merged,
    tabmis: {},
    tabmisUnitProject: undefined,
    tabmisKbnn: undefined,
    tabmisOda: undefined,
    tabmisMeta: undefined,
  };

  const canViewReconcile = !isLeader || (Array.isArray(user.allowedTabs)
    ? user.allowedTabs.includes('reconcile')
    : (Array.isArray(user.extraTabs) && user.extraTabs.includes('reconcile')));

  if (hasFullUnitAccess(user)) {
    if (isLeader) {
      return {
        ...baseSanitized,
        compareNotes: canViewReconcile ? (merged.compareNotes || {}) : {},
        cross_year_vouchers: canViewReconcile ? (merged.cross_year_vouchers || []) : [],
        advance_pending: undefined,
        advance_audit_events: undefined,
      };
    }
    return baseSanitized;
  }

  const allowed = new Set(user.units || []);
  const allowNv1 = allowed.has('nv1');
  const projects = (merged.projects || []).filter((p) => allowed.has(p.unit || 'nv1') || (allowNv1 && Boolean(p.linkedFromKhvLedger)));
  const allowedCodes = new Set(projects.map((p) => p.code).filter(Boolean));
  const c301 = (merged.c301_summary || []).filter((v) => allowed.has(v.u || 'nv1'));
  const c302 = (merged.c302_rows || []).filter((v) => allowed.has(v.u || 'nv1'));
  const c205a = (merged.c205a_rows || []).filter((v) => allowed.has(v.u || 'nv1'));
  const dcRows = (merged.dc_rows || []).filter((v) => allowed.has(v.u || 'nv1'));
  const crossYearVouchers = canViewReconcile ? (merged.cross_year_vouchers || []).filter((v) => allowed.has(v.u || 'nv1')) : [];
  const f53 = (merged.f53_summary || []).filter((v) => allowed.has(v.u || 'nv1'));
  const advances = (merged.advance_summary || []).filter((a) => allowed.has(a.unit || 'nv1'));
  const advanceGroups = (merged.advance_groups || []).filter((g) => allowed.has(g.unit || 'nv1'));
  const khvRows = allowNv1 ? (merged.khv_rows || []) : [];
  const khvLedger = allowNv1 ? (merged.khv_ledger || null) : null;

  const filterMapByCode = (obj) => {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (allowedCodes.has(k)) out[k] = v;
    }
    return out;
  };

  const baseUnits = [...DEFAULT_UNITS_META];
  const visibleUnits = baseUnits.filter((u) => (u.id === 'ALL' ? allowed.size > 1 : allowed.has(u.id)));
  const investorsOrder = (merged.investors_order || []).filter((inv) => projects.some((p) => p.investor === inv));

  return {
    ...baseSanitized,
    meta: { ...(merged.meta || {}), units: visibleUnits },
    investors_order: investorsOrder,
    projects,
    khv_rows: khvRows,
    khv_ledger: khvLedger,
    khvkd_ledger: allowNv1 ? (merged.khvkd_ledger || null) : null,
    c301_summary: c301,
    c302_rows: c302,
    c205a_rows: c205a,
    dc_rows: dcRows,
    cross_year_vouchers: crossYearVouchers,
    cross_year_decisions: merged.cross_year_decisions || {},
    f53_summary: f53,
    advance_summary: advances,
    advance_groups: advanceGroups,
    advance_pending: undefined,
    advance_audit_events: isLeader ? undefined : merged.advance_audit_events,
    thbc: filterMapByCode(merged.thbc),
    compareNotes: canViewReconcile ? filterMapByCode(merged.compareNotes) : {},
    suggestNotes: merged.suggestNotes || {},
    source_breakdown: recomputeSourceBreakdown(projects, c301, allowNv1 ? 'nv1' : 'ALL'),
  };
}

async function loadYearChunks(year) {
  const docs = await Promise.all(CHUNK_TYPES.map((c) => fsGet('fiscalDatasets', `${year}_${c}`)));
  if (!docs[0]) return null;
  const parsed = {};
  CHUNK_TYPES.forEach((c, i) => {
    if (docs[i]) parsed[c] = JSON.parse(docs[i].payload || '{}');
    else if (c === 'compare') parsed[c] = { tabmis: {}, thbc: {}, notes: {}, suggestNotes: {} };
    else parsed[c] = {};
  });
  if (!parsed.compare.notes) parsed.compare.notes = {};
  if (!parsed.compare.suggestNotes) parsed.compare.suggestNotes = {};
  if (!parsed.meta.meta) parsed.meta.meta = { fiscal_year: year };
  if (!parsed.meta.meta.period_notes) parsed.meta.meta.period_notes = {};
  if (!parsed.meta.meta.investor_short_names) parsed.meta.meta.investor_short_names = {};
  if (!Array.isArray(parsed.meta.meta.investor_catalog)) parsed.meta.meta.investor_catalog = [];
  return parsed;
}

async function loadAuxAdvances(year) {
  const doc = await fsGet('fiscalDatasets', `${year}_advances_aux`);
  if (!doc) return { dedupKeys: [], tuCount: 0, huCount: 0, ntCount: 0, c1713RefTotal: 0 };
  try { return JSON.parse(doc.payload || '{}'); } catch (_e) { return { dedupKeys: [] }; }
}

async function saveAuxAdvances(year, auxObj, actorEmail) {
  await fsSet('fiscalDatasets', `${year}_advances_aux`, {
    fiscalYear: Number(year),
    chunkType: 'advances_aux',
    updatedAt: new Date().toISOString(),
    updatedBy: actorEmail,
    payload: JSON.stringify(auxObj || { dedupKeys: [] }),
  });
}

async function loadVoucherLedger(year) {
  const empty = { dtkb: { rows: [], watermarks: {} }, gdn5354: { rows: [], watermarks: {} } };
  const doc = await fsGet('fiscalDatasets', `${year}_voucher_ledger`);
  if (!doc) return empty;
  try {
    const raw = doc.payloadGzipB64
      ? zlib.gunzipSync(Buffer.from(doc.payloadGzipB64, 'base64')).toString('utf8')
      : (doc.payload || '{}');
    const parsed = JSON.parse(raw);
    return {
      dtkb: { rows: Array.isArray(parsed?.dtkb?.rows) ? parsed.dtkb.rows : [], watermarks: parsed?.dtkb?.watermarks || {} },
      gdn5354: { rows: Array.isArray(parsed?.gdn5354?.rows) ? parsed.gdn5354.rows : [], watermarks: parsed?.gdn5354?.watermarks || {} },
    };
  } catch (_e) {
    return empty;
  }
}

async function saveVoucherLedger(year, ledgerObj, actorEmail) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(ledgerObj || { dtkb: { rows: [], watermarks: {} }, gdn5354: { rows: [], watermarks: {} } }), 'utf8'), { level: 9 });
  await fsSet('fiscalDatasets', `${year}_voucher_ledger`, {
    fiscalYear: Number(year),
    chunkType: 'voucher_ledger',
    updatedAt: new Date().toISOString(),
    updatedBy: actorEmail,
    sizeBytes: gz.length,
    payloadGzipB64: gz.toString('base64'),
  });
}

function mergeChunks(chunks) {
  return {
    ...(chunks.meta || {}),
    ...(chunks.projects || {}),
    projects: [...(chunks.projects?.projects || [])].sort(compareProjectCodeAsc),
    ...(chunks.vouchers || {}),
    khvkd_ledger: chunks.projects?.khvkd_ledger || null,
    cross_year_decisions: chunks.vouchers?.cross_year_decisions || {},
    advance_summary: chunks.advances?.advance_summary || [],
    advance_baseline: chunks.advances?.baseline || null,
    advance_groups: chunks.advances?.groups || [],
    advance_pending: chunks.advances?.pendingReview || { missingHmTm: [], unmatchedYear: [], dcPending: [] },
    advance_investor_overrides: chunks.advances?.investorOverrides || {},
    advance_audit_events: chunks.advances?.auditEvents || [],
    tabmis: chunks.compare?.tabmis || {},
    tabmisUnitProject: chunks.compare?.tabmisUnitProject || {},
    tabmisKbnn: chunks.compare?.tabmisKbnn || {},
    tabmisOda: chunks.compare?.tabmisOda || {},
    tabmisMeta: chunks.compare?.tabmisMeta || null,
    thbc: chunks.compare?.thbc || {},
    compareNotes: chunks.compare?.notes || {},
    suggestNotes: chunks.compare?.suggestNotes || {},
  };
}

async function saveYearChunks(year, chunks, actorEmail) {
  const now = new Date().toISOString();
  await Promise.all(
    CHUNK_TYPES.map((cType) =>
      fsSet('fiscalDatasets', `${year}_${cType}`, {
        fiscalYear: Number(year),
        chunkType: cType,
        updatedAt: now,
        updatedBy: actorEmail,
        payload: JSON.stringify(chunks[cType] || {}),
      })
    )
  );
}

async function createYearBackup(year, actorEmail, reason = 'Trước khi cập nhật dữ liệu') {
  const chunks = await loadYearChunks(year);
  if (!chunks) return null;
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(chunks), 'utf8'), { level: 9 });
  const b64 = gz.toString('base64');
  const now = Date.now();
  const id = `${year}_${now}_${crypto.randomBytes(2).toString('hex')}`;
  await fsSet('datasetBackups', id, {
    fiscalYear: Number(year),
    createdAt: new Date(now).toISOString(),
    createdBy: normEmail(actorEmail),
    reason: String(reason).slice(0, 200),
    sizeBytes: gz.length,
    payloadGzipB64: b64,
  });
  // Prune oldest backups beyond MAX_BACKUPS_PER_YEAR
  const all = await fsListCollection('datasetBackups', 100);
  const forYear = all
    .filter((d) => Number(d.data.fiscalYear) === Number(year))
    .sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt)));
  for (const old of forYear.slice(MAX_BACKUPS_PER_YEAR)) {
    await fsDelete('datasetBackups', old.id);
  }
  return id;
}

function buildSnapshotEntry(dateLabel, label, chunks) {
  const projects = chunks.projects?.projects || [];
  const byUnit = {};
  for (const u of ALL_UNIT_IDS) {
    const up = projects.filter((p) => (p.unit || 'nv1') === u);
    byUnit[u] = {
      khv: Number(up.reduce((a, p) => a + (p.khv25 || 0) + (p.khv26 || 0), 0).toFixed(4)),
      tt: Number(up.reduce((a, p) => a + (p.tt25 || 0) + (p.tt26 || 0), 0).toFixed(4)),
    };
  }
  byUnit.ALL = {
    khv: Number(projects.reduce((a, p) => a + (p.khv25 || 0) + (p.khv26 || 0), 0).toFixed(4)),
    tt: Number(projects.reduce((a, p) => a + (p.tt25 || 0) + (p.tt26 || 0), 0).toFixed(4)),
  };
  return {
    id: `snap_${dateLabel.split('/').reverse().join('')}`,
    date: dateLabel,
    label: label || `Cập nhật ${dateLabel}`,
    khv: byUnit.nv1.khv,
    tt: byUnit.nv1.tt,
    khv26: Number(projects.filter((p) => (p.unit || 'nv1') === 'nv1').reduce((a, p) => a + (p.khv26 || 0), 0).toFixed(4)),
    tt26: Number(projects.filter((p) => (p.unit || 'nv1') === 'nv1').reduce((a, p) => a + (p.tt26 || 0), 0).toFixed(4)),
    khv25: Number(projects.filter((p) => (p.unit || 'nv1') === 'nv1').reduce((a, p) => a + (p.khv25 || 0), 0).toFixed(4)),
    tt25: Number(projects.filter((p) => (p.unit || 'nv1') === 'nv1').reduce((a, p) => a + (p.tt25 || 0), 0).toFixed(4)),
    byUnit,
  };
}

// ================= IN-MEMORY STAGING FOR 2-STEP PREVIEW -> PUBLISH =================
const stagedUploads = new Map();

function stageUpload(entry) {
  const now = Date.now();
  for (const [k, v] of stagedUploads.entries()) {
    if (now - v.createdAt > STAGE_TTL_MS) stagedUploads.delete(k);
  }
  while (stagedUploads.size >= MAX_STAGED_ITEMS) {
    const oldestKey = stagedUploads.keys().next().value;
    stagedUploads.delete(oldestKey);
  }
  const stageId = `stg_${now}_${crypto.randomBytes(4).toString('hex')}`;
  stagedUploads.set(stageId, { ...entry, createdAt: now });
  return stageId;
}

// ================= HTTP HELPERS & MULTIPART PARSER =================
function readBodyBuffer(req, maxBytes = 35 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('File vượt quá dung lượng cho phép.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buf, contentType) {
  const m = String(contentType || '').match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!m) throw Object.assign(new Error('Invalid multipart boundary'), { status: 400 });
  const boundary = Buffer.from(`--${m[1] || m[2]}`);
  const fields = {};
  const files = {};
  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    pos += boundary.length;
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) break;
    if (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) pos += 2;
    const next = buf.indexOf(boundary, pos);
    if (next === -1) break;
    const part = buf.subarray(pos, next - 2);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const hdrStr = part.subarray(0, headerEnd).toString('utf8');
      const body = part.subarray(headerEnd + 4);
      const nameMatch = hdrStr.match(/name="([^"]+)"/);
      const fileMatch = hdrStr.match(/filename="([^"]*)"/);
      if (nameMatch) {
        const fieldName = nameMatch[1];
        if (fileMatch) {
          if (!files[fieldName]) files[fieldName] = [];
          files[fieldName].push({ originalname: fileMatch[1], buffer: body });
        } else {
          fields[fieldName] = body.toString('utf8');
        }
      }
    }
    pos = next;
  }
  return { fields, files };
}

function sendJson(req, res, status, obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  };
  if (payload.length > 1024 && acceptEnc.includes('gzip')) {
    const gz = zlib.gzipSync(payload);
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
    res.end(gz);
  } else {
    res.writeHead(status, { ...headers, 'Content-Length': payload.length });
    res.end(payload);
  }
}

function serveStatic(req, res, pathname) {
  const pubDir = path.join(__dirname, 'public');
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = path.resolve(pubDir, rel);
  if (filePath !== pubDir && (!filePath.startsWith(pubDir + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory())) {
    filePath = path.join(pubDir, 'index.html');
  } else if (filePath === pubDir) {
    filePath = path.join(pubDir, 'index.html');
  }
  const ext = path.extname(filePath);
  const raw = fs.readFileSync(filePath);
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  };
  if (raw.length > 1024 && acceptEnc.includes('gzip') && ['.html', '.js', '.css', '.json', '.svg'].includes(ext)) {
    const gz = zlib.gzipSync(raw);
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
    res.end(gz);
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': raw.length });
    res.end(raw);
  }
}

async function listFiscalYearsMeta() {
  const docs = await fsListCollection('fiscalDatasets');
  const yearMeta = {};
  const allYears = docs
    .filter((d) => d.data.chunkType === 'meta')
    .map((d) => {
      const yr = Number(d.data.fiscalYear);
      if (!Number.isFinite(yr)) return null;
      let metaObj = {};
      try { metaObj = JSON.parse(d.data.payload || '{}').meta || {}; } catch (_e) {}
      const status = metaObj.status === 'closed' ? 'closed' : 'active';
      yearMeta[yr] = {
        fiscalYear: yr,
        status,
        tracking_window: metaObj.tracking_window || `01/01/${yr} – 28/02/${yr + 1}`,
        report_date: metaObj.report_date || '',
      };
      return yr;
    })
    .filter((y) => y !== null)
    .sort((a, b) => b - a);
  return { allYears, yearMeta };
}

export async function resolveScopedDatasetForBotUser(requestedYear, boundUser, deps = {}) {
  const getYears = deps.listYearsMeta || listFiscalYearsMeta;
  const loadChunks = deps.loadYearChunks || loadYearChunks;
  const getAc = deps.getAccessControl || getAccessControl;

  const { allYears, yearMeta } = await getYears();
  const isAdmin = Boolean(boundUser?.isAdmin);
  const visibleYears = isAdmin
    ? allYears
    : allYears.filter((yr) => yearMeta[yr]?.status !== 'closed');
  if (!isAdmin && visibleYears.length === 0) {
    const reqYr = Number(requestedYear) || allYears[0] || 2026;
    return { year: reqYr, dataset: null, availableYears: [], fallbackFromClosedYear: reqYr };
  }
  const availableYears = visibleYears.length ? visibleYears : (allYears.length ? [allYears[0]] : [2026]);

  let targetYear = Number(requestedYear) || availableYears[0] || 2026;
  let fallbackFromClosedYear;
  if (!isAdmin && yearMeta[targetYear]?.status === 'closed') {
    fallbackFromClosedYear = targetYear;
    targetYear = availableYears[0];
  } else if (!availableYears.includes(targetYear) && availableYears.length) {
    targetYear = availableYears[0];
  }

  const [chunks, ac] = await Promise.all([loadChunks(targetYear), getAc()]);
  if (!chunks) return { year: targetYear, dataset: null, availableYears, fallbackFromClosedYear };
  chunks.meta.meta = {
    ...(chunks.meta.meta || {}),
    units: [...DEFAULT_UNITS_META],
    report_sources: ac?.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
    dashboard_visibility: normalizeDashboardVisibility(ac?.dashboardVisibility),
  };
  const scoped = scopeDatasetForUser(mergeChunks(chunks), boundUser);
  return { year: targetYear, dataset: scoped, availableYears, fallbackFromClosedYear };
}

const defaultBotController = createBotController({
  fsGet,
  fsSet,
  fsDelete,
  fsListCollection,
  getAccessControl,
  loadScopedDatasetForEmail: (year, boundUser) => resolveScopedDatasetForBotUser(year, boundUser),
  logAudit,
});

// ================= SERVER ROUTER =================
export function createAppServer(opts = {}) {
  const botController = opts.botController || defaultBotController;
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const p = url.pathname;
      const m = req.method || 'GET';

      // Public safe endpoints (ZERO business data)
      if (m === 'GET' && p === '/api/health') return sendJson(req, res, 200, { ok: true, app: 'BCVDT', version: 2 });
      if (m === 'GET' && p === '/api/public-config') {
        return sendJson(req, res, 200, {
          apiKey: firebaseConfig.apiKey,
          authDomain: firebaseConfig.authDomain,
          projectId: firebaseConfig.projectId,
          appId: firebaseConfig.appId,
          firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
        });
      }

      // Telegram & Zalo Bot Webhooks (authenticated by constant-time secret header, NOT Firebase JWT)
      const webhookMatch = p.match(/^\/api\/webhooks\/(telegram|zalo)$/);
      if (m === 'POST' && webhookMatch) {
        const platform = webhookMatch[1];
        const rawBuf = await readBodyBuffer(req, 256 * 1024);
        let body = {};
        if (rawBuf.length) {
          try {
            body = JSON.parse(rawBuf.toString('utf8'));
          } catch (_e) {
            return sendJson(req, res, 400, { error: 'Invalid webhook JSON' });
          }
        }
        const out = await botController.handleWebhook(platform, req.headers, body);
        return sendJson(req, res, out.status, out.body);
      }

      if (!p.startsWith('/api/')) return serveStatic(req, res, p);

      // All other /api/* routes require cryptographically verified Firebase ID Token + active RBAC account
      const user = await authenticateRequest(req);

      if (m === 'GET' && p === '/api/me') {
        const ac = user.isAdmin ? await getAccessControl() : null;
        return sendJson(req, res, 200, { user, accessControl: ac });
      }

      if (m === 'GET' && p === '/api/years') {
        const docs = await fsListCollection('fiscalDatasets');
        const yearMeta = {};
        const allYears = docs
          .filter((d) => d.data.chunkType === 'meta')
          .map((d) => {
            const yr = Number(d.data.fiscalYear);
            if (!Number.isFinite(yr)) return null;
            let metaObj = {};
            try { metaObj = JSON.parse(d.data.payload || '{}').meta || {}; } catch (_e) {}
            const status = metaObj.status === 'closed' ? 'closed' : 'active';
            yearMeta[yr] = {
              fiscalYear: yr,
              status,
              tracking_window: metaObj.tracking_window || `01/01/${yr} – 28/02/${yr + 1}`,
              report_date: metaObj.report_date || '',
            };
            return yr;
          })
          .filter((y) => y !== null)
          .sort((a, b) => b - a);
        const visibleYears = user.isAdmin
          ? allYears
          : allYears.filter((yr) => yearMeta[yr]?.status !== 'closed');
        const years = visibleYears.length ? visibleYears : (allYears.length ? [allYears[0]] : [2026]);
        if (!yearMeta[2026] && years.includes(2026)) {
          yearMeta[2026] = { fiscalYear: 2026, status: 'active', tracking_window: '01/01/2026 – 28/02/2027', report_date: '' };
        }
        return sendJson(req, res, 200, { years, yearMeta });
      }

      const yrStatusMatch = p.match(/^\/api\/years\/(\d{4})\/status$/);
      if (m === 'PUT' && yrStatusMatch) {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được đóng/mở hiển thị niên độ.' });
        const year = Number(yrStatusMatch[1]);
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 32)).toString('utf8') || '{}');
        const status = body.status === 'closed' ? 'closed' : 'active';
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        chunks.meta.meta.status = status;
        if (typeof body.trackingWindow === 'string' && body.trackingWindow.trim()) {
          chunks.meta.meta.tracking_window = body.trackingWindow.trim().slice(0, 80);
        } else if (!chunks.meta.meta.tracking_window) {
          chunks.meta.meta.tracking_window = `01/01/${year} – 28/02/${year + 1}`;
        }
        await fsSet('fiscalDatasets', `${year}_meta`, {
          fiscalYear: year, chunkType: 'meta', updatedAt: new Date().toISOString(), updatedBy: user.email, payload: JSON.stringify(chunks.meta),
        });
        await logAudit({
          action: 'UPDATE_YEAR_STATUS', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_meta`,
          summary: `${status === 'closed' ? 'Dừng hiển thị' : 'Mở lại hiển thị'} niên độ ${year} (${chunks.meta.meta.tracking_window})`,
        });
        return sendJson(req, res, 200, { ok: true, fiscalYear: year, status, tracking_window: chunks.meta.meta.tracking_window });
      }

      const dsMatch = p.match(/^\/api\/dataset\/(\d{4})$/);
      if (m === 'GET' && dsMatch) {
        const year = Number(dsMatch[1]);
        const [chunks, ac] = await Promise.all([loadYearChunks(year), getAccessControl()]);
        if (!chunks) return sendJson(req, res, 404, { error: `Chưa có dữ liệu cho niên độ ${year}.` });
        chunks.meta.meta = {
          ...(chunks.meta.meta || {}),
          units: [...DEFAULT_UNITS_META],
          report_sources: ac.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
          dashboard_visibility: normalizeDashboardVisibility(ac.dashboardVisibility),
        };
        return sendJson(req, res, 200, scopeDatasetForUser(mergeChunks(chunks), user));
      }

      // ---- Shared Notes Endpoints ----
      if (m === 'PUT' && p === '/api/compare/note') {
        if (user.isLeader) return sendJson(req, res, 403, { error: 'Tài khoản Lãnh đạo chỉ có quyền xem & trình chiếu.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear);
        const code = String(body.projectCode || '').trim();
        const text = String(body.text || '').trim().slice(0, 600);
        const rawCat = String(body.category || '').trim().toUpperCase();
        const category = ['A', 'B', 'C', 'D', 'E'].includes(rawCat) ? rawCat : '';
        if (category && !user.isAdmin) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được gắn phân loại sai lệch Tabmis.' });
        }
        if (!year || !code) return sendJson(req, res, 400, { error: 'Thiếu niên độ hoặc mã dự án.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const proj = (chunks.projects?.projects || []).find((x) => x.code === code);
        if (!hasFullUnitAccess(user)) {
          if (!proj || !(user.units || []).includes(proj.unit || 'nv1')) {
            return sendJson(req, res, 403, { error: 'Bạn chỉ được ghi chú giải trình cho dự án thuộc đơn vị được phân công.' });
          }
        }
        const entry = {
          text,
          category: user.isAdmin ? category : (chunks.compare.notes?.[code]?.category || ''),
          updatedAt: new Date().toISOString(),
          updatedBy: user.email,
          unit: proj?.unit || 'nv1',
        };
        if (!chunks.compare.notes) chunks.compare.notes = {};
        if (text || entry.category) chunks.compare.notes[code] = entry;
        else delete chunks.compare.notes[code];
        await fsSet('fiscalDatasets', `${year}_compare`, {
          fiscalYear: year, chunkType: 'compare', updatedAt: entry.updatedAt, updatedBy: user.email, payload: JSON.stringify(chunks.compare),
        });
        await logAudit({
          action: 'UPDATE_COMPARE_NOTE', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: code,
          summary: `${entry.category ? `[Loại ${entry.category}] ` : ''}${text || '(Đã xóa ghi chú)'}`,
        });
        return sendJson(req, res, 200, { ok: true, note: entry });
      }

      if (m === 'PUT' && p === '/api/period-note') {
        if (user.isSpecialist) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Lãnh đạo mới được cập nhật Nhận xét & Kiến nghị theo kỳ.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear);
        const reportDate = String(body.reportDate || '').trim().slice(0, 32);
        const commentary = String(body.commentary || '').trim().slice(0, 3000);
        const recommendations = String(body.recommendations || '').trim().slice(0, 3000);
        if (!year || !reportDate) return sendJson(req, res, 400, { error: 'Thiếu niên độ hoặc kỳ báo cáo.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const rec = { commentary, recommendations, updatedAt: new Date().toISOString(), updatedBy: user.email };
        if (!chunks.meta.meta.period_notes) chunks.meta.meta.period_notes = {};
        chunks.meta.meta.period_notes[reportDate] = rec;
        await fsSet('fiscalDatasets', `${year}_meta`, {
          fiscalYear: year, chunkType: 'meta', updatedAt: rec.updatedAt, updatedBy: user.email, payload: JSON.stringify(chunks.meta),
        });
        await logAudit({ action: 'UPDATE_PERIOD_NOTE', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: reportDate, summary: `Cập nhật nhận xét & kiến nghị kỳ ${reportDate}` });
        return sendJson(req, res, 200, { ok: true, periodNote: rec });
      }

      // ---- Admin Endpoints ----
      if (m === 'GET' && p === '/api/admin/access') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xem danh sách phân quyền.' });
        return sendJson(req, res, 200, await getAccessControl());
      }

      // ---- Admin Bot Telegram & Zalo Endpoints ----
      if (m === 'GET' && p === '/api/admin/bot-config') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xem cấu hình Bot.' });
        return sendJson(req, res, 200, await botController.getAdminConfig());
      }

      if (m === 'PUT' && p === '/api/admin/bot-config') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được lưu cấu hình Bot.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 128)).toString('utf8') || '{}');
        return sendJson(req, res, 200, await botController.saveAdminConfig(body, user.email));
      }

      if (m === 'POST' && p === '/api/admin/bot-webhook/register') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được kích hoạt Webhook Bot.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 32)).toString('utf8') || '{}');
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        const inferredBase = host && !/^localhost\b|^127\.0\.0\.1\b/i.test(host) ? `https://${host}` : '';
        const baseUrl = String(body.baseUrl || inferredBase).trim();
        const result = await botController.registerWebhook({
          platform: body.platform,
          baseUrl,
          actorEmail: user.email,
        });
        return sendJson(req, res, 200, result);
      }

      if (m === 'POST' && p === '/api/admin/bot-test') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được kiểm thử Bot.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        if (body.mode === 'gemini') {
          return sendJson(req, res, 200, await botController.testGeminiConnection());
        }
        return sendJson(req, res, 200, await botController.runAdminTestQuery({
          email: body.email,
          year: body.year,
          question: body.question,
          actorEmail: user.email,
        }));
      }

      if (m === 'POST' && p === '/api/admin/bot-pending/approve') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được duyệt nhóm chat Bot.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 32)).toString('utf8') || '{}');
        return sendJson(req, res, 200, await botController.approvePendingChat({
          platform: body.platform,
          chatId: body.chatId,
          boundEmail: body.boundEmail,
          defaultYear: body.defaultYear,
          title: body.title,
          action: body.action === 'dismiss' ? 'dismiss' : 'approve',
          actorEmail: user.email,
        }));
      }

      if (m === 'PUT' && p === '/api/admin/access') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được sửa phân quyền.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 128)).toString('utf8') || '{}');
        const prevAc = await getAccessControl();
        const users = normalizeUsersList({ users: Array.isArray(body.users) ? body.users : [] });
        const data = {
          users,
          allowedReportSources: prevAc.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
          dashboardVisibility: normalizeDashboardVisibility(prevAc.dashboardVisibility),
          updatedAt: new Date().toISOString(),
        };
        await fsSet('accessControl', 'settings', data);
        accessCache = { data, expiresAt: Date.now() + 30_000 };
        await logAudit({ action: 'UPDATE_ACCESS', actorEmail: user.email, actorRole: user.role, target: 'accessControl/settings', summary: `Cập nhật ${users.length} tài khoản RBAC` });
        return sendJson(req, res, 200, { ok: true, accessControl: data });
      }

      if (m === 'GET' && p === '/api/admin/dashboard-visibility') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xem cấu hình hiển thị biểu đồ.' });
        const ac = await getAccessControl();
        return sendJson(req, res, 200, {
          dashboardVisibility: normalizeDashboardVisibility(ac.dashboardVisibility),
          defaults: { ...DEFAULT_DASHBOARD_VISIBILITY },
        });
      }

      if (m === 'PUT' && p === '/api/admin/dashboard-visibility') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được bật/tắt biểu đồ cho các tài khoản khác.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 32)).toString('utf8') || '{}');
        const prevAc = await getAccessControl();
        const dashboardVisibility = normalizeDashboardVisibility(body.dashboardVisibility);
        const data = {
          users: prevAc.users,
          allowedReportSources: prevAc.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
          dashboardVisibility,
          updatedAt: new Date().toISOString(),
        };
        await fsSet('accessControl', 'settings', data);
        accessCache = { data, expiresAt: Date.now() + 30_000 };
        const hiddenKeys = DASHBOARD_CHART_KEYS.filter((k) => !dashboardVisibility[k]);
        await logAudit({
          action: 'UPDATE_DASHBOARD_VISIBILITY',
          actorEmail: user.email,
          actorRole: user.role,
          target: 'accessControl/settings',
          summary: hiddenKeys.length
            ? `Ẩn ${hiddenKeys.length}/${DASHBOARD_CHART_KEYS.length} biểu đồ Tab 1 với TK khác: [${hiddenKeys.join(', ')}]`
            : `Hiển thị đầy đủ ${DASHBOARD_CHART_KEYS.length}/${DASHBOARD_CHART_KEYS.length} biểu đồ Tab 1`,
        });
        return sendJson(req, res, 200, { ok: true, dashboardVisibility });
      }

      if (m === 'GET' && p === '/api/admin/report-sources') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xem cấu hình nguồn vốn báo cáo.' });
        const ac = await getAccessControl();
        return sendJson(req, res, 200, {
          allowedReportSources: ac.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
          defaultReportSources: [...DEFAULT_REPORT_SOURCES],
        });
      }

      if (m === 'PUT' && p === '/api/admin/report-sources') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được cấu hình nguồn vốn báo cáo.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const allowedReportSources = normalizeReportSources(body.allowedReportSources);
        const prevAc = await getAccessControl();
        const data = {
          users: prevAc.users,
          allowedReportSources,
          dashboardVisibility: normalizeDashboardVisibility(prevAc.dashboardVisibility),
          updatedAt: new Date().toISOString(),
        };
        await fsSet('accessControl', 'settings', data);
        accessCache = { data, expiresAt: Date.now() + 30_000 };

        const year = Number(body.fiscalYear || 0);
        let syncInfo = null;
        if (year) {
          const chunks = await loadYearChunks(year);
          if (chunks) {
            const backupId = await createYearBackup(year, user.email, `Trước đổi cấu hình nguồn báo cáo (${allowedReportSources.join(',')})`);
            const vSync = syncDisbursementsFromVouchers(chunks.projects.projects || [], chunks.vouchers, year, {
              mode: 'khv-sync',
              allowedSources: allowedReportSources,
            });
            chunks.projects.projects = vSync.projects;
            chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary || [], 'nv1');
            chunks.meta.meta.report_sources = allowedReportSources;
            await saveYearChunks(year, chunks, user.email);
            syncInfo = { fiscalYear: year, backupId, syncedCount: vSync.syncedCount, totalTt26: vSync.totalTt26, totalTt25: vSync.totalTt25, warnings: vSync.warnings || [] };
          }
        }
        await logAudit({
          action: 'UPDATE_REPORT_SOURCES',
          actorEmail: user.email,
          actorRole: user.role,
          fiscalYear: year || null,
          target: 'accessControl/settings',
          summary: `Cấu hình nguồn hiển thị báo cáo: [${allowedReportSources.join(', ')}]${syncInfo ? ` · Đồng bộ ${syncInfo.syncedCount} DA năm ${year}` : ''}`,
        });
        return sendJson(req, res, 200, { ok: true, allowedReportSources, syncInfo });
      }

      if (m === 'GET' && p === '/api/admin/audit-logs') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xem Nhật ký hoạt động.' });
        const docs = await fsListCollection('auditLogs', 200);
        const logs = docs
          .map((d) => ({ id: d.id, ...d.data }))
          .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
          .slice(0, 100);
        return sendJson(req, res, 200, { logs });
      }

      if (m === 'POST' && p === '/api/years') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được tạo niên độ mới.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear);
        if (!Number.isInteger(year) || year < 2020 || year > 2100) return sendJson(req, res, 400, { error: 'Niên độ không hợp lệ.' });
        if (await fsGet('fiscalDatasets', `${year}_meta`)) return sendJson(req, res, 409, { error: `Niên độ ${year} đã tồn tại.` });

        // Carry forward open advances continuously from previous fiscal year (keeping exact original lots & manual investor overrides!)
        const prevChunks = await loadYearChunks(year - 1);
        const prevAux = await loadAuxAdvances(year - 1);
        const refNewYear = `${year}-01-01`;
        const prevGroups = Array.isArray(prevChunks?.advances?.groups) ? prevChunks.advances.groups : [];
        const investorOverrides = { ...(prevChunks?.advances?.investorOverrides || {}) };
        let carriedAdvances = [];
        let carriedGroups = [];
        if (prevGroups.length) {
          carriedGroups = prevGroups.map((g) => ({ ...g }));
          carriedAdvances = deriveAdvanceSummaryFromGroups(carriedGroups, refNewYear, year);
        } else {
          for (const a of prevChunks?.advances?.advance_summary || []) {
            if ((a.du || 0) <= 0.01) continue;
            const lots = Array.isArray(a.lots) && a.lots.length ? a.lots : [[a.ngayBD || `${year - 1}-12-31`, a.du]];
            const aging = computeAdvanceAgingFromLots(lots, a.namKHV, refNewYear, year);
            if (aging.du > 0.01) carriedAdvances.push({ ...a, lots, ...aging });
          }
          carriedAdvances.sort((a, b) => b.du - a.du);
        }

        const empty = {
          meta: {
            meta: {
              app_name: 'BCVDT',
              fiscal_year: year,
              report_date: `01/01/${year}`,
              advance_ref_date: refNewYear,
              base_unit: 'Triệu đồng',
              status: 'active',
              tracking_window: `01/01/${year} – 28/02/${year + 1}`,
              last_uploads: {},
              units: [
                { id: 'nv1', label: 'KV VII - NV1' },
                { id: 'ALL', label: 'Toàn Khu vực VII (NV1 + 7 PGD)' },
                { id: 'gd1', label: 'PGD số 1' }, { id: 'gd2', label: 'PGD số 2' }, { id: 'gd3', label: 'PGD số 3' },
                { id: 'gd4', label: 'PGD số 4' }, { id: 'gd5', label: 'PGD số 5' }, { id: 'gd6', label: 'PGD số 6' },
                { id: 'gd7', label: 'PGD số 7' },
              ],
              tabmis_status: 'pending_full_files',
              thbc_status: 'pending_full_files',
              advance_group_count: carriedAdvances.length,
              period_notes: {},
            },
            audit_stats: { cdt_formula_errors: 0, in_div0: 0, khv_cdt_issues: 0, missing_voucher_codes: 0, missing_voucher_amount: 0 },
            seg_names: ['K - TK kế toán', 'L - Mã NDKT', 'M - Cấp ngân sách', 'N - Mã dự án', 'O - Mã ĐBHC', 'P - Mã chương', 'Q - Mã ngành', 'R - Mã CTMT', 'S - Mã KBNN', 'T - Nguồn NSNN'],
            seg_values: Array.from({ length: 10 }, () => []),
            investors_order: [],
            snapshots: [],
            source_breakdown: { xdcb: 0, ht: 0, dat: 0, xoso: 0, duphong: 0, oda: 0, vaylai: 0, other: 0, ctmtqg: 0 },
          },
          projects: { projects: [], khv_rows: [] },
          vouchers: { c301_summary: [], c302_rows: [], c205a_rows: [], dc_rows: [], cross_year_vouchers: [], f53_summary: [] },
          advances: {
            baseline: prevChunks?.advances?.baseline || null,
            groups: carriedGroups,
            pendingReview: { missingHmTm: [], unmatchedYear: [], dcPending: [] },
            investorOverrides,
            auditEvents: [],
            advance_summary: carriedAdvances,
          },
          compare: { tabmis: {}, tabmisUnitProject: {}, tabmisKbnn: {}, tabmisOda: {}, tabmisMeta: null, thbc: {}, notes: {} },
        };
        await saveYearChunks(year, empty, user.email);
        if (prevAux?.dedupKeys?.length) await saveAuxAdvances(year, prevAux, user.email);
        await logAudit({
          action: 'CREATE_YEAR', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: `fiscalDatasets/${year}`,
          summary: `Khởi tạo niên độ ${year} (chuyển tiếp ${carriedAdvances.length} nhóm tạm ứng còn dư từ ${year - 1})`,
        });
        return sendJson(req, res, 200, { ok: true, fiscalYear: year, carriedAdvanceGroups: carriedAdvances.length });
      }

      const bkMatch = p.match(/^\/api\/admin\/backups\/(\d{4})$/);
      if (m === 'GET' && bkMatch) {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xem bản sao lưu.' });
        const year = Number(bkMatch[1]);
        const all = await fsListCollection('datasetBackups', 100);
        const backups = all
          .filter((d) => Number(d.data.fiscalYear) === year)
          .sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt)))
          .slice(0, MAX_BACKUPS_PER_YEAR)
          .map((d) => ({
            id: d.id,
            fiscalYear: d.data.fiscalYear,
            createdAt: d.data.createdAt,
            createdBy: d.data.createdBy,
            reason: d.data.reason,
            sizeKB: Number(((d.data.sizeBytes || 0) / 1024).toFixed(1)),
          }));
        return sendJson(req, res, 200, { backups });
      }

      if (m === 'POST' && p === '/api/admin/rollback') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được khôi phục dữ liệu.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear);
        const backupId = String(body.backupId || '').trim();
        if (!year || !backupId) return sendJson(req, res, 400, { error: 'Thiếu niên độ hoặc mã bản sao lưu.' });
        const bkDoc = await fsGet('datasetBackups', backupId);
        if (!bkDoc || Number(bkDoc.fiscalYear) !== year) return sendJson(req, res, 404, { error: 'Không tìm thấy bản sao lưu phù hợp.' });
        // Safety snapshot before rollback
        await createYearBackup(year, user.email, `Sao lưu an toàn trước khi khôi phục về ${bkDoc.createdAt}`);
        const unzipped = zlib.gunzipSync(Buffer.from(bkDoc.payloadGzipB64, 'base64')).toString('utf8');
        const restoredChunks = JSON.parse(unzipped);
        await saveYearChunks(year, restoredChunks, user.email);
        await logAudit({ action: 'ROLLBACK_DATA', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: backupId, summary: `Khôi phục dữ liệu niên độ ${year} về bản ${bkDoc.createdAt}` });
        return sendJson(req, res, 200, { ok: true, restoredAt: bkDoc.createdAt });
      }

      if (m === 'POST' && p === '/api/admin/export-offline') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xuất bản dự phòng Offline.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const password = String(body.password || '');
        if (password.length < 8) return sendJson(req, res, 400, { error: 'Mật khẩu mã hóa phải có ít nhất 8 ký tự.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Chưa có dữ liệu niên độ ${year}.` });
        const built = buildEncryptedOfflineHtml({ dataset: mergeChunks(chunks), password, generatedBy: user.email });
        await logAudit({ action: 'EXPORT_OFFLINE_BACKUP', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: built.filename, summary: `Xuất bản dự phòng Mức 2 AES-256-GCM (${(built.sizeBytes / 1024).toFixed(1)} KB)` });
        return sendJson(req, res, 200, { ok: true, filename: built.filename, sizeKB: Number((built.sizeBytes / 1024).toFixed(1)), html: built.html });
      }

      // ---- 2-Step Upload Processing (Preview Only -> Admin Publish) ----
      if (m === 'POST' && p.startsWith('/api/process/')) {
        if (user.isLeader) return sendJson(req, res, 403, { error: 'Tài khoản Lãnh đạo không được phép xử lý hoặc tải lên file dữ liệu.' });
        const raw = await readBodyBuffer(req);
        const { fields, files } = parseMultipart(raw, req.headers['content-type']);
        const fiscalYear = Number(fields.fiscalYear || fields.applyYear || 2026);

        if (p === '/api/process/gdn') {
          if (user.isAggregator && !canUserUpload(user, 'gdn')) return sendJson(req, res, 403, { error: 'Tài khoản Tổng hợp chưa được cấp quyền nạp file Giấy đề nghị (9.5).' });
          const list = files.files || [];
          if (!list.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Giấy đề nghị.' });
          const result = processGDNFiles(list);
          const units = Array.from(new Set((result.gdnVouchers || []).map((x) => x.u)));
          const totalMillion = Number(result.f53Summary.reduce((a, x) => a + x.a, 0).toFixed(2));

          // Compare against stored GDN 53-54 voucher ledger & detect C301 overlap
          const [vLedger, curChunks] = await Promise.all([loadVoucherLedger(fiscalYear), loadYearChunks(fiscalYear)]);
          const diff = diffVoucherLedger(vLedger.gdn5354?.rows || [], result.gdnVouchers || [], vLedger.gdn5354?.watermarks || {});
          const c301Set = new Set((curChunks?.vouchers?.c301_summary || []).map((r) => `${r.u || 'nv1'}|${r.c || ''}|${String(r.s?.[9] || '').replace(/^0+/, '')}`));
          const overlapKeys = new Set();
          for (const r of result.gdnVouchers || []) {
            const ok = `${r.u}|${r.c}|${r.t}`;
            if (c301Set.has(ok)) overlapKeys.add(ok);
          }
          const newAmtMil = Number((diff.newRows.reduce((s, x) => s + (Number(x.amtVnd) || 0), 0) / 1e6).toFixed(2));
          const pastAmtMil = Number((diff.pastAdditions.reduce((s, x) => s + (Number(x.amtVnd) || 0), 0) / 1e6).toFixed(2));
          const incrementalDiff = {
            kind: 'gdn5354',
            unitMeta: diff.unitMeta,
            matchedCount: diff.matchedCount,
            newCount: diff.newRows.length,
            newAmountMillion: newAmtMil,
            pastCount: diff.pastAdditions.length,
            pastAmountMillion: pastAmtMil,
            missingCount: diff.missingOld.length,
            c301OverlapCount: overlapKeys.size,
            pastAdditions: diff.pastAdditions.slice(0, 150).map((r) => ({
              vKey: r.vKey, sheet: r.sheet, u: r.u, soCT: r.soCT, ngayCT: r.ngayCT, ngayHT: r.ngayHT,
              c: r.c, n: r.n, src: r.t, y: r.y, amtVnd: r.amtVnd, reasonCode: r.reasonCode, suggestion: r.suggestion, recommended: r.recommended,
            })),
            missingOld: diff.missingOld.slice(0, 150).map((r) => ({
              vKey: r.vKey, sheet: r.sheet, u: r.u, soCT: r.soCT, ngayCT: r.ngayCT, ngayHT: r.ngayHT,
              c: r.c, n: r.n, src: r.t, y: r.y, amtVnd: r.amtVnd, suggestion: r.suggestion,
            })),
          };

          const preview = {
            type: 'gdn', title: 'Giấy đề nghị (9.5 — Nguồn 53 & 54 · Đối soát theo ngày)', fiscalYear,
            metrics: [
              { label: 'Tổng dòng gốc', value: result.totalRows },
              { label: 'Dòng nguồn 53 & 54', value: result.rows5354Count },
              { label: 'Khớp cũ / Phát sinh MỚI', value: `${diff.matchedCount} trùng · +${diff.newRows.length} mới (${newAmtMil.toLocaleString('vi-VN')} Trđ)` },
              { label: 'Quá khứ thêm / Đã hủy', value: `${diff.pastAdditions.length} quá khứ · ${diff.missingOld.length} không còn trên file` },
              { label: 'Tổng tiền 53–54 file (Trđ)', value: totalMillion },
              { label: 'Đơn vị phát hiện', value: units.map((u) => UNIT_LABELS[u] || u).join(', ') || 'Không có' },
            ],
            warnings: [
              ...(result.rows5354Count === 0 ? ['Không phát hiện dòng nguồn 53 hoặc 54 trong file đã chọn.'] : []),
              ...(diff.pastAdditions.length ? [`Phát hiện ${diff.pastAdditions.length} giấy đề nghị 53–54 có Ngày CT/HT QUÁ KHỨ mới xuất hiện (${pastAmtMil.toLocaleString('vi-VN')} Trđ) — không tự động cộng, vui lòng tích chọn duyệt bên dưới.`] : []),
              ...(diff.missingOld.length ? [`Phát hiện ${diff.missingOld.length} giấy đề nghị 53–54 cũ không còn trên file lũy kế mới (có thể đã hủy) — chọn Gỡ bỏ bên dưới nếu đúng đã hủy.`] : []),
              ...(overlapKeys.size ? [`Có ${overlapKeys.size} cặp (Đơn vị | Mã DA | Nguồn 53/54) đã tồn tại trên ĐTKB C301 — hệ thống tự động chống cộng đúp khi đồng bộ báo cáo giải ngân.`] : []),
            ],
            incrementalDiff,
          };
          const canPub = canUserUpload(user, 'gdn');
          const stageId = canPub ? stageUpload({
            type: 'gdn', fiscalYear, actorEmail: user.email, filename: list.map((f) => f.originalname).join(', '),
            preview,
            data: { f53Summary: result.f53Summary, gdnVouchers: result.gdnVouchers || [], units },
          }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: canPub });
        }

        if (p === '/api/process/dtkb') {
          if (user.isAggregator && !canUserUpload(user, 'dtkb')) return sendJson(req, res, 403, { error: 'Tài khoản Tổng hợp chưa được cấp quyền nạp file Chứng từ ĐTKB (9.6).' });
          const list = files.files || [];
          if (!list.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Chứng từ ĐTKB.' });
          const result = processDTKBFiles(list);
          const units = Array.from(new Set([...Object.keys(result.byUnitStats || {}), ...(result.dtkbVouchers || []).map((r) => r.u)]));
          const crossYearC205a = (result.c205aRows || []).filter((r) => r.y && String(r.y) !== String(fiscalYear));
          const crossYearDC = (result.dcRows || []).filter((r) => r.y && String(r.y) !== String(fiscalYear));

          // Compare against stored DTKB detailed voucher ledger (Ngày CT & Ngày HT)
          const [curChunks, vLedger] = await Promise.all([loadYearChunks(fiscalYear), loadVoucherLedger(fiscalYear)]);
          const diff = diffVoucherLedger(vLedger.dtkb?.rows || [], result.dtkbVouchers || [], vLedger.dtkb?.watermarks || {});
          const newAmtMil = Number((diff.newRows.filter((x) => x.sheet === 'C301').reduce((s, x) => s + (Number(x.amtVnd) || 0), 0) / 1e6).toFixed(2));
          const pastAmtMil = Number((diff.pastAdditions.reduce((s, x) => s + (Number(x.amtVnd) || 0), 0) / 1e6).toFixed(2));
          const incrementalDiff = {
            kind: 'dtkb',
            unitMeta: diff.unitMeta,
            matchedCount: diff.matchedCount,
            newCount: diff.newRows.length,
            newAmountMillion: newAmtMil,
            pastCount: diff.pastAdditions.length,
            pastAmountMillion: pastAmtMil,
            missingCount: diff.missingOld.length,
            pastAdditions: diff.pastAdditions.slice(0, 150).map((r) => ({
              vKey: r.vKey, sheet: r.sheet, u: r.u, soCT: r.soCT, ngayCT: r.ngayCT, ngayHT: r.ngayHT,
              c: r.c, n: r.n, src: r.s?.[9] || '', y: r.y, amtVnd: r.amtVnd, reasonCode: r.reasonCode, suggestion: r.suggestion, recommended: r.recommended,
            })),
            missingOld: diff.missingOld.slice(0, 150).map((r) => ({
              vKey: r.vKey, sheet: r.sheet, u: r.u, soCT: r.soCT, ngayCT: r.ngayCT, ngayHT: r.ngayHT,
              c: r.c, n: r.n, src: r.s?.[9] || '', y: r.y, amtVnd: r.amtVnd, suggestion: r.suggestion,
            })),
          };

          // Preview incremental impact on Dư tạm ứng (3-6-9) for NV1 without mutating state
          let advancePreview = null;
          if (curChunks?.advances?.groups?.length) {
            const aux = await loadAuxAdvances(fiscalYear);
            const codeToInv = {};
            for (const pj of curChunks?.projects?.projects || []) if (pj.code && pj.investor) codeToInv[pj.code] = pj.investor;
            const advRun = applyDtkbToAdvances(curChunks.advances, result.advanceVouchers || [], {
              fiscalYear,
              cutoffDate: curChunks.advances.baseline?.maxVoucherDate || '2026-12-04',
              codeToInvestor: codeToInv,
              auxDedupKeys: aux.dedupKeys || [],
              trackedUnits: ['nv1'],
            });
            advancePreview = {
              cutoffDate: curChunks.advances.baseline?.maxVoucherDate || '2026-12-04',
              appliedTuCount: advRun.preview.appliedTu.length,
              appliedTuVnd: advRun.preview.appliedTu.reduce((s, x) => s + x.amtVnd, 0),
              appliedHuCount: advRun.preview.appliedHu.length,
              appliedHuVnd: advRun.preview.appliedHu.reduce((s, x) => s + x.amtVnd, 0),
              appliedNtCount: advRun.preview.appliedNt.length,
              appliedNtVnd: advRun.preview.appliedNt.reduce((s, x) => s + x.amtVnd, 0),
              skippedDuplicates: advRun.preview.skippedDuplicates,
              missingHmTm: advRun.preview.missingHmTm,
              unmatchedYear: advRun.preview.unmatchedYear,
              dcPending: advRun.preview.dcPending,
            };
          }

          const acForDc = await getAccessControl();
          const dcReview = buildDcReview(result.dcRows || [], fiscalYear, acForDc.allowedReportSources || DEFAULT_REPORT_SOURCES, '2');
          const dcAlertCnt = dcReview.filter((x) => x.flags.length > 0).length;

          const preview = {
            type: 'dtkb', title: 'Chứng từ ĐTKB (9.6 — Đối soát Ngày CT / Ngày HT)', fiscalYear,
            metrics: [
              { label: 'Tổng dòng chứng từ', value: result.totalRows },
              { label: 'Khớp cũ / Phát sinh MỚI', value: `${diff.matchedCount} trùng · +${diff.newRows.length} mới (C301: ${newAmtMil.toLocaleString('vi-VN')} Trđ)` },
              { label: 'Quá khứ thêm / Đã hủy', value: `${diff.pastAdditions.length} quá khứ · ${diff.missingOld.length} không còn trên file` },
              { label: 'Nhóm C301 · C302/C205a/DC', value: `${result.c301Count} · ${result.c302Count}/${result.c205aCount}/${result.dcCount}` },
              { label: 'Khác năm KHV (tách riêng)', value: `${crossYearC205a.length} C205a / ${crossYearDC.length} DC` },
              { label: 'Đơn vị', value: units.map((u) => UNIT_LABELS[u] || u).join(', ') },
              ...(advancePreview ? [{ label: 'Cập nhật Dư TU NV1', value: `+${advancePreview.appliedTuCount} TU / −${advancePreview.appliedHuCount} HU / −${advancePreview.appliedNtCount} NT (chờ duyệt: ${advancePreview.missingHmTm.length + advancePreview.unmatchedYear.length + advancePreview.dcPending.length})` }] : []),
            ],
            warnings: [
              ...(result.totalRows === 0 ? ['Không đọc được dòng chứng từ nào — kiểm tra lại mẫu file 9.6.'] : []),
              ...(diff.pastAdditions.length ? [`Phát hiện ${diff.pastAdditions.length} chứng từ có Ngày CT & Ngày HT QUÁ KHỨ mới xuất hiện (${pastAmtMil.toLocaleString('vi-VN')} Trđ) — không tự động cộng, vui lòng rà soát & tích chọn bên dưới.`] : []),
              ...(diff.missingOld.length ? [`Phát hiện ${diff.missingOld.length} chứng từ cũ không còn trên file lũy kế mới (có thể đã hủy trên KBNN) — chọn Gỡ bỏ bên dưới nếu đúng đã hủy.`] : []),
              ...(dcReview.length ? [`Phát hiện ${dcReview.length} nhóm chứng từ Điều chỉnh (DC)${dcAlertCnt ? ` (${dcAlertCnt} nhóm cần rà soát nguồn/cấp/xuyên năm/chuyển mã)` : ''} — vui lòng kiểm tra khung DC bên dưới trước khi Publish. Sheet C302 chỉ dùng cho Dư TU 3–6–9.`] : []),
              ...((crossYearC205a.length || crossYearDC.length) ? [`Có ${crossYearC205a.length + crossYearDC.length} nhóm chứng từ C205a/DC khác năm KHV ${fiscalYear} — sẽ tách vào mục rà soát để chốt logic trước khi cộng/trừ.`] : []),
              ...(advancePreview?.missingHmTm?.length ? [`Phát hiện ${advancePreview.missingHmTm.length} chứng từ tạm ứng/hoàn ứng thiếu mã HM-TM (Cột I) — vui lòng chọn/gõ mã bổ sung bên dưới trước khi Publish.`] : []),
              ...(advancePreview?.unmatchedYear?.length ? [`Phát hiện ${advancePreview.unmatchedYear.length} chứng từ HU/NT lệch hoặc thiếu số dư cùng Năm KHV — sẽ đưa vào danh sách rà soát.`] : []),
              ...(advancePreview?.dcPending?.length ? [`Phát hiện ${advancePreview.dcPending.length} chứng từ DC liên quan tạm ứng — vui lòng chọn hướng xử lý (Tăng/Giảm/Giữ dấu/Bỏ qua).`] : []),
            ],
            incrementalDiff,
            advancePreview,
            dcReview,
          };
          const canPub = canUserUpload(user, 'dtkb');
          const stageId = canPub ? stageUpload({
            type: 'dtkb', fiscalYear, actorEmail: user.email, filename: list.map((f) => f.originalname).join(', '),
            preview,
            data: {
              c301Summary: result.c301Summary,
              c302Summary: result.c302Summary || [],
              c205aRows: result.c205aRows,
              dcRows: result.dcRows || [],
              dtkbVouchers: result.dtkbVouchers || [],
              advanceVouchers: result.advanceVouchers || [],
              budgetLevelStats: result.budgetLevelStats || {},
              units,
            },
          }) : null;
          return sendJson(req, res, 200, {
            sheetStats: result.sheetStats, totalRows: result.totalRows,
            c301Count: result.c301Count, c302Count: result.c302Count, c205aCount: result.c205aCount, dcCount: result.dcCount,
            totalAmountMillion: result.totalAmountMillion, byUnitStats: result.byUnitStats, budgetLevelStats: result.budgetLevelStats,
            xlsxBase64: result.xlsxBase64, filename: result.filename,
            preview, stageId, canPublish: canPub,
          });
        }

        if (p === '/api/process/tracuu') {
          const tc = files.tracuu || [];
          const dtkb = (files.dtkb || [])[0] || null;
          if (!tc.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Tra cứu chứng từ (8.11).' });
          return sendJson(req, res, 200, processTraCuuAndEnrich(tc, dtkb));
        }

        if (p === '/api/process/tabmis') {
          const exportOnly = String(fields.exportOnly || url.searchParams.get('exportOnly') || '').toLowerCase() === 'true';
          if (!exportOnly && user.isAggregator && !canUserUpload(user, 'tabmis')) {
            return sendJson(req, res, 403, { error: 'Tài khoản Tổng hợp chưa được cấp quyền nạp file Tabmis.' });
          }
          const list = files.files || [];
          if (!list.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Tabmis.' });
          const result = processTabmisFiles(list);
          if (exportOnly) {
            return sendJson(req, res, 200, {
              totalRows: result.totalRows,
              nonZeroRows: result.nonZeroRows,
              balanceMismatchCount: result.balanceMismatchCount || 0,
              projectCount: result.projectCount,
              totalKhvMillion: result.totalKhvMillion,
              totalTtMillion: result.totalTtMillion,
              ckcTotalMillion: result.ckcTotalMillion,
              xlsxBase64: result.xlsxBase64,
              filename: result.filename,
              stageId: null,
              canPublish: false,
              exportOnly: true,
            });
          }
          const unmappedKbnn = Object.values(result.byKbnnSummary || {}).filter((x) => x.unit === 'unknown').map((x) => x.kbnn);
          const preview = {
            type: 'tabmis', title: 'Đối chiếu Tabmis 8 TK (1813/1713/8211 & 1466/1416/1417/8956/8957)', fiscalYear,
            metrics: [
              { label: 'Dòng đọc được', value: result.totalRows },
              { label: 'Dòng có số dư/phát sinh', value: result.nonZeroRows },
              { label: 'Mã dự án duy nhất', value: result.projectCount },
              { label: 'Tổng GN thực tế (Trđ)', value: Number(result.totalTtMillion.toFixed(2)).toLocaleString('vi-VN') },
              { label: 'Cam kết chi chưa vào sổ cái (Trđ)', value: Number((result.ckcTotalMillion || 0).toFixed(2)).toLocaleString('vi-VN') },
              { label: 'Số mã KBNN phát hiện', value: Object.keys(result.byKbnnSummary || {}).length },
            ],
            warnings: [
              'Công thức chuẩn hóa: Phát sinh TU năm nay = (1713 − |1813|) + (1416 + 1417 − |1466|); Tổng GN = 8211 + 8956 + 8957 + Phát sinh TU. CKC tách riêng, không cộng vào sổ cái.',
              ...(result.balanceMismatchCount ? [`Phát hiện ${result.balanceMismatchCount} dòng lệch đối soát (D.toán − CKC − Thực tế ≠ Số dư DT quá ±1đ) — xem cột "Đối soát DT" trong file Excel.`] : []),
              ...(unmappedKbnn.length ? [`Phát hiện mã KBNN chưa cấu hình đơn vị: ${unmappedKbnn.join(', ')}.`] : []),
            ],
          };
          const canPub = canUserUpload(user, 'tabmis');
          const stageId = canPub ? stageUpload({
            type: 'tabmis', fiscalYear, actorEmail: user.email, filename: list.map((f) => f.originalname).join(', '),
            preview,
            data: {
              byProject: result.byProject,
              byUnitProject: result.byUnitProject,
              byKbnnSummary: result.byKbnnSummary,
              odaByProject: result.odaByProject,
              tabmisMeta: {
                totalRows: result.totalRows,
                nonZeroRows: result.nonZeroRows,
                balanceMismatchCount: result.balanceMismatchCount || 0,
                totalKhvVnd: result.totalKhvVnd,
                totalTtVnd: result.totalTtVnd,
                ckcTotalVnd: result.ckcTotalVnd,
                files: list.map((f) => f.originalname),
                updatedAt: new Date().toISOString(),
              },
            },
          }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: canPub });
        }

        if (p === '/api/process/thbc') {
          if (user.isAggregator && !canUserUpload(user, 'thbc')) return sendJson(req, res, 403, { error: 'Tài khoản Tổng hợp chưa được cấp quyền nạp file THBC.' });
          const f = (files.file || files.files || [])[0];
          if (!f) return sendJson(req, res, 400, { error: 'Chưa chọn file THBC.' });
          const result = processTHBCFile(f);
          const preview = {
            type: 'thbc', title: 'Đối chiếu THBC (.xlsx / .csv)', fiscalYear,
            metrics: [
              { label: 'Tổng dòng', value: result.rowCount },
              { label: 'Mã dự án khớp', value: result.projectCount },
              { label: 'Tổng KHV / Giải ngân (Trđ)', value: `${result.totalKhvMillion.toLocaleString('vi-VN')} / ${result.totalTtMillion.toLocaleString('vi-VN')}` },
              { label: 'Phân tách theo nguồn vốn', value: result.hasSourceCol ? 'Có' : 'Không có cột nguồn' },
            ],
            warnings: result.projectCount === 0 ? ['Không phát hiện mã dự án nào trong file THBC.'] : [],
          };
          const canPub = canUserUpload(user, 'thbc');
          const stageId = canPub ? stageUpload({ type: 'thbc', fiscalYear, actorEmail: user.email, filename: f.originalname, preview, data: { byProject: result.byProject } }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: canPub });
        }

        if (p === '/api/process/advances') {
          if (user.isAggregator && !canUserUpload(user, 'advances')) return sendJson(req, res, 403, { error: 'Tài khoản Tổng hợp chưa được cấp quyền nạp file Dư tạm ứng.' });
          const f = (files.file || files.files || [])[0];
          if (!f) return sendJson(req, res, 400, { error: 'Chưa chọn file Excel Dư tạm ứng.' });
          const curChunks = await loadYearChunks(fiscalYear);
          const codeToInv = {};
          for (const pj of curChunks?.projects?.projects || []) if (pj.code && pj.investor) codeToInv[pj.code] = pj.investor;
          const existingOverrides = curChunks?.advances?.investorOverrides || {};

          let stagedData = null;
          let preview = null;
          let respExtra = {};
          try {
            const v6 = parseAdvancesV6Workbook(f, { fiscalYear, codeToInvestor: codeToInv, investorOverrides: existingOverrides, unit: 'nv1' });
            preview = {
              type: 'advances',
              title: `Mốc gốc Dư tạm ứng v6 (TH + PHAN_LOAI_DU — chốt ${v6.baseline.refDate})`,
              fiscalYear,
              metrics: [
                { label: 'Số nhóm TH (còn dư / về 0)', value: `${v6.baseline.groupCount} (${v6.baseline.openGroupCount} / ${v6.baseline.zeroGroupCount})` },
                { label: 'Tổng dư mốc gốc (Đồng)', value: v6.baseline.totalOpenVnd.toLocaleString('vi-VN') },
                { label: 'Đối chiếu 1713-2 (Đồng)', value: v6.baseline.c1713RefTotal.toLocaleString('vi-VN') },
                { label: 'Chứng từ phụ trợ (TU/HU/NT)', value: `${v6.aux.tuCount} / ${v6.aux.huCount} / ${v6.aux.ntCount}` },
                { label: 'Mốc cắt ngày CT (Cột E)', value: v6.baseline.maxVoucherDate },
              ],
              warnings: [
                ...(v6.baseline.c1713RefTotal && v6.baseline.c1713RefTotal !== v6.baseline.totalOpenVnd
                  ? [`Cảnh báo: Tổng dư TH (${v6.baseline.totalOpenVnd.toLocaleString('vi-VN')} đ) lệch 1713-2 (${v6.baseline.c1713RefTotal.toLocaleString('vi-VN')} đ).`]
                  : ['✓ Khớp chính xác 0 đ giữa TH, PHAN_LOAI_DU và 1713-2 (sẽ giữ làm mốc gốc theo dõi NV1).']),
              ],
            };
            stagedData = { isV6: true, ...v6, refDate: v6.baseline.refDate };
            respExtra = { count: v6.baseline.openGroupCount, isV6: true, baseline: v6.baseline };
          } catch (_v6Err) {
            const refDate = fields.refDate || `${fiscalYear}-12-24`;
            const result = processAdvancesWorkbook(f, refDate, fiscalYear, codeToInv);
            preview = {
              type: 'advances', title: `Dư tạm ứng 3–6–9 (Ngày chốt ${refDate})`, fiscalYear,
              metrics: [
                { label: 'Số nhóm còn dư', value: result.count },
                { label: 'Tổng dư (Trđ)', value: Number((result.totalDuVnd / 1e6).toFixed(1)) },
                { label: 'Quá hạn ≥ 9T (Trđ)', value: Number((result.totalO9Vnd / 1e6).toFixed(1)) },
              ],
              warnings: result.count === 0 ? ['Không tìm thấy nhóm tạm ứng nào còn dư trong file.'] : ['File không có sheet TH & PHAN_LOAI_DU nên đang đọc theo mẫu cũ (3 sheet TU/HU/NT).'],
            };
            stagedData = { isV6: false, advanceSummary: result.advanceSummary, refDate };
            respExtra = result;
          }
          const canPub = canUserUpload(user, 'advances');
          const stageId = canPub ? stageUpload({ type: 'advances', fiscalYear, actorEmail: user.email, filename: f.originalname, preview, data: stagedData }) : null;
          return sendJson(req, res, 200, { ...respExtra, preview, stageId, canPublish: canPub });
        }

        if (p === '/api/process/khv' || p === '/api/process/khvkd') {
          if (!canUserUpload(user, 'khv')) return sendJson(req, res, 403, { error: 'Bạn chưa được cấp quyền nạp file Kế hoạch vốn (KHV).' });
          const f = (files.file || files.files || [])[0];
          if (!f) return sendJson(req, res, 400, { error: 'Chưa chọn file Excel KHV chuẩn.' });
          const reqKind = p === '/api/process/khvkd' || String(fields.kind || '').toLowerCase() === 'khvkd' || /(?:^|[^a-z])khvkd(?:[^a-z]|$)/i.test(String(f.originalname || '')) ? 'khvkd' : 'khv';
          const curChunks = await loadYearChunks(fiscalYear);
          const prevChunks = await loadYearChunks(fiscalYear - 1);
          const refProjects = curChunks?.projects?.projects?.length ? curChunks.projects.projects : (prevChunks?.projects?.projects || []);
          const existingKhvKd = Number(
            (curChunks?.projects?.projects || [])
              .reduce((a, x) => a + (Number(x.khv25) || 0), 0)
              .toFixed(4)
          );
          const result = processKHVFile(f, refProjects, fiscalYear, { kind: reqKind });
          const isKd = reqKind === 'khvkd';
          const preview = {
            type: reqKind,
            title: isKd
              ? `Kế hoạch vốn kéo dài (KHVKD) niên độ ${fiscalYear} — Sheet "${result.sheetName}"`
              : `Kế hoạch vốn (KHV) niên độ ${fiscalYear} — Sheet "${result.sheetName}"`,
            fiscalYear,
            filename: f.originalname,
            zeroKhvBlocked: result.zeroKhvBlocked,
            hasKdData: result.hasKdData,
            existingKhvKd,
            diagnosticColumns: result.diagnosticColumns,
            metrics: [
              { label: 'Dự án duy nhất (từ số dòng)', value: `${result.summary.projectCount} (${result.summary.rawRowCount} dòng)` },
              { label: 'Tổng CĐT', value: result.summary.investorCount },
              { label: `KHV năm ${fiscalYear} (Trđ)`, value: result.summary.totalKhvCur.toLocaleString('vi-VN') },
              { label: 'KHV kéo dài (Trđ)', value: result.summary.totalKhvKd.toLocaleString('vi-VN') },
              { label: 'Tổng KHV (Trđ)', value: result.summary.totalKhvAll.toLocaleString('vi-VN') },
              { label: 'Mã gộp / Lệch CĐT / Mới / Thiếu mã', value: `${result.summary.mergedDuplicateCount} / ${result.summary.investorDiffCount} / ${result.summary.newProjectCount} / ${result.summary.missingCodeCount}` },
            ],
            warnings: [
              ...(result.zeroKhvBlocked ? ['CHẶN GHI NHẬN: Tổng KHV đọc được bằng 0! Vui lòng kiểm tra cấu trúc cột trong hộp chẩn đoán bên dưới.'] : []),
              ...(!isKd && !result.zeroKhvBlocked && !result.hasKdData && existingKhvKd > 0 ? [`File này không có KHV kéo dài (hiện hệ thống đang có ${existingKhvKd.toLocaleString('vi-VN')} Trđ). Mặc định bật "Giữ nguyên KHV kéo dài hiện có".`] : []),
              ...(isKd && !result.zeroKhvBlocked ? ['File KHVKD sẽ cập nhật cột KHV kéo dài (khv25) và giữ nguyên toàn bộ KHV trong năm hiện có.'] : []),
              ...(result.summary.mergedDuplicateCount ? [`Đã tự động cộng gộp ${result.summary.mergedDuplicateCount} mã dự án xuất hiện ở nhiều dòng/QĐ thành 1 dự án duy nhất (chống nhân đôi số liệu).`] : []),
              ...(result.summary.investorDiffCount ? [`Phát hiện ${result.summary.investorDiffCount} dự án đổi Chủ đầu tư so với dữ liệu trước — vui lòng duyệt từng dòng bên dưới.`] : []),
              ...(result.summary.missingCodeCount ? [`Có ${result.summary.missingCodeCount} dòng chưa có mã dự án (có gợi ý ghép mã tự động).`] : []),
            ],
            investorDiffs: result.investorDiffs,
            newProjects: result.newProjects.slice(0, 50),
            missingCodes: result.missingCodes.slice(0, 50),
            duplicateCodes: result.duplicateCodes,
          };
          const stageId = stageUpload({ type: reqKind, fiscalYear, actorEmail: user.email, filename: f.originalname, preview, data: result });
          return sendJson(req, res, 200, { summary: result.summary, preview, stageId, canPublish: !result.zeroKhvBlocked });
        }

        return sendJson(req, res, 404, { error: 'Không tìm thấy công cụ xử lý yêu cầu.' });
      }

      if (m === 'POST' && p === '/api/publish') {
        if (!user.isAdmin && !user.isAggregator) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp mới được ghi nhận (Publish) dữ liệu lên hệ thống.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 512)).toString('utf8') || '{}');
        const stageId = String(body.stageId || '');
        const staged = stagedUploads.get(stageId);
        if (!staged) return sendJson(req, res, 404, { error: 'Bản xem trước đã hết hạn hoặc không tồn tại. Vui lòng tải lại file.' });
        const uploadPermType = staged.type === 'khvkd' ? 'khv' : staged.type;
        if (!canUserUpload(user, uploadPermType)) {
          return sendJson(req, res, 403, { error: `Tài khoản của bạn chưa được cấp quyền ghi nhận loại dữ liệu "${staged.type.toUpperCase()}".` });
        }

        // Safety guardrail: NEVER publish a KHV/KHVKD file whose total KHV parsed as 0
        if ((staged.type === 'khv' || staged.type === 'khvkd') && (staged.data?.zeroKhvBlocked || (staged.data?.summary?.totalKhvAll || 0) <= 0)) {
          return sendJson(req, res, 400, {
            error: 'Hệ thống đã chặn Ghi nhận (Publish) vì tổng Kế hoạch vốn đọc được bằng 0. Vui lòng kiểm tra lại cấu trúc cột/sheet của file KHV.',
          });
        }

        const year = Number(staged.fiscalYear);
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Chưa khởi tạo niên độ ${year}.` });

        // Step A: Backup current state (auto-pruned to 5 most recent)
        const backupId = await createYearBackup(year, user.email, `Trước Publish ${staged.type.toUpperCase()} (${body.note || staged.filename || 'Cập nhật định kỳ'})`);

        const reportDate = String(body.reportDate || chunks.meta.meta.report_date || fmtDateVN(new Date())).slice(0, 32);
        chunks.meta.meta.report_date = reportDate;
        if (!chunks.meta.meta.last_uploads) chunks.meta.meta.last_uploads = {};
        let summaryText = '';
        let uploadMetaExtra = {};
        let syncWarnings = [];

        const acPublish = await getAccessControl();
        const activeReportSources = acPublish.allowedReportSources || [...DEFAULT_REPORT_SOURCES];

        // Step B: Apply staged payload
        const voucherDiffDecisions = body.voucherDiffDecisions && typeof body.voucherDiffDecisions === 'object' ? body.voucherDiffDecisions : {};
        if (staged.type === 'gdn') {
          const uploadedUnits = new Set(staged.data.units || []);
          const vLedger = await loadVoucherLedger(year);
          const diff = diffVoucherLedger(vLedger.gdn5354?.rows || [], staged.data.gdnVouchers || [], vLedger.gdn5354?.watermarks || {});
          const mergedGdn = applyVoucherLedgerMerge(vLedger.gdn5354?.rows || [], diff, voucherDiffDecisions);
          vLedger.gdn5354 = { rows: mergedGdn.rows, watermarks: mergedGdn.watermarks };
          await saveVoucherLedger(year, vLedger, user.email);

          const unitGdnRows = mergedGdn.rows.filter((r) => uploadedUnits.has(r.u || 'nv1'));
          const unitF53Summary = aggregateGdnVouchers(unitGdnRows);
          const kept = (chunks.vouchers.f53_summary || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          chunks.vouchers.f53_summary = [...kept, ...unitF53Summary];
          chunks.meta.meta.gdn_53_54_count = chunks.vouchers.f53_summary.length;
          const vSync = syncDisbursementsFromVouchers(chunks.projects.projects || [], chunks.vouchers, year, {
            mode: 'publish-gdn',
            uploadedUnits: [...uploadedUnits],
            allowedSources: activeReportSources,
          });
          syncWarnings = vSync.warnings || [];
          const consGdn = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, chunks.projects.khv_ledger, chunks.projects.khvkd_ledger);
          chunks.projects.projects = consGdn.projects;
          chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary, 'ALL');
          const ms = mergedGdn.stats;
          summaryText = `Publish GDN 53–54 (+${ms.addedNewCount} mới, +${ms.addedPastCount} quá khứ duyệt, −${ms.removedMissingCount} gỡ hủy → ${unitF53Summary.length} nhóm; đồng bộ ${vSync.syncedCount} DA)`;
          uploadMetaExtra = { groupCount: unitF53Summary.length, syncedVoucherCount: vSync.syncedCount, warningCount: syncWarnings.length, diffStats: ms, watermarks: mergedGdn.watermarks, target: `fiscalDatasets/${year}_vouchers` };
        } else if (staged.type === 'dtkb') {
          const uploadedUnits = new Set(staged.data.units || []);
          const vLedger = await loadVoucherLedger(year);
          const diff = diffVoucherLedger(vLedger.dtkb?.rows || [], staged.data.dtkbVouchers || [], vLedger.dtkb?.watermarks || {});
          const mergedDtkb = applyVoucherLedgerMerge(vLedger.dtkb?.rows || [], diff, voucherDiffDecisions);
          vLedger.dtkb = { rows: mergedDtkb.rows, watermarks: mergedDtkb.watermarks };
          await saveVoucherLedger(year, vLedger, user.email);

          const unitDtkbRows = mergedDtkb.rows.filter((r) => uploadedUnits.has(r.u || 'nv1'));
          const unitAgg = aggregateDtkbVouchers(unitDtkbRows);

          const keptC301 = (chunks.vouchers.c301_summary || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          const keptC302 = (chunks.vouchers.c302_rows || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          const keptC205a = (chunks.vouchers.c205a_rows || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          const keptDC = (chunks.vouchers.dc_rows || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          const keptCross = (chunks.vouchers.cross_year_vouchers || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));

          chunks.vouchers.c301_summary = [...keptC301, ...(unitAgg.c301Summary || [])];
          chunks.vouchers.c302_rows = [...keptC302, ...(unitAgg.c302Summary || [])];
          chunks.vouchers.c205a_rows = [...keptC205a, ...(unitAgg.c205aRows || [])];
          chunks.vouchers.dc_rows = [...keptDC, ...(unitAgg.dcRows || [])];

          // Isolate cross-year C205a / DC vouchers into cross_year_vouchers for review
          const newCrossYear = [];
          for (const v of unitAgg.dcRows || []) {
            if (!v.c || String(v.y) === String(year)) continue;
            newCrossYear.push({
              kind: 'DC', u: v.u || 'nv1', c: v.c, n: v.n || '', voucherYear: String(v.y || ''), fiscalYear: year,
              srcCode: v.s?.[9] || '', a: Number(v.a) || 0, cnt: v.cnt || 1,
              reason: `Điều chỉnh khác năm KHV (${v.y || '?'} ≠ ${year}) — chờ chốt logic`,
            });
          }
          for (const v of unitAgg.c205aRows || []) {
            if (!v.c || String(v.y) === String(year)) continue;
            newCrossYear.push({
              kind: 'C205a', u: v.u || 'nv1', c: v.c, n: v.n || '', voucherYear: String(v.y || ''), fiscalYear: year,
              srcCode: v.s?.[9] || '', a: Number(v.a) || 0, cnt: v.cnt || 1,
              reason: `Nộp trả khác năm KHV (${v.y || '?'} ≠ ${year}) — chờ chốt logic`,
            });
          }
          chunks.vouchers.cross_year_vouchers = [...keptCross, ...newCrossYear];

          // Sync disbursements with active allowedReportSources, controlled applyDc, and shared-KHV year routing.
          const applyDc = body.applyDc !== false;
          const vSync = syncDisbursementsFromVouchers(chunks.projects.projects || [], chunks.vouchers, year, {
            mode: 'publish-dtkb',
            uploadedUnits: [...uploadedUnits],
            allowedSources: activeReportSources,
            applyDc,
          });
          syncWarnings = vSync.warnings || [];
          const consDtkb = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, chunks.projects.khv_ledger, chunks.projects.khvkd_ledger);
          chunks.projects.projects = consDtkb.projects;

          // Auto-update NV1 Dư tạm ứng (3-6-9) from DTKB vouchers after baseline cutoff (keeps ngayCT for aging)
          let advNote = '';
          if (chunks.advances?.groups?.length && Array.isArray(staged.data.advanceVouchers) && uploadedUnits.has('nv1')) {
            const aux = await loadAuxAdvances(year);
            const codeToInv = {};
            for (const pj of chunks.projects.projects || []) if (pj.code && pj.investor) codeToInv[pj.code] = pj.investor;
            const advRes = body.advanceResolutions || {};
            const applied = applyDtkbToAdvances(chunks.advances, staged.data.advanceVouchers, {
              fiscalYear: year,
              cutoffDate: chunks.advances.baseline?.maxVoucherDate || '2026-12-04',
              codeToInvestor: codeToInv,
              manualHmMap: advRes.manualHmMap || {},
              dcDecisions: advRes.dcDecisions || {},
              crossYearChoices: advRes.crossYearChoices || {},
              auxDedupKeys: aux.dedupKeys || [],
              trackedUnits: ['nv1'],
            });
            const activeAdvRef = chunks.meta?.meta?.advance_ref_date || applied.nextState.baseline?.refDate || `${year}-12-07`;
            chunks.advances = {
              ...applied.nextState,
              advance_summary: Array.isArray(applied.nextState.groups) && applied.nextState.groups.length
                ? deriveAdvanceSummaryFromGroups(applied.nextState.groups, activeAdvRef, year)
                : applied.nextState.advanceSummary,
            };
            delete chunks.advances.advanceSummary;
            chunks.meta.meta.advance_group_count = chunks.advances.advance_summary.length;
            await saveAuxAdvances(year, { ...aux, dedupKeys: applied.nextDedupKeys }, user.email);
            const pCnt = applied.preview.missingHmTm.length + applied.preview.unmatchedYear.length + applied.preview.dcPending.length;
            advNote = `; Dư TU NV1: +${applied.preview.appliedTu.length} TU, −${applied.preview.appliedHu.length} HU, −${applied.preview.appliedNt.length} NT, ${applied.preview.appliedDc.length} ĐC (${pCnt} chờ rà soát)`;
          }

          chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary, 'ALL');
          const ms = mergedDtkb.stats;
          const warnNote = syncWarnings.length ? `; ${syncWarnings.length} DA cần rà soát thủ công/PGD` : '';
          summaryText = `Publish DTKB (+${ms.addedNewCount} mới, +${ms.addedPastCount} quá khứ duyệt, −${ms.removedMissingCount} gỡ hủy → ${unitAgg.c301Summary.length} nhóm C301, cập nhật ${vSync.syncedCount} DA, đơn vị: ${[...uploadedUnits].join(',')}${warnNote}${advNote})`;
          uploadMetaExtra = { c301Count: unitAgg.c301Summary.length, syncedVoucherCount: vSync.syncedCount, warningCount: syncWarnings.length, crossYearCount: chunks.vouchers.cross_year_vouchers.length, diffStats: ms, watermarks: mergedDtkb.watermarks, target: `fiscalDatasets/${year}_vouchers` };
        } else if (staged.type === 'tabmis') {
          chunks.compare.tabmis = staged.data.byProject || {};
          chunks.compare.tabmisUnitProject = staged.data.byUnitProject || {};
          chunks.compare.tabmisKbnn = staged.data.byKbnnSummary || {};
          chunks.compare.tabmisOda = staged.data.odaByProject || {};
          chunks.compare.tabmisMeta = staged.data.tabmisMeta || null;
          chunks.meta.meta.tabmis_status = 'loaded';
          summaryText = `Publish Tabmis 6 TK (${Object.keys(staged.data.byProject || {}).length} mã DA, ${Object.keys(staged.data.byKbnnSummary || {}).length} KBNN)`;
          uploadMetaExtra = { projectCount: Object.keys(staged.data.byProject || {}).length, ckcTotalVnd: staged.data.tabmisMeta?.ckcTotalVnd || 0, target: `fiscalDatasets/${year}_compare` };
        } else if (staged.type === 'thbc') {
          chunks.compare.thbc = { ...(chunks.compare.thbc || {}), ...(staged.data.byProject || {}) };
          chunks.meta.meta.thbc_status = 'loaded';
          summaryText = `Publish THBC (${Object.keys(staged.data.byProject || {}).length} mã DA)`;
          uploadMetaExtra = { projectCount: Object.keys(staged.data.byProject || {}).length, target: `fiscalDatasets/${year}_compare` };
        } else if (staged.type === 'advances') {
          if (staged.data.isV6) {
            const investorOverrides = { ...(chunks.advances?.investorOverrides || {}) };
            const groups = (staged.data.groups || []).map((g) => ({
              ...g,
              investor: investorOverrides[g.maDA] || g.investor,
            }));
            chunks.advances = {
              baseline: staged.data.baseline,
              groups,
              pendingReview: { missingHmTm: [], unmatchedYear: [], dcPending: [] },
              investorOverrides,
              auditEvents: [{ ts: new Date().toISOString(), kind: 'BASELINE', soCT: staged.data.baseline.sourceFile, hmTm: `${staged.data.baseline.openGroupCount} nhóm còn dư`, maNDKT: '', amtVnd: staged.data.baseline.totalOpenVnd, ngayCT: staged.data.baseline.refDate }],
              advance_summary: deriveAdvanceSummaryFromGroups(groups, staged.data.baseline.refDate, year),
            };
            await saveAuxAdvances(year, staged.data.aux || { dedupKeys: [] }, user.email);
            chunks.meta.meta.advance_ref_date = staged.data.baseline.refDate;
            chunks.meta.meta.advance_group_count = chunks.advances.advance_summary.length;
            summaryText = `Publish mốc gốc Dư tạm ứng v6 (${staged.data.baseline.groupCount} nhóm, dư ${staged.data.baseline.totalOpenVnd.toLocaleString('vi-VN')} đ, chốt ${staged.data.baseline.refDate})`;
            uploadMetaExtra = { groupCount: chunks.advances.advance_summary.length, refDate: staged.data.baseline.refDate, totalOpenVnd: staged.data.baseline.totalOpenVnd, target: `fiscalDatasets/${year}_advances` };
          } else {
            chunks.advances.advance_summary = staged.data.advanceSummary || [];
            chunks.meta.meta.advance_ref_date = staged.data.refDate || chunks.meta.meta.advance_ref_date;
            chunks.meta.meta.advance_group_count = chunks.advances.advance_summary.length;
            summaryText = `Publish Dư tạm ứng 3-6-9 (${chunks.advances.advance_summary.length} nhóm, mốc ${chunks.meta.meta.advance_ref_date})`;
            uploadMetaExtra = { groupCount: chunks.advances.advance_summary.length, refDate: chunks.meta.meta.advance_ref_date, target: `fiscalDatasets/${year}_advances` };
          }
        } else if (staged.type === 'khv') {
          const resMap = body.khvResolutions || {};
          const invChoices = resMap.investorChoice || {};
          const missingMap = resMap.missingCodeMap || {};
          const keepExistingKhvKd = resMap.keepExistingKhvKd !== undefined ? Boolean(resMap.keepExistingKhvKd) : true;
          const diffLookup = new Map((staged.data.investorDiffs || []).map((d) => [d.code, d]));

          if (staged.data.khv_ledger && Array.isArray(staged.data.khv_ledger.rows) && staged.data.khv_ledger.rows.length > 0) {
            const appliedRows = staged.data.khv_ledger.rows.map((r) => {
              const mapped = (missingMap[r.id] || missingMap[r.row] || '').toString().trim().replace(/\.0$/, '');
              const code = (!r.code && /^\d{5,12}$/.test(mapped)) ? mapped : (r.code || '');
              return { ...r, code };
            });
            const normalizedLedger = {
              decisions: staged.data.khv_ledger.decisions || [],
              rows: appliedRows,
              fiscalYear: year,
            };
            const rb = rebuildProjectsFromLedger(normalizedLedger, chunks.projects.projects || [], {
              keepExistingKhvKd,
              investorChoice: invChoices,
              missingCodeMap: missingMap,
              diffLookup,
            });
            if (rb.totalKhv26 <= 0) {
              return sendJson(req, res, 400, { error: 'Hệ thống đã chặn Ghi nhận (Publish) vì tổng KHV năm đọc được bằng 0.' });
            }
            const vSync = syncDisbursementsFromVouchers(rb.projects, chunks.vouchers, year, {
              mode: 'khv-sync',
              allowedSources: activeReportSources,
            });
            syncWarnings = vSync.warnings || [];
            chunks.projects.khv_ledger = normalizedLedger;
            chunks.projects.projects = vSync.projects;
            chunks.projects.khv_rows = appliedRows.map((r) => ({
              id: r.id, row: r.row || 0, sheet: 'KHV', name: r.name, code: r.code || '',
              investor: r.investor, src_grp: r.srcCode, sub_cat: '',
              is_land: classifySourceCode(r.srcCode) === 'dat',
              total: Number(r.total || 0),
              decs: (normalizedLedger.decisions || [])
                .filter((d) => Math.abs(Number(r.amounts?.[d.id] || 0)) > 1e-9)
                .map((d) => ({ qd: d.label, amt: Number(r.amounts[d.id]) })),
            }));
            const linkedPgdRows = vSync.projects.filter((p) => Boolean(p.linkedFromKhvLedger));
            const mergedInvOrder = Array.from(new Set([...(rb.investorsOrder || []), ...linkedPgdRows.map((p) => p.investor).filter(Boolean)]));
            chunks.meta.investors_order = mergedInvOrder;
            chunks.meta.meta.nv1_project_count = rb.nv1Count + linkedPgdRows.length;
            chunks.meta.meta.investor_count = mergedInvOrder.length;
            chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary, 'nv1');
            const totalKhvCur = Number(rb.totalKhv26.toFixed(2));
            const totalKhvKd = Number(rb.totalKhvKd.toFixed(2));
            const warnNote = syncWarnings.length ? `; ${syncWarnings.length} DA cần rà soát thủ công` : '';
            summaryText = `Publish KHV ${year} (${rb.nv1Count} DA NV1 + ${rb.pgdLinkedCount} DA PGD, ${normalizedLedger.rows.length} dòng Sổ QĐ, ${normalizedLedger.decisions.length} QĐ, tổng ${(totalKhvCur + totalKhvKd).toLocaleString('vi-VN')} Trđ; đồng bộ chứng từ ${vSync.syncedCount} DA${warnNote})`;
            uploadMetaExtra = {
              projectCount: rb.nv1Count,
              pgdLinkedCount: rb.pgdLinkedCount,
              ledgerRowCount: normalizedLedger.rows.length,
              decisionCount: normalizedLedger.decisions.length,
              totalKhvCur,
              totalKhvKd,
              totalKhv: Number((totalKhvCur + totalKhvKd).toFixed(2)),
              syncedVoucherCount: vSync.syncedCount,
              warningCount: syncWarnings.length,
              bySourceTotals: rb.bySourceTotals,
              keepExistingKhvKd,
              target: `fiscalDatasets/${year}_projects`,
            };
          } else {
            // Fallback legacy KHV format (without explicit Nguồn vốn column)
            const existingByCode = new Map();
            const consumedCodes = new Set();
            for (const ep of chunks.projects.projects || []) {
              if (!ep.code || (ep.unit || 'nv1') !== 'nv1') continue;
              if (!existingByCode.has(ep.code)) existingByCode.set(ep.code, ep);
            }

            const updatedNv1 = [];
            const seenNewCodes = new Set();
            for (const np of staged.data.projects || []) {
              let code = np.code;
              if (!code && missingMap[np.row]) code = String(missingMap[np.row]).trim();
              let investor = np.investor;
              if (code && diffLookup.has(code) && invChoices[code] === 'keep_old') {
                investor = diffLookup.get(code).oldInvestor;
              }
              if (code && seenNewCodes.has(code)) {
                const target = updatedNv1.find((x) => x.code === code);
                if (target) {
                  target.khv25 = Number((target.khv25 + (np.khv25 || 0)).toFixed(6));
                  target.khv26 = Number((target.khv26 + (np.khv26 || 0)).toFixed(6));
                  target.khv26_dat = Number((target.khv26_dat + (np.khv26_dat || 0)).toFixed(6));
                  target.khv26_khac = Number((target.khv26_khac + (np.khv26_khac || 0)).toFixed(6));
                  continue;
                }
              }
              if (code) seenNewCodes.add(code);

              const ex = code && !consumedCodes.has(code) ? existingByCode.get(code) : null;
              if (ex) consumedCodes.add(code);
              updatedNv1.push({
                ...np,
                code,
                investor,
                khv25: keepExistingKhvKd && ex && !(np.khv25 > 0) ? (ex.khv25 || 0) : (np.khv25 || 0),
                tt25: ex ? (ex.tt25 || 0) : 0,
                tt26: ex ? (ex.tt26 || 0) : 0,
                tt26_dat: ex ? (ex.tt26_dat || 0) : 0,
                tt26_khac: ex ? (ex.tt26_khac || 0) : 0,
                src: ex ? (ex.src || {}) : {},
                ...(ex?.manualDisb ? { manualDisb: true, manualDisbNote: ex.manualDisbNote || '' } : {}),
                unit: 'nv1',
                outsideKhv: false,
              });
            }

            const pgdProjects = (chunks.projects.projects || [])
              .filter((ep) => (ep.unit || 'nv1') !== 'nv1')
              .map((ep) => (ep.code && seenNewCodes.has(ep.code) ? { ...ep, linkedNv1Khv: true } : ep));

            const vSync = syncDisbursementsFromVouchers([...updatedNv1, ...pgdProjects], chunks.vouchers, year, {
              mode: 'khv-sync',
              allowedSources: activeReportSources,
            });
            syncWarnings = vSync.warnings || [];
            chunks.projects.projects = vSync.projects;
            chunks.projects.khv_rows = staged.data.khv_rows || [];
            chunks.meta.investors_order = Array.from(new Set(updatedNv1.map((p) => p.investor).filter(Boolean)));
            chunks.meta.meta.nv1_project_count = updatedNv1.length;
            chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
            chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary, 'nv1');
            const totalKhvCur = Number(updatedNv1.reduce((a, p) => a + (p.khv26 || 0), 0).toFixed(2));
            const totalKhvKd = Number(updatedNv1.reduce((a, p) => a + (p.khv25 || 0), 0).toFixed(2));
            const warnNote = syncWarnings.length ? `; ${syncWarnings.length} DA cần rà soát thủ công` : '';
            summaryText = `Publish KHV ${year} (${updatedNv1.length} dự án, ${chunks.meta.investors_order.length} CĐT, tổng ${(totalKhvCur + totalKhvKd).toLocaleString('vi-VN')} Trđ; đồng bộ chứng từ ${vSync.syncedCount} DA${warnNote})`;
            uploadMetaExtra = {
              projectCount: updatedNv1.length,
              totalKhvCur,
              totalKhvKd,
              totalKhv: Number((totalKhvCur + totalKhvKd).toFixed(2)),
              syncedVoucherCount: vSync.syncedCount,
              warningCount: syncWarnings.length,
              keepExistingKhvKd,
              target: `fiscalDatasets/${year}_projects`,
            };
          }
        } else if (staged.type === 'khvkd') {
          const kdLedger = ensureKhvKdLedgerDecisions(staged.data.khv_ledger
            ? { ...staged.data.khv_ledger, kind: 'khvkd', fiscalYear: year }
            : { decisions: [], rows: [], kind: 'khvkd', fiscalYear: year });
          const appliedKd = applyKhvKdLedgerToProjects(kdLedger, chunks.projects.projects || []);
          const vSync = syncDisbursementsFromVouchers(appliedKd.projects, chunks.vouchers, year, {
            mode: 'khv-sync',
            allowedSources: activeReportSources,
          });
          const cons = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, chunks.projects.khv_ledger, kdLedger);
          syncWarnings = vSync.warnings || [];
          chunks.projects.khvkd_ledger = kdLedger;
          chunks.projects.projects = cons.projects;
          chunks.meta.investors_order = Array.from(new Set(cons.projects.map((p) => p.investor).filter((inv) => inv && !isFakeUnitInvestor(inv))));
          chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
          chunks.meta.source_breakdown = recomputeSourceBreakdown(cons.projects, chunks.vouchers.c301_summary || [], 'ALL');
          summaryText = `Publish KHV kéo dài (KHVKD) ${year}: ${appliedKd.matchedCodes} DA cập nhật, ${appliedKd.addedCodes} DA mới, tổng KHVKD ${appliedKd.totalKhv25.toLocaleString('vi-VN')} Trđ`;
          uploadMetaExtra = {
            ledgerRowCount: kdLedger.rows.length,
            matchedCodes: appliedKd.matchedCodes,
            addedCodes: appliedKd.addedCodes,
            totalKhvKd: appliedKd.totalKhv25,
            target: `fiscalDatasets/${year}_projects`,
          };
        }

        // Record where each uploaded file went for Admin transparency (Tab 5 card)
        chunks.meta.meta.last_uploads[staged.type] = {
          filename: staged.filename || staged.preview?.title || staged.type.toUpperCase(),
          uploadedAt: new Date().toISOString(),
          uploadedBy: user.email,
          ...uploadMetaExtra,
        };

        // Step C: Upsert unlimited daily KPI snapshot (overall + per-unit)
        const snap = buildSnapshotEntry(reportDate, body.note || staged.preview?.title, chunks);
        if (!Array.isArray(chunks.meta.snapshots)) chunks.meta.snapshots = [];
        const exIdx = chunks.meta.snapshots.findIndex((s) => s.date === reportDate);
        if (exIdx >= 0) chunks.meta.snapshots[exIdx] = snap;
        else chunks.meta.snapshots.push(snap);

        await saveYearChunks(year, chunks, user.email);
        stagedUploads.delete(stageId);
        await logAudit({
          action: 'PUBLISH_DATA', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: staged.type, summary: `${summaryText} (backup: ${backupId || 'none'})`,
        });
        return sendJson(req, res, 200, { ok: true, fiscalYear: year, backupId, summary: summaryText, warnings: syncWarnings });
      }

      // ---- Inline KHV Ledger Save & Report Sync ----
      const ledgerMatch = p.match(/^\/api\/khv-ledger\/(\d{4})$/);
      if (m === 'PUT' && ledgerMatch) {
        if (!canUserUpload(user, 'khv')) {
          return sendJson(req, res, 403, { error: 'Tài khoản của bạn chưa được cấp quyền cập nhật Khung theo dõi KHV (Sổ QĐ).' });
        }
        const year = Number(ledgerMatch[1]);
        const body = JSON.parse((await readBodyBuffer(req, 5 * 1024 * 1024)).toString('utf8') || '{}');
        const ledgerKind = body.kind === 'khvkd' ? 'khvkd' : 'khv';
        const rawLedger = body.khvLedger;
        if (!rawLedger || !Array.isArray(rawLedger.decisions) || !Array.isArray(rawLedger.rows)) {
          return sendJson(req, res, 400, { error: 'Dữ liệu Sổ QĐ KHV không hợp lệ.' });
        }
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Chưa khởi tạo niên độ ${year}.` });

        const decisions = rawLedger.decisions
          .map((d, idx) => ({
            id: String(d.id || `qd_${idx}`).trim().slice(0, 40),
            label: String(d.label || `QĐ ${idx + 1}`).trim().slice(0, 120),
            isCtmtqg: Boolean(d.isCtmtqg || /ctmtqg/i.test(String(d.label || ''))),
          }))
          .filter((d) => d.id && d.label);

        const decIds = decisions.map((d) => d.id);
        const rows = rawLedger.rows.map((r, idx) => {
          const amounts = {};
          let total = 0;
          for (const did of decIds) {
            const v = Number(r.amounts?.[did] || 0);
            if (Number.isFinite(v) && Math.abs(v) > 1e-9) {
              const rounded = Number(v.toFixed(6));
              amounts[did] = rounded;
              total += rounded;
            }
          }
          const rawCode = String(r.code || '').trim().replace(/\.0$/, '').replace(/\s+/g, '');
          const code = /^\d{5,12}$/.test(rawCode) ? rawCode : '';
          const srcCode = String(r.srcCode || '').trim().replace(/\.0$/, '').replace(/^0+/, '') || '44';
          const unit = normalizeUnitCode(r.unit);
          return {
            id: String(r.id || `r_${idx + 1}`).slice(0, 60),
            row: Number(r.row || idx + 1),
            stt: String(r.stt || idx + 1).slice(0, 20),
            name: String(r.name || '').trim().slice(0, 400),
            code,
            investor: String(r.investor || 'Chưa xác định CĐT').trim().slice(0, 250),
            srcCode,
            unit,
            amounts,
            total: Number(total.toFixed(6)),
          };
        }).filter((r) => r.name || r.code || Math.abs(r.total) > 1e-9);

        const normalizedLedger = { decisions, rows, fiscalYear: year, kind: ledgerKind };
        const acLedger = await getAccessControl();
        const reportDate = String(body.reportDate || chunks.meta.meta.report_date || fmtDateVN(new Date())).slice(0, 32);
        chunks.meta.meta.report_date = reportDate;
        if (!chunks.meta.meta.last_uploads) chunks.meta.meta.last_uploads = {};
        const saveOnly = Boolean(body.saveOnly);

        if (saveOnly) {
          const totalSum = Number(rows.reduce((s, r) => s + (Number(r.total) || 0), 0).toFixed(4));
          if (ledgerKind === 'khv' && totalSum <= 0) {
            return sendJson(req, res, 400, { error: 'Hệ thống đã chặn lưu vì tổng KHV năm bằng 0.' });
          }
          const backupId = await createYearBackup(year, user.email, `Trước lưu nháp Sổ QĐ ${ledgerKind.toUpperCase()} (${body.note || 'Chưa đồng bộ báo cáo'})`);
          if (ledgerKind === 'khvkd') chunks.projects.khvkd_ledger = normalizedLedger;
          else chunks.projects.khv_ledger = normalizedLedger;
          await fsSet('fiscalDatasets', `${year}_projects`, {
            fiscalYear: year,
            chunkType: 'projects',
            updatedAt: new Date().toISOString(),
            updatedBy: user.email,
            payload: JSON.stringify(chunks.projects),
          });
          await logAudit({
            action: ledgerKind === 'khvkd' ? 'SAVE_DRAFT_KHVKD_LEDGER' : 'SAVE_DRAFT_KHV_LEDGER',
            actorEmail: user.email,
            actorRole: user.role,
            fiscalYear: year,
            target: `fiscalDatasets/${year}_projects`,
            summary: `Lưu Sổ QĐ ${ledgerKind.toUpperCase()} ${year} (${rows.length} dòng, tổng ${totalSum.toLocaleString('vi-VN')} Trđ — chưa đồng bộ báo cáo, backup: ${backupId || 'none'})`,
          });
          return sendJson(req, res, 200, {
            ok: true,
            saveOnly: true,
            kind: ledgerKind,
            fiscalYear: year,
            backupId,
            ledgerRowCount: rows.length,
            decisionCount: decisions.length,
            totalSum,
            summary: `Đã lưu Sổ QĐ ${ledgerKind === 'khvkd' ? 'KHV kéo dài' : 'KHV năm'} (${rows.length} dòng, tổng ${totalSum.toLocaleString('vi-VN')} Trđ). Bấm "🔄 Đồng bộ báo cáo" khi sẵn sàng cập nhật Tab 1 & Tab 2.`,
          });
        }

        const normNameKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
        const syncLedgerEditsEverywhere = (ledgerRows, targetChunks) => {
          const codeInv = new Map();
          const nameInv = new Map();
          const nameCode = new Map();
          for (const r of ledgerRows || []) {
            const nk = normNameKey(r.name);
            const hasRealInv = r.investor && !isFakeUnitInvestor(r.investor) && r.investor !== 'Chưa xác định CĐT';
            if (r.code && hasRealInv) codeInv.set(r.code, r.investor);
            if (nk && hasRealInv) nameInv.set(nk, r.investor);
            if (nk && r.code) nameCode.set(nk, r.code);
          }
          for (const p of targetChunks.projects?.projects || []) {
            const nk = normNameKey(p.name);
            if (!p.code && nk && nameCode.has(nk)) p.code = nameCode.get(nk);
            if (p.code && codeInv.has(p.code)) p.investor = codeInv.get(p.code);
            else if (nk && nameInv.has(nk)) p.investor = nameInv.get(nk);
          }
          for (const ldg of [targetChunks.projects?.khv_ledger, targetChunks.projects?.khvkd_ledger]) {
            for (const r of ldg?.rows || []) {
              const nk = normNameKey(r.name);
              if (!r.code && nk && nameCode.has(nk)) r.code = nameCode.get(nk);
              if (r.code && codeInv.has(r.code)) r.investor = codeInv.get(r.code);
              else if (nk && nameInv.has(nk)) r.investor = nameInv.get(nk);
            }
          }
          for (const g of targetChunks.advances?.groups || []) {
            if (g.maDA && codeInv.has(g.maDA)) g.investor = codeInv.get(g.maDA);
          }
          for (const s of targetChunks.advances?.advance_summary || []) {
            if (s.maDA && codeInv.has(s.maDA)) s.investor = codeInv.get(s.maDA);
          }
        };

        if (ledgerKind === 'khvkd') {
          const appliedKd = applyKhvKdLedgerToProjects(normalizedLedger, chunks.projects.projects || []);
          const vSync = syncDisbursementsFromVouchers(appliedKd.projects, chunks.vouchers, year, {
            mode: 'publish-dtkb',
            allowedSources: acLedger.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
          });
          const cons = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, chunks.projects.khv_ledger, normalizedLedger);
          const backupId = await createYearBackup(year, user.email, `Trước lưu Sổ QĐ KHV kéo dài (${body.note || 'Chỉnh sửa trực tiếp'})`);
          chunks.projects.khvkd_ledger = normalizedLedger;
          chunks.projects.projects = cons.projects;
          syncLedgerEditsEverywhere(rows, chunks);
          chunks.meta.investors_order = Array.from(new Set(chunks.projects.projects.map((p) => p.investor).filter((inv) => inv && !isFakeUnitInvestor(inv))));
          chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
          chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary || [], 'ALL');
          const snapKd = buildSnapshotEntry(reportDate, `Đồng bộ Sổ QĐ KHVKD (${rows.length} dòng)`, chunks);
          if (!Array.isArray(chunks.meta.snapshots)) chunks.meta.snapshots = [];
          const exIdxKd = chunks.meta.snapshots.findIndex((s) => s.date === reportDate);
          if (exIdxKd >= 0) chunks.meta.snapshots[exIdxKd] = snapKd;
          else chunks.meta.snapshots.push(snapKd);
          chunks.meta.meta.last_uploads.khvkd = {
            filename: chunks.meta.meta.last_uploads.khvkd?.filename || 'Sổ QĐ KHVKD trực tuyến',
            lastNote: body.note ? String(body.note).slice(0, 120) : '',
            uploadedAt: new Date().toISOString(),
            uploadedBy: user.email,
            ledgerRowCount: rows.length,
            decisionCount: decisions.length,
            totalKhvKd: appliedKd.totalKhv25,
            target: `fiscalDatasets/${year}_projects`,
          };
          await saveYearChunks(year, chunks, user.email);
          await logAudit({
            action: 'UPDATE_KHVKD_LEDGER', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
            target: `fiscalDatasets/${year}_projects`,
            summary: `Lưu & đồng bộ Sổ QĐ KHVKD ${year} (${rows.length} dòng, tổng ${appliedKd.totalKhv25.toLocaleString('vi-VN')} Trđ) (backup: ${backupId || 'none'})`,
          });
          return sendJson(req, res, 200, { ok: true, kind: 'khvkd', fiscalYear: year, backupId, totalKhvKd: appliedKd.totalKhv25, ledgerRowCount: rows.length, decisionCount: decisions.length, syncedVoucherCount: (vSync.syncedCount || 0) + (vSync.resetCount || 0), summary: `Đã đồng bộ Sổ QĐ KHV kéo dài (${rows.length} dòng, tổng ${appliedKd.totalKhv25.toLocaleString('vi-VN')} Trđ).` });
        }

        const keepExistingKhvKd = body.keepExistingKhvKd !== undefined ? Boolean(body.keepExistingKhvKd) : true;
        const rb = rebuildProjectsFromLedger(normalizedLedger, chunks.projects.projects || [], { keepExistingKhvKd });
        if (rb.totalKhv26 <= 0) {
          return sendJson(req, res, 400, { error: 'Hệ thống đã chặn lưu vì tổng KHV năm bằng 0.' });
        }

        const vSync = syncDisbursementsFromVouchers(rb.projects, chunks.vouchers, year, {
          mode: 'publish-dtkb',
          allowedSources: acLedger.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
        });
        const cons = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, normalizedLedger, chunks.projects.khvkd_ledger);
        const backupId = await createYearBackup(year, user.email, `Trước lưu & đồng bộ Sổ QĐ KHV (${body.note || 'Chỉnh sửa trực tiếp'})`);

        chunks.projects.khv_ledger = normalizedLedger;
        chunks.projects.projects = cons.projects;
        syncLedgerEditsEverywhere(rows, chunks);
        chunks.projects.khv_rows = rows.map((r) => ({
          id: r.id, row: r.row, sheet: 'KHV', name: r.name, code: r.code,
          investor: r.investor, src_grp: r.srcCode, unit: r.unit || '', sub_cat: '',
          is_land: classifySourceCode(r.srcCode) === 'dat',
          total: r.total,
          decs: decisions
            .filter((d) => Math.abs(Number(r.amounts[d.id] || 0)) > 1e-9)
            .map((d) => ({ qd: d.label, amt: Number(r.amounts[d.id]) })),
        }));
        const mergedInvOrder = Array.from(new Set(chunks.projects.projects.map((p) => p.investor).filter((inv) => inv && !isFakeUnitInvestor(inv))));
        chunks.meta.investors_order = mergedInvOrder;
        chunks.meta.meta.nv1_project_count = chunks.projects.projects.length;
        chunks.meta.meta.investor_count = mergedInvOrder.length;
        chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary || [], 'ALL');

        const totalKhvCur = Number(rb.totalKhv26.toFixed(2));
        const totalKhvKd = Number(rb.totalKhvKd.toFixed(2));
        const baseFilename = String(chunks.meta.meta.last_uploads.khv?.filename || 'Sổ QĐ KHV trực tuyến')
          .replace(/\s*\(Đồng bộ Sổ QĐ.*$/i, '')
          .trim() || 'Sổ QĐ KHV trực tuyến';
        chunks.meta.meta.last_uploads.khv = {
          filename: baseFilename,
          lastNote: body.note ? String(body.note).slice(0, 120) : '',
          uploadedAt: new Date().toISOString(),
          uploadedBy: user.email,
          projectCount: rb.nv1Count,
          pgdLinkedCount: rb.pgdLinkedCount,
          ledgerRowCount: rows.length,
          decisionCount: decisions.length,
          totalKhvCur,
          totalKhvKd,
          totalKhv: Number((totalKhvCur + totalKhvKd).toFixed(2)),
          syncedVoucherCount: vSync.syncedCount,
          warningCount: (vSync.warnings || []).length,
          totalTt26: vSync.totalTt26,
          totalTt25: vSync.totalTt25,
          bySourceTotals: rb.bySourceTotals,
          keepExistingKhvKd,
          target: `fiscalDatasets/${year}_projects`,
        };

        const warnNote = (vSync.warnings || []).length ? `; ${vSync.warnings.length} DA cần rà soát thủ công` : '';
        const summary = `Lưu & đồng bộ Sổ QĐ KHV ${year} (${rows.length} dòng, ${decisions.length} QĐ, KHV năm ${totalKhvCur.toLocaleString('vi-VN')} Trđ, kéo dài ${totalKhvKd.toLocaleString('vi-VN')} Trđ; đồng bộ chứng từ ${vSync.syncedCount} DA${warnNote})`;
        const snap = buildSnapshotEntry(reportDate, body.note || 'Đồng bộ Sổ QĐ KHV', chunks);
        if (!Array.isArray(chunks.meta.snapshots)) chunks.meta.snapshots = [];
        const exIdx = chunks.meta.snapshots.findIndex((s) => s.date === reportDate);
        if (exIdx >= 0) chunks.meta.snapshots[exIdx] = snap;
        else chunks.meta.snapshots.push(snap);

        await saveYearChunks(year, chunks, user.email);
        await logAudit({
          action: 'UPDATE_KHV_LEDGER', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_projects`,
          summary: `${summary} (backup: ${backupId || 'none'})`,
        });

        return sendJson(req, res, 200, {
          ok: true,
          fiscalYear: year,
          backupId,
          summary,
          totalKhv26: rb.totalKhv26,
          nv1Khv26: rb.nv1Khv26,
          totalKhvKd: rb.totalKhvKd,
          totalTt26: vSync.totalTt26,
          totalTt25: vSync.totalTt25,
          syncedVoucherCount: vSync.syncedCount,
          warnings: vSync.warnings || [],
          projectCount: rb.nv1Count,
          pgdLinkedCount: rb.pgdLinkedCount,
          ledgerRowCount: rows.length,
          decisionCount: decisions.length,
          bySourceTotals: rb.bySourceTotals,
        });
      }

      // ---- Advances Manual CĐT, Default RefDate, Review Queue Resolution & 1-Year Zero-Balance Purge ----
      if (m === 'PUT' && p === '/api/advances/ref-date') {
        if (!user.isAdmin) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được lưu mốc ngày chốt mặc định Dư tạm ứng.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 32)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const refDate = String(body.refDate || '').trim();
        const mDate = refDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!year || !mDate) {
          return sendJson(req, res, 400, { error: 'Ngày chốt không hợp lệ (định dạng YYYY-MM-DD).' });
        }
        const dtCheck = new Date(Number(mDate[1]), Number(mDate[2]) - 1, Number(mDate[3]));
        if (
          Number.isNaN(dtCheck.getTime()) ||
          dtCheck.getFullYear() !== Number(mDate[1]) ||
          dtCheck.getMonth() !== Number(mDate[2]) - 1 ||
          dtCheck.getDate() !== Number(mDate[3])
        ) {
          return sendJson(req, res, 400, { error: 'Ngày chốt không tồn tại trên lịch.' });
        }
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const prevRef = chunks.meta?.meta?.advance_ref_date || chunks.advances?.baseline?.refDate || `${year}-12-07`;
        const nowIso = new Date().toISOString();
        chunks.meta.meta.advance_ref_date = refDate;
        await fsSet('fiscalDatasets', `${year}_meta`, {
          fiscalYear: year, chunkType: 'meta', updatedAt: nowIso, updatedBy: user.email, payload: JSON.stringify(chunks.meta),
        });
        if (Array.isArray(chunks.advances?.groups) && chunks.advances.groups.length) {
          chunks.advances.advance_summary = deriveAdvanceSummaryFromGroups(chunks.advances.groups, refDate, year);
          await fsSet('fiscalDatasets', `${year}_advances`, {
            fiscalYear: year, chunkType: 'advances', updatedAt: nowIso, updatedBy: user.email, payload: JSON.stringify(chunks.advances),
          });
        }
        await logAudit({
          action: 'UPDATE_ADVANCE_REF_DATE', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_meta`,
          summary: `Cập nhật mốc ngày chốt mặc định Dư tạm ứng 3-6-9: ${prevRef} → ${refDate}`,
        });
        return sendJson(req, res, 200, {
          ok: true,
          fiscalYear: year,
          refDate,
          baselineRefDate: chunks.advances?.baseline?.refDate || null,
        });
      }

      if (m === 'PUT' && p === '/api/advances/investor') {
        if (!canUserUpload(user, 'advances')) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp (quyền Dư tạm ứng) mới được nhập Chủ đầu tư thủ công.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const maDA = cleanText(body.maDA);
        const investor = String(body.investor || '').trim().slice(0, 250);
        if (!year || !maDA) return sendJson(req, res, 400, { error: 'Thiếu niên độ hoặc mã dự án.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        chunks.advances.investorOverrides = chunks.advances.investorOverrides || {};
        if (investor) chunks.advances.investorOverrides[maDA] = investor;
        else delete chunks.advances.investorOverrides[maDA];
        const fallbackInv = (chunks.projects?.projects || []).find((x) => x.code === maDA && x.investor)?.investor || 'Chưa xác định CĐT';
        const finalInv = investor || fallbackInv;
        for (const g of chunks.advances.groups || []) {
          if (String(g.maDA) === maDA) g.investor = finalInv;
        }
        if (Array.isArray(chunks.advances.groups) && chunks.advances.groups.length) {
          chunks.advances.advance_summary = deriveAdvanceSummaryFromGroups(
            chunks.advances.groups, chunks.meta.meta.advance_ref_date || chunks.advances.baseline?.refDate || `${year}-12-07`, year
          );
        } else {
          for (const a of chunks.advances.advance_summary || []) {
            if (String(a.maDA) === maDA) a.investor = finalInv;
          }
        }
        await fsSet('fiscalDatasets', `${year}_advances`, {
          fiscalYear: year, chunkType: 'advances', updatedAt: new Date().toISOString(), updatedBy: user.email, payload: JSON.stringify(chunks.advances),
        });
        await logAudit({
          action: 'UPDATE_ADVANCE_INVESTOR', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: maDA,
          summary: investor ? `Cập nhật CĐT thủ công: ${investor}` : 'Xóa ghi đè CĐT thủ công',
        });
        return sendJson(req, res, 200, { ok: true, maDA, investor: finalInv, investorOverrides: chunks.advances.investorOverrides });
      }

      if (m === 'POST' && p === '/api/advances/resolve') {
        if (!canUserUpload(user, 'advances')) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp (quyền Dư tạm ứng) mới được xử lý chứng từ tạm ứng chờ duyệt.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 256)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const pending = chunks.advances.pendingReview || { missingHmTm: [], unmatchedYear: [], dcPending: [] };
        const dismissSet = new Set(Array.isArray(body.dismissIds) ? body.dismissIds : []);
        const candidates = [
          ...(pending.missingHmTm || []),
          ...(pending.unmatchedYear || []),
          ...(pending.dcPending || []),
        ].filter((v) => !dismissSet.has(v.id));

        const backupId = await createYearBackup(year, user.email, 'Trước xử lý danh sách rà soát Dư tạm ứng 3-6-9');
        const aux = await loadAuxAdvances(year);
        const codeToInv = {};
        for (const pj of chunks.projects?.projects || []) if (pj.code && pj.investor) codeToInv[pj.code] = pj.investor;

        // If user reassigned an unmatched voucher to an existing open group (e.g. a baseline balance missing HM-TM),
        // fill the group's HM-TM if blank and pass manualHmMap so applyDtkbToAdvances deducts it cleanly.
        const reassignMap = body.reassignTargetMap || {};
        const manualHmMap = { ...(body.manualHmMap || {}) };
        const crossYearChoices = { ...(body.crossYearChoices || {}) };
        for (const [vid, targetInfo] of Object.entries(reassignMap)) {
          if (!targetInfo || typeof targetInfo !== 'object') continue;
          const grpKey = String(targetInfo.groupKey || '');
          const assignHm = cleanText(targetInfo.assignHmTm);
          const grp = (chunks.advances.groups || []).find((g) => g.key === grpKey);
          if (grp) {
            if (assignHm && (!grp.hmTm || grp.hmTm === grp.maDA)) {
              grp.hmTm = assignHm;
              grp.key = `${grp.unit || 'nv1'}|${assignHm.toLowerCase()}|${grp.maNDKT}`;
            }
            if (grp.hmTm) manualHmMap[vid] = grp.hmTm;
            if (targetInfo.targetYear) crossYearChoices[vid] = String(targetInfo.targetYear);
            const cand = candidates.find((c) => c.id === vid);
            if (cand && grp.maNDKT) cand.maNDKT = grp.maNDKT;
          }
        }

        const applied = applyDtkbToAdvances(chunks.advances, candidates, {
          fiscalYear: year,
          cutoffDate: chunks.advances.baseline?.maxVoucherDate || '2026-12-04',
          codeToInvestor: codeToInv,
          manualHmMap,
          dcDecisions: body.dcDecisions || {},
          crossYearChoices,
          auxDedupKeys: aux.dedupKeys || [],
          trackedUnits: ['nv1'],
        });
        const activeAdvRef = chunks.meta?.meta?.advance_ref_date || applied.nextState.baseline?.refDate || `${year}-12-07`;
        chunks.advances = {
          ...applied.nextState,
          advance_summary: Array.isArray(applied.nextState.groups) && applied.nextState.groups.length
            ? deriveAdvanceSummaryFromGroups(applied.nextState.groups, activeAdvRef, year)
            : applied.nextState.advanceSummary,
        };
        delete chunks.advances.advanceSummary;
        chunks.meta.meta.advance_group_count = chunks.advances.advance_summary.length;
        // Record dismissed IDs in dedupKeys so cumulative DTKB won't resurrect them unintentionally
        const nextKeys = Array.from(new Set([...(applied.nextDedupKeys || []), ...dismissSet]));
        await saveAuxAdvances(year, { ...aux, dedupKeys: nextKeys }, user.email);
        await saveYearChunks(year, chunks, user.email);
        await logAudit({
          action: 'RESOLVE_ADVANCE_PENDING', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_advances`,
          summary: `Xử lý chờ rà soát 3-6-9: +${applied.preview.appliedTu.length} TU, −${applied.preview.appliedHu.length} HU, −${applied.preview.appliedNt.length} NT, ${applied.preview.appliedDc.length} ĐC, bỏ qua ${dismissSet.size} (backup: ${backupId || 'none'})`,
        });
        return sendJson(req, res, 200, { ok: true, backupId, pendingReview: chunks.advances.pendingReview, preview: applied.preview });
      }

      if (m === 'PUT' && p === '/api/advances/hmtm') {
        if (!canUserUpload(user, 'advances')) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp (quyền Dư tạm ứng) mới được gán mã HM-TM.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const groupKey = String(body.groupKey || '').trim();
        const hmTm = cleanText(body.hmTm).slice(0, 120);
        if (!year || !groupKey || !hmTm) return sendJson(req, res, 400, { error: 'Thiếu niên độ, khóa nhóm hoặc mã HM-TM mới.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const grp = (chunks.advances.groups || []).find((g) => g.key === groupKey);
        if (!grp) return sendJson(req, res, 404, { error: 'Không tìm thấy khoản dư tạm ứng cần gán HM-TM.' });
        const prevHm = grp.hmTm || '(trống)';
        grp.hmTm = hmTm;
        grp.key = `${grp.unit || 'nv1'}|${hmTm.toLowerCase()}|${grp.maNDKT || ''}`;
        chunks.advances.advance_summary = deriveAdvanceSummaryFromGroups(
          chunks.advances.groups, chunks.meta.meta.advance_ref_date || chunks.advances.baseline?.refDate || `${year}-12-07`, year
        );
        await fsSet('fiscalDatasets', `${year}_advances`, {
          fiscalYear: year, chunkType: 'advances', updatedAt: new Date().toISOString(), updatedBy: user.email, payload: JSON.stringify(chunks.advances),
        });
        await logAudit({
          action: 'ASSIGN_ADVANCE_HMTM', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `${grp.maDA}:${hmTm}`, summary: `Gán HM-TM cho số dư tạm ứng DA ${grp.maDA}: ${prevHm} → ${hmTm}`,
        });
        return sendJson(req, res, 200, { ok: true, groupKey: grp.key, hmTm });
      }

      if (m === 'POST' && p === '/api/cross-year/resolve') {
        if (!canUserUpload(user, 'dtkb') && !user.isAdmin) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp (quyền ĐTKB) mới được chốt chứng từ khác năm KHV.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 512 * 1024)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const rawDecisions = body.decisions && typeof body.decisions === 'object' ? body.decisions : {};
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });

        const prevDecs = chunks.vouchers.cross_year_decisions || {};
        const nextDecs = { ...prevDecs };
        const deleteKeys = new Set();
        let changed = 0;
        for (const [k, val] of Object.entries(rawDecisions)) {
          if (!val || typeof val !== 'object') continue;
          const act = ['pending', 'tt26', 'tt25', 'skip', 'delete'].includes(val.action) ? val.action : 'pending';
          const note = String(val.note || '').trim().slice(0, 300);
          if (act === 'delete') {
            deleteKeys.add(k);
            nextDecs[k] = { action: 'delete', note, updatedBy: user.email, updatedAt: new Date().toISOString() };
          } else if (act === 'pending' && !note) {
            delete nextDecs[k];
          } else {
            nextDecs[k] = { action: act, note, updatedBy: user.email, updatedAt: new Date().toISOString() };
          }
          changed++;
        }

        const saveOnly = Boolean(body.saveOnly);
        const backupId = await createYearBackup(year, user.email, `Trước ${saveOnly ? 'lưu nháp' : 'chốt & đồng bộ'} ${changed} chứng từ DC/C205a${deleteKeys.size ? ` (xóa hẳn ${deleteKeys.size})` : ''}`);

        let deletedCount = 0;
        if (!saveOnly && deleteKeys.size > 0) {
          const prevDcLen = (chunks.vouchers.dc_rows || []).length;
          const prevC205Len = (chunks.vouchers.c205a_rows || []).length;
          const prevCyLen = (chunks.vouchers.cross_year_vouchers || []).length;
          chunks.vouchers.dc_rows = (chunks.vouchers.dc_rows || []).filter((v) => !deleteKeys.has(crossYearVoucherKey({ ...v, kind: 'DC' })));
          chunks.vouchers.c205a_rows = (chunks.vouchers.c205a_rows || []).filter((v) => !deleteKeys.has(crossYearVoucherKey({ ...v, kind: 'C205a' })));
          chunks.vouchers.cross_year_vouchers = (chunks.vouchers.cross_year_vouchers || []).filter((v) => !deleteKeys.has(crossYearVoucherKey(v)));
          deletedCount = (prevDcLen - chunks.vouchers.dc_rows.length) + (prevC205Len - chunks.vouchers.c205a_rows.length);
          if (!deletedCount) deletedCount = prevCyLen - chunks.vouchers.cross_year_vouchers.length;
          for (const dk of deleteKeys) delete nextDecs[dk];
        }

        chunks.vouchers.cross_year_decisions = nextDecs;
        let syncedCount = 0;
        let prunedCount = 0;
        if (saveOnly) {
          await fsSet('fiscalDatasets', `${year}_vouchers`, {
            fiscalYear: year, chunkType: 'vouchers', updatedAt: new Date().toISOString(), updatedBy: user.email, payload: JSON.stringify(chunks.vouchers),
          });
        } else {
          const acCy = await getAccessControl();
          const vSync = syncDisbursementsFromVouchers(chunks.projects.projects || [], chunks.vouchers, year, {
            mode: 'publish-dtkb',
            allowedSources: acCy.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
          });
          const consCy = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, chunks.projects.khv_ledger, chunks.projects.khvkd_ledger);
          chunks.projects.projects = consCy.projects;
          chunks.meta.investors_order = Array.from(new Set([
            ...consCy.projects.map((pr) => pr.investor),
            ...(chunks.meta.meta.investor_catalog || []),
          ].filter((inv) => inv && !isFakeUnitInvestor(inv))));
          chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
          chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary || [], 'ALL');
          const todayIso = new Date().toISOString().slice(0, 10);
          const snapCy = buildSnapshotEntry(todayIso, `Đồng bộ DC/C205a (${deletedCount} xóa hẳn)`, chunks);
          if (!Array.isArray(chunks.meta.snapshots)) chunks.meta.snapshots = [];
          const exIdxCy = chunks.meta.snapshots.findIndex((s) => s.date === todayIso);
          if (exIdxCy >= 0) chunks.meta.snapshots[exIdxCy] = snapCy;
          else chunks.meta.snapshots.push(snapCy);
          syncedCount = (vSync.syncedCount || 0) + (vSync.resetCount || 0);
          prunedCount = consCy.prunedCount || 0;
          await saveYearChunks(year, chunks, user.email);
        }
        const cnt26 = Object.values(nextDecs).filter((d) => d.action === 'tt26').length;
        const cnt25 = Object.values(nextDecs).filter((d) => d.action === 'tt25').length;
        const cntSkip = Object.values(nextDecs).filter((d) => d.action === 'skip').length;
        await logAudit({
          action: saveOnly ? 'SAVE_DRAFT_DC_C205A_VOUCHERS' : 'RESOLVE_DC_C205A_VOUCHERS',
          actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_vouchers`,
          summary: `${saveOnly ? 'Lưu nháp' : 'Chốt & đồng bộ'} chứng từ DC/C205a: ${cnt26} vào năm nay, ${cnt25} vào KHV kéo dài, ${cntSkip} bỏ qua, ${deletedCount} đã xóa hẳn${saveOnly ? '' : ` (cập nhật ${syncedCount} DA${prunedCount ? `, gỡ ${prunedCount} DA rỗng` : ''})`}, backup: ${backupId || 'none'}`,
        });
        return sendJson(req, res, 200, { ok: true, saveOnly, backupId, decisions: nextDecs, appliedCount: changed, deletedCount, syncedCount, prunedCount });
      }

      if (m === 'PUT' && p === '/api/projects/manual-disb') {
        if (!user.isAdmin && !canUserUpload(user, 'dtkb') && !canUserUpload(user, 'khv')) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp mới được lưu số giải ngân thủ công toàn hệ thống.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 512 * 1024)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const updates = Array.isArray(body.updates) ? body.updates : [];
        if (!updates.length) return sendJson(req, res, 400, { error: 'Chưa có thay đổi nào để lưu.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });

        const backupId = await createYearBackup(year, user.email, `Trước cập nhật ${updates.length} dự án nhập giải ngân thủ công`);
        let updatedCount = 0;
        const projList = chunks.projects.projects || [];
        for (const u of updates) {
          const uUnit = String(u.unit || 'nv1').trim();
          const uCode = String(u.code || '').trim();
          const uName = String(u.name || '').trim();
          const target = projList.find((pj) => {
            if ((pj.unit || 'nv1') !== uUnit) return false;
            if (uCode && pj.code) return String(pj.code).trim() === uCode;
            return !uCode && !pj.code && String(pj.name || '').trim() === uName;
          });
          if (!target) continue;
          const nextTt25 = Number.isFinite(Number(u.tt25)) ? Number(Number(u.tt25).toFixed(6)) : (Number(target.tt25) || 0);
          const nextTt26 = Number.isFinite(Number(u.tt26)) ? Number(Number(u.tt26).toFixed(6)) : (Number(target.tt26) || 0);
          const prevTt26 = Number(target.tt26) || 0;
          const delta26 = Number((nextTt26 - prevTt26).toFixed(6));
          target.tt25 = nextTt25;
          target.tt26 = nextTt26;
          target.tt26_khac = Number(((Number(target.tt26_khac) || 0) + delta26).toFixed(6));
          target.manualDisb = Boolean(u.manualDisb);
          const noteTxt = String(u.manualDisbNote || '').trim().slice(0, 300);
          target.manualDisbNote = noteTxt;
          if (noteTxt) target.note = noteTxt;
          updatedCount++;
        }

        chunks.meta.source_breakdown = recomputeSourceBreakdown(projList, chunks.vouchers.c301_summary || [], 'ALL');
        const todayIsoMan = new Date().toISOString().slice(0, 10);
        const snapMan = buildSnapshotEntry(todayIsoMan, `Cập nhật thủ công ${updatedCount} DA`, chunks);
        if (!Array.isArray(chunks.meta.snapshots)) chunks.meta.snapshots = [];
        const exIdxMan = chunks.meta.snapshots.findIndex((s) => s.date === todayIsoMan);
        if (exIdxMan >= 0) chunks.meta.snapshots[exIdxMan] = snapMan;
        else chunks.meta.snapshots.push(snapMan);
        await saveYearChunks(year, chunks, user.email);
        await logAudit({
          action: 'UPDATE_MANUAL_DISBURSEMENT',
          actorEmail: user.email,
          actorRole: user.role,
          fiscalYear: year,
          target: `fiscalDatasets/${year}_projects`,
          summary: `Cập nhật số giải ngân thủ công cho ${updatedCount} dự án (backup: ${backupId || 'none'})`,
        });
        return sendJson(req, res, 200, {
          ok: true,
          fiscalYear: year,
          backupId,
          updatedCount,
          summary: `Đã lưu & đồng bộ số giải ngân thủ công cho ${updatedCount} dự án!`,
        });
      }

      const syncRepMatch = p.match(/^\/api\/sync-reports\/(\d{4})$/);
      if (m === 'POST' && syncRepMatch) {
        if (!user.isAdmin && !user.isAggregator) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp mới được đồng bộ báo cáo.' });
        }
        const year = Number(syncRepMatch[1]);
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const backupId = await createYearBackup(year, user.email, 'Trước đồng bộ lại báo cáo toàn hệ thống');
        const acSync = await getAccessControl();
        let baseProjects = chunks.projects.projects || [];
        if (chunks.projects.khv_ledger && Array.isArray(chunks.projects.khv_ledger.rows) && chunks.projects.khv_ledger.rows.length > 0) {
          const rbSync = rebuildProjectsFromLedger(chunks.projects.khv_ledger, baseProjects, { keepExistingKhvKd: true });
          if (rbSync.totalKhv26 > 0) baseProjects = rbSync.projects;
        }
        if (chunks.projects.khvkd_ledger && Array.isArray(chunks.projects.khvkd_ledger.rows) && chunks.projects.khvkd_ledger.rows.length > 0) {
          const kdSync = applyKhvKdLedgerToProjects(chunks.projects.khvkd_ledger, baseProjects);
          baseProjects = kdSync.projects;
        }
        const vSync = syncDisbursementsFromVouchers(baseProjects, chunks.vouchers, year, {
          mode: 'publish-dtkb',
          allowedSources: acSync.allowedReportSources || [...DEFAULT_REPORT_SOURCES],
        });
        const cons = consolidateProjectsByDisbursementUnit(vSync.projects, chunks.vouchers, chunks.projects.khv_ledger, chunks.projects.khvkd_ledger);
        chunks.projects.projects = cons.projects;
        // Propagate investor names from khv_ledger & khvkd_ledger to projects and advances
        const codeInvSync = new Map();
        for (const ldg of [chunks.projects.khvkd_ledger, chunks.projects.khv_ledger]) {
          for (const r of ldg?.rows || []) {
            if (r.code && r.investor && !isFakeUnitInvestor(r.investor) && r.investor !== 'Chưa xác định CĐT') {
              codeInvSync.set(r.code, r.investor);
            }
          }
        }
        if (codeInvSync.size) {
          for (const pr of chunks.projects.projects) {
            if (pr.code && codeInvSync.has(pr.code)) pr.investor = codeInvSync.get(pr.code);
          }
          for (const g of chunks.advances?.groups || []) {
            if (g.maDA && codeInvSync.has(g.maDA)) g.investor = codeInvSync.get(g.maDA);
          }
          for (const s of chunks.advances?.advance_summary || []) {
            if (s.maDA && codeInvSync.has(s.maDA)) s.investor = codeInvSync.get(s.maDA);
          }
        }
        chunks.meta.investors_order = Array.from(new Set([
          ...chunks.projects.projects.map((pr) => pr.investor),
          ...(chunks.meta.meta.investor_catalog || []),
        ].filter((inv) => inv && !isFakeUnitInvestor(inv))));
        chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
        chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary || [], 'ALL');
        const todayIsoSync = new Date().toISOString().slice(0, 10);
        const snapSync = buildSnapshotEntry(todayIsoSync, 'Đồng bộ lại báo cáo toàn hệ thống', chunks);
        if (!Array.isArray(chunks.meta.snapshots)) chunks.meta.snapshots = [];
        const exIdxSync = chunks.meta.snapshots.findIndex((s) => s.date === todayIsoSync);
        if (exIdxSync >= 0) chunks.meta.snapshots[exIdxSync] = snapSync;
        else chunks.meta.snapshots.push(snapSync);
        const totalUpdated = (vSync.syncedCount || 0) + (vSync.resetCount || 0);
        await saveYearChunks(year, chunks, user.email);
        await logAudit({
          action: 'SYNC_REPORTS', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_projects`,
          summary: `Đồng bộ lại báo cáo niên độ ${year}: ${cons.projects.length} DA, khớp chứng từ ${totalUpdated} DA, gộp ${cons.mergedCount} DA trùng, gỡ ${cons.prunedCount || 0} DA rỗng (backup: ${backupId || 'none'})`,
        });
        return sendJson(req, res, 200, {
          ok: true,
          fiscalYear: year,
          backupId,
          projectCount: cons.projects.length,
          syncedCount: totalUpdated,
          mergedCount: cons.mergedCount,
          prunedCount: cons.prunedCount || 0,
          summary: `Đã đồng bộ lại báo cáo ${year}: ${cons.projects.length} dự án (cập nhật ${totalUpdated} DA${cons.prunedCount ? `, gỡ ${cons.prunedCount} DA rỗng` : ''}).`,
        });
      }

      if (m === 'PUT' && p === '/api/reconcile/suggest-note') {
        if (user.isLeader) return sendJson(req, res, 403, { error: 'Tài khoản Lãnh đạo chỉ có quyền xem.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const key = String(body.key || '').trim().slice(0, 120);
        const note = String(body.note || '').trim().slice(0, 400);
        if (!year || !key) return sendJson(req, res, 400, { error: 'Thiếu niên độ hoặc khóa gợi ý.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        chunks.compare.suggestNotes = chunks.compare.suggestNotes || {};
        if (note) chunks.compare.suggestNotes[key] = { text: note, updatedBy: user.email, updatedAt: new Date().toISOString() };
        else delete chunks.compare.suggestNotes[key];
        await fsSet('fiscalDatasets', `${year}_compare`, {
          fiscalYear: year, chunkType: 'compare', updatedAt: new Date().toISOString(), updatedBy: user.email, payload: JSON.stringify(chunks.compare),
        });
        return sendJson(req, res, 200, { ok: true, suggestNotes: chunks.compare.suggestNotes });
      }

      if (m === 'PUT' && p === '/api/admin/investors') {
        if (!canUserUpload(user, 'khv') && !user.isAdmin) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp (quyền KHV) mới được cập nhật Danh mục Chủ đầu tư.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 256 * 1024)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const rawCat = Array.isArray(body.catalog) ? body.catalog : (Array.isArray(body.investorCatalog) ? body.investorCatalog : null);
        const catalog = rawCat
          ? Array.from(new Set(rawCat.map((x) => cleanText(x).slice(0, 250)).filter((x) => x && !isFakeUnitInvestor(x))))
          : (chunks.meta.meta.investor_catalog || []);
        const rawShort = body.shortNames || body.investorShortNames || {};
        const shortNames = {};
        for (const [k, v] of Object.entries(rawShort)) {
          const ck = cleanText(k).slice(0, 250);
          const cv = cleanText(v).slice(0, 120);
          if (ck && cv) shortNames[ck] = cv;
        }
        chunks.meta.meta.investor_catalog = catalog;
        chunks.meta.meta.investor_short_names = shortNames;
        chunks.meta.investors_order = Array.from(new Set([...(chunks.meta.investors_order || []), ...catalog].filter((x) => x && !isFakeUnitInvestor(x))));
        await fsSet('fiscalDatasets', `${year}_meta`, {
          fiscalYear: year, chunkType: 'meta', updatedAt: new Date().toISOString(), updatedBy: user.email, payload: JSON.stringify(chunks.meta),
        });
        await logAudit({
          action: 'UPDATE_INVESTOR_CATALOG', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: `fiscalDatasets/${year}_meta`, summary: `Cập nhật danh mục CĐT (${catalog.length} mới, ${Object.keys(shortNames).length} tên rút gọn)`,
        });
        return sendJson(req, res, 200, { ok: true, investorCatalog: catalog, investorShortNames: shortNames, investorsOrder: chunks.meta.investors_order });
      }

      if (m === 'POST' && p === '/api/admin/investors/merge') {
        if (!canUserUpload(user, 'khv') && !user.isAdmin) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên hoặc Tổng hợp (quyền KHV) mới được gộp tên Chủ đầu tư.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 256 * 1024)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const sourceNames = Array.isArray(body.sourceNames) ? body.sourceNames.map((x) => cleanText(x)).filter(Boolean) : [];
        const targetName = cleanText(body.targetName).slice(0, 250);
        const shortName = cleanText(body.shortName).slice(0, 120);
        if (!year || !sourceNames.length || !targetName) {
          return sendJson(req, res, 400, { error: 'Thiếu danh sách tên CĐT cần gộp hoặc tên CĐT đích.' });
        }
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const srcSet = new Set(sourceNames);
        const backupId = await createYearBackup(year, user.email, `Trước gộp ${sourceNames.length} tên CĐT → "${targetName}"`);
        let renamedProj = 0, renamedLedger = 0, renamedKd = 0;
        const replaceInv = (val) => (srcSet.has(cleanText(val)) ? targetName : val);

        chunks.projects.projects = (chunks.projects.projects || []).map((pr) => {
          const ni = replaceInv(pr.investor);
          if (ni !== pr.investor) renamedProj++;
          return ni !== pr.investor ? { ...pr, investor: ni } : pr;
        });
        if (Array.isArray(chunks.projects.khv_ledger?.rows)) {
          chunks.projects.khv_ledger.rows = chunks.projects.khv_ledger.rows.map((r) => {
            const ni = replaceInv(r.investor);
            if (ni !== r.investor) renamedLedger++;
            return ni !== r.investor ? { ...r, investor: ni } : r;
          });
        }
        if (Array.isArray(chunks.projects.khvkd_ledger?.rows)) {
          chunks.projects.khvkd_ledger.rows = chunks.projects.khvkd_ledger.rows.map((r) => {
            const ni = replaceInv(r.investor);
            if (ni !== r.investor) renamedKd++;
            return ni !== r.investor ? { ...r, investor: ni } : r;
          });
        }
        if (Array.isArray(chunks.projects.khv_rows)) {
          chunks.projects.khv_rows = chunks.projects.khv_rows.map((r) => ({ ...r, investor: replaceInv(r.investor) }));
        }
        if (Array.isArray(chunks.advances?.groups)) {
          chunks.advances.groups = chunks.advances.groups.map((g) => ({ ...g, investor: replaceInv(g.investor) }));
        }
        if (shortName) {
          chunks.meta.meta.investor_short_names = chunks.meta.meta.investor_short_names || {};
          chunks.meta.meta.investor_short_names[targetName] = shortName;
        }
        chunks.meta.meta.investor_catalog = Array.from(new Set(
          (chunks.meta.meta.investor_catalog || []).map(replaceInv).concat(targetName).filter((x) => x && !isFakeUnitInvestor(x))
        ));
        chunks.meta.investors_order = Array.from(new Set(
          chunks.projects.projects.map((pr) => pr.investor).filter((x) => x && !isFakeUnitInvestor(x))
        ));
        chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
        await saveYearChunks(year, chunks, user.email);
        await logAudit({
          action: 'MERGE_INVESTORS', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: targetName,
          summary: `Gộp ${sourceNames.length} tên CĐT → "${targetName}" (${renamedProj} DA, ${renamedLedger} dòng KHV, ${renamedKd} dòng KHVKD; backup: ${backupId || 'none'})`,
        });
        return sendJson(req, res, 200, { ok: true, backupId, renamedProj, renamedLedger, renamedKd, targetName });
      }

      if (m === 'POST' && p === '/api/advances/purge') {
        if (!user.isAdmin) {
          return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được xác nhận xóa dự án đã hết số dư ≥ 1 năm.' });
        }
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear || 2026);
        const requested = new Set((Array.isArray(body.maDAs) ? body.maDAs : []).map((x) => cleanText(x)).filter(Boolean));
        if (!requested.size) return sendJson(req, res, 400, { error: 'Chưa chọn mã dự án cần dọn dẹp.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const todayIso = fmtDateISO(new Date());
        const eligibleSet = new Set(
          computePurgeEligibility(chunks.advances.groups || [], todayIso)
            .filter((x) => x.eligible && requested.has(x.maDA))
            .map((x) => x.maDA)
        );
        if (!eligibleSet.size) {
          return sendJson(req, res, 400, { error: 'Không có mã dự án nào đủ điều kiện xóa (cả dự án = 0 suốt ≥ 365 ngày).' });
        }
        const backupId = await createYearBackup(year, user.email, `Trước dọn dẹp ${eligibleSet.size} dự án tạm ứng = 0 ≥ 1 năm`);
        const beforeCount = (chunks.advances.groups || []).length;
        chunks.advances.groups = (chunks.advances.groups || []).filter((g) => !eligibleSet.has(String(g.maDA || '')));
        chunks.advances.auditEvents = [
          { ts: new Date().toISOString(), kind: 'PURGE', soCT: `Dọn ${eligibleSet.size} DA`, hmTm: Array.from(eligibleSet).join(', '), maNDKT: '', amtVnd: 0, ngayCT: todayIso },
          ...(chunks.advances.auditEvents || []),
        ].slice(0, 200);
        chunks.advances.advance_summary = deriveAdvanceSummaryFromGroups(
          chunks.advances.groups, chunks.meta.meta.advance_ref_date || chunks.advances.baseline?.refDate || `${year}-12-07`, year
        );
        await saveYearChunks(year, chunks, user.email);
        await logAudit({
          action: 'PURGE_ZERO_ADVANCES', actorEmail: user.email, actorRole: user.role, fiscalYear: year,
          target: Array.from(eligibleSet).join(','),
          summary: `Xóa ${beforeCount - chunks.advances.groups.length} dòng thuộc ${eligibleSet.size} dự án = 0 ≥ 1 năm (backup: ${backupId || 'none'})`,
        });
        return sendJson(req, res, 200, { ok: true, backupId, purgedProjects: Array.from(eligibleSet), removedGroups: beforeCount - chunks.advances.groups.length });
      }

      return sendJson(req, res, 404, { error: 'Endpoint không tồn tại.' });
    } catch (err) {
      const status = err?.status || 500;
      if (status >= 500) console.error('Server error:', err);
      return sendJson(req, res, status, { error: err?.message || 'Lỗi máy chủ nội bộ.' });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(process.env.PORT || 8080);
  createAppServer().listen(PORT, '0.0.0.0', () => {
    console.log(`BCVDT v2 server listening at http://localhost:${PORT}`);
  });
}
