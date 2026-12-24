import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  UNIT_LABELS,
  classifySourceCode,
  computeAdvanceAgingFromLots,
  processGDNFiles,
  processDTKBFiles,
  processTraCuuAndEnrich,
  processTabmisFiles,
  processTHBCFile,
  processAdvancesWorkbook,
  processKHVFile,
  fmtDateVN,
} from './lib/processors.js';
import { buildEncryptedOfflineHtml } from './lib/offline-builder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firebaseConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8'));
const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId;
const DEFAULT_ADMIN_EMAIL = 'dzungnguyen1703@gmail.com';
const CHUNK_TYPES = ['meta', 'projects', 'vouchers', 'advances', 'compare'];
const ALL_UNIT_IDS = ['nv1', 'gd1', 'gd2', 'gd4', 'gd5', 'gd6', 'gd7'];
const MAX_BACKUPS_PER_YEAR = 5;
const STAGE_TTL_MS = 30 * 60 * 1000;
const MAX_STAGED_ITEMS = 15;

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

function normalizeUsersList(raw) {
  const map = new Map();
  if (raw && Array.isArray(raw.users)) {
    for (const u of raw.users) {
      const email = normEmail(u.email);
      if (!email.includes('@')) continue;
      const role = ['admin', 'leader', 'specialist'].includes(u.role) ? u.role : 'specialist';
      const units = Array.isArray(u.units) && u.units.length
        ? Array.from(new Set(u.units.map((x) => String(x).trim()).filter((x) => x === 'ALL' || ALL_UNIT_IDS.includes(x))))
        : (role === 'specialist' ? ['nv1'] : ['ALL']);
      map.set(email, {
        email,
        name: String(u.name || email.split('@')[0]).slice(0, 120),
        role,
        units: role === 'admin' || role === 'leader' ? ['ALL'] : (units.length ? units : ['nv1']),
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
    active: true,
  });
  return Array.from(map.values());
}

async function getAccessControl() {
  const now = Date.now();
  if (accessCache.data && now < accessCache.expiresAt) return accessCache.data;
  const raw = await fsGet('accessControl', 'settings');
  const users = normalizeUsersList(raw);
  const data = { users, updatedAt: raw?.updatedAt || new Date().toISOString() };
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
  const user = {
    uid: decoded.sub,
    email,
    name: decoded.name || entry.name || email,
    role: entry.role,
    units: entry.units,
    isAdmin: entry.role === 'admin',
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
  const sb = { xdcb: 0, ht: 0, dat: 0, xoso: 0, duphong: 0, oda: 0, vaylai: 0, other: 0, ctmtqg: 0 };
  const pList = scopeUnit === 'ALL' ? projects : projects.filter((p) => (p.unit || 'nv1') === scopeUnit);
  const cList = scopeUnit === 'ALL' ? c301 : c301.filter((v) => (v.u || 'nv1') === scopeUnit);
  for (const p of pList) {
    for (const k of ['xdcb', 'ht', 'dat', 'xoso', 'duphong', 'oda', 'vaylai', 'other']) {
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

export function scopeDatasetForUser(merged, user) {
  if (!user || user.isAdmin || user.isLeader || (user.units || []).includes('ALL')) {
    return merged;
  }
  const allowed = new Set(user.units || []);
  const allowNv1 = allowed.has('nv1');
  const projects = (merged.projects || []).filter((p) => allowed.has(p.unit || 'nv1'));
  const allowedCodes = new Set(projects.map((p) => p.code).filter(Boolean));
  const c301 = (merged.c301_summary || []).filter((v) => allowed.has(v.u || 'nv1'));
  const c205a = (merged.c205a_rows || []).filter((v) => allowed.has(v.u || 'nv1'));
  const f53 = (merged.f53_summary || []).filter((v) => allowed.has(v.u || 'nv1'));
  const advances = (merged.advance_summary || []).filter((a) => allowed.has(a.unit || 'nv1'));
  const khvRows = allowNv1 ? (merged.khv_rows || []) : [];

  const filterMapByCode = (obj) => {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (allowedCodes.has(k)) out[k] = v;
    }
    return out;
  };

  const baseUnits = merged.meta?.units || [
    { id: 'nv1', label: 'KV VII - NV1 (Khớp KHV chuẩn)' },
    { id: 'ALL', label: 'Toàn Khu vực VII (NV1 + 6 PGD)' },
    ...ALL_UNIT_IDS.filter((u) => u !== 'nv1').map((u) => ({ id: u, label: UNIT_LABELS[u] || u.toUpperCase() })),
  ];
  const visibleUnits = baseUnits.filter((u) => (u.id === 'ALL' ? allowed.size > 1 : allowed.has(u.id)));
  const investorsOrder = (merged.investors_order || []).filter((inv) => projects.some((p) => p.investor === inv));

  return {
    ...merged,
    meta: { ...(merged.meta || {}), units: visibleUnits },
    investors_order: investorsOrder,
    projects,
    khv_rows: khvRows,
    c301_summary: c301,
    c205a_rows: c205a,
    f53_summary: f53,
    advance_summary: advances,
    tabmis: filterMapByCode(merged.tabmis),
    thbc: filterMapByCode(merged.thbc),
    compareNotes: filterMapByCode(merged.compareNotes),
    source_breakdown: recomputeSourceBreakdown(projects, c301, allowNv1 ? 'nv1' : 'ALL'),
  };
}

async function loadYearChunks(year) {
  const docs = await Promise.all(CHUNK_TYPES.map((c) => fsGet('fiscalDatasets', `${year}_${c}`)));
  if (!docs[0]) return null;
  const parsed = {};
  CHUNK_TYPES.forEach((c, i) => {
    if (docs[i]) parsed[c] = JSON.parse(docs[i].payload || '{}');
    else if (c === 'compare') parsed[c] = { tabmis: {}, thbc: {}, notes: {} };
    else parsed[c] = {};
  });
  if (!parsed.compare.notes) parsed.compare.notes = {};
  if (!parsed.meta.meta) parsed.meta.meta = { fiscal_year: year };
  if (!parsed.meta.meta.period_notes) parsed.meta.meta.period_notes = {};
  return parsed;
}

function mergeChunks(chunks) {
  return {
    ...(chunks.meta || {}),
    ...(chunks.projects || {}),
    ...(chunks.vouchers || {}),
    ...(chunks.advances || {}),
    tabmis: chunks.compare?.tabmis || {},
    thbc: chunks.compare?.thbc || {},
    compareNotes: chunks.compare?.notes || {},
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
  if (!filePath.startsWith(pubDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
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

// ================= SERVER ROUTER =================
export function createAppServer() {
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

      if (!p.startsWith('/api/')) return serveStatic(req, res, p);

      // All other /api/* routes require cryptographically verified Firebase ID Token + active RBAC account
      const user = await authenticateRequest(req);

      if (m === 'GET' && p === '/api/me') {
        const ac = user.isAdmin ? await getAccessControl() : null;
        return sendJson(req, res, 200, { user, accessControl: ac });
      }

      if (m === 'GET' && p === '/api/years') {
        const docs = await fsListCollection('fiscalDatasets');
        const years = docs
          .filter((d) => d.data.chunkType === 'meta')
          .map((d) => Number(d.data.fiscalYear))
          .filter((y) => Number.isFinite(y))
          .sort((a, b) => b - a);
        return sendJson(req, res, 200, { years: years.length ? years : [2026] });
      }

      const dsMatch = p.match(/^\/api\/dataset\/(\d{4})$/);
      if (m === 'GET' && dsMatch) {
        const year = Number(dsMatch[1]);
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Chưa có dữ liệu cho niên độ ${year}.` });
        return sendJson(req, res, 200, scopeDatasetForUser(mergeChunks(chunks), user));
      }

      // ---- Shared Notes Endpoints ----
      if (m === 'PUT' && p === '/api/compare/note') {
        if (user.isLeader) return sendJson(req, res, 403, { error: 'Tài khoản Lãnh đạo chỉ có quyền xem & trình chiếu.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 64)).toString('utf8') || '{}');
        const year = Number(body.fiscalYear);
        const code = String(body.projectCode || '').trim();
        const text = String(body.text || '').trim().slice(0, 600);
        if (!year || !code) return sendJson(req, res, 400, { error: 'Thiếu niên độ hoặc mã dự án.' });
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Không tìm thấy niên độ ${year}.` });
        const proj = (chunks.projects?.projects || []).find((x) => x.code === code);
        if (user.isSpecialist && !user.units.includes('ALL')) {
          if (!proj || !user.units.includes(proj.unit || 'nv1')) {
            return sendJson(req, res, 403, { error: 'Bạn chỉ được ghi chú giải trình cho dự án thuộc đơn vị được phân công.' });
          }
        }
        const entry = { text, updatedAt: new Date().toISOString(), updatedBy: user.email, unit: proj?.unit || 'nv1' };
        if (!chunks.compare.notes) chunks.compare.notes = {};
        if (text) chunks.compare.notes[code] = entry;
        else delete chunks.compare.notes[code];
        await fsSet('fiscalDatasets', `${year}_compare`, {
          fiscalYear: year, chunkType: 'compare', updatedAt: entry.updatedAt, updatedBy: user.email, payload: JSON.stringify(chunks.compare),
        });
        await logAudit({ action: 'UPDATE_COMPARE_NOTE', actorEmail: user.email, actorRole: user.role, fiscalYear: year, target: code, summary: text || '(Đã xóa ghi chú)' });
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

      if (m === 'PUT' && p === '/api/admin/access') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được sửa phân quyền.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 128)).toString('utf8') || '{}');
        const users = normalizeUsersList({ users: Array.isArray(body.users) ? body.users : [] });
        const data = { users, updatedAt: new Date().toISOString() };
        await fsSet('accessControl', 'settings', data);
        accessCache = { data, expiresAt: Date.now() + 30_000 };
        await logAudit({ action: 'UPDATE_ACCESS', actorEmail: user.email, actorRole: user.role, target: 'accessControl/settings', summary: `Cập nhật ${users.length} tài khoản RBAC` });
        return sendJson(req, res, 200, { ok: true, accessControl: data });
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

        // Carry forward open advances continuously from previous fiscal year (keeping exact original lots!)
        const prevChunks = await loadYearChunks(year - 1);
        const refNewYear = `${year}-01-01`;
        const carriedAdvances = [];
        for (const a of prevChunks?.advances?.advance_summary || []) {
          if ((a.du || 0) <= 0.01) continue;
          const lots = Array.isArray(a.lots) && a.lots.length ? a.lots : [[a.ngayBD || `${year - 1}-12-31`, a.du]];
          const aging = computeAdvanceAgingFromLots(lots, a.namKHV, refNewYear, year);
          if (aging.du > 0.01) {
            carriedAdvances.push({ ...a, lots, ...aging });
          }
        }
        carriedAdvances.sort((a, b) => b.du - a.du);

        const empty = {
          meta: {
            meta: {
              app_name: 'BCVDT',
              fiscal_year: year,
              report_date: `01/01/${year}`,
              advance_ref_date: refNewYear,
              base_unit: 'Triệu đồng',
              units: [
                { id: 'nv1', label: 'KV VII - NV1 (Khớp KHV chuẩn)' },
                { id: 'ALL', label: 'Toàn Khu vực VII (NV1 + 6 PGD)' },
                { id: 'gd1', label: 'PGD số 1' }, { id: 'gd2', label: 'PGD số 2' }, { id: 'gd4', label: 'PGD số 4' },
                { id: 'gd5', label: 'PGD số 5' }, { id: 'gd6', label: 'PGD số 6' }, { id: 'gd7', label: 'PGD số 7' },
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
          vouchers: { c301_summary: [], c205a_rows: [], f53_summary: [] },
          advances: { advance_summary: carriedAdvances },
          compare: { tabmis: {}, thbc: {}, notes: {} },
        };
        await saveYearChunks(year, empty, user.email);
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
          const list = files.files || [];
          if (!list.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Giấy đề nghị.' });
          const result = processGDNFiles(list);
          const units = Array.from(new Set(result.f53Summary.map((x) => x.u)));
          const totalMillion = Number(result.f53Summary.reduce((a, x) => a + x.a, 0).toFixed(2));
          const preview = {
            type: 'gdn', title: 'Giấy đề nghị (9.5 — Nguồn 53 & 54)', fiscalYear,
            metrics: [
              { label: 'Tổng dòng gốc', value: result.totalRows },
              { label: 'Dòng nguồn 53 & 54', value: result.rows5354Count },
              { label: 'Tổng tiền 53–54 (Trđ)', value: totalMillion },
              { label: 'Đơn vị phát hiện', value: units.join(', ') || 'Không có' },
            ],
            warnings: result.rows5354Count === 0 ? ['Không phát hiện dòng nguồn 53 hoặc 54 trong file đã chọn.'] : [],
          };
          const stageId = user.isAdmin ? stageUpload({ type: 'gdn', fiscalYear, actorEmail: user.email, preview, data: { f53Summary: result.f53Summary, units } }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: user.isAdmin });
        }

        if (p === '/api/process/dtkb') {
          const list = files.files || [];
          if (!list.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Chứng từ ĐTKB.' });
          const result = processDTKBFiles(list);
          const units = Object.keys(result.byUnitStats || {});
          const preview = {
            type: 'dtkb', title: 'Chứng từ ĐTKB (9.6 — Tách sheet động)', fiscalYear,
            metrics: [
              { label: 'Tổng dòng chứng từ', value: result.totalRows },
              { label: 'Nhóm C301', value: result.c301Count },
              { label: 'Dòng C302 / C205a / DC', value: `${result.c302Count} / ${result.c205aCount} / ${result.dcCount}` },
              { label: 'Tổng tiền C301 (Trđ)', value: Number(result.totalAmountMillion.toFixed(2)) },
              { label: 'Đơn vị', value: units.map((u) => UNIT_LABELS[u] || u).join(', ') },
            ],
            warnings: result.totalRows === 0 ? ['Không đọc được dòng chứng từ nào — kiểm tra lại mẫu file 9.6.'] : [],
          };
          const stageId = user.isAdmin ? stageUpload({ type: 'dtkb', fiscalYear, actorEmail: user.email, preview, data: { c301Summary: result.c301Summary, c205aRows: result.c205aRows, units } }) : null;
          return sendJson(req, res, 200, {
            sheetStats: result.sheetStats, totalRows: result.totalRows,
            c301Count: result.c301Count, c302Count: result.c302Count, c205aCount: result.c205aCount, dcCount: result.dcCount,
            totalAmountMillion: result.totalAmountMillion, byUnitStats: result.byUnitStats,
            xlsxBase64: result.xlsxBase64, filename: result.filename,
            preview, stageId, canPublish: user.isAdmin,
          });
        }

        if (p === '/api/process/tracuu') {
          const tc = files.tracuu || [];
          const dtkb = (files.dtkb || [])[0] || null;
          if (!tc.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Tra cứu chứng từ (8.11).' });
          return sendJson(req, res, 200, processTraCuuAndEnrich(tc, dtkb));
        }

        if (p === '/api/process/tabmis') {
          const list = files.files || [];
          if (!list.length) return sendJson(req, res, 400, { error: 'Chưa chọn file Tabmis.' });
          const result = processTabmisFiles(list);
          const preview = {
            type: 'tabmis', title: 'Đối chiếu Tabmis (.tsv / .xlsx)', fiscalYear,
            metrics: [
              { label: 'Dòng đọc được', value: result.totalRows },
              { label: 'Dòng có số dư/phát sinh', value: result.nonZeroRows },
              { label: 'Mã dự án duy nhất', value: result.projectCount },
              { label: 'Tổng dự toán / Thực tế (Trđ)', value: `${result.totalKhvMillion.toLocaleString('vi-VN')} / ${result.totalTtMillion.toLocaleString('vi-VN')}` },
            ],
            warnings: ['Mỗi lần ghi nhận sẽ cập nhật lại nguồn đối chiếu Tabmis của niên độ hiện hành.'],
          };
          const stageId = user.isAdmin ? stageUpload({ type: 'tabmis', fiscalYear, actorEmail: user.email, preview, data: { byProject: result.byProject } }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: user.isAdmin });
        }

        if (p === '/api/process/thbc') {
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
          const stageId = user.isAdmin ? stageUpload({ type: 'thbc', fiscalYear, actorEmail: user.email, preview, data: { byProject: result.byProject } }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: user.isAdmin });
        }

        if (p === '/api/process/advances') {
          const f = (files.file || files.files || [])[0];
          if (!f) return sendJson(req, res, 400, { error: 'Chưa chọn file Excel Dư tạm ứng.' });
          const refDate = fields.refDate || `${fiscalYear}-12-24`;
          const curChunks = await loadYearChunks(fiscalYear);
          const codeToInv = {};
          for (const pj of curChunks?.projects?.projects || []) if (pj.code && pj.investor) codeToInv[pj.code] = pj.investor;
          const result = processAdvancesWorkbook(f, refDate, fiscalYear, codeToInv);
          const preview = {
            type: 'advances', title: `Dư tạm ứng 3–6–9 (Ngày chốt ${refDate})`, fiscalYear,
            metrics: [
              { label: 'Số nhóm còn dư', value: result.count },
              { label: 'Tổng dư (Trđ)', value: Number((result.totalDuVnd / 1e6).toFixed(1)) },
              { label: 'Quá hạn ≥ 9T (Trđ)', value: Number((result.totalO9Vnd / 1e6).toFixed(1)) },
            ],
            warnings: result.count === 0 ? ['Không tìm thấy nhóm tạm ứng nào còn dư trong file.'] : [],
          };
          const stageId = user.isAdmin ? stageUpload({ type: 'advances', fiscalYear, actorEmail: user.email, preview, data: { advanceSummary: result.advanceSummary, refDate } }) : null;
          return sendJson(req, res, 200, { ...result, preview, stageId, canPublish: user.isAdmin });
        }

        if (p === '/api/process/khv') {
          if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được nạp file Kế hoạch vốn (KHV).' });
          const f = (files.file || files.files || [])[0];
          if (!f) return sendJson(req, res, 400, { error: 'Chưa chọn file Excel KHV chuẩn.' });
          const curChunks = await loadYearChunks(fiscalYear);
          const prevChunks = await loadYearChunks(fiscalYear - 1);
          const refProjects = curChunks?.projects?.projects?.length ? curChunks.projects.projects : (prevChunks?.projects?.projects || []);
          const result = processKHVFile(f, refProjects, fiscalYear);
          const preview = {
            type: 'khv', title: `Kế hoạch vốn (KHV) niên độ ${fiscalYear} — Sheet "${result.sheetName}"`, fiscalYear,
            metrics: [
              { label: 'Tổng dự án', value: result.summary.projectCount },
              { label: 'Tổng CĐT', value: result.summary.investorCount },
              { label: 'KHV Năm nay / Kéo dài (Trđ)', value: `${result.summary.totalKhvCur.toLocaleString('vi-VN')} / ${result.summary.totalKhvKd.toLocaleString('vi-VN')}` },
              { label: 'Cảnh báo lệch CĐT / Dự án mới / Thiếu mã / Trùng mã', value: `${result.summary.investorDiffCount} / ${result.summary.newProjectCount} / ${result.summary.missingCodeCount} / ${result.summary.duplicateCodeCount}` },
            ],
            warnings: [
              ...(result.summary.investorDiffCount ? [`Phát hiện ${result.summary.investorDiffCount} dự án đổi Chủ đầu tư so với niên độ trước — vui lòng duyệt từng dòng bên dưới.`] : []),
              ...(result.summary.missingCodeCount ? [`Có ${result.summary.missingCodeCount} dòng chưa có mã dự án (có gợi ý ghép mã tự động).`] : []),
              ...(result.summary.duplicateCodeCount ? [`Có ${result.summary.duplicateCodeCount} mã dự án bị trùng trong file KHV.`] : []),
            ],
            investorDiffs: result.investorDiffs,
            newProjects: result.newProjects.slice(0, 50),
            missingCodes: result.missingCodes.slice(0, 50),
            duplicateCodes: result.duplicateCodes,
          };
          const stageId = stageUpload({ type: 'khv', fiscalYear, actorEmail: user.email, preview, data: result });
          return sendJson(req, res, 200, { summary: result.summary, preview, stageId, canPublish: true });
        }

        return sendJson(req, res, 404, { error: 'Không tìm thấy công cụ xử lý yêu cầu.' });
      }

      if (m === 'POST' && p === '/api/publish') {
        if (!user.isAdmin) return sendJson(req, res, 403, { error: 'Chỉ Quản trị viên mới được ghi nhận (Publish) dữ liệu lên hệ thống.' });
        const body = JSON.parse((await readBodyBuffer(req, 1024 * 512)).toString('utf8') || '{}');
        const stageId = String(body.stageId || '');
        const staged = stagedUploads.get(stageId);
        if (!staged) return sendJson(req, res, 404, { error: 'Bản xem trước đã hết hạn hoặc không tồn tại. Vui lòng tải lại file.' });

        const year = Number(staged.fiscalYear);
        const chunks = await loadYearChunks(year);
        if (!chunks) return sendJson(req, res, 404, { error: `Chưa khởi tạo niên độ ${year}.` });

        // Step A: Backup current state (auto-pruned to 5 most recent)
        const backupId = await createYearBackup(year, user.email, `Trước Publish ${staged.type.toUpperCase()} (${body.note || 'Cập nhật định kỳ'})`);

        const reportDate = String(body.reportDate || chunks.meta.meta.report_date || fmtDateVN(new Date())).slice(0, 32);
        chunks.meta.meta.report_date = reportDate;
        let summaryText = '';

        // Step B: Apply staged payload
        if (staged.type === 'gdn') {
          const uploadedUnits = new Set(staged.data.units || []);
          const kept = (chunks.vouchers.f53_summary || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          chunks.vouchers.f53_summary = [...kept, ...(staged.data.f53Summary || [])];
          chunks.meta.meta.gdn_53_54_count = chunks.vouchers.f53_summary.length;
          summaryText = `Publish GDN nguồn 53-54 (${staged.data.f53Summary.length} nhóm)`;
        } else if (staged.type === 'dtkb') {
          const uploadedUnits = new Set(staged.data.units || []);
          const keptC301 = (chunks.vouchers.c301_summary || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          const keptC205a = (chunks.vouchers.c205a_rows || []).filter((x) => !uploadedUnits.has(x.u || 'nv1'));
          chunks.vouchers.c301_summary = [...keptC301, ...(staged.data.c301Summary || [])];
          chunks.vouchers.c205a_rows = [...keptC205a, ...(staged.data.c205aRows || [])];
          // Update project source breakdown & disbursed amounts for uploaded units safely
          const newMap = new Map();
          for (const v of staged.data.c301Summary || []) {
            const key = `${v.u || 'nv1'}|${v.c}`;
            if (!v.c) continue;
            if (!newMap.has(key)) newMap.set(key, { u: v.u || 'nv1', c: v.c, n: v.n, tt25: 0, tt26: 0, tt26_dat: 0, tt26_khac: 0, src: {} });
            const g = newMap.get(key);
            const amt = Number(v.a) || 0;
            const bkt = classifySourceCode(v.s?.[9]) || 'other';
            g.src[bkt] = Number(((g.src[bkt] || 0) + amt).toFixed(6));
            if (String(v.y) === String(year)) {
              g.tt26 = Number((g.tt26 + amt).toFixed(6));
              if (bkt === 'dat') g.tt26_dat = Number((g.tt26_dat + amt).toFixed(6));
              else g.tt26_khac = Number((g.tt26_khac + amt).toFixed(6));
            } else {
              g.tt25 = Number((g.tt25 + amt).toFixed(6));
            }
          }
          for (const p of chunks.projects.projects || []) {
            const key = `${p.unit || 'nv1'}|${p.code}`;
            if (newMap.has(key)) {
              const g = newMap.get(key);
              p.tt25 = g.tt25; p.tt26 = g.tt26; p.tt26_dat = g.tt26_dat; p.tt26_khac = g.tt26_khac; p.src = g.src;
              newMap.delete(key);
            }
          }
          for (const g of newMap.values()) {
            chunks.projects.projects.push({
              row: 0, name: g.n || g.c, code: g.c,
              investor: g.u === 'nv1' ? 'Chưa phân loại CĐT' : `Đơn vị ${UNIT_LABELS[g.u] || g.u.toUpperCase()}`,
              cat: '', khv26: 0, tt26: g.tt26, khv25: 0, tt25: g.tt25,
              khv26_dat: 0, khv26_khac: 0, tt26_dat: g.tt26_dat, tt26_khac: g.tt26_khac,
              note: '', src: g.src, unit: g.u, outsideKhv: g.u !== 'nv1',
            });
          }
          chunks.meta.source_breakdown = recomputeSourceBreakdown(chunks.projects.projects, chunks.vouchers.c301_summary, 'nv1');
          summaryText = `Publish DTKB (${staged.data.c301Summary.length} nhóm C301, đơn vị: ${[...uploadedUnits].join(',')})`;
        } else if (staged.type === 'tabmis') {
          chunks.compare.tabmis = { ...(chunks.compare.tabmis || {}), ...(staged.data.byProject || {}) };
          chunks.meta.meta.tabmis_status = 'loaded';
          summaryText = `Publish Tabmis (${Object.keys(staged.data.byProject || {}).length} mã DA)`;
        } else if (staged.type === 'thbc') {
          chunks.compare.thbc = { ...(chunks.compare.thbc || {}), ...(staged.data.byProject || {}) };
          chunks.meta.meta.thbc_status = 'loaded';
          summaryText = `Publish THBC (${Object.keys(staged.data.byProject || {}).length} mã DA)`;
        } else if (staged.type === 'advances') {
          chunks.advances.advance_summary = staged.data.advanceSummary || [];
          chunks.meta.meta.advance_ref_date = staged.data.refDate || chunks.meta.meta.advance_ref_date;
          chunks.meta.meta.advance_group_count = chunks.advances.advance_summary.length;
          summaryText = `Publish Dư tạm ứng 3-6-9 (${chunks.advances.advance_summary.length} nhóm, mốc ${chunks.meta.meta.advance_ref_date})`;
        } else if (staged.type === 'khv') {
          const resMap = body.khvResolutions || {};
          const invChoices = resMap.investorChoice || {};
          const missingMap = resMap.missingCodeMap || {};
          const diffLookup = new Map((staged.data.investorDiffs || []).map((d) => [d.code, d]));
          const existingByCode = new Map();
          for (const ep of chunks.projects.projects || []) if (ep.code && (ep.unit || 'nv1') === 'nv1') existingByCode.set(ep.code, ep);

          const updatedNv1 = (staged.data.projects || []).map((np) => {
            let code = np.code;
            if (!code && missingMap[np.row]) code = String(missingMap[np.row]).trim();
            let investor = np.investor;
            if (code && diffLookup.has(code) && invChoices[code] === 'keep_old') {
              investor = diffLookup.get(code).oldInvestor;
            }
            const ex = code ? existingByCode.get(code) : null;
            return {
              ...np,
              code,
              investor,
              tt25: ex ? ex.tt25 : 0,
              tt26: ex ? ex.tt26 : 0,
              tt26_dat: ex ? ex.tt26_dat : 0,
              tt26_khac: ex ? ex.tt26_khac : 0,
              src: ex ? (ex.src || {}) : {},
            };
          });
          const pgdProjects = (chunks.projects.projects || []).filter((ep) => (ep.unit || 'nv1') !== 'nv1');
          chunks.projects.projects = [...updatedNv1, ...pgdProjects];
          chunks.projects.khv_rows = staged.data.khv_rows || [];
          chunks.meta.investors_order = Array.from(new Set(updatedNv1.map((p) => p.investor).filter(Boolean)));
          chunks.meta.meta.nv1_project_count = updatedNv1.length;
          chunks.meta.meta.investor_count = chunks.meta.investors_order.length;
          summaryText = `Publish KHV ${year} (${updatedNv1.length} dự án, ${chunks.meta.investors_order.length} CĐT)`;
        }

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
        return sendJson(req, res, 200, { ok: true, fiscalYear: year, backupId, summary: summaryText });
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
