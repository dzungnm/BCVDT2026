import {
  initFirebaseClient,
  signInWithGoogle,
  signOutUser,
  watchAuth,
  subscribeUserWorkspace,
  saveUserWorkspace,
} from './firebase-client.js';
import { BCVDTCharts } from './charts.js';
import { exportNativeXlsx } from './xlsx-client.js';

const OFFLINE = typeof window !== 'undefined' ? (window.__BCVDT_OFFLINE_ADAPTER__ || null) : null;
const UNIT_LABELS = { 1: 'Đồng', 1000: 'Nghìn đồng', 1000000: 'Triệu đồng', 1000000000: 'Tỷ đồng' };
const TREASURY_UNIT_NAMES = {
  nv1: 'NV 1', nv3: 'NV 3', nv4: 'NV 4',
  gd1: 'PGD 1', gd2: 'PGD 2', gd3: 'PGD 3', gd4: 'PGD 4',
  gd5: 'PGD 5', gd6: 'PGD 6', gd7: 'PGD 7', gd8: 'PGD 8',
};
const DEFAULT_UNITS_META = [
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
];
const DEFAULT_REPORT_SOURCES = ['42', '43', '44', '45', '46', '49', '53', '54', '62', '63', '64', '65', '66', '69'];
const REPORT_SRC_NAMES = {
  '42': 'XDCB tập trung',
  '43': 'Cấp trên hỗ trợ',
  '44': 'Tiền sử dụng đất',
  '45': 'Xổ số kiến thiết',
  '46': 'TPCP xanh',
  '49': 'Dự phòng NS',
  '53': 'Vốn nước ngoài (ODA)',
  '54': 'Vay lại',
  '62': 'XDCB (điều chuyển/năm trước)',
  '63': 'Cấp trên HT (năm trước)',
  '64': 'Tiền SDĐ (năm trước)',
  '65': 'Xổ số KT (năm trước)',
  '66': 'TPCP xanh (năm trước)',
  '69': 'Dự phòng (năm trước)',
  '12': 'Chi thường xuyên / đặc thù',
  '36': 'Nguồn khác mở rộng',
};
const SOURCE_META = [
  { key: 'xdcb', label: 'Nguồn XDCB (42–62)', color: '#0284c7' },
  { key: 'ht', label: 'Cấp trên hỗ trợ (43–63)', color: '#6366f1' },
  { key: 'dat', label: 'Nguồn đất (44–64)', color: '#0f766e' },
  { key: 'xoso', label: 'Nguồn xổ số (45–65)', color: '#f59e0b' },
  { key: 'tpcp', label: 'TPCP xanh (46–66)', color: '#059669' },
  { key: 'duphong', label: 'Nguồn dự phòng (49–69)', color: '#ef4444' },
  { key: 'oda', label: 'Vốn nước ngoài (53)', color: '#10b981' },
  { key: 'vaylai', label: 'Nguồn vay lại (54)', color: '#8b5cf6' },
  { key: 'other', label: 'Nguồn khác', color: '#64748b' },
  { key: 'ctmtqg', label: 'CTMTQG (lọc cột R)', color: '#ec4899' },
];
const DRILL_SOURCES = SOURCE_META.filter((m) => m.key !== 'ctmtqg');
const KHV_SRC_CODES = ['42', '43', '44', '45', '46', '49', '53', '54', '66', '69'];
const KHV_SRC_LABELS = {
  '42': 'XDCB',
  '43': 'Cấp trên HT',
  '44': 'Tiền SDĐ',
  '45': 'Xổ số KT',
  '46': 'TPCP xanh',
  '49': 'Dự phòng',
  '53': 'ODA',
  '54': 'Vay lại',
  '66': 'TPCP xanh (66)',
  '69': 'Dự phòng (69)',
};
const DASHBOARD_CHART_META = [
  { key: 'stack', label: 'A/C. Top 10 CĐT', cardId: 'dash-card-stack' },
  { key: 'source', label: 'Cơ cấu nguồn vốn', cardId: 'dash-card-source' },
  { key: 'timeseries', label: 'Tiến độ thời gian', cardId: 'dash-card-timeseries' },
  { key: 'pct', label: 'B. Top 10 % GN', cardId: 'dash-card-pct' },
  { key: 'highlights', label: 'Điểm nhấn ĐH', cardId: 'dash-card-highlights' },
  { key: 'heatmap', label: 'Heatmap nguồn', cardId: 'dash-card-heatmap' },
  { key: 'unitComp', label: 'So sánh đơn vị', cardId: 'dash-unit-comp-card' },
  { key: 'slowProjects', label: 'Top 10 DA chậm', cardId: 'dash-card-slow-projects' },
];
const DEFAULT_DASHBOARD_VISIBILITY = Object.freeze(Object.fromEntries(DASHBOARD_CHART_META.map((c) => [c.key, true])));
const UPLOAD_TYPE_META = [
  { key: 'khv', label: 'KHV' },
  { key: 'dtkb', label: 'ĐTKB' },
  { key: 'gdn', label: 'GDN' },
  { key: 'advances', label: 'Dư TU' },
  { key: 'tabmis', label: 'Tabmis' },
  { key: 'thbc', label: 'THBC' },
];
const ALL_TAB_META = [
  { key: 'dashboard', label: '1. Tổng quan' },
  { key: 'reports', label: '2. Báo cáo GN' },
  { key: 'advances', label: '3. Dư TU' },
  { key: 'reconcile', label: '4. Đối chiếu' },
  { key: 'docs', label: '5. Tra cứu VB' },
  { key: 'process', label: '6. Xử lý & Nạp' },
  { key: 'demo', label: '7. Demo Cấp 4' },
];
const ROLE_DEFAULT_TABS = {
  admin: ALL_TAB_META.map((t) => t.key),
  aggregator: ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process'],
  specialist: ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process'],
  leader: ['dashboard', 'reports', 'advances', 'docs'],
};
const DOCS_META = {
  nd254: {
    frameId: 'docs-frame-nd254',
    url: '/docs/nd254-von-dau-tu.html',
    label: 'NĐ 254/2025/NĐ-CP · Vốn đầu tư công',
  },
  nd347: {
    frameId: 'docs-frame-nd347',
    url: '/docs/nd347-tthc-kbnn.html',
    label: 'NĐ 347/2025/NĐ-CP · TTHC lĩnh vực KBNN',
  },
  cv3545: {
    frameId: 'docs-frame-cv3545',
    url: '/docs/cv3545-2888-ke-toan-kbnn.html',
    label: 'CV 3545 & 2888/KBNN-KTNN · Chế độ kế toán NSNN',
  },
};
function canAccessTab(tabId) {
  const u = state.user;
  if (!u) return false;
  if (u.isAdmin) return true;
  if (Array.isArray(u.allowedTabs)) return u.allowedTabs.includes(tabId);
  const defaults = ROLE_DEFAULT_TABS[u.role] || [];
  const extras = Array.isArray(u.extraTabs) ? u.extraTabs : [];
  return defaults.includes(tabId) || extras.includes(tabId);
}
function canUpload(type) {
  const u = state.user;
  if (!u) return false;
  if (u.isAdmin) return true;
  if (u.isAggregator && Array.isArray(u.allowedUploads) && u.allowedUploads.includes(type)) return true;
  return false;
}

const state = {
  user: null,
  accessControl: null,
  rbacDraft: [],
  fbAuth: null,
  workspaceUnsub: null,
  activeTab: 'dashboard',
  repSub: 'summary',
  sumView: 'inv',
  hopView: 'kd',
  recSub: 'compare',
  docsSub: 'nd254',
  procSub: 'tools',
  adminTab: 'users',
  deckOpen: false,
  deckSlide: 0,
  availableYears: [2026],
  yearMeta: {},
  activeYear: 2026,
  activeUnit: 'ALL',
  baseUnitFactor: 1000000,
  outputUnit: 1000000,
  reportDate: '24/12/2026',
  advRefDate: '2026-12-07',
  meta: {},
  auditStats: {},
  segNames: [],
  segValues: [],
  investorsOrder: [],
  projects: [],
  khvRows: [],
  khvLedger: { decisions: [], rows: [] },
  khvkdLedger: { decisions: [], rows: [], kind: 'khvkd' },
  khvLedgerBaseline: null,
  khvkdLedgerBaseline: null,
  khvLedgerMode: 'khv',
  khvDirty: false,
  khvModalMode: null,
  c301: [],
  c302: [],
  c205a: [],
  dcRows: [],
  crossYearVouchers: [],
  crossYearDecisions: {},
  crossYearUnitFilter: 'ALL',
  f53: [],
  lastUploads: {},
  sourceBreakdown: {},
  advanceSummary: [],
  advanceBaseline: null,
  advanceGroups: [],
  advancePending: { missingHmTm: [], unmatchedYear: [], dcPending: [] },
  advanceInvestorOverrides: {},
  cmpSources: { tabmis: {}, thbc: {} },
  tabmisUnitProject: {},
  tabmisKbnn: {},
  tabmisOda: {},
  tabmisMeta: null,
  compareNotes: {},
  suggestNotes: {},
  investorCatalog: [],
  investorShortNames: {},
  expandedCompare: new Set(),
  expandedSummaryInvs: new Set(),
  collapsedHopInvs: new Set(),
  periodNotes: {},
  snapshots: [],
  manualAdj: {},
  manualNote: {},
  appliedCodes: {},
  coaFilters: Array(10).fill(''),
  stagedPreview: null,
  workspaceLoaded: false,
  dashStackMode: 'khv',
  dashGroupOther: true,
  dashPctMinKhvBillion: 30,
  reportSources: [...DEFAULT_REPORT_SOURCES],
  dashboardVisibility: { ...DEFAULT_DASHBOARD_VISIBILITY },
  demoApprovals: [
    { id: 'dm1', unit: 'PGD 1', title: 'Báo cáo ĐTC Xã Thành Công (M=4, Nguồn 44)', amt: 2450, status: 'pending' },
    { id: 'dm2', unit: 'PGD 4', title: 'Báo cáo vốn sửa chữa trường học xã (M=4, Nguồn 12)', amt: 860, status: 'pending' },
    { id: 'dm3', unit: 'PGD 6', title: 'Tổng hợp giải ngân đường giao thông nông thôn (M=4, Nguồn 42)', amt: 4120, status: 'approved' },
  ],
};
state.coaFilters[2] = '2';

// ================= HELPERS =================
const _normKeyCache = new Map();
function normKey(s) {
  const raw = String(s || '');
  if (!raw) return '';
  const hit = _normKeyCache.get(raw);
  if (hit !== undefined) return hit;
  const out = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (_normKeyCache.size > 4000) _normKeyCache.clear();
  _normKeyCache.set(raw, out);
  return out;
}
function debounce(fn, wait = 180) {
  let t = null;
  return (...args) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => { t = null; fn(...args); }, wait);
  };
}
function tokens(s) {
  const stop = new Set(['du', 'an', 'dau', 'tu', 'xay', 'dung', 'cong', 'trinh', 'tinh', 'thai', 'nguyen', 'bac', 'kan', 'huyen', 'xa', 'thi', 'tran', 'phuong', 'cua', 'va', 'cac', 'cho', 'tai', 'giai', 'doan', 'nam', 'so', 'khu', 'vuc']);
  return new Set(normKey(s).split(' ').filter((t) => t.length > 1 && !stop.has(t)));
}
function jaccard(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  ta.forEach((x) => { if (tb.has(x)) inter++; });
  return inter / Math.max(ta.size, tb.size);
}
function projKey(p) { return p.code ? `C:${p.code}` : `N:${normKey(p.name)}`; }
function toDisplay(valMillion) { return (Number(valMillion) || 0) * (state.baseUnitFactor / state.outputUnit); }
function toDisplayFromVnd(valVnd) { return (Number(valVnd) || 0) / state.outputUnit; }
function fmtNum(valMillion, dec = null) {
  const v = toDisplay(valMillion);
  const d = dec !== null ? dec : (state.outputUnit >= 1000000000 ? 2 : (state.outputUnit <= 1000 ? 0 : 1));
  return v.toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtVnd(valVnd) {
  const v = toDisplayFromVnd(valVnd);
  const d = state.outputUnit >= 1000000000 ? 2 : (state.outputUnit <= 1000 ? 0 : 1);
  return v.toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtPct(tt, khv) {
  if (!khv || Math.abs(khv) < 1e-9) return '—';
  return ((tt / khv) * 100).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
}
function pctVal(tt, khv) { return (!khv || Math.abs(khv) < 1e-9) ? null : (tt / khv) * 100; }
function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function compareProjectCodeAsc(a, b) {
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
function isFakeUnitInvestorClient(inv) {
  const s = String(inv || '').trim();
  if (!s) return true;
  return /^(?:đơn vị\s+)?(?:pgd|phòng giao dịch|kv\s*vii|kbnn)\b/i.test(s) || /\(chưa gắn khv\)/i.test(s);
}
function crossYearVoucherKeyClient(v) {
  return [
    String(v?.kind || 'DC').trim(),
    String(v?.u || 'nv1').trim(),
    String(v?.voucherYear || v?.y || '').trim(),
    String(v?.c || '').trim(),
    String(v?.srcCode || v?.s?.[9] || '').trim().replace(/^0+/, ''),
    Math.round((Number(v?.a) || 0) * 10000),
  ].join('|');
}
function shortInvName(n) {
  const raw = String(n || '').trim();
  if (raw && state.investorShortNames && state.investorShortNames[raw]) return state.investorShortNames[raw];
  return raw
    .replace('Ban Quản lý dự án đầu tư xây dựng công trình ', 'BQLDA ')
    .replace('Ban Quản lý dự án đầu tư xây dựng các công trình ', 'BQLDA ')
    .replace('Ban Quản lý các dự án ', 'BQLDA ')
    .replace('BQLDA ĐTXD công trình ', 'BQLDA ')
    .replace('tỉnh Thái Nguyên', 'TN');
}
function parseIsoOrVnDate(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  const iso = String(s).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const vn = String(s).match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (vn) return new Date(Number(vn[3]), Number(vn[2]) - 1, Number(vn[1]));
  return null;
}
function fmtDateVN(d) {
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
function tinhSoThang(d1, d2) {
  if (!d1 || !d2) return 0;
  let m = (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth());
  if (d2.getDate() < d1.getDate()) m -= 1;
  return Math.max(0, m);
}
function fmtExactVnd(vnd) {
  return `${Math.round(Number(vnd) || 0).toLocaleString('vi-VN')} đ`;
}
function classifyVarianceLocal(dVnd, tVnd, ckcVnd = 0, savedCat = '') {
  const d = Math.round(Number(dVnd) || 0);
  const t = Math.round(Number(tVnd) || 0);
  const c = Math.round(Number(ckcVnd) || 0);
  const diffVnd = d - t;
  const abs = Math.abs(diffVnd);
  if (abs === 0) return { diffVnd: 0, status: 'EXACT', label: 'Khớp 0 đ', suggestedCategory: '' };
  if (abs <= 1000) return { diffVnd, status: 'ROUNDING', label: 'Lệch nhỏ ≤1.000đ', suggestedCategory: savedCat || '' };
  const cat = ['A', 'B', 'C', 'D'].includes(String(savedCat || '').toUpperCase()) ? String(savedCat).toUpperCase() : '';
  let sug = cat;
  if (!sug && c > 0 && Math.abs(abs - c) <= 1000) sug = 'A';
  if (cat) return { diffVnd, status: 'EXPLAINED', label: `Đã GT (${cat})`, suggestedCategory: cat };
  return { diffVnd, status: 'UNEXPLAINED', label: sug === 'A' ? 'Gợi ý A (CKC)' : 'Chưa GT', suggestedCategory: sug || 'E' };
}
function recomputeAdvanceRow(row, refDate, fiscalYear) {
  if (!Array.isArray(row.lots) || !row.lots.length) return { ...row, du: Math.round(Number(row.du) || 0), u3: Math.round(Number(row.u3) || 0), m36c: Math.round(Number(row.m36c) || 0), m36p: Math.round(Number(row.m36p) || 0), m69c: Math.round(Number(row.m69c) || 0), m69p: Math.round(Number(row.m69p) || 0), o9c: Math.round(Number(row.o9c) || 0), o9p: Math.round(Number(row.o9p) || 0) };
  let du = 0, u3 = 0, m36c = 0, m36p = 0, m69c = 0, m69p = 0, o9c = 0, o9p = 0;
  let oldest = null, maxM = 0;
  for (const lot of row.lots) {
    const isArr = Array.isArray(lot);
    const dtStr = isArr ? lot[0] : lot.date;
    const rem = Math.round(Number(isArr ? lot[1] : lot.amt) || 0);
    const lotYr = String((isArr ? lot[2] : lot.namKHV) || row.namKHV || '').trim();
    const isCur = lotYr === String(fiscalYear);
    if (rem === 0) continue;
    const dt = parseIsoOrVnDate(dtStr);
    du += rem;
    if (dt && (!oldest || dt < oldest)) oldest = dt;
    const mo = dt ? tinhSoThang(dt, refDate) : 0;
    if (mo > maxM) maxM = mo;
    if (mo < 3) u3 += rem;
    else if (mo < 6) { if (isCur) m36c += rem; else m36p += rem; }
    else if (mo < 9) { if (isCur) m69c += rem; else m69p += rem; }
    else { if (isCur) o9c += rem; else o9p += rem; }
  }
  return {
    ...row,
    ngayBD: oldest ? fmtDateVN(oldest) : (row.ngayBD || ''),
    du: Math.round(du), u3: Math.round(u3),
    m36c: Math.round(m36c), m36p: Math.round(m36p),
    m69c: Math.round(m69c), m69p: Math.round(m69p),
    o9c: Math.round(o9c), o9p: Math.round(o9p),
    months: maxM,
  };
}
function showToast(msg, type = 'success') {
  const el = document.createElement('div');
  const cls = type === 'error' ? 'toast-err' : (type === 'warn' ? 'toast-warn' : 'toast-ok');
  el.className = `toast-item ${cls}`;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3400);
}
function appendLog(msg) {
  const log = document.getElementById('proc-log');
  if (!log) return;
  const d = document.createElement('div');
  d.textContent = `[${new Date().toLocaleTimeString('vi-VN')}] ${msg}`;
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
}
function downloadBase64Xlsx(base64, filename) {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const blob = new Blob([arr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
function downloadTextFile(text, filename, mime = 'text/html;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// Native OpenXML (.xlsx) multi-sheet export (works cleanly in Office 2016+, zero CDN!)
function exportMultiSheetExcel(sheets, filename) {
  const safeFile = String(filename || 'BCVDT_Export.xlsx').replace(/\.xls$/i, '.xlsx');
  exportNativeXlsx(sheets, safeFile.endsWith('.xlsx') ? safeFile : `${safeFile}.xlsx`);
}

// ================= ANTI-COPY & WATERMARK =================
function applyWatermark(label) {
  const layer = document.getElementById('watermark-layer');
  if (!layer) return;
  const txt = `${label} • BCVDT • ${new Date().toLocaleDateString('vi-VN')}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="220"><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" transform="rotate(-24 190 110)" fill="#0f172a" font-family="Arial,sans-serif" font-size="13" font-weight="700">${txt.replace(/[<>&]/g, '')}</text></svg>`;
  layer.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}

function installCopyGuards() {
  document.addEventListener('contextmenu', (e) => {
    if (!['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault();
      showToast('Chức năng sao chép trực tiếp đã bị hạn chế. Vui lòng dùng nút Xuất Excel chính thức.', 'warn');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (state.deckOpen) {
      if (e.key === 'Escape') { closeDeck(); return; }
      if (e.key === 'ArrowRight') { setDeckSlide(state.deckSlide + 1); return; }
      if (e.key === 'ArrowLeft') { setDeckSlide(state.deckSlide - 1); return; }
    }
    const tag = e.target?.tagName || '';
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA';
    const key = (e.key || '').toLowerCase();
    if (
      e.key === 'F12' ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
      ((e.ctrlKey || e.metaKey) && ['u', 's', 'p'].includes(key)) ||
      (!inInput && (e.ctrlKey || e.metaKey) && key === 'c')
    ) {
      e.preventDefault();
      showToast('Thao tác đã bị chặn theo chính sách bảo mật nội bộ BCVDT.', 'warn');
    }
  });
}

// ================= AUTHENTICATED FETCH & WORKSPACE SYNC =================
async function apiFetch(url, options = {}) {
  if (OFFLINE) return OFFLINE.apiFetch(url, options);
  const user = state.fbAuth?.currentUser;
  if (!user) throw new Error('Chưa đăng nhập.');
  const token = await user.getIdToken();
  const headers = { ...(options.headers || {}), Authorization: `Bearer ${token}` };
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
  return data;
}

async function persistWorkspace() {
  const payload = {
    activeYear: state.activeYear,
    activeUnit: state.activeUnit,
    outputUnit: state.outputUnit,
    reportDate: state.reportDate,
    manualAdj: state.manualAdj,
    manualNote: state.manualNote,
    appliedCodes: state.appliedCodes,
    snapshots: state.snapshots,
  };
  if (OFFLINE) { OFFLINE.saveWorkspace(payload); return; }
  const u = state.fbAuth?.currentUser;
  if (!u || !state.workspaceLoaded) return;
  try {
    await saveUserWorkspace(u.uid, u.email, payload);
  } catch (err) {
    console.warn('Workspace sync failed:', err.message);
  }
}

// ================= DATA SCOPING & CONSISTENT METRICS =================
function getScopedProjects() {
  if (state.activeUnit === 'ALL') return state.projects;
  return state.projects.filter((p) => (p.unit || 'nv1') === state.activeUnit || (state.activeUnit === 'nv1' && Boolean(p.linkedFromKhvLedger)));
}
function getScopedC301() {
  if (state.activeUnit === 'ALL') return state.c301;
  return state.c301.filter((v) => (v.u || 'nv1') === state.activeUnit);
}
function getScopedAdvancesLive(includeZero = false) {
  const sourceArr = (Array.isArray(state.advanceGroups) && state.advanceGroups.length)
    ? state.advanceGroups
    : state.advanceSummary;
  const base = state.activeUnit === 'ALL'
    ? sourceArr
    : sourceArr.filter((a) => (a.unit || 'nv1') === state.activeUnit);
  const refDate = parseIsoOrVnDate(state.advRefDate) || parseIsoOrVnDate(state.meta.advance_ref_date) || new Date(state.activeYear, 11, 7);
  const computed = base.map((r) => recomputeAdvanceRow(r, refDate, state.activeYear));
  return includeZero ? computed : computed.filter((r) => r.du !== 0);
}
function getCtmtqgMap() {
  const m = {};
  for (const v of getScopedC301()) {
    if (v.s?.[7] && !['0', '00', '000', '0000'].includes(v.s[7])) {
      const code = v.c || v.s[3];
      if (code) m[code] = (m[code] || 0) + (Number(v.a) || 0);
    }
  }
  return m;
}
function getProjectMetrics(p, planType = 'ALL', srcType = 'ALL', ctmtMap = null) {
  const adj = Number(state.manualAdj[projKey(p)] || 0);
  let khv = 0, tt = 0;
  if (srcType === 'ALL') {
    if (planType === 'CURRENT') { khv = p.khv26; tt = p.tt26 + adj; }
    else if (planType === 'KD') { khv = p.khv25; tt = p.tt25; }
    else { khv = p.khv26 + p.khv25; tt = p.tt26 + p.tt25 + adj; }
  } else if (srcType === 'dat') {
    if (planType === 'KD') { khv = 0; tt = 0; }
    else { khv = p.khv26_dat; tt = p.tt26_dat; }
  } else if (srcType === 'ctmtqg') {
    const cAmt = ctmtMap ? (ctmtMap[p.code] || 0) : (getCtmtqgMap()[p.code] || 0);
    const baseKhv = planType === 'CURRENT' ? p.khv26 : (planType === 'KD' ? p.khv25 : (p.khv26 + p.khv25));
    khv = cAmt > 0 ? baseKhv : 0; tt = cAmt;
  } else {
    const sVal = p.src && p.src[srcType] ? p.src[srcType] : 0;
    const exactCur = (p.khv_by_src && Object.keys(p.khv_by_src).length > 0) ? (Number(p.khv_by_src[srcType]) || 0) : null;
    if (exactCur !== null) {
      if (planType === 'CURRENT') khv = exactCur;
      else if (planType === 'KD') khv = sVal > 0 ? p.khv25 : 0;
      else khv = exactCur + (sVal > 0 ? p.khv25 : 0);
    } else {
      const baseKhv = planType === 'CURRENT' ? p.khv26 : (planType === 'KD' ? p.khv25 : (p.khv26 + p.khv25));
      khv = sVal > 0 ? baseKhv : 0;
    }
    tt = sVal;
  }
  return { khv, tt, rem: khv - tt, pct: pctVal(tt, khv), adj };
}

function getInvestorTotals(hideZero = true, filterFn = null) {
  const map = {};
  getScopedProjects().forEach((p) => {
    if (filterFn && !filterFn(p)) return;
    if (isFakeUnitInvestorClient(p.investor)) return;
    const adj = Number(state.manualAdj[projKey(p)] || 0);
    const khv = p.khv25 + p.khv26, tt = p.tt25 + p.tt26 + adj;
    if (hideZero && Math.abs(khv) < 1e-9 && Math.abs(tt) < 1e-9) return;
    if (!map[p.investor]) map[p.investor] = { name: p.investor, cnt: 0, khvKd: 0, khv26: 0, ttKd: 0, tt26: 0 };
    map[p.investor].cnt++;
    map[p.investor].khvKd += p.khv25; map[p.investor].khv26 += p.khv26;
    map[p.investor].ttKd += p.tt25; map[p.investor].tt26 += p.tt26 + adj;
  });
  return Object.values(map).map((x) => ({
    ...x,
    totKhv: x.khvKd + x.khv26,
    totTt: x.ttKd + x.tt26,
    rem: (x.khvKd + x.khv26) - (x.ttKd + x.tt26),
    pct: (x.khvKd + x.khv26) > 0 ? (x.ttKd + x.tt26) / (x.khvKd + x.khv26) : -1,
  }));
}

function normalizeClientDashVis(raw) {
  const out = {};
  for (const c of DASHBOARD_CHART_META) {
    out[c.key] = raw && typeof raw === 'object' && typeof raw[c.key] === 'boolean' ? raw[c.key] : true;
  }
  return out;
}

function applyDashboardVisibility() {
  const isAdmin = Boolean(state.user?.isAdmin && !OFFLINE);
  const vis = normalizeClientDashVis(state.dashboardVisibility);
  state.dashboardVisibility = vis;

  const bar = document.getElementById('dash-admin-vis-bar');
  const chipsWrap = document.getElementById('dash-vis-chips');
  const sumEl = document.getElementById('dash-vis-summary');
  const onCount = DASHBOARD_CHART_META.filter((c) => vis[c.key]).length;
  if (bar) bar.classList.toggle('hidden', !isAdmin);
  if (sumEl) sumEl.textContent = `${onCount}/${DASHBOARD_CHART_META.length} đang bật`;
  if (chipsWrap && isAdmin) {
    chipsWrap.innerHTML = DASHBOARD_CHART_META.map((c) => {
      const on = vis[c.key];
      return `<button type="button" class="dash-vis-chip ${on ? '' : 'is-off'}" data-dash-vis-chip="${escapeHtml(c.key)}" title="Bấm để ${on ? 'ẩn' : 'hiện'} với các tài khoản khác">${on ? '👁' : '🙈'} ${escapeHtml(c.label)}</button>`;
    }).join('');
    chipsWrap.querySelectorAll('[data-dash-vis-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.dashVisChip;
        saveDashboardVisibility({ ...state.dashboardVisibility, [k]: !state.dashboardVisibility[k] }, k);
      });
    });
  }

  for (const c of DASHBOARD_CHART_META) {
    const card = document.getElementById(c.cardId);
    const on = vis[c.key];
    if (card) {
      if (isAdmin) {
        // Admin always sees every card (dashed/faded when off) so they can inspect & re-enable it.
        if (c.key !== 'unitComp') card.classList.remove('hidden');
        card.classList.toggle('dash-chart-hidden-admin', !on);
      } else {
        card.classList.remove('dash-chart-hidden-admin');
        card.classList.toggle('hidden', !on);
      }
    }
    document.querySelectorAll(`[data-dash-vis-key="${c.key}"]`).forEach((btn) => {
      btn.classList.toggle('hidden', !isAdmin);
      btn.classList.toggle('is-off', !on);
      btn.textContent = on ? '👁 Đang hiện' : '🙈 Đang ẩn TK khác';
      btn.title = on
        ? 'Đang hiển thị cho mọi tài khoản. Bấm để ẩn với tài khoản khác.'
        : 'Đang ẩn với tài khoản khác (Admin vẫn nhìn thấy). Bấm để bật lại.';
    });
  }

  const row = document.getElementById('dash-row-pct-highlights');
  if (row) {
    const showPct = isAdmin || vis.pct;
    const showHl = isAdmin || vis.highlights;
    row.classList.toggle('hidden', !showPct && !showHl);
    row.classList.toggle('grid-1', (showPct ? 1 : 0) + (showHl ? 1 : 0) === 1);
    row.classList.toggle('grid-2-1', showPct && showHl);
  }
}

async function saveDashboardVisibility(nextVis, changedKey = '') {
  if (!state.user?.isAdmin || OFFLINE) return;
  const normalized = normalizeClientDashVis(nextVis);
  const prev = { ...state.dashboardVisibility };
  state.dashboardVisibility = normalized;
  applyDashboardVisibility();
  try {
    const r = await apiFetch('/api/admin/dashboard-visibility', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dashboardVisibility: normalized }),
    });
    state.dashboardVisibility = normalizeClientDashVis(r.dashboardVisibility || normalized);
    applyDashboardVisibility();
    if (changedKey) {
      const meta = DASHBOARD_CHART_META.find((c) => c.key === changedKey);
      const label = meta?.label || changedKey;
      showToast(state.dashboardVisibility[changedKey]
        ? `Đã bật hiển thị "${label}" cho các tài khoản khác.`
        : `Đã ẩn "${label}" với các tài khoản khác (Admin vẫn thấy).`);
    } else {
      const onCnt = DASHBOARD_CHART_META.filter((c) => state.dashboardVisibility[c.key]).length;
      showToast(`Đã cập nhật hiển thị biểu đồ Tab 1: ${onCnt}/${DASHBOARD_CHART_META.length} đang bật.`);
    }
  } catch (err) {
    state.dashboardVisibility = prev;
    applyDashboardVisibility();
    showToast(err.message, 'error');
  }
}

function computeUnitComparison() {
  const byU = {};
  const ensure = (u) => {
    if (!byU[u]) byU[u] = { unit: u, label: TREASURY_UNIT_NAMES[u] || u.toUpperCase(), cnt: 0, khv: 0, tt: 0 };
    return byU[u];
  };

  // Rule: payment at a unit carries that project's KHV to the paying unit (no double-counting NV1 vs PGD).
  const pgdPayByCode = new Map();
  for (const p of state.projects) {
    const u = p.unit || 'nv1';
    if (u === 'nv1' || !p.code) continue;
    const adj = Number(state.manualAdj[projKey(p)] || 0);
    const tt = (p.tt25 || 0) + (p.tt26 || 0) + adj;
    if (Math.abs(tt) > 1e-9) {
      if (!pgdPayByCode.has(p.code)) pgdPayByCode.set(p.code, []);
      pgdPayByCode.get(p.code).push({ unit: u, absTt: Math.abs(tt) });
    }
  }

  for (const p of state.projects) {
    const u = p.unit || 'nv1';
    const adj = Number(state.manualAdj[projKey(p)] || 0);
    const khv = (p.khv25 || 0) + (p.khv26 || 0);
    const tt = (p.tt25 || 0) + (p.tt26 || 0) + adj;
    if (u === 'nv1' && p.code && pgdPayByCode.has(p.code)) {
      const payers = pgdPayByCode.get(p.code);
      const totAbs = payers.reduce((s, x) => s + x.absTt, 0);
      if (totAbs > 0) {
        payers.forEach((payer) => {
          const share = khv * (payer.absTt / totAbs);
          ensure(payer.unit).khv += share;
        });
      } else {
        ensure(payers[0].unit).khv += khv;
      }
      // Do not double-count project count or NV1 copy of TT when payment occurred at a PGD.
      continue;
    }
    const slot = ensure(u);
    slot.cnt++;
    slot.khv += khv;
    slot.tt += tt;
  }

  const order = ['nv1', 'nv3', 'nv4', 'gd1', 'gd2', 'gd3', 'gd4', 'gd5', 'gd6', 'gd7', 'gd8'];
  return order.filter((u) => byU[u]).map((u) => byU[u]);
}

// ================= ROLE-AWARE UI & HEADER =================
function applyRoleUI() {
  const u = state.user;
  if (!u) return;
  const roleBadge = document.getElementById('hdr-role-badge');
  roleBadge.classList.remove('hidden', 'role-admin', 'role-aggregator', 'role-specialist', 'role-leader');
  if (u.isAdmin) { roleBadge.textContent = 'Quản trị viên'; roleBadge.classList.add('role-admin'); }
  else if (u.isAggregator) { roleBadge.textContent = 'Tổng hợp'; roleBadge.classList.add('role-aggregator'); }
  else if (u.isLeader) { roleBadge.textContent = 'Lãnh đạo'; roleBadge.classList.add('role-leader'); }
  else { roleBadge.textContent = 'Chuyên viên'; roleBadge.classList.add('role-specialist'); }

  document.getElementById('btn-admin-modal').classList.toggle('hidden', !u.isAdmin || Boolean(OFFLINE));
  document.getElementById('nav-tab-process')?.classList.toggle('hidden', !canAccessTab('process'));
  document.getElementById('nav-tab-reconcile')?.classList.toggle('hidden', !canAccessTab('reconcile'));
  document.getElementById('nav-tab-docs')?.classList.toggle('hidden', !canAccessTab('docs'));
  document.getElementById('nav-tab-demo')?.classList.toggle('hidden', !canAccessTab('demo'));
  document.getElementById('tabmis-admin-banner')?.classList.toggle('hidden', !u.isAdmin);
  document.getElementById('tabmis-oda-card')?.classList.toggle('hidden', !u.isAdmin);
  document.getElementById('tabmis-adv-cross-card')?.classList.toggle('hidden', !u.isAdmin);
  document.querySelectorAll('.tabmis-admin-col').forEach((el) => el.classList.toggle('hidden', !u.isAdmin));
  document.getElementById('proc-khv-card').classList.toggle('hidden', !canUpload('khv') || Boolean(OFFLINE));
  document.getElementById('proc-specialist-banner').classList.toggle('hidden', !u.isSpecialist);
  document.querySelectorAll('.admin-only-btn').forEach((b) => b.classList.toggle('hidden', (!u.isAdmin && !u.isAggregator) || Boolean(OFFLINE)));

  // Per-tool upload/preview permission gating for Aggregator role
  const toggleBtn = (id, type) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !canUpload(type) || Boolean(OFFLINE && type !== 'tabmis'));
  };
  toggleBtn('btn-dtkb-apply', 'dtkb');
  toggleBtn('btn-gdn-apply', 'gdn');
  toggleBtn('btn-tabmis-apply', 'tabmis');
  toggleBtn('btn-thbc-apply', 'thbc');
  toggleBtn('btn-adv-apply', 'advances');

  const canEditKhv = canUpload('khv');
  ['btn-khv-add-qd', 'btn-khv-add-src', 'btn-khv-add-proj', 'btn-khv-save-sync', 'btn-khv-apply-merges'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !canEditKhv);
  });

  // Period commentary editable for Admin & Leader
  const canEditPeriod = u.isAdmin || u.isLeader;
  document.getElementById('btn-save-period-note').classList.toggle('hidden', !canEditPeriod);
  document.getElementById('period-commentary').readOnly = !canEditPeriod;
  document.getElementById('period-recommendations').readOnly = !canEditPeriod;

  applyDashboardVisibility();
}

function syncHeaderAndControls() {
  const yr = state.activeYear;
  const uLbl = UNIT_LABELS[state.outputUnit];
  document.getElementById('global-output-unit').value = String(state.outputUnit);
  document.querySelectorAll('.unit-lbl').forEach((el) => (el.textContent = uLbl));

  const yrSel = document.getElementById('global-year');
  yrSel.innerHTML = state.availableYears.map((y) => {
    const st = state.yearMeta[y]?.status === 'closed' ? ' (Đã đóng)' : '';
    return `<option value="${y}" ${y === yr ? 'selected' : ''}>${y}${st}</option>`;
  }).join('');

  const unitsRaw = state.meta.units?.length ? state.meta.units : DEFAULT_UNITS_META;
  const units = unitsRaw.map((u) => ({
    ...u,
    label: String(u.label || u.id).replace(/\s*\(Khớp KHV chuẩn\)/gi, ''),
  }));
  if (!units.some((u) => u.id === state.activeUnit)) state.activeUnit = units[0].id;
  const uSel = document.getElementById('global-unit');
  uSel.innerHTML = units.map((u) => `<option value="${u.id}" ${u.id === state.activeUnit ? 'selected' : ''}>${escapeHtml(u.label)}</option>`).join('');

  const curUnitObj = units.find((u) => u.id === state.activeUnit) || units[0];
  const scoped = getScopedProjects();
  const invCnt = new Set(scoped.map((p) => p.investor).filter((inv) => inv && !isFakeUnitInvestorClient(inv))).size;
  const advCnt = getScopedAdvancesLive().length;
  const winText = state.meta.tracking_window || state.yearMeta[yr]?.tracking_window || `01/01/${yr} – 28/02/${yr + 1}`;
  const unitSuffix = curUnitObj?.id === 'ALL' ? 'Thái Nguyên' : (curUnitObj?.label || state.activeUnit);
  document.getElementById('hdr-unit-badge').textContent = `KBNN Khu vực VII - NV 1 · ${unitSuffix} · Niên độ ${yr}`;
  const winEl = document.getElementById('hdr-window-badge');
  if (winEl) {
    const closedTag = (state.meta.status === 'closed' || state.yearMeta[yr]?.status === 'closed') ? ' (Đã dừng)' : '';
    winEl.textContent = `Khung: ${winText}${closedTag}`;
  }
  document.getElementById('hdr-date-badge').textContent = `Số liệu: ${state.reportDate}`;
  document.getElementById('hdr-counts-badge').textContent = `${invCnt} CĐT · ${scoped.length} dự án · ${advCnt} nhóm tạm ứng`;
  document.getElementById('hop-btn-cur').textContent = `2. KHV ${yr}`;
  document.getElementById('hop-report-date').value = state.reportDate;
  document.getElementById('snap-date-input').value = state.reportDate;
  document.getElementById('adv-ref-date').value = state.advRefDate || state.meta.advance_ref_date || `${yr}-12-24`;
  document.getElementById('period-note-date-lbl').textContent = state.reportDate;
  const upYrLbl = document.getElementById('proc-uploads-year-lbl');
  if (upYrLbl) upYrLbl.textContent = String(yr);
}

// ================= TAB 1: DASHBOARD =================
function populateDashFilters() {
  const scoped = getScopedProjects();
  const invSel = document.getElementById('dash-investor');
  const curInv = invSel.value || 'ALL';
  const present = [...new Set(scoped.map((p) => p.investor).filter((inv) => inv && !isFakeUnitInvestorClient(inv)))];
  const ordered = [
    ...state.investorsOrder.filter((i) => present.includes(i)),
    ...present.filter((i) => !state.investorsOrder.includes(i)),
  ];
  invSel.innerHTML =
    `<option value="ALL">Tất cả Chủ đầu tư (${ordered.length})</option>` +
    ordered.map((i) => `<option value="${escapeHtml(i)}">${escapeHtml(i)}</option>`).join('');
  invSel.value = ordered.includes(curInv) ? curInv : 'ALL';
  populateDashProjectSelect();
}
function populateDashProjectSelect() {
  const inv = document.getElementById('dash-investor').value;
  const projSel = document.getElementById('dash-project');
  const cur = projSel.value || 'ALL';
  const list = getScopedProjects()
    .filter((p) => inv === 'ALL' || p.investor === inv)
    .sort(compareProjectCodeAsc);
  projSel.innerHTML =
    `<option value="ALL">Tất cả dự án (${list.length})</option>` +
    list.map((p) => `<option value="${escapeHtml(projKey(p))}">${escapeHtml(p.code ? `[${p.code}] ` : '')}${escapeHtml(p.name.length > 68 ? p.name.slice(0, 68) + '…' : p.name)}</option>`).join('');
  if ([...projSel.options].some((o) => o.value === cur)) projSel.value = cur;
  else projSel.value = 'ALL';
}
function heatCell(tt, khv) {
  if (!khv || Math.abs(khv) < 1e-9) return `<td class="center"><span class="heat-box heat-na">—</span></td>`;
  const p = (tt / khv) * 100;
  const cls = p >= 80 ? 'heat-hi' : p >= 50 ? 'heat-mid' : p >= 25 ? 'heat-low' : 'heat-bad';
  return `<td class="center"><span class="heat-box ${cls} tabular-nums">${p.toFixed(1)}%</span></td>`;
}

function getSourceBreakdownItems(rows, invFilter, projFilter, srcType) {
  const isScoped = invFilter !== 'ALL' || projFilter !== 'ALL' || state.activeUnit !== 'nv1';
  const dynBreak = { xdcb: 0, ht: 0, dat: 0, xoso: 0, tpcp: 0, duphong: 0, oda: 0, vaylai: 0, other: 0, ctmtqg: 0 };
  if (!isScoped && state.sourceBreakdown) {
    Object.assign(dynBreak, state.sourceBreakdown);
  } else {
    const ctmtMap = getCtmtqgMap();
    rows.forEach((p) => {
      for (const k of ['xdcb', 'ht', 'dat', 'xoso', 'tpcp', 'duphong', 'oda', 'vaylai', 'other']) {
        if (p.src && p.src[k]) dynBreak[k] += p.src[k];
      }
      if (p.code && ctmtMap[p.code]) dynBreak.ctmtqg += ctmtMap[p.code];
    });
  }
  return SOURCE_META.map((m) => ({ ...m, val: dynBreak[m.key] || 0 })).filter((x) => x.val > 0 || srcType === x.key);
}

function getKhvSourceBreakdownItems(rows, srcType) {
  const dynKhv = { xdcb: 0, ht: 0, dat: 0, xoso: 0, tpcp: 0, duphong: 0, oda: 0, vaylai: 0, other: 0, ctmtqg: 0 };
  const ctmtMap = getCtmtqgMap();
  const srcKeys = ['xdcb', 'ht', 'dat', 'xoso', 'tpcp', 'duphong', 'oda', 'vaylai', 'other'];
  rows.forEach((p) => {
    const k25 = Math.max(0, Number(p.khv25) || 0);
    const k26 = Math.max(0, Number(p.khv26) || 0);
    const totP = k25 + k26;
    if (totP <= 0) return;
    if (p.code && ctmtMap[p.code]) dynKhv.ctmtqg += totP;

    // 1. Exact KHV 2026 breakdown from master ledger when available
    if (p.khv_by_src && typeof p.khv_by_src === 'object' && Object.keys(p.khv_by_src).length > 0) {
      for (const k of srcKeys) {
        const v = Number(p.khv_by_src[k] || 0);
        if (v !== 0) dynKhv[k] += v;
      }
      // Allocate KHV kéo dài (k25) proportionally by disbursement src shares or into 'other'
      if (k25 > 0) {
        const sEntries = srcKeys.map((k) => [k, Math.max(0, Number(p.src?.[k] || 0))]).filter(([, v]) => v > 0);
        const sSum = sEntries.reduce((a, [, v]) => a + v, 0);
        if (sSum > 0) sEntries.forEach(([k, v]) => { dynKhv[k] += k25 * (v / sSum); });
        else dynKhv.other += k25;
      }
      return;
    }

    // 2. Fallback for legacy rows without khv_by_src
    const datKhv = Math.min(totP, Math.max(0, p.khv26_dat || 0));
    if (datKhv > 0) dynKhv.dat += datKhv;
    const remKhv = Math.max(0, totP - datKhv);
    if (remKhv <= 0) return;
    const nonDatEntries = ['xdcb', 'ht', 'xoso', 'duphong', 'oda', 'vaylai', 'other']
      .map((k) => [k, Math.max(0, Number(p.src?.[k] || 0))])
      .filter(([, v]) => v > 0);
    const nonDatSum = nonDatEntries.reduce((a, [, v]) => a + v, 0);
    if (nonDatSum > 0) {
      nonDatEntries.forEach(([k, v]) => { dynKhv[k] += remKhv * (v / nonDatSum); });
    } else if ((p.src?.dat || 0) > 0 && datKhv === 0) {
      dynKhv.dat += remKhv;
    } else {
      dynKhv.other += remKhv;
    }
  });
  return SOURCE_META.map((m) => ({ ...m, val: Number((dynKhv[m.key] || 0).toFixed(4)) }))
    .filter((x) => Math.abs(x.val) > 1e-6 || srcType === x.key);
}

function renderDashboard() {
  const invFilter = document.getElementById('dash-investor').value;
  const projFilter = document.getElementById('dash-project').value;
  const planType = document.getElementById('dash-plan-type').value;
  const srcType = document.getElementById('dash-source-type').value;
  const hideZero = document.getElementById('dash-hide-zero').checked;
  const uLbl = UNIT_LABELS[state.outputUnit];
  const ctmtMap = getCtmtqgMap();

  document.getElementById('kpi-khv-sub').textContent = `ĐVT: ${uLbl}`;
  document.getElementById('chart-unit-lbl-1').textContent = `ĐVT: ${uLbl}`;

  const rows = getScopedProjects().filter((p) => (invFilter === 'ALL' || p.investor === invFilter) && (projFilter === 'ALL' || projKey(p) === projFilter));
  let totKhv = 0, totTt = 0, zeroWithTt = 0;
  const byInv = {};
  const slowList = [];
  rows.forEach((p) => {
    const m = getProjectMetrics(p, planType, srcType, ctmtMap);
    if (Math.abs(m.khv) < 1e-9 && Math.abs(m.tt) > 1e-6) zeroWithTt++;
    if (hideZero && Math.abs(m.khv) < 1e-9 && Math.abs(m.tt) < 1e-9) return;
    totKhv += m.khv; totTt += m.tt;
    if (m.khv > 0 && (m.tt / m.khv) < 0.5) slowList.push({ p, m });
    if (!byInv[p.investor]) byInv[p.investor] = { name: p.investor, khv: 0, tt: 0, cnt: 0, kdK: 0, kdT: 0, dK: 0, dT: 0, kK: 0, kT: 0 };
    const g = byInv[p.investor];
    g.khv += m.khv; g.tt += m.tt; g.cnt++;
    g.kdK += p.khv25; g.kdT += p.tt25; g.dK += p.khv26_dat; g.dT += p.tt26_dat; g.kK += p.khv26_khac; g.kT += p.tt26_khac + m.adj;
  });
  const overallPct = totKhv > 0 ? (totTt / totKhv) * 100 : 0;

  document.getElementById('kpi-khv').textContent = fmtNum(totKhv);
  document.getElementById('kpi-tt').textContent = fmtNum(totTt);
  document.getElementById('kpi-rem').textContent = fmtNum(totKhv - totTt);
  document.getElementById('kpi-pct').textContent = totKhv > 0 ? `${overallPct.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%` : '—';
  document.getElementById('kpi-pct-bar').style.width = `${Math.min(Math.max(overallPct, 0), 100)}%`;

  const alertBanner = document.getElementById('dash-alert-banner');
  if (zeroWithTt > 0) {
    alertBanner.classList.remove('hidden');
    document.getElementById('dash-alert-text').textContent = `⚠ Phát hiện ${zeroWithTt} dự án không có KHV (= 0) nhưng vẫn có số liệu thanh toán ≠ 0. Vui lòng kiểm tra ở tab Đối chiếu & So sánh.`;
  } else alertBanner.classList.add('hidden');

  const invList = Object.values(byInv).filter((x) => x.khv > 0 || x.tt > 0);
  const stackMode = state.dashStackMode === 'rem' ? 'rem' : 'khv';
  const groupOther = Boolean(state.dashGroupOther);
  const stackSorted = [...invList].sort((a, b) =>
    stackMode === 'rem'
      ? Math.max(b.khv - b.tt, 0) - Math.max(a.khv - a.tt, 0)
      : b.khv - a.khv
  );
  let stackRows = stackSorted.slice(0, 10);
  if (groupOther && stackSorted.length > 10) {
    const rest = stackSorted.slice(10);
    stackRows = [
      ...stackRows,
      {
        name: `Các CĐT còn lại (${rest.length} đơn vị)`,
        khv: rest.reduce((s, x) => s + x.khv, 0),
        tt: rest.reduce((s, x) => s + x.tt, 0),
      },
    ];
  }
  const stackTitleEl = document.getElementById('dash-stack-title');
  const stackDescEl = document.getElementById('dash-stack-desc');
  if (stackTitleEl) {
    stackTitleEl.textContent = stackMode === 'rem'
      ? 'Số liệu tồn vốn chưa giải ngân theo Chủ đầu tư (Top 10)'
      : 'Số liệu giải ngân theo Chủ đầu tư (Top 10 theo KHV)';
  }
  if (stackDescEl) {
    stackDescEl.textContent = stackMode === 'rem'
      ? 'Xếp hạng các đơn vị còn tồn KHV chưa giải ngân lớn nhất — phục vụ chỉ đạo họp giao ban.'
      : 'Hiển thị đầy đủ tên đơn vị, tổng KHV & tỷ lệ (%) — tự động gộp nhóm nhỏ để tổng KHV đủ 100%.';
  }
  document.getElementById('dash-stack-mode-khv')?.classList.toggle('active', stackMode === 'khv');
  document.getElementById('dash-stack-mode-rem')?.classList.toggle('active', stackMode === 'rem');

  const minKhvBillion = Number(state.dashPctMinKhvBillion ?? 30);
  const minKhvBase = minKhvBillion * (1_000_000_000 / (state.baseUnitFactor || 1_000_000));
  const eligiblePctAll = invList.filter((x) => !isFakeUnitInvestorClient(x.name) && x.khv > 0 && x.khv >= minKhvBase);
  const excludedPctCnt = invList.filter((x) => !isFakeUnitInvestorClient(x.name) && x.khv > 0 && x.khv < minKhvBase).length;
  const topByPct = [...eligiblePctAll].sort((a, b) => (b.tt / b.khv) - (a.tt / a.khv)).slice(0, 10);
  const pctLbl = document.getElementById('dash-pct-min-lbl');
  const pctSub = document.getElementById('dash-pct-sub');
  if (pctLbl) pctLbl.textContent = `${minKhvBillion} tỷ`;
  if (pctSub) {
    pctSub.textContent = minKhvBillion > 0
      ? `Xếp hạng ${eligiblePctAll.length} CĐT có KHV ≥ ${minKhvBillion} tỷ (đã loại ${excludedPctCnt} CĐT vốn nhỏ) · Xanh ≥80% · Teal ≥50% · Cam <50%`
      : 'Đang hiển thị tất cả CĐT có KHV > 0 (gồm cả vốn nhỏ) · Xanh ≥80% · Teal ≥50% · Cam <50%';
  }

  // Use FULL investor name so charts.js wraps it cleanly onto 2–4 lines without truncation
  if (stackMode === 'rem') {
    BCVDTCharts.drawHorizontalMoney(
      document.getElementById('chart-investor-stack'),
      stackRows.map((x) => shortInvName(x.name)),
      stackRows.map((x) => Number(toDisplay(Math.max(x.khv - x.tt, 0)).toFixed(2))),
      uLbl,
      '#d97706'
    );
  } else {
    BCVDTCharts.drawStackedBar(
      document.getElementById('chart-investor-stack'),
      stackRows.map((x) => x.name),
      stackRows.map((x) => Number(toDisplay(x.tt).toFixed(2))),
      stackRows.map((x) => Number(toDisplay(Math.max(x.khv - x.tt, 0)).toFixed(2))),
      uLbl
    );
  }

  // Dual synced donuts: KHV structure + Disbursement structure (center of Disbursement donut shows GN/KHV %)
  const srcAllRaw = getSourceBreakdownItems(rows, invFilter, projFilter, srcType);
  const khvAllRaw = getKhvSourceBreakdownItems(rows, srcType);
  const srcItemsRaw = srcAllRaw.filter((x) => x.key !== 'ctmtqg');
  const khvItemsRaw = khvAllRaw.filter((x) => x.key !== 'ctmtqg');
  const isCtmt = srcType === 'ctmtqg';
  const khvMap = new Map(khvAllRaw.map((x) => [x.key, x.val]));
  const srcMap = new Map(srcAllRaw.map((x) => [x.key, x.val]));
  let donutKhvData, donutSrcData, activeKey, centerKhv, centerSrc, centerSrcRatioText = '';
  if (isCtmt) {
    const kSum = khvItemsRaw.reduce((a, x) => a + x.val, 0);
    const sSum = srcItemsRaw.reduce((a, x) => a + x.val, 0);
    const kCtmt = khvAllRaw.find((x) => x.key === 'ctmtqg')?.val || 0;
    const sCtmt = srcAllRaw.find((x) => x.key === 'ctmtqg')?.val || 0;
    donutKhvData = [
      { key: 'ctmtqg', label: 'CTMTQG (lọc cột R)', color: '#ec4899', val: Number(toDisplay(kCtmt).toFixed(2)) },
      { key: 'non_ctmtqg', label: 'Các nguồn khác (ngoài CTMTQG)', color: '#cbd5e1', val: Number(toDisplay(Math.max(0, kSum - kCtmt)).toFixed(2)) },
    ];
    donutSrcData = [
      { key: 'ctmtqg', label: 'CTMTQG (lọc cột R)', color: '#ec4899', val: Number(toDisplay(sCtmt).toFixed(2)) },
      { key: 'non_ctmtqg', label: 'Các nguồn khác (ngoài CTMTQG)', color: '#cbd5e1', val: Number(toDisplay(Math.max(0, sSum - sCtmt)).toFixed(2)) },
    ];
    activeKey = 'ctmtqg';
    centerKhv = 'CTMTQG';
    centerSrc = 'CTMTQG';
    centerSrcRatioText = kCtmt > 0 ? `${((sCtmt / kCtmt) * 100).toFixed(1)}% KHV` : '—';
  } else {
    donutKhvData = khvItemsRaw.map((x) => ({ ...x, val: Number(toDisplay(x.val).toFixed(2)) }));
    donutSrcData = srcItemsRaw.map((x) => ({ ...x, val: Number(toDisplay(x.val).toFixed(2)) }));
    activeKey = srcType && srcType !== 'ALL' ? srcType : '';
    centerKhv = activeKey ? (SOURCE_META.find((m) => m.key === activeKey)?.label.split('(')[0].trim() || 'KHV') : 'Tổng KHV';
    centerSrc = activeKey ? (SOURCE_META.find((m) => m.key === activeKey)?.label.split('(')[0].trim() || 'Giải ngân') : 'Tỷ lệ GN';
    const denomKhv = activeKey ? (khvMap.get(activeKey) || 0) : totKhv;
    const numerTt = activeKey ? (srcMap.get(activeKey) || 0) : totTt;
    centerSrcRatioText = denomKhv > 0 ? `${((numerTt / denomKhv) * 100).toFixed(1)}% KHV` : '—';
  }
  const toggleSource = (k) => {
    if (!k || k === 'non_ctmtqg') return;
    const sel = document.getElementById('dash-source-type');
    sel.value = sel.value === k ? 'ALL' : k;
    renderDashboard();
  };

  BCVDTCharts.drawDonut(document.getElementById('chart-khv-donut'), donutKhvData, centerKhv, uLbl, toggleSource, activeKey);
  BCVDTCharts.drawDonut(document.getElementById('chart-source-donut'), donutSrcData, centerSrc, uLbl, toggleSource, activeKey, centerSrcRatioText);

  const clrBtn = document.getElementById('btn-clear-src-filter');
  if (clrBtn) clrBtn.classList.toggle('hidden', !activeKey);

  const mergedKeys = DRILL_SOURCES.filter((m) => khvItemsRaw.some((x) => x.key === m.key) || srcItemsRaw.some((x) => x.key === m.key));
  const displayRows = isCtmt
    ? [SOURCE_META.find((m) => m.key === 'ctmtqg'), ...mergedKeys].filter(Boolean)
    : mergedKeys;
  document.getElementById('source-breakdown-list').innerHTML =
    `<div class="breakdown-row breakdown-row-head"><span>Nguồn vốn</span><span class="num">KHV</span><span class="num">Giải ngân</span><span class="num">Tỷ lệ</span></div>` +
    displayRows.map((m) => {
      const kv = khvMap.get(m.key) || 0;
      const sv = srcMap.get(m.key) || 0;
      const cls = activeKey ? (activeKey === m.key ? 'is-active' : 'is-dim') : '';
      return `<div class="breakdown-row ${cls}" data-pick-src="${escapeHtml(m.key)}">
        <span style="display:flex;align-items:center;gap:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><span class="breakdown-dot" style="background:${m.color}"></span>${escapeHtml(m.label)}</span>
        <span class="num tabular-nums">${fmtNum(kv)}</span>
        <strong class="num text-teal tabular-nums">${fmtNum(sv)}</strong>
        <span class="num tabular-nums" style="font-size:10.5px;">${kv > 0 ? `${((sv / kv) * 100).toFixed(1)}%` : '—'}</span>
      </div>`;
    }).join('');
  document.querySelectorAll('[data-pick-src]').forEach((el) => el.addEventListener('click', () => toggleSource(el.dataset.pickSrc)));

  const snaps = [...state.snapshots].sort((a, b) => a.date.split('/').reverse().join('').localeCompare(b.date.split('/').reverse().join('')));
  BCVDTCharts.drawLine(
    document.getElementById('chart-timeseries'),
    snaps.map((s) => s.date),
    snaps.map((s) => (s.khv > 0 ? Number(((s.tt / s.khv) * 100).toFixed(2)) : 0)),
    95
  );
  document.getElementById('snap-list').innerHTML = snaps
    .map((s) => `<span class="snap-chip"><strong>${escapeHtml(s.date)}</strong>: ${s.khv > 0 ? ((s.tt / s.khv) * 100).toFixed(2) : '0'}% ${snaps.length > 1 ? `<button data-del-snap="${escapeHtml(s.id)}" type="button">×</button>` : ''}</span>`)
    .join('');
  document.querySelectorAll('[data-del-snap]').forEach((b) =>
    b.addEventListener('click', () => {
      state.snapshots = state.snapshots.filter((s) => s.id !== b.dataset.delSnap);
      persistWorkspace(); renderDashboard(); showToast('Đã xóa mốc thời gian.');
    })
  );

  BCVDTCharts.drawHorizontalPct(
    document.getElementById('chart-investor-pct'),
    topByPct.map((x) => shortInvName(x.name)),
    topByPct.map((x) => Number(((x.tt / x.khv) * 100).toFixed(2)))
  );

  const lowInv = [...invList].filter((x) => !isFakeUnitInvestorClient(x.name) && x.khv > 0 && (x.tt / x.khv) < 0.5).sort((a, b) => (b.khv - b.tt) - (a.khv - a.tt)).slice(0, 5);
  document.getElementById('dash-highlights').innerHTML = `
    <div class="hl-box hl-teal">
      <div style="font-weight:700;margin-bottom:4px;">Đơn vị dẫn đầu tỷ lệ giải ngân</div>
      <div>${topByPct[0] ? `${escapeHtml(topByPct[0].name)} — <strong>${((topByPct[0].tt / topByPct[0].khv) * 100).toFixed(2)}%</strong>` : '—'}</div>
    </div>
    <div class="hl-box hl-amber">
      <div style="font-weight:700;margin-bottom:4px;">Các CĐT còn tồn vốn lớn (&lt;50%)</div>
      <div>${lowInv.length ? lowInv.map((x) => `<div style="margin-bottom:6px;">• <strong>${escapeHtml(x.name)}</strong><br/><span style="margin-left:10px;">${((x.tt / x.khv) * 100).toFixed(2)}% · còn lại ${fmtNum(x.khv - x.tt)} ${uLbl}</span></div>`).join('') : 'Tất cả đơn vị có KHV đều đạt ≥ 50%.'}</div>
    </div>
  `;

  const hmList = [...invList]
    .filter((x) => !isFakeUnitInvestorClient(x.name))
    .sort((a, b) => (b.khv ? b.tt / b.khv : -1) - (a.khv ? a.tt / a.khv : -1));
  document.getElementById('heatmap-tbody').innerHTML = hmList
    .map((x, idx) => `<tr><td class="center text-muted tabular-nums">${idx + 1}</td><td style="font-weight:600;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(x.name)}">${escapeHtml(shortInvName(x.name))}</td><td class="num" style="font-weight:600;">${fmtNum(x.khv)}</td>${heatCell(x.tt, x.khv)}${heatCell(x.dT, x.dK)}${heatCell(x.kT, x.kK)}${heatCell(x.kdT, x.kdK)}</tr>`)
    .join('');

  // Unit comparison (NV1 & PGDs)
  const unitComp = computeUnitComparison();
  const unitCard = document.getElementById('dash-unit-comp-card');
  const unitTfoot = document.getElementById('unit-comp-tfoot');
  if (unitComp.length > 1) {
    unitCard.classList.remove('hidden');
    BCVDTCharts.drawUnitComparison(
      document.getElementById('chart-unit-comp'),
      unitComp.map((x) => ({ label: x.label.replace('KV VII - ', ''), khv: toDisplay(x.khv), tt: toDisplay(x.tt) })),
      uLbl
    );
    document.getElementById('unit-comp-tbody').innerHTML = unitComp
      .map((x) => `<tr><td style="font-weight:600;">${escapeHtml(x.label)}</td><td class="center tabular-nums">${x.cnt}</td><td class="num">${fmtNum(x.khv)}</td><td class="num text-teal" style="font-weight:600;">${fmtNum(x.tt)}</td><td class="num" style="font-weight:700;">${x.khv > 0 ? fmtPct(x.tt, x.khv) : '<span class="pill pill-indigo">Ngoài KHV</span>'}</td></tr>`)
      .join('');
    if (unitTfoot) {
      const totCnt = unitComp.reduce((s, x) => s + x.cnt, 0);
      const totKhvU = unitComp.reduce((s, x) => s + x.khv, 0);
      const totTtU = unitComp.reduce((s, x) => s + x.tt, 0);
      unitTfoot.innerHTML = `<tr style="background:#f8fafc;font-weight:700;"><td>Tổng cộng (${unitComp.length} đơn vị)</td><td class="center tabular-nums">${totCnt}</td><td class="num">${fmtNum(totKhvU)}</td><td class="num text-teal">${fmtNum(totTtU)}</td><td class="num">${totKhvU > 0 ? fmtPct(totTtU, totKhvU) : '—'}</td></tr>`;
    }
  } else {
    unitCard.classList.add('hidden');
    if (unitTfoot) unitTfoot.innerHTML = '';
  }

  // Top 10 Slow Projects (<50% sorted by largest remaining KHV)
  const topSlow = slowList.sort((a, b) => b.m.rem - a.m.rem).slice(0, 10);
  document.getElementById('slow-projects-tbody').innerHTML = topSlow
    .map(({ p, m }, idx) => `<tr><td class="center text-muted">${idx + 1}</td><td style="font-weight:600;">${escapeHtml(p.name)}</td><td class="mono">${escapeHtml(p.code || '—')}</td><td>${escapeHtml(shortInvName(p.investor))}</td><td class="num">${fmtNum(m.khv)}</td><td class="num text-teal">${fmtNum(m.tt)}</td><td class="num text-rose" style="font-weight:700;">${fmtNum(m.rem)}</td><td class="num text-amber" style="font-weight:700;">${fmtPct(m.tt, m.khv)}</td></tr>`)
    .join('') || `<tr><td colspan="8" class="center text-muted" style="padding:16px;">Không có dự án nào có KHV > 0 giải ngân dưới 50%.</td></tr>`;

  // Period notes for current reportDate
  const pNote = state.periodNotes[state.reportDate] || {};
  document.getElementById('period-commentary').value = pNote.commentary || '';
  document.getElementById('period-recommendations').value = pNote.recommendations || '';
  document.getElementById('period-note-meta').textContent = pNote.updatedBy
    ? `Cập nhật gần nhất bởi ${pNote.updatedBy} lúc ${new Date(pNote.updatedAt).toLocaleString('vi-VN')}`
    : 'Hiển thị tự động trên Slide 4 khi trình chiếu và in PDF A4 ngang.';

  applyDashboardVisibility();
}

// ================= TAB 2: BÁO CÁO GIẢI NGÂN (100% CROSS-TAB PARITY) =================
function renderSummary() {
  const yr = state.activeYear, q = normKey(document.getElementById('sum-search').value);
  const sortBy = document.getElementById('sum-sort').value, hideZero = document.getElementById('sum-hide-zero').checked;
  const uLbl = UNIT_LABELS[state.outputUnit];
  const thead = document.getElementById('sum-thead'), tbody = document.getElementById('sum-tbody');
  document.getElementById('sum-view-inv').classList.toggle('active', state.sumView === 'inv');
  document.getElementById('sum-view-proj').classList.toggle('active', state.sumView === 'proj');
  document.getElementById('sum-expand-controls')?.classList.toggle('hidden', state.sumView !== 'inv');

  if (state.sumView === 'inv') {
    const scopedByInv = new Map();
    getScopedProjects().forEach((p) => {
      if (isFakeUnitInvestorClient(p.investor)) return;
      const m = getProjectMetrics(p, 'ALL', 'ALL');
      if (hideZero && Math.abs(m.khv) < 1e-9 && Math.abs(m.tt) < 1e-9) return;
      if (!scopedByInv.has(p.investor)) scopedByInv.set(p.investor, []);
      scopedByInv.get(p.investor).push({ p, m });
    });
    for (const arr of scopedByInv.values()) arr.sort((a, b) => compareProjectCodeAsc(a.p, b.p));

    let list = getInvestorTotals(hideZero).filter((x) => {
      if (!q) return true;
      if (normKey(x.name).includes(q)) return true;
      const children = scopedByInv.get(x.name) || [];
      return children.some(({ p }) => normKey(`${p.name} ${p.code}`).includes(q));
    });
    if (sortBy === 'pct_desc') list.sort((a, b) => b.pct - a.pct);
    else if (sortBy === 'khv_desc') list.sort((a, b) => b.totKhv - a.totKhv);
    else if (sortBy === 'rem_desc') list.sort((a, b) => b.rem - a.rem);
    else if (sortBy === 'tt_desc') list.sort((a, b) => b.totTt - a.totTt);
    else if (sortBy === 'code_asc') {
      list.sort((a, b) => {
        const fa = (scopedByInv.get(a.name) || [])[0]?.p;
        const fb = (scopedByInv.get(b.name) || [])[0]?.p;
        return compareProjectCodeAsc(fa || { name: a.name }, fb || { name: b.name });
      });
    }
    const s = list.reduce((a, x) => ({ cnt: a.cnt + x.cnt, kd: a.kd + x.khvKd, k26: a.k26 + x.khv26, tkd: a.tkd + x.ttKd, t26: a.t26 + x.tt26 }), { cnt: 0, kd: 0, k26: 0, tkd: 0, t26: 0 });
    thead.innerHTML = `<tr><th class="center">TT</th><th>Tên Chủ đầu tư / Dự án</th><th class="center">Số DA / Mã DA</th><th class="num">Tổng KHV (${uLbl})</th><th class="num">KHV Kéo dài</th><th class="num">KHV ${yr}</th><th class="num">Tổng TT (${uLbl})</th><th class="num">Còn lại</th><th class="num">Tỷ lệ</th></tr>`;
    let html = `<tr class="row-total"><td></td><td>TỔNG SỐ</td><td class="center tabular-nums">${s.cnt}</td><td class="num">${fmtNum(s.kd + s.k26)}</td><td class="num">${fmtNum(s.kd)}</td><td class="num">${fmtNum(s.k26)}</td><td class="num text-teal">${fmtNum(s.tkd + s.t26)}</td><td class="num">${fmtNum((s.kd + s.k26) - (s.tkd + s.t26))}</td><td class="num text-teal">${fmtPct(s.tkd + s.t26, s.kd + s.k26)}</td></tr>`;
    list.forEach((x, idx) => {
      const children = (scopedByInv.get(x.name) || []).filter(({ p }) => !q || normKey(x.name).includes(q) || normKey(`${p.name} ${p.code}`).includes(q));
      const isOpen = state.expandedSummaryInvs.has(x.name) || (Boolean(q) && !normKey(x.name).includes(q));
      html += `<tr class="row-group sum-inv-toggle" data-inv="${escapeHtml(x.name)}" style="cursor:pointer;" title="Bấm để mở rộng / thu gọn danh sách dự án">
        <td class="center text-muted">${idx + 1}</td>
        <td style="font-weight:600;"><span style="display:inline-block;width:16px;color:#0f766e;">${isOpen ? '▼' : '▶'}</span>${escapeHtml(x.name)}</td>
        <td class="center tabular-nums"><span class="pill pill-slate">${x.cnt} DA</span></td>
        <td class="num" style="font-weight:600;">${fmtNum(x.totKhv)}</td>
        <td class="num">${fmtNum(x.khvKd)}</td>
        <td class="num">${fmtNum(x.khv26)}</td>
        <td class="num text-teal" style="font-weight:600;">${fmtNum(x.totTt)}</td>
        <td class="num">${fmtNum(x.rem)}</td>
        <td class="num ${x.pct >= 0.8 ? 'text-emerald' : x.pct >= 0.5 ? 'text-teal' : 'text-amber'}" style="font-weight:700;">${fmtPct(x.totTt, x.totKhv)}</td>
      </tr>`;
      if (isOpen) {
        children.forEach(({ p, m }, pi) => {
          const w = Math.abs(m.khv) < 1e-9 && Math.abs(m.tt) > 1e-6;
          html += `<tr class="${w ? 'row-warn' : ''}" style="background:#fcfcfd;">
            <td class="center text-muted" style="font-size:11px;">${idx + 1}.${pi + 1}</td>
            <td style="padding-left:26px;font-size:12.5px;">${escapeHtml(p.name)}${w ? ' <span class="pill pill-rose">Chưa có KHV</span>' : ''}</td>
            <td class="center mono" style="font-size:11.5px;">${escapeHtml(p.code || '—')}</td>
            <td class="num">${fmtNum(m.khv)}</td>
            <td class="num">${fmtNum(p.khv25)}</td>
            <td class="num">${fmtNum(p.khv26)}</td>
            <td class="num text-teal">${fmtNum(m.tt)}</td>
            <td class="num">${fmtNum(m.rem)}</td>
            <td class="num">${fmtPct(m.tt, m.khv)}</td>
          </tr>`;
        });
      }
    });
    tbody.innerHTML = html;
    tbody.querySelectorAll('.sum-inv-toggle').forEach((tr) => {
      tr.addEventListener('click', () => {
        const inv = tr.dataset.inv;
        if (state.expandedSummaryInvs.has(inv)) state.expandedSummaryInvs.delete(inv);
        else state.expandedSummaryInvs.add(inv);
        renderSummary();
      });
    });
  } else {
    let list = getScopedProjects()
      .map((p) => ({ p, m: getProjectMetrics(p, 'ALL', 'ALL') }))
      .filter(({ p, m }) => (!hideZero || Math.abs(m.khv) > 1e-9 || Math.abs(m.tt) > 1e-9) && (!q || normKey(`${p.name} ${p.code} ${p.investor}`).includes(q)));
    if (sortBy === 'code_asc') list.sort((a, b) => compareProjectCodeAsc(a.p, b.p));
    else if (sortBy === 'pct_desc') list.sort((a, b) => (b.m.pct ?? -1) - (a.m.pct ?? -1));
    else if (sortBy === 'khv_desc') list.sort((a, b) => b.m.khv - a.m.khv);
    else if (sortBy === 'rem_desc') list.sort((a, b) => b.m.rem - a.m.rem);
    else if (sortBy === 'tt_desc') list.sort((a, b) => b.m.tt - a.m.tt);
    thead.innerHTML = `<tr><th class="center">TT</th><th>Tên dự án</th><th>Mã DA</th><th>Chủ đầu tư</th><th class="num">Tổng KHV (${uLbl})</th><th class="num">Tổng TT (${uLbl})</th><th class="num">Còn lại</th><th class="num">Tỷ lệ</th></tr>`;
    tbody.innerHTML = list.map(({ p, m }, idx) => {
      const w = Math.abs(m.khv) < 1e-9 && Math.abs(m.tt) > 1e-6;
      return `<tr class="${w ? 'row-warn' : ''}"><td class="center text-muted">${idx + 1}</td><td style="font-weight:600;">${escapeHtml(p.name)}${p.outsideKhv ? ` <span class="pill pill-indigo">${escapeHtml(p.unit.toUpperCase())}</span>` : ''}${w ? ` <span class="pill pill-rose">Chưa có KHV</span>` : ''}</td><td class="mono">${escapeHtml(p.code || '—')}</td><td>${escapeHtml(p.investor)}</td><td class="num">${fmtNum(m.khv)}</td><td class="num text-teal" style="font-weight:600;">${fmtNum(m.tt)}</td><td class="num">${fmtNum(m.rem)}</td><td class="num" style="font-weight:700;">${fmtPct(m.tt, m.khv)}</td></tr>`;
    }).join('');
  }
}

function buildGroupsOrdered(filterFn) {
  const scoped = getScopedProjects(), map = {};
  scoped.forEach((p) => {
    if (!filterFn(p)) return;
    const inv = (!p.investor || isFakeUnitInvestorClient(p.investor)) ? 'Chưa xác định CĐT' : p.investor;
    if (!map[inv]) map[inv] = [];
    map[inv].push(p);
  });
  Object.values(map).forEach((arr) => arr.sort(compareProjectCodeAsc));
  const order = [...state.investorsOrder.filter((k) => !isFakeUnitInvestorClient(k)), ...Object.keys(map).filter((k) => !state.investorsOrder.includes(k))];
  return order.filter((inv) => map[inv] && map[inv].length).map((inv) => [inv, map[inv]]);
}
function matchHopSourceMode(p, ctmtMap = null) {
  const mode = document.getElementById('hop-source-mode').value;
  if (mode === 'ALL') return true;
  if (mode === 'ctmtqg') return Boolean(p.code && (ctmtMap ? ctmtMap[p.code] : getCtmtqgMap()[p.code]));
  if (mode === 'dat') return Math.abs(p.khv26_dat) > 1e-6 || Math.abs(p.tt26_dat) > 1e-6 || (p.src && p.src.dat > 0);
  return Boolean(p.src && Math.abs(p.src[mode] || 0) > 1e-6);
}
function pTt26Adj(p) { return (p.tt26 || 0) + Number(state.manualAdj[projKey(p)] || 0); }

function renderHop() {
  const yr = state.activeYear, uLbl = UNIT_LABELS[state.outputUnit];
  const dStr = document.getElementById('hop-report-date').value || state.reportDate;
  const srcModeLbl = document.getElementById('hop-source-mode').selectedOptions[0].text;
  const ctmtMap = getCtmtqgMap();
  const hideZeroKhv = Boolean(document.getElementById('hop-hide-zero')?.checked);
  state.reportDate = dStr;
  document.querySelectorAll('.hop-tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.hopView === state.hopView));
  document.getElementById('hop-expand-controls')?.classList.toggle('hidden', state.hopView === 'inth');
  const thead = document.getElementById('hop-thead'), tbody = document.getElementById('hop-tbody');
  const bindHopGroupToggles = () => {
    tbody.querySelectorAll('.hop-inv-toggle').forEach((tr) => {
      tr.addEventListener('click', () => {
        const inv = tr.dataset.inv;
        if (state.collapsedHopInvs.has(inv)) state.collapsedHopInvs.delete(inv);
        else state.collapsedHopInvs.add(inv);
        renderHop();
      });
    });
  };

  if (state.hopView === 'kd') {
    document.getElementById('hop-preview-title').textContent = `BÁO CÁO SỐ LIỆU GIẢI NGÂN KHV KÉO DÀI (${yr - 1} → ${yr})`;
    document.getElementById('hop-preview-sub').textContent = `(Số liệu đến ngày ${dStr}) — Nguồn: ${srcModeLbl} — ĐVT: ${uLbl}`;
    const groups = buildGroupsOrdered((p) => matchHopSourceMode(p, ctmtMap) && (hideZeroKhv ? Math.abs(p.khv25) > 1e-9 : (Math.abs(p.khv25) > 1e-9 || Math.abs(p.tt25) > 1e-9)));
    const tk = groups.flatMap((g) => g[1]).reduce((a, p) => a + p.khv25, 0);
    const tt = groups.flatMap((g) => g[1]).reduce((a, p) => a + p.tt25, 0);
    thead.innerHTML = `<tr><th class="center">TT</th><th>Dự án / Chủ đầu tư</th><th class="center">Mã DA</th><th class="num">KHV kéo dài</th><th class="num">Thanh toán KD</th><th class="num">Còn lại</th><th class="num">Tỷ lệ</th><th>Ghi chú</th></tr>`;
    let html = `<tr class="row-total"><td></td><td>TỔNG SỐ</td><td></td><td class="num">${fmtNum(tk)}</td><td class="num text-teal">${fmtNum(tt)}</td><td class="num">${fmtNum(tk - tt)}</td><td class="num text-teal">${fmtPct(tt, tk)}</td><td></td></tr>`;
    groups.forEach(([inv, arr], gi) => {
      const gk = arr.reduce((a, p) => a + p.khv25, 0), gt = arr.reduce((a, p) => a + p.tt25, 0);
      const isCollapsed = state.collapsedHopInvs.has(inv);
      html += `<tr class="row-group hop-inv-toggle" data-inv="${escapeHtml(inv)}" style="cursor:pointer;" title="Bấm để mở rộng / thu gọn các dự án"><td class="center">${gi + 1}</td><td><span style="display:inline-block;width:16px;color:#0f766e;">${isCollapsed ? '▶' : '▼'}</span>${escapeHtml(inv)} <span class="pill pill-slate" style="margin-left:4px;">${arr.length} DA</span></td><td></td><td class="num">${fmtNum(gk)}</td><td class="num">${fmtNum(gt)}</td><td class="num">${fmtNum(gk - gt)}</td><td class="num">${fmtPct(gt, gk)}</td><td></td></tr>`;
      if (!isCollapsed) {
        arr.forEach((p, pi) => { html += `<tr><td class="center text-muted">${pi + 1}</td><td style="padding-left:24px;">${escapeHtml(p.name)}</td><td class="center mono">${escapeHtml(p.code || '')}</td><td class="num">${fmtNum(p.khv25)}</td><td class="num">${fmtNum(p.tt25)}</td><td class="num">${fmtNum(p.khv25 - p.tt25)}</td><td class="num">${fmtPct(p.tt25, p.khv25)}</td><td class="text-muted">${escapeHtml(state.manualNote[projKey(p)] || p.note || '')}</td></tr>`; });
      }
    });
    tbody.innerHTML = html;
    bindHopGroupToggles();
  } else if (state.hopView === 'cur') {
    document.getElementById('hop-preview-title').textContent = `BÁO CÁO SỐ LIỆU GIẢI NGÂN KHV NĂM ${yr}`;
    document.getElementById('hop-preview-sub').textContent = `(Số liệu đến ngày ${dStr}) — Nguồn: ${srcModeLbl} — ĐVT: ${uLbl}`;
    const groups = buildGroupsOrdered((p) => matchHopSourceMode(p, ctmtMap) && (hideZeroKhv ? Math.abs(p.khv26) > 1e-9 : (Math.abs(p.khv26) > 1e-9 || Math.abs(pTt26Adj(p)) > 1e-9)));
    const tot = groups.flatMap((g) => g[1]).reduce((a, p) => {
      const t26 = pTt26Adj(p), tk = p.tt26_khac + Number(state.manualAdj[projKey(p)] || 0);
      return { k: a.k + p.khv26, kd: a.kd + p.khv26_dat, kk: a.kk + p.khv26_khac, t: a.t + t26, td: a.td + p.tt26_dat, tk: a.tk + tk };
    }, { k: 0, kd: 0, kk: 0, t: 0, td: 0, tk: 0 });
    thead.innerHTML = `<tr><th rowspan="2" class="center">TT</th><th rowspan="2">Dự án / Chủ đầu tư</th><th rowspan="2" class="center">Mã DA</th><th colspan="3" class="center">KHV ${yr}</th><th colspan="3" class="center bg-teal-soft">Thanh toán ${yr}</th><th colspan="3" class="center bg-amber-soft">Còn lại</th><th rowspan="2" class="num">Tỷ lệ</th></tr><tr><th class="num">Tổng</th><th class="num">Đất</th><th class="num">Khác</th><th class="num bg-teal-soft">Tổng</th><th class="num bg-teal-soft">Đất</th><th class="num bg-teal-soft">Khác</th><th class="num bg-amber-soft">Tổng</th><th class="num bg-amber-soft">Đất</th><th class="num bg-amber-soft">Khác</th></tr>`;
    let html = `<tr class="row-total"><td></td><td>TỔNG SỐ</td><td></td><td class="num">${fmtNum(tot.k)}</td><td class="num">${fmtNum(tot.kd)}</td><td class="num">${fmtNum(tot.kk)}</td><td class="num text-teal">${fmtNum(tot.t)}</td><td class="num">${fmtNum(tot.td)}</td><td class="num">${fmtNum(tot.tk)}</td><td class="num">${fmtNum(tot.k - tot.t)}</td><td class="num">${fmtNum(tot.kd - tot.td)}</td><td class="num">${fmtNum(tot.kk - tot.tk)}</td><td class="num text-teal">${fmtPct(tot.t, tot.k)}</td></tr>`;
    groups.forEach(([inv, arr], gi) => {
      const g = arr.reduce((a, p) => {
        const t26 = pTt26Adj(p), tk = p.tt26_khac + Number(state.manualAdj[projKey(p)] || 0);
        return { k: a.k + p.khv26, kd: a.kd + p.khv26_dat, kk: a.kk + p.khv26_khac, t: a.t + t26, td: a.td + p.tt26_dat, tk: a.tk + tk };
      }, { k: 0, kd: 0, kk: 0, t: 0, td: 0, tk: 0 });
      const isCollapsed = state.collapsedHopInvs.has(inv);
      html += `<tr class="row-group hop-inv-toggle" data-inv="${escapeHtml(inv)}" style="cursor:pointer;" title="Bấm để mở rộng / thu gọn các dự án"><td class="center">${gi + 1}</td><td><span style="display:inline-block;width:16px;color:#0f766e;">${isCollapsed ? '▶' : '▼'}</span>${escapeHtml(inv)} <span class="pill pill-slate" style="margin-left:4px;">${arr.length} DA</span></td><td></td><td class="num">${fmtNum(g.k)}</td><td class="num">${fmtNum(g.kd)}</td><td class="num">${fmtNum(g.kk)}</td><td class="num">${fmtNum(g.t)}</td><td class="num">${fmtNum(g.td)}</td><td class="num">${fmtNum(g.tk)}</td><td class="num">${fmtNum(g.k - g.t)}</td><td class="num">${fmtNum(g.kd - g.td)}</td><td class="num">${fmtNum(g.kk - g.tk)}</td><td class="num">${fmtPct(g.t, g.k)}</td></tr>`;
      if (!isCollapsed) {
        arr.forEach((p, pi) => {
          const t26 = pTt26Adj(p), tk = p.tt26_khac + Number(state.manualAdj[projKey(p)] || 0);
          html += `<tr><td class="center text-muted">${pi + 1}</td><td style="padding-left:24px;">${escapeHtml(p.name)}</td><td class="center mono">${escapeHtml(p.code || '')}</td><td class="num">${fmtNum(p.khv26)}</td><td class="num">${fmtNum(p.khv26_dat)}</td><td class="num">${fmtNum(p.khv26_khac)}</td><td class="num">${fmtNum(t26)}</td><td class="num">${fmtNum(p.tt26_dat)}</td><td class="num">${fmtNum(tk)}</td><td class="num">${fmtNum(p.khv26 - t26)}</td><td class="num">${fmtNum(p.khv26_dat - p.tt26_dat)}</td><td class="num">${fmtNum(p.khv26_khac - tk)}</td><td class="num">${fmtPct(t26, p.khv26)}</td></tr>`;
        });
      }
    });
    tbody.innerHTML = html;
    bindHopGroupToggles();
  } else if (state.hopView === 'in') {
    document.getElementById('hop-preview-title').textContent = `CHI TIẾT GIẢI NGÂN TỪNG DỰ ÁN NĂM ${yr}`;
    document.getElementById('hop-preview-sub').textContent = `(Số liệu đến ngày ${dStr}) — Nguồn: ${srcModeLbl} — ĐVT: ${uLbl}`;
    const groups = buildGroupsOrdered((p) => matchHopSourceMode(p, ctmtMap) && (!hideZeroKhv || Math.abs(p.khv25 + p.khv26) > 1e-9));
    const tot = groups.flatMap((g) => g[1]).reduce((a, p) => ({ kd: a.kd + p.khv25, k26: a.k26 + p.khv26, tkd: a.tkd + p.tt25, t26: a.t26 + pTt26Adj(p) }), { kd: 0, k26: 0, tkd: 0, t26: 0 });
    thead.innerHTML = `<tr><th rowspan="2" class="center">TT</th><th rowspan="2">Dự án / Chủ đầu tư</th><th rowspan="2" class="center">Mã DA</th><th rowspan="2" class="num">KH ĐTC ${yr}</th><th colspan="2" class="center">Trong đó</th><th rowspan="2" class="num">Tổng TT</th><th colspan="2" class="center bg-teal-soft">Trong đó</th><th rowspan="2" class="num">Tỷ lệ</th><th rowspan="2">Ghi chú</th></tr><tr><th class="num">KHV KD</th><th class="num">KHV ${yr}</th><th class="num bg-teal-soft">TT KD</th><th class="num bg-teal-soft">TT ${yr}</th></tr>`;
    let html = `<tr class="row-total"><td></td><td>TỔNG SỐ</td><td></td><td class="num">${fmtNum(tot.kd + tot.k26)}</td><td class="num">${fmtNum(tot.kd)}</td><td class="num">${fmtNum(tot.k26)}</td><td class="num text-teal">${fmtNum(tot.tkd + tot.t26)}</td><td class="num">${fmtNum(tot.tkd)}</td><td class="num">${fmtNum(tot.t26)}</td><td class="num text-teal">${fmtPct(tot.tkd + tot.t26, tot.kd + tot.k26)}</td><td></td></tr>`;
    groups.forEach(([inv, arr], gi) => {
      const g = arr.reduce((a, p) => ({ kd: a.kd + p.khv25, k26: a.k26 + p.khv26, tkd: a.tkd + p.tt25, t26: a.t26 + pTt26Adj(p) }), { kd: 0, k26: 0, tkd: 0, t26: 0 });
      const isCollapsed = state.collapsedHopInvs.has(inv);
      html += `<tr class="row-group hop-inv-toggle" data-inv="${escapeHtml(inv)}" style="cursor:pointer;" title="Bấm để mở rộng / thu gọn các dự án"><td class="center">${gi + 1}</td><td><span style="display:inline-block;width:16px;color:#0f766e;">${isCollapsed ? '▶' : '▼'}</span>${escapeHtml(inv)} <span class="pill pill-slate" style="margin-left:4px;">${arr.length} DA</span></td><td></td><td class="num">${fmtNum(g.kd + g.k26)}</td><td class="num">${fmtNum(g.kd)}</td><td class="num">${fmtNum(g.k26)}</td><td class="num">${fmtNum(g.tkd + g.t26)}</td><td class="num">${fmtNum(g.tkd)}</td><td class="num">${fmtNum(g.t26)}</td><td class="num">${fmtPct(g.tkd + g.t26, g.kd + g.k26)}</td><td></td></tr>`;
      if (!isCollapsed) {
        arr.forEach((p, pi) => {
          const t26 = pTt26Adj(p);
          html += `<tr><td class="center text-muted">${pi + 1}</td><td style="padding-left:24px;">${escapeHtml(p.name)}</td><td class="center mono">${escapeHtml(p.code || '')}</td><td class="num">${fmtNum(p.khv25 + p.khv26)}</td><td class="num">${fmtNum(p.khv25)}</td><td class="num">${fmtNum(p.khv26)}</td><td class="num">${fmtNum(p.tt25 + t26)}</td><td class="num">${fmtNum(p.tt25)}</td><td class="num">${fmtNum(t26)}</td><td class="num">${fmtPct(p.tt25 + t26, p.khv25 + p.khv26)}</td><td class="text-muted">${escapeHtml(state.manualNote[projKey(p)] || p.note || '')}</td></tr>`;
        });
      }
    });
    tbody.innerHTML = html;
    bindHopGroupToggles();
  } else {
    document.getElementById('hop-preview-title').textContent = `TỔNG HỢP GIẢI NGÂN THEO CHỦ ĐẦU TƯ NĂM ${yr}`;
    document.getElementById('hop-preview-sub').textContent = `(Số liệu đến ngày ${dStr}) — Nguồn: ${srcModeLbl} — ĐVT: ${uLbl}`;
    const list = getInvestorTotals(true, (p) => matchHopSourceMode(p, ctmtMap) && (!hideZeroKhv || Math.abs(p.khv25 + p.khv26) > 1e-9))
      .filter((x) => !hideZeroKhv || Math.abs(x.totKhv) > 1e-9)
      .sort((a, b) => b.pct - a.pct);
    const s = list.reduce((a, x) => ({ cnt: a.cnt + x.cnt, kd: a.kd + x.khvKd, k26: a.k26 + x.khv26, tkd: a.tkd + x.ttKd, t26: a.t26 + x.tt26 }), { cnt: 0, kd: 0, k26: 0, tkd: 0, t26: 0 });
    thead.innerHTML = `<tr><th rowspan="2" class="center">TT</th><th rowspan="2">Tên cơ quan, đơn vị</th><th rowspan="2" class="center">Số DA</th><th rowspan="2" class="num">Tổng KH ${yr}</th><th colspan="2" class="center">Trong đó</th><th rowspan="2" class="num">Tổng TT</th><th colspan="2" class="center bg-teal-soft">Trong đó</th><th rowspan="2" class="num">Tỷ lệ</th></tr><tr><th class="num">KHV KD</th><th class="num">KHV ${yr}</th><th class="num bg-teal-soft">TT KD</th><th class="num bg-teal-soft">TT ${yr}</th></tr>`;
    tbody.innerHTML =
      `<tr class="row-total"><td></td><td>TỔNG SỐ</td><td class="center">${s.cnt}</td><td class="num">${fmtNum(s.kd + s.k26)}</td><td class="num">${fmtNum(s.kd)}</td><td class="num">${fmtNum(s.k26)}</td><td class="num text-teal">${fmtNum(s.tkd + s.t26)}</td><td class="num">${fmtNum(s.tkd)}</td><td class="num">${fmtNum(s.t26)}</td><td class="num text-teal">${fmtPct(s.tkd + s.t26, s.kd + s.k26)}</td></tr>` +
      list.map((x, idx) => `<tr><td class="center text-muted">${idx + 1}</td><td style="font-weight:600;">${escapeHtml(x.name)}</td><td class="center">${x.cnt}</td><td class="num">${fmtNum(x.totKhv)}</td><td class="num">${fmtNum(x.khvKd)}</td><td class="num">${fmtNum(x.khv26)}</td><td class="num text-teal" style="font-weight:600;">${fmtNum(x.totTt)}</td><td class="num">${fmtNum(x.ttKd)}</td><td class="num">${fmtNum(x.tt26)}</td><td class="num" style="font-weight:700;">${fmtPct(x.totTt, x.totKhv)}</td></tr>`).join('');
  }
}

function exportAll4SheetsWorkbook() {
  const yr = state.activeYear, dStr = document.getElementById('hop-report-date').value || state.reportDate;
  const uLbl = UNIT_LABELS[state.outputUnit];
  const ctmtMap = getCtmtqgMap();
  const hideZeroKhv = Boolean(document.getElementById('hop-hide-zero')?.checked);
  const f = (v) => Number(toDisplay(v).toFixed(state.outputUnit >= 1000000000 ? 4 : 2));
  const r2 = (t, k) => (k ? Number((t / k).toFixed(4)) : 0);

  // ---- Sheet 1: KHVKD (8 cols: 0..7) ----
  const kdGroups = buildGroupsOrdered((p) => matchHopSourceMode(p, ctmtMap) && (hideZeroKhv ? Math.abs(p.khv25) > 1e-9 : (Math.abs(p.khv25) > 1e-9 || Math.abs(p.tt25) > 1e-9)));
  const kdTot = kdGroups.flatMap((g) => g[1]).reduce((a, p) => ({ k: a.k + p.khv25, t: a.t + p.tt25 }), { k: 0, t: 0 });
  const aoaKD = [
    ['KHO BẠC NHÀ NƯỚC'],
    ['KHO BẠC NHÀ NƯỚC KHU VỰC VII'],
    [''],
    ['BÁO CÁO SỐ LIỆU GIẢI NGÂN KẾ HOẠCH VỐN KÉO DÀI NGÂN SÁCH TỈNH'],
    [`(Số liệu đến ngày ${dStr})`],
    ['', '', '', '', '', '', '', `ĐVT: ${uLbl}`],
    ['TT', 'Dự án/Chương trình/Nhiệm vụ/ Tên cơ quan, đơn vị sử dụng vốn', 'Mã dự án', 'KHV kéo dài', 'Thanh toán KHV kéo dài', 'KHV còn lại', 'Tỷ lệ giải ngân', 'Ghi chú'],
    ['', 'TỔNG SỐ', '', f(kdTot.k), f(kdTot.t), f(kdTot.k - kdTot.t), r2(kdTot.t, kdTot.k), ''],
  ];
  const kdGroupRows = [];
  kdGroups.forEach(([inv, arr], gi) => {
    const g = arr.reduce((a, p) => ({ k: a.k + p.khv25, t: a.t + p.tt25 }), { k: 0, t: 0 });
    kdGroupRows.push(aoaKD.length);
    aoaKD.push([gi + 1, inv, '', f(g.k), f(g.t), f(g.k - g.t), r2(g.t, g.k), '']);
    arr.forEach((p, pi) => aoaKD.push([pi + 1, p.name, p.code || '', f(p.khv25), f(p.tt25), f(p.khv25 - p.tt25), r2(p.tt25, p.khv25), state.manualNote[projKey(p)] || p.note || '']));
  });

  // ---- Sheet 2: KHV{yr} (14 cols: 0..13) ----
  const curGroups = buildGroupsOrdered((p) => matchHopSourceMode(p, ctmtMap) && (hideZeroKhv ? Math.abs(p.khv26) > 1e-9 : (Math.abs(p.khv26) > 1e-9 || Math.abs(pTt26Adj(p)) > 1e-9)));
  const curTot = curGroups.flatMap((g) => g[1]).reduce((a, p) => {
    const t26 = pTt26Adj(p), tk = p.tt26_khac + Number(state.manualAdj[projKey(p)] || 0);
    return { k: a.k + p.khv26, kd: a.kd + p.khv26_dat, kk: a.kk + p.khv26_khac, t: a.t + t26, td: a.td + p.tt26_dat, tk: a.tk + tk };
  }, { k: 0, kd: 0, kk: 0, t: 0, td: 0, tk: 0 });
  const aoaCur = [
    ['KHO BẠC NHÀ NƯỚC'],
    ['KHO BẠC NHÀ NƯỚC KHU VỰC VII'],
    [''],
    [`BÁO CÁO SỐ LIỆU GIẢI NGÂN KẾ HOẠCH VỐN ${yr} NGÂN SÁCH TỈNH THÁI NGUYÊN`],
    [`(Số liệu đến ngày ${dStr})`],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', `ĐVT: ${uLbl}`],
    ['TT', 'Dự án/Chương trình/Nhiệm vụ/ Tên cơ quan, đơn vị sử dụng vốn', 'Mã dự án', `KHV năm ${yr}`, 'Trong đó', '', `Thanh toán KH năm ${yr}`, 'Trong đó', '', 'KHV còn lại', 'Trong đó', '', 'Tỷ lệ giải ngân', 'Ghi chú'],
    ['', '', '', '', 'Nguồn đất', 'Nguồn khác', '', 'Nguồn đất', 'Nguồn khác', '', 'Nguồn đất', 'Nguồn khác', '', ''],
    ['', 'TỔNG SỐ', '', f(curTot.k), f(curTot.kd), f(curTot.kk), f(curTot.t), f(curTot.td), f(curTot.tk), f(curTot.k - curTot.t), f(curTot.kd - curTot.td), f(curTot.kk - curTot.tk), r2(curTot.t, curTot.k), ''],
  ];
  const curGroupRows = [];
  curGroups.forEach(([inv, arr], gi) => {
    const g = arr.reduce((a, p) => {
      const t26 = pTt26Adj(p), tk = p.tt26_khac + Number(state.manualAdj[projKey(p)] || 0);
      return { k: a.k + p.khv26, kd: a.kd + p.khv26_dat, kk: a.kk + p.khv26_khac, t: a.t + t26, td: a.td + p.tt26_dat, tk: a.tk + tk };
    }, { k: 0, kd: 0, kk: 0, t: 0, td: 0, tk: 0 });
    curGroupRows.push(aoaCur.length);
    aoaCur.push([gi + 1, inv, '', f(g.k), f(g.kd), f(g.kk), f(g.t), f(g.td), f(g.tk), f(g.k - g.t), f(g.kd - g.td), f(g.kk - g.tk), r2(g.t, g.k), '']);
    arr.forEach((p, pi) => {
      const t26 = pTt26Adj(p), tk = p.tt26_khac + Number(state.manualAdj[projKey(p)] || 0);
      aoaCur.push([pi + 1, p.name, p.code || '', f(p.khv26), f(p.khv26_dat), f(p.khv26_khac), f(t26), f(p.tt26_dat), f(tk), f(p.khv26 - t26), f(p.khv26_dat - p.tt26_dat), f(p.khv26_khac - tk), r2(t26, p.khv26), state.manualNote[projKey(p)] || p.note || '']);
    });
  });

  // ---- Sheet 3: in (11 cols: 0..10) ----
  const inGroups = buildGroupsOrdered((p) => matchHopSourceMode(p, ctmtMap) && (!hideZeroKhv || Math.abs(p.khv25 + p.khv26) > 1e-9));
  const inTot = inGroups.flatMap((g) => g[1]).reduce((a, p) => ({ kd: a.kd + p.khv25, k26: a.k26 + p.khv26, tkd: a.tkd + p.tt25, t26: a.t26 + pTt26Adj(p) }), { kd: 0, k26: 0, tkd: 0, t26: 0 });
  const aoaIn = [
    ['KHO BẠC NHÀ NƯỚC'],
    ['KHO BẠC NHÀ NƯỚC KHU VỰC VII'],
    [''],
    [`BÁO CÁO SỐ LIỆU GIẢI NGÂN KẾ HOẠCH VỐN ${yr} (CHI TIẾT THEO TỪNG DỰ ÁN)`],
    [`(Số liệu đến ngày ${dStr})`],
    ['', '', '', '', '', '', '', '', '', '', `ĐVT: ${uLbl}`],
    ['TT', 'Dự án/Chương trình/Nhiệm vụ/ Tên đơn vị', 'Mã dự án', `Kế hoạch ĐTC năm ${yr}`, 'Trong đó', '', 'Tổng thanh toán', 'Trong đó', '', 'Tỷ lệ giải ngân', 'Ghi chú'],
    ['', '', '', '', 'KHV kéo dài', `KHV năm ${yr}`, '', 'Thanh toán KHV KD', `Thanh toán KH ${yr}`, '', ''],
    ['', 'TỔNG SỐ', '', f(inTot.kd + inTot.k26), f(inTot.kd), f(inTot.k26), f(inTot.tkd + inTot.t26), f(inTot.tkd), f(inTot.t26), r2(inTot.tkd + inTot.t26, inTot.kd + inTot.k26), ''],
  ];
  const inGroupRows = [];
  inGroups.forEach(([inv, arr], gi) => {
    const g = arr.reduce((a, p) => ({ kd: a.kd + p.khv25, k26: a.k26 + p.khv26, tkd: a.tkd + p.tt25, t26: a.t26 + pTt26Adj(p) }), { kd: 0, k26: 0, tkd: 0, t26: 0 });
    inGroupRows.push(aoaIn.length);
    aoaIn.push([gi + 1, inv, '', f(g.kd + g.k26), f(g.kd), f(g.k26), f(g.tkd + g.t26), f(g.tkd), f(g.t26), r2(g.tkd + g.t26, g.kd + g.k26), '']);
    arr.forEach((p, pi) => {
      const t26 = pTt26Adj(p);
      aoaIn.push([pi + 1, p.name, p.code || '', f(p.khv25 + p.khv26), f(p.khv25), f(p.khv26), f(p.tt25 + t26), f(p.tt25), f(t26), r2(p.tt25 + t26, p.khv25 + p.khv26), state.manualNote[projKey(p)] || p.note || '']);
    });
  });

  // ---- Sheet 4: in th (10 cols: 0..9) ----
  const invTotals = getInvestorTotals(true, (p) => matchHopSourceMode(p, ctmtMap) && (!hideZeroKhv || Math.abs(p.khv25 + p.khv26) > 1e-9))
    .filter((x) => !hideZeroKhv || Math.abs(x.totKhv) > 1e-9)
    .sort((a, b) => b.pct - a.pct);
  const s = invTotals.reduce((a, x) => ({ cnt: a.cnt + x.cnt, kd: a.kd + x.khvKd, k26: a.k26 + x.khv26, tkd: a.tkd + x.ttKd, t26: a.t26 + x.tt26 }), { cnt: 0, kd: 0, k26: 0, tkd: 0, t26: 0 });
  const aoaInTh = [
    ['KHO BẠC NHÀ NƯỚC'],
    ['KHO BẠC NHÀ NƯỚC KHU VỰC VII'],
    [''],
    ['TỔNG HỢP GIẢI NGÂN THEO CHỦ ĐẦU TƯ NGUỒN VỐN NGÂN SÁCH TỈNH THÁI NGUYÊN'],
    [`(Số liệu đến ngày ${dStr})`],
    ['', '', '', '', '', '', '', '', '', `ĐVT: ${uLbl}`],
    ['TT', 'Tên cơ quan, đơn vị', 'Số lượng dự án', `Tổng kế hoạch được giao ${yr}`, 'Trong đó', '', 'Tổng thanh toán', 'Trong đó', '', 'Tỷ lệ'],
    ['', '', '', '', 'KHV kéo dài', `KHV năm ${yr}`, '', 'Thanh toán KHV KD', `Thanh toán KH ${yr}`, ''],
    ['', 'TỔNG SỐ', s.cnt, f(s.kd + s.k26), f(s.kd), f(s.k26), f(s.tkd + s.t26), f(s.tkd), f(s.t26), r2(s.tkd + s.t26, s.kd + s.k26)],
    ...invTotals.map((x, idx) => [idx + 1, x.name, x.cnt, f(x.totKhv), f(x.khvKd), f(x.khv26), f(x.totTt), f(x.ttKd), f(x.tt26), r2(x.totTt, x.totKhv)]),
  ];

  exportMultiSheetExcel([
    {
      name: 'KHVKD', rows: aoaKD, tableStartRow: 6,
      orgRows: [0, 1], titleRows: [3], subtitleRows: [4], unitRows: [5],
      headerRows: [6], totalRows: [7], groupRows: kdGroupRows,
      centerCols: [0, 2], moneyCols: [3, 4, 5], pctCols: [6], intMoney: false,
      merges: [{ r1: 3, c1: 0, r2: 3, c2: 7 }, { r1: 4, c1: 0, r2: 4, c2: 7 }],
      colWidths: [6, 52, 12, 16, 16, 16, 12, 24],
      freezeRow: 7, landscape: true,
    },
    {
      name: `KHV${yr}`, rows: aoaCur, tableStartRow: 6,
      orgRows: [0, 1], titleRows: [3], subtitleRows: [4], unitRows: [5],
      headerRows: [6, 7], totalRows: [8], groupRows: curGroupRows,
      centerCols: [0, 2], moneyCols: [3, 4, 5, 6, 7, 8, 9, 10, 11], pctCols: [12], intMoney: false,
      merges: [
        { r1: 3, c1: 0, r2: 3, c2: 13 }, { r1: 4, c1: 0, r2: 4, c2: 13 },
        { r1: 6, c1: 0, r2: 7, c2: 0 }, { r1: 6, c1: 1, r2: 7, c2: 1 }, { r1: 6, c1: 2, r2: 7, c2: 2 },
        { r1: 6, c1: 3, r2: 7, c2: 3 }, { r1: 6, c1: 4, r2: 6, c2: 5 },
        { r1: 6, c1: 6, r2: 7, c2: 6 }, { r1: 6, c1: 7, r2: 6, c2: 8 },
        { r1: 6, c1: 9, r2: 7, c2: 9 }, { r1: 6, c1: 10, r2: 6, c2: 11 },
        { r1: 6, c1: 12, r2: 7, c2: 12 }, { r1: 6, c1: 13, r2: 7, c2: 13 },
      ],
      colWidths: [6, 50, 12, 14, 14, 14, 14, 14, 14, 14, 14, 14, 11, 20],
      freezeRow: 8, landscape: true,
    },
    {
      name: 'in', rows: aoaIn, tableStartRow: 6,
      orgRows: [0, 1], titleRows: [3], subtitleRows: [4], unitRows: [5],
      headerRows: [6, 7], totalRows: [8], groupRows: inGroupRows,
      centerCols: [0, 2], moneyCols: [3, 4, 5, 6, 7, 8], pctCols: [9], intMoney: false,
      merges: [
        { r1: 3, c1: 0, r2: 3, c2: 10 }, { r1: 4, c1: 0, r2: 4, c2: 10 },
        { r1: 6, c1: 0, r2: 7, c2: 0 }, { r1: 6, c1: 1, r2: 7, c2: 1 }, { r1: 6, c1: 2, r2: 7, c2: 2 },
        { r1: 6, c1: 3, r2: 7, c2: 3 }, { r1: 6, c1: 4, r2: 6, c2: 5 },
        { r1: 6, c1: 6, r2: 7, c2: 6 }, { r1: 6, c1: 7, r2: 6, c2: 8 },
        { r1: 6, c1: 9, r2: 7, c2: 9 }, { r1: 6, c1: 10, r2: 7, c2: 10 },
      ],
      colWidths: [6, 52, 12, 16, 15, 15, 16, 15, 15, 12, 22],
      freezeRow: 8, landscape: true,
    },
    {
      name: 'in th', rows: aoaInTh, tableStartRow: 6,
      orgRows: [0, 1], titleRows: [3], subtitleRows: [4], unitRows: [5],
      headerRows: [6, 7], totalRows: [8],
      centerCols: [0, 2], moneyCols: [3, 4, 5, 6, 7, 8], pctCols: [9], intMoney: false,
      merges: [
        { r1: 3, c1: 0, r2: 3, c2: 9 }, { r1: 4, c1: 0, r2: 4, c2: 9 },
        { r1: 6, c1: 0, r2: 7, c2: 0 }, { r1: 6, c1: 1, r2: 7, c2: 1 }, { r1: 6, c1: 2, r2: 7, c2: 2 },
        { r1: 6, c1: 3, r2: 7, c2: 3 }, { r1: 6, c1: 4, r2: 6, c2: 5 },
        { r1: 6, c1: 6, r2: 7, c2: 6 }, { r1: 6, c1: 7, r2: 6, c2: 8 },
        { r1: 6, c1: 9, r2: 7, c2: 9 },
      ],
      colWidths: [6, 48, 12, 16, 15, 15, 16, 15, 15, 12],
      freezeRow: 8, landscape: true,
    },
  ], `BCVDT_Bao_cao_Hop_${yr}_${dStr.replace(/\//g, '_')}.xlsx`);
  showToast('Đã xuất thành công file Excel Báo cáo Họp (.xlsx chuẩn 4 sheet, tương thích Office 2016+)!');
}

// ================= TAB 3: DƯ TẠM ỨNG 3-6-9 (REAL-TIME DATE + CHARTS + 2-SHEET EXCEL) =================
function getFilteredAdvances() {
  const bucket = document.getElementById('adv-bucket').value;
  const fHm = normKey(document.getElementById('adv-flt-hm').value);
  const fNdkt = normKey(document.getElementById('adv-flt-ndkt').value);
  const q = normKey(document.getElementById('adv-search').value);
  const only9251 = document.getElementById('adv-only-9251').checked;
  const showZero = Boolean(document.getElementById('adv-show-zero')?.checked);

  return getScopedAdvancesLive(showZero).filter((r) => {
    if (!showZero && r.du === 0) return false;
    if (only9251 && !r.is9251) return false;
    if (bucket === 'U3' && r.u3 <= 0) return false;
    if (bucket === 'M36' && (r.m36c + r.m36p) <= 0) return false;
    if (bucket === 'M69' && (r.m69c + r.m69p) <= 0) return false;
    if (bucket === 'O9' && (r.o9c + r.o9p) <= 0) return false;
    if (bucket === 'GTE3' && (r.m36c + r.m36p + r.m69c + r.m69p + r.o9c + r.o9p) <= 0) return false;
    if (fHm) {
      if (fHm === 'trong') { if (r.hmTm) return false; }
      else if (!normKey(r.hmTm).includes(fHm)) return false;
    }
    if (fNdkt && !normKey(r.maNDKT).includes(fNdkt)) return false;
    if (q && !normKey(`${r.maDA} ${r.tenDA} ${r.investor || ''} ${r.hmTm} ${r.namKHV || ''} ${r.maNDKT} ${r.ngayBD}`).includes(q)) return false;
    return true;
  });
}

function getPurgeCandidatesLocal() {
  const groups = state.advanceGroups || [];
  const today = new Date();
  const byProj = new Map();
  for (const g of groups) {
    const code = String(g.maDA || '').trim();
    if (!code) continue;
    const du = Math.round(Number(g.du) || 0);
    if (!byProj.has(code)) {
      byProj.set(code, { maDA: code, tenDA: g.tenDA || '', totalDu: 0, groupCount: 0, maxSettledAt: '', allHaveSettled: true });
    }
    const p = byProj.get(code);
    p.groupCount++;
    p.totalDu += du;
    if (du !== 0 || !g.settledAt) p.allHaveSettled = false;
    else if (g.settledAt > p.maxSettledAt) p.maxSettledAt = g.settledAt;
  }
  const out = [];
  for (const p of byProj.values()) {
    if (p.totalDu !== 0 || !p.allHaveSettled || !p.maxSettledAt) continue;
    const sd = parseIsoOrVnDate(p.maxSettledAt);
    const daysZero = sd ? Math.floor((today.getTime() - sd.getTime()) / 86400000) : 0;
    if (daysZero >= 365) out.push({ ...p, daysZero });
  }
  return out.sort((a, b) => b.daysZero - a.daysZero);
}

function summarizeAdvancesForCharts(rows) {
  const s = rows.reduce((a, r) => ({
    du: a.du + r.du, u3: a.u3 + r.u3, m36c: a.m36c + r.m36c, m36p: a.m36p + r.m36p,
    m69c: a.m69c + r.m69c, m69p: a.m69p + r.m69p, o9c: a.o9c + r.o9c, o9p: a.o9p + r.o9p,
    cnt9251: a.cnt9251 + (r.is9251 ? 1 : 0),
  }), { du: 0, u3: 0, m36c: 0, m36p: 0, m69c: 0, m69p: 0, o9c: 0, o9p: 0, cnt9251: 0 });

  const byInvO9 = {};
  for (const r of rows) {
    const o9 = (r.o9c || 0) + (r.o9p || 0);
    if (o9 <= 0) continue;
    const inv = r.investor || 'Chưa xác định CĐT';
    byInvO9[inv] = (byInvO9[inv] || 0) + o9;
  }
  const topO9 = Object.entries(byInvO9).sort((a, b) => b[1] - a[1]).slice(0, 10);
  return { s, topO9 };
}

function renderAdvancePendingQueue() {
  const card = document.getElementById('adv-pending-card');
  const body = document.getElementById('adv-pending-body');
  const badge = document.getElementById('adv-pending-badge');
  if (!card || !body || !badge) return;
  const canEdit = canUpload('advances') && !OFFLINE;
  const pend = state.advancePending || { missingHmTm: [], unmatchedYear: [], dcPending: [] };
  const total = (pend.missingHmTm?.length || 0) + (pend.unmatchedYear?.length || 0) + (pend.dcPending?.length || 0);
  card.classList.toggle('hidden', !canEdit || total === 0);
  if (!canEdit || total === 0) return;
  badge.textContent = `${total} mục`;

  const openGroupsByMaDA = new Map();
  for (const g of state.advanceGroups || []) {
    if (!g.maDA || Math.round(Number(g.du) || 0) === 0) continue;
    if (!openGroupsByMaDA.has(String(g.maDA))) openGroupsByMaDA.set(String(g.maDA), []);
    openGroupsByMaDA.get(String(g.maDA)).push(g);
  }

  let html = '';
  if (pend.missingHmTm?.length) {
    html += `<div style="font-weight:700;margin-bottom:4px;color:#312e81;">Thiếu mã HM-TM (Cột I) — ${pend.missingHmTm.length} chứng từ</div>
      <div class="table-wrap-sm" style="margin-bottom:10px;"><table class="data-table"><thead><tr><th>Loại</th><th>Ngày CT</th><th>Số CT</th><th>Mã DA</th><th>NDKT</th><th>Năm</th><th class="num">Số tiền (đ)</th><th>Bổ sung HM-TM</th><th class="center">Bỏ qua</th></tr></thead><tbody>
      ${pend.missingHmTm.map((m) => {
        const opts = (m.suggestions || []).map((sg) => `<option value="${escapeHtml(sg.hmTm)}">${escapeHtml(sg.hmTm)} (${sg.maNDKT}${sg.exactNdkt ? ' ★' : ''})</option>`).join('');
        return `<tr><td>${escapeHtml(m.sheet)}</td><td class="mono">${escapeHtml(m.ngayCT)}</td><td class="mono">${escapeHtml(m.soCT)}</td><td class="mono">${escapeHtml(m.maDA)}</td><td class="center">${escapeHtml(m.maNDKT)}</td><td class="center">${escapeHtml(m.namKHV)}</td><td class="num">${fmtExactVnd(m.amtVnd)}</td><td><input type="text" class="inp inp-sm adv-res-hm" list="hm-dl-${escapeHtml(m.id.replace(/[^a-z0-9]/gi, '_'))}" data-id="${escapeHtml(m.id)}" value="${escapeHtml(m.suggestions?.[0]?.hmTm || '')}" placeholder="Nhập/chọn HM-TM..." style="width:170px;" /><datalist id="hm-dl-${escapeHtml(m.id.replace(/[^a-z0-9]/gi, '_'))}">${opts}</datalist></td><td class="center"><input type="checkbox" class="adv-res-dismiss" data-id="${escapeHtml(m.id)}" /></td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  if (pend.unmatchedYear?.length) {
    html += `<div style="font-weight:700;margin-bottom:4px;color:#b45309;">Hoàn ứng / Nộp trả chưa khớp số dư mốc gốc v6 — ${pend.unmatchedYear.length} chứng từ</div>
      <div class="text-muted" style="font-size:11px;margin-bottom:6px;">Nếu sổ mốc còn dư ở năm khác → chọn <em>Trừ vào năm...</em>. Nếu khoản dư mốc gốc bị thiếu/lệch mã HM-TM → chọn <em>Gán vào khoản dư cùng Mã DA</em> (hệ thống tự điền HM-TM nếu đang trống và giảm trừ). Nếu khoản tạm ứng đã tất toán trước mốc → tích <em>Bỏ qua</em>.</div>
      <div class="table-wrap-sm" style="margin-bottom:10px;"><table class="data-table"><thead><tr><th>Loại</th><th>Ngày CT</th><th>Mã DA / HM-TM</th><th>NDKT</th><th>Năm CT</th><th class="num">Số tiền (đ)</th><th style="min-width:240px;">Hướng xử lý (Chọn năm / Gán khoản dư cùng DA)</th><th class="center">Bỏ qua</th></tr></thead><tbody>
      ${pend.unmatchedYear.map((m) => {
        const hasYears = Array.isArray(m.availableYears) && m.availableYears.length > 0;
        const sameDaGroups = openGroupsByMaDA.get(String(m.maDA || '')) || [];
        let actionHtml = '';
        if (hasYears) {
          actionHtml = `<select class="sel inp-sm adv-res-year" data-id="${escapeHtml(m.id)}"><option value="">— Giữ chờ —</option>${m.availableYears.map((y) => `<option value="${escapeHtml(y)}">Trừ vào năm ${escapeHtml(y)}</option>`).join('')}</select>`;
        } else if (sameDaGroups.length) {
          actionHtml = `<select class="sel inp-sm adv-res-reassign" data-id="${escapeHtml(m.id)}" data-hmtm="${escapeHtml(m.hmTm || '')}">
            <option value="">— Giữ chờ (chưa khớp HM-TM) —</option>
            ${sameDaGroups.map((g) => {
              const gYr = g.namKHV || (g.lots?.[0]?.[2] || m.namKHV || '');
              const lblHm = (!g.hmTm || g.hmTm === g.maDA) ? '(Thiếu HM-TM)' : g.hmTm;
              return `<option value="${escapeHtml(g.key)}||${escapeHtml(gYr)}">Gán → ${escapeHtml(lblHm)} · NDKT ${escapeHtml(g.maNDKT)} (dư ${fmtExactVnd(g.du)})</option>`;
            }).join('')}
          </select>`;
        } else {
          actionHtml = `<span class="text-muted" style="font-size:11px;">Không có số dư mở cùng Mã DA trên sổ v6 → tích <strong>Bỏ qua</strong> nếu đã tất toán</span>`;
        }
        return `<tr><td>${escapeHtml(m.sheet)}</td><td class="mono">${escapeHtml(m.ngayCT)}</td><td class="mono" style="font-size:11px;"><div>${escapeHtml(m.hmTm || '—')}</div><div class="text-muted" style="font-size:10px;">DA: ${escapeHtml(m.maDA || '—')}</div></td><td class="center">${escapeHtml(m.maNDKT)}</td><td class="center">${escapeHtml(m.namKHV)}</td><td class="num">${fmtExactVnd(m.amtVnd)}</td><td>${actionHtml}</td><td class="center"><input type="checkbox" class="adv-res-dismiss" data-id="${escapeHtml(m.id)}" /></td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  if (pend.dcPending?.length) {
    html += `<div style="font-weight:700;margin-bottom:4px;color:#0369a1;">Chứng từ Điều chỉnh (DC) liên quan tạm ứng — ${pend.dcPending.length} chứng từ</div>
      <div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Ngày CT</th><th>Số CT</th><th>HM-TM</th><th>NDKT</th><th>Loại</th><th class="num">Số tiền gốc (đ)</th><th>Xử lý</th></tr></thead><tbody>
      ${pend.dcPending.map((m) => `<tr><td class="mono">${escapeHtml(m.ngayCT)}</td><td class="mono">${escapeHtml(m.soCT)}</td><td class="mono">${escapeHtml(m.hmTm)}</td><td class="center">${escapeHtml(m.maNDKT)}</td><td>${escapeHtml(m.loai)}</td><td class="num">${fmtExactVnd(m.amtVnd)}</td><td><select class="sel inp-sm adv-res-dc" data-id="${escapeHtml(m.id)}"><option value="">— Giữ chờ —</option><option value="signed">Giữ đúng dấu (${m.amtVnd >= 0 ? '+' : '−'})</option><option value="increase">Tăng dư TU (+)</option><option value="reduce">Giảm dư TU (−)</option><option value="skip">Bỏ qua</option></select></td></tr>`).join('')}</tbody></table></div>`;
  }
  body.innerHTML = html;
}

function renderAdvanceMissingHmTm() {
  const card = document.getElementById('adv-missing-hmtm-card');
  const body = document.getElementById('adv-missing-hmtm-body');
  const badge = document.getElementById('adv-missing-hmtm-badge');
  if (!card || !body || !badge) return;
  const canEdit = canUpload('advances') && !OFFLINE;
  const missing = (state.advanceGroups || []).filter((g) => {
    if (Math.round(Number(g.du) || 0) === 0) return false;
    const hm = String(g.hmTm || '').trim();
    return !hm || hm === String(g.maDA || '').trim() || /^chua\s*co|trong/i.test(normKey(hm));
  });
  card.classList.toggle('hidden', !canEdit || missing.length === 0);
  if (!canEdit || missing.length === 0) return;
  badge.textContent = `${missing.length} khoản dư`;

  // Suggest candidate HM-TM codes from existing groups & pending vouchers with same maDA
  const sugByMaDA = new Map();
  const addSug = (maDA, hm) => {
    if (!maDA || !hm || hm === maDA) return;
    if (!sugByMaDA.has(maDA)) sugByMaDA.set(maDA, new Set());
    sugByMaDA.get(maDA).add(hm);
  };
  (state.advanceGroups || []).forEach((g) => addSug(String(g.maDA || ''), String(g.hmTm || '').trim()));
  const pend = state.advancePending || {};
  [...(pend.unmatchedYear || []), ...(pend.dcPending || [])].forEach((v) => addSug(String(v.maDA || ''), String(v.hmTm || '').trim()));

  body.innerHTML = `<div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Mã DA</th><th>Tên dự án</th><th class="center">NDKT</th><th class="num">Dư hiện tại (đ)</th><th style="min-width:240px;">Gán mã HM-TM (gợi ý cùng Mã DA)</th></tr></thead><tbody>
    ${missing.map((g, i) => {
      const sugs = Array.from(sugByMaDA.get(String(g.maDA || '')) || []);
      const dlId = `adv-mh-dl-${i}`;
      return `<tr>
        <td class="mono">${escapeHtml(g.maDA)}</td>
        <td style="font-weight:500;">${escapeHtml(g.tenDA || '')}</td>
        <td class="center mono">${escapeHtml(g.maNDKT || '')}</td>
        <td class="num">${fmtExactVnd(g.du)}</td>
        <td><div style="display:flex;gap:4px;align-items:center;">
          <input type="text" class="inp inp-sm adv-mh-inp" list="${dlId}" data-gkey="${escapeHtml(g.key)}" value="${escapeHtml(sugs[0] || '')}" placeholder="Nhập hoặc chọn HM-TM..." style="flex:1;" />
          <datalist id="${dlId}">${sugs.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('')}</datalist>
          <button type="button" class="btn btn-teal btn-sm adv-mh-save" data-gkey="${escapeHtml(g.key)}">💾 Gán</button>
        </div></td>
      </tr>`;
    }).join('')}
  </tbody></table></div>`;

  body.querySelectorAll('.adv-mh-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const groupKey = btn.dataset.gkey;
      const inp = btn.parentElement?.querySelector('.adv-mh-inp');
      const hmTm = (inp?.value || '').trim();
      if (!hmTm) { showToast('Vui lòng nhập mã HM-TM cần gán.', 'warn'); return; }
      btn.disabled = true;
      try {
        await apiFetch('/api/advances/hmtm', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fiscalYear: state.activeYear, groupKey, hmTm }),
        });
        await loadDatasetForYear(state.activeYear);
        showToast(`Đã gán mã HM-TM "${hmTm}" thành công!`);
      } catch (err) { showToast(err.message, 'error'); } finally { btn.disabled = false; }
    });
  });
}

function renderAdvances() {
  const rows = [...getFilteredAdvances()].sort((a, b) => compareProjectCodeAsc(a, b) || String(a.hmTm || '').localeCompare(String(b.hmTm || '')));
  const openOnlyRows = rows.filter((r) => r.du !== 0);
  const { s, topO9 } = summarizeAdvancesForCharts(openOnlyRows);
  const yr = state.activeYear;
  const uLbl = UNIT_LABELS[state.outputUnit];
  const showSource = Boolean(document.getElementById('adv-show-source')?.checked);
  const canEditInv = canUpload('advances') && !OFFLINE;

  document.querySelectorAll('.adv-src-col').forEach((el) => el.classList.toggle('hidden', !showSource));

  const savedRef = state.meta.advance_ref_date || state.advanceBaseline?.refDate || `${yr}-12-07`;
  const baseRef = state.advanceBaseline?.refDate || savedRef;
  const isSaved = state.advRefDate === savedRef;
  document.getElementById('adv-ref-status').textContent = isSaved
    ? (savedRef === baseRef ? `Mốc gốc (${fmtDateVN(parseIsoOrVnDate(savedRef))})` : `Mốc mặc định (${fmtDateVN(parseIsoOrVnDate(savedRef))})`)
    : `Đang xem thử ${fmtDateVN(parseIsoOrVnDate(state.advRefDate))} (chưa lưu)`;

  const saveRefBtn = document.getElementById('btn-adv-save-refdate');
  if (saveRefBtn) {
    saveRefBtn.classList.toggle('hidden', !state.user?.isAdmin || Boolean(OFFLINE));
    saveRefBtn.disabled = isSaved;
    saveRefBtn.textContent = isSaved ? '✓ Đang là mốc mặc định' : '💾 Lưu mốc chốt';
  }

  const basePill = document.getElementById('adv-baseline-pill');
  if (basePill) {
    basePill.textContent = state.advanceBaseline
      ? `v6 (${fmtDateVN(parseIsoOrVnDate(state.advanceBaseline.refDate))}): ${fmtExactVnd(state.advanceBaseline.totalOpenVnd)} (${state.advanceBaseline.openGroupCount} còn dư / ${state.advanceBaseline.zeroGroupCount || 0} = 0 · cắt CT > ${state.advanceBaseline.maxVoucherDate})`
      : 'Chưa có mốc gốc v6';
  }

  const purgeBtn = document.getElementById('btn-adv-purge-open');
  const purgeCands = getPurgeCandidatesLocal();
  if (purgeBtn) {
    purgeBtn.classList.toggle('hidden', !state.user?.isAdmin || Boolean(OFFLINE) || purgeCands.length === 0);
    if (purgeCands.length) purgeBtn.textContent = `🧹 Dọn ${purgeCands.length} DA = 0 (≥ 1 năm)`;
  }

  renderAdvancePendingQueue();
  renderAdvanceMissingHmTm();

  document.getElementById('adv-kpi-all').textContent = fmtVnd(s.du);
  document.getElementById('adv-kpi-count').textContent = `${openOnlyRows.length.toLocaleString('vi-VN')} nhóm còn dư · ${s.cnt9251} mục NDKT 9251`;
  document.getElementById('adv-kpi-u3').textContent = fmtVnd(s.u3);
  document.getElementById('adv-kpi-36').textContent = fmtVnd(s.m36c + s.m36p);
  document.getElementById('adv-kpi-36-sub').textContent = `${yr}: ${fmtVnd(s.m36c)} · Trước: ${fmtVnd(s.m36p)}`;
  document.getElementById('adv-kpi-69').textContent = fmtVnd(s.m69c + s.m69p);
  document.getElementById('adv-kpi-69-sub').textContent = `${yr}: ${fmtVnd(s.m69c)} · Trước: ${fmtVnd(s.m69p)}`;
  document.getElementById('adv-kpi-o9').textContent = fmtVnd(s.o9c + s.o9p);
  document.getElementById('adv-kpi-o9-sub').textContent = `${yr}: ${fmtVnd(s.o9c)} · Trước: ${fmtVnd(s.o9p)}`;
  document.getElementById('adv-filtered-count').textContent = `Hiển thị ${Math.min(rows.length, 300)} / ${rows.length} dòng (Xuất Excel đủ ${rows.length} dòng)`;

  BCVDTCharts.drawAdvanceAging(document.getElementById('chart-adv-aging'), [
    { label: '< 3 tháng', cur: toDisplayFromVnd(s.u3), prior: 0, colorCur: '#0f766e', colorPrior: '#64748b' },
    { label: '3 – < 6T', cur: toDisplayFromVnd(s.m36c), prior: toDisplayFromVnd(s.m36p), colorCur: '#10b981', colorPrior: '#047857' },
    { label: '6 – < 9T', cur: toDisplayFromVnd(s.m69c), prior: toDisplayFromVnd(s.m69p), colorCur: '#f59e0b', colorPrior: '#b45309' },
    { label: '≥ 9 tháng', cur: toDisplayFromVnd(s.o9c), prior: toDisplayFromVnd(s.o9p), colorCur: '#fb7185', colorPrior: '#be123c' },
  ], uLbl);

  BCVDTCharts.drawHorizontalMoney(
    document.getElementById('chart-adv-top-o9'),
    topO9.map(([inv]) => shortInvName(inv)),
    topO9.map(([, val]) => Number(toDisplayFromVnd(val).toFixed(2))),
    uLbl,
    '#be123c'
  );

  const srcText = (r) => {
    if (r.sources && typeof r.sources === 'object') {
      const entries = Object.entries(r.sources).filter(([, v]) => Math.round(Number(v) || 0) !== 0);
      return entries.map(([k]) => k).join(', ') || '—';
    }
    return r.nguon || '—';
  };

  document.getElementById('adv-tbody').innerHTML = rows.slice(0, 300).map((r) => {
    const isZero = r.du === 0;
    const invVal = r.investor || '';
    const isMissingInv = !invVal || invVal.includes('Chưa xác định');
    const invCell = canEditInv && r.maDA
      ? `<div style="display:flex;gap:3px;align-items:center;"><input type="text" class="adv-inv-inp ${isMissingInv ? 'is-missing' : ''}" data-mada="${escapeHtml(r.maDA)}" value="${escapeHtml(isMissingInv ? '' : invVal)}" placeholder="Nhập CĐT..." /><button class="btn-xs adv-inv-save" data-mada="${escapeHtml(r.maDA)}" type="button" title="Lưu CĐT">💾</button></div>`
      : escapeHtml(shortInvName(invVal || 'Chưa xác định CĐT'));
    const bDu = r.baselineDu !== undefined ? r.baselineDu : r.du;
    return `<tr class="${isZero ? 'row-zero-adv' : ''}">
      <td class="mono" style="font-size:11px;"><div>${escapeHtml(r.hmTm || r.maDA)}</div><div class="text-muted" style="font-size:10px;">DA: ${escapeHtml(r.maDA || '—')}</div></td>
      <td style="font-weight:600;max-width:210px;">${escapeHtml(r.tenDA)}</td>
      <td style="font-size:11px;max-width:190px;">${invCell}</td>
      <td class="center mono">${escapeHtml(r.maNDKT)}</td>
      <td class="center adv-src-col ${showSource ? '' : 'hidden'}">${escapeHtml(srcText(r))}</td>
      <td class="center tabular-nums">${escapeHtml(r.ngayBD || (r.settledAt ? fmtDateVN(parseIsoOrVnDate(r.settledAt)) : '—'))}</td>
      <td class="num">${fmtVnd(bDu)}</td>
      <td class="num text-teal">${r.newTu ? fmtVnd(r.newTu) : '—'}</td>
      <td class="num">${r.newHu ? fmtVnd(r.newHu) : '—'}</td>
      <td class="num">${r.newNt ? fmtVnd(r.newNt) : '—'}</td>
      <td class="num">${r.newDc ? fmtVnd(r.newDc) : '—'}</td>
      <td class="num" style="font-weight:700;background:#f8fafc;">${fmtVnd(r.du)}</td>
      <td class="num">${r.u3 ? fmtVnd(r.u3) : '—'}</td>
      <td class="num text-emerald">${r.m36c ? fmtVnd(r.m36c) : '—'}</td>
      <td class="num text-emerald">${r.m36p ? fmtVnd(r.m36p) : '—'}</td>
      <td class="num text-amber">${r.m69c ? fmtVnd(r.m69c) : '—'}</td>
      <td class="num text-amber">${r.m69p ? fmtVnd(r.m69p) : '—'}</td>
      <td class="num text-rose" style="font-weight:600;">${r.o9c ? fmtVnd(r.o9c) : '—'}</td>
      <td class="num text-rose" style="font-weight:600;">${r.o9p ? fmtVnd(r.o9p) : '—'}</td>
      <td class="center tabular-nums" style="font-weight:700;">${isZero ? '0' : r.months}</td>
      <td>${isZero ? '<span class="pill pill-slate">Đã hết dư</span>' : (r.is9251 ? '<span class="pill pill-amber">NDKT 9251: Rà soát ngày hoàn</span>' : '')}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="21" class="center text-muted" style="padding:20px;">Không có khoản dư tạm ứng khớp bộ lọc.</td></tr>`;

  document.querySelectorAll('.adv-inv-save').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const maDA = btn.dataset.mada;
      const inp = btn.parentElement?.querySelector('.adv-inv-inp');
      const investor = (inp?.value || '').trim();
      try {
        const res = await apiFetch('/api/advances/investor', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fiscalYear: state.activeYear, maDA, investor }),
        });
        state.advanceInvestorOverrides = res.investorOverrides || state.advanceInvestorOverrides;
        (state.advanceGroups || []).forEach((g) => { if (String(g.maDA) === maDA) g.investor = res.investor; });
        (state.advanceSummary || []).forEach((a) => { if (String(a.maDA) === maDA) a.investor = res.investor; });
        showToast(`Đã lưu CĐT thủ công cho mã DA ${maDA}!`);
        renderAdvances();
      } catch (err) { showToast(err.message, 'error'); }
    })
  );
}

function exportAdvancesWorkbook() {
  const rows = getFilteredAdvances(), yr = state.activeYear;
  const showSource = Boolean(document.getElementById('adv-show-source')?.checked);
  const refStr = fmtDateVN(parseIsoOrVnDate(state.advRefDate)) || state.advRefDate;
  const byInv = new Map();
  for (const r of rows.filter((x) => x.du !== 0)) {
    const inv = r.investor || 'Chưa xác định CĐT';
    if (!byInv.has(inv)) byInv.set(inv, { inv, cnt: 0, du: 0, u3: 0, m36c: 0, m36p: 0, m69c: 0, m69p: 0, o9c: 0, o9p: 0, c9251: 0 });
    const g = byInv.get(inv);
    g.cnt++; g.du += r.du; g.u3 += r.u3; g.m36c += r.m36c; g.m36p += r.m36p;
    g.m69c += r.m69c; g.m69p += r.m69p; g.o9c += r.o9c; g.o9p += r.o9p;
    if (r.is9251) g.c9251++;
  }
  const invArr = Array.from(byInv.values()).sort((a, b) => (b.o9c + b.o9p) - (a.o9c + a.o9p));
  const tot = invArr.reduce((a, x) => ({
    cnt: a.cnt + x.cnt, du: a.du + x.du, u3: a.u3 + x.u3, m36c: a.m36c + x.m36c, m36p: a.m36p + x.m36p,
    m69c: a.m69c + x.m69c, m69p: a.m69p + x.m69p, o9c: a.o9c + x.o9c, o9p: a.o9p + x.o9p, c9251: a.c9251 + x.c9251,
  }), { cnt: 0, du: 0, u3: 0, m36c: 0, m36p: 0, m69c: 0, m69p: 0, o9c: 0, o9p: 0, c9251: 0 });

  const sheetSummary = [
    ['STT', 'Chủ đầu tư', 'Số nhóm', `Tổng dư (Đồng — chốt ${refStr})`, '< 3T', `3-<6T (${yr})`, '3-<6T (Trước)', `6-<9T (${yr})`, '6-<9T (Trước)', `>=9T (${yr})`, '>=9T (Trước)', 'Số mục NDKT 9251'],
    ['', 'TỔNG SỐ', tot.cnt, tot.du, tot.u3, tot.m36c, tot.m36p, tot.m69c, tot.m69p, tot.o9c, tot.o9p, tot.c9251],
    ...invArr.map((x, idx) => [idx + 1, x.inv, x.cnt, x.du, x.u3, x.m36c, x.m36p, x.m69c, x.m69p, x.o9c, x.o9p, x.c9251]),
  ];
  const srcHdr = showSource ? ['Nguồn'] : [];
  const srcVal = (r) => showSource ? [r.sources ? Object.keys(r.sources).join(',') : (r.nguon || '')] : [];
  const sheetDetail = [
    ['Đơn vị', 'Mã DA', 'HM-TM (I)', 'Tên dự án', 'Chủ đầu tư', 'NDKT', ...srcHdr, 'Ngày BĐ', 'Dư mốc gốc (Đồng)', 'TU mới (+)', 'HU (−)', 'NT (−)', 'ĐC (±)', `Dư hiện tại (Đồng — chốt ${refStr})`, '< 3T', `3-<6T (${yr})`, '3-<6T (Trước)', `6-<9T (${yr})`, '6-<9T (Trước)', `>=9T (${yr})`, '>=9T (Trước)', 'Số tháng', 'Cảnh báo'],
    ...rows.map((r) => [TREASURY_UNIT_NAMES[r.unit] || r.unit, r.maDA, r.hmTm, r.tenDA, r.investor || '', r.maNDKT, ...srcVal(r), r.ngayBD, r.baselineDu !== undefined ? r.baselineDu : r.du, r.newTu || 0, r.newHu || 0, r.newNt || 0, r.newDc || 0, r.du, r.u3, r.m36c, r.m36p, r.m69c, r.m69p, r.o9c, r.o9p, r.months, r.du === 0 ? 'Đã hết dư' : (r.is9251 ? 'NDKT 9251: rà soát ngày hoàn' : '')]),
  ];
  const moneyOffset = showSource ? 1 : 0;
  exportMultiSheetExcel([
    {
      name: 'Tong_hop_CDT', rows: sheetSummary, headerRows: [0], totalRows: [1],
      centerCols: [0, 2, 11], moneyCols: [3, 4, 5, 6, 7, 8, 9, 10], intMoney: true,
      colWidths: [6, 42, 10, 18, 15, 15, 15, 15, 15, 15, 15, 12], freezeRow: 1, landscape: true,
    },
    {
      name: 'PHAN_LOAI_DU', rows: sheetDetail, headerRows: [0],
      centerCols: [0, 1, 5, 6 + moneyOffset, 20 + moneyOffset],
      moneyCols: [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((i) => i + moneyOffset),
      intMoney: true,
      colWidths: [12, 11, 22, 42, 30, 9, ...(showSource ? [10] : []), 12, 16, 14, 14, 14, 14, 17, 14, 14, 14, 14, 14, 14, 14, 9, 24],
      freezeRow: 1, landscape: true,
    },
  ], `BCVDT_DuTamUng_3_6_9_${yr}_${state.advRefDate}.xlsx`);
  showToast(`Đã xuất Excel .xlsx 2 sheet (${invArr.length} CĐT · ${rows.length} dòng chi tiết)!`);
}

// ================= TAB 4: ĐỐI CHIẾU & SO SÁNH (CHÍNH XÁC 0 Đ + ADMIN-ONLY TABMIS) =================
function getTabmisForProjectRow(p, tm) {
  const code = p?.code || '';
  if (!code || !state.user?.isAdmin) return null;
  const unitMap = state.tabmisUnitProject || {};
  const hasUnitMap = Object.keys(unitMap).length > 0;
  if (hasUnitMap) {
    const upKey = `${p.unit || 'nv1'}|${code}`;
    if (unitMap[upKey]) return unitMap[upKey];
    if (state.activeUnit === 'ALL' && tm[code]) return tm[code];
    return null;
  }
  return tm[code] || null;
}

function fmtDiffDisplay(cls) {
  if (!cls) return '—';
  if (cls.status === 'ROUNDING') return fmtExactVnd(cls.diffVnd);
  return fmtVnd(cls.diffVnd);
}

function diffCellClass(cls) {
  if (!cls) return 'text-muted';
  if (cls.status === 'EXACT') return 'text-emerald';
  if (cls.status === 'ROUNDING') return 'text-amber';
  if (cls.status === 'EXPLAINED') return '';
  return 'diff-cell';
}

function buildDrilldownHtml(p, tObj, hObj, isAdmin) {
  const colSpan = isAdmin ? 18 : 12;
  const rows = DRILL_SOURCES.map((sm) => {
    const dVal = Number(p.src?.[sm.key] || 0);
    const tVal = isAdmin ? Number(tObj?.bySource?.[sm.key]?.tt || 0) : 0;
    const hVal = Number(hObj?.bySource?.[sm.key]?.tt || 0);
    if (Math.abs(dVal) < 1e-6 && Math.abs(tVal) < 1e-6 && Math.abs(hVal) < 1e-6) return '';
    const dVnd = Math.round(dVal * 1e6);
    const tmCls = isAdmin && tObj ? classifyVarianceLocal(dVnd, Math.round(tVal * 1e6), 0, '') : null;
    const thCls = hObj && Object.keys(hObj.bySource || {}).length ? classifyVarianceLocal(dVnd, Math.round(hVal * 1e6), 0, '') : null;
    return `<tr>
      <td><span class="breakdown-dot" style="background:${sm.color};margin-right:6px;"></span>${escapeHtml(sm.label)}</td>
      ${isAdmin ? `<td class="num">${tObj ? fmtNum(tVal) : '—'}</td>` : ''}
      <td class="num text-teal" style="font-weight:600;">${fmtNum(dVal)}</td>
      <td class="num">${hObj && Object.keys(hObj.bySource || {}).length ? fmtNum(hVal) : '—'}</td>
      ${isAdmin ? `<td class="num ${diffCellClass(tmCls)}" title="${tmCls ? escapeHtml(fmtExactVnd(tmCls.diffVnd)) : ''}">${fmtDiffDisplay(tmCls)}</td>` : ''}
      <td class="num ${diffCellClass(thCls)}" title="${thCls ? escapeHtml(fmtExactVnd(thCls.diffVnd)) : ''}">${fmtDiffDisplay(thCls)}</td>
    </tr>`;
  }).filter(Boolean).join('');
  return `<tr class="drill-row"><td colspan="${colSpan}">
    <div style="font-size:11px;font-weight:700;color:#0f766e;margin-bottom:6px;">Chi tiết đối chiếu theo Nguồn vốn — Mã DA ${escapeHtml(p.code || '—')} (${escapeHtml(TREASURY_UNIT_NAMES[p.unit || 'nv1'] || p.unit)})</div>
    <table class="drill-table">
      <thead><tr><th>Nhóm nguồn vốn</th>${isAdmin ? '<th class="num">Tabmis GN</th>' : ''}<th class="num">ĐTKB GN</th><th class="num">THBC GN</th>${isAdmin ? '<th class="num">Lệch ĐTKB − Tabmis</th>' : ''}<th class="num">Lệch ĐTKB − THBC</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="${isAdmin ? 6 : 4}" class="center text-muted">Chưa phát sinh thanh toán theo nguồn cho dự án này.</td></tr>`}</tbody>
    </table>
  </td></tr>`;
}

function renderTabmisOdaCrossCheck() {
  const card = document.getElementById('tabmis-oda-card');
  const badge = document.getElementById('tabmis-oda-badge');
  const tbody = document.getElementById('tabmis-oda-tbody');
  if (!card || !badge || !tbody) return;
  if (!state.user?.isAdmin) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');

  const odaMap = state.tabmisOda || {};
  const gdnMap = new Map();
  for (const r of state.f53 || []) {
    const unit = r.u || 'nv1';
    const maDA = String(r.c || '').trim();
    const nguon = String(r.t || '').replace(/^0+/, '');
    if (!maDA || !nguon) continue;
    const key = `${unit}|${maDA}|${nguon}`;
    if (!gdnMap.has(key)) gdnMap.set(key, { unit, maDA, nguon, vnd: 0, years: new Set() });
    const g = gdnMap.get(key);
    g.vnd += Math.round((Number(r.a) || 0) * 1e6);
    if (r.y) g.years.add(String(r.y));
  }

  const keys = Array.from(new Set([...Object.keys(odaMap), ...gdnMap.keys()])).sort();
  const rows = keys.map((k) => {
    const tm = odaMap[k] || null;
    const gd = gdnMap.get(k) || null;
    const unit = tm?.unit || gd?.unit || 'nv1';
    if (state.activeUnit !== 'ALL' && unit !== state.activeUnit) return null;
    const maDA = tm?.maDA || gd?.maDA || '';
    const nguon = tm?.nguon || gd?.nguon || '';
    const v = tm?.vnd || {};
    const a1466 = Math.round(Number(v.a1466) || 0);
    const a1416 = Math.round((Number(v.a1416) || 0) + (Number(v.a1417) || 0));
    const a8956 = Math.round((Number(v.a8956) || 0) + (Number(v.a8957) || 0));
    const tmTotal = Math.round(Number(v.totalOda) || 0);
    const gdnVnd = gd ? gd.vnd : 0;
    const cls = classifyVarianceLocal(gdnVnd, tmTotal, 0, '');
    const years = gd ? Array.from(gd.years).sort().join(', ') : '';
    const yrNote = years && years !== String(state.activeYear) ? ` <span class="text-muted" style="font-size:10px;">(năm ${escapeHtml(years)})</span>` : '';
    return { unit, maDA, nguon, a1466, a1416, a8956, tmTotal, gdnVnd, cls, yrNote };
  }).filter(Boolean).sort((a, b) => Math.abs(b.cls.diffVnd) - Math.abs(a.cls.diffVnd));

  badge.textContent = `${rows.length} mục`;
  tbody.innerHTML = rows.map((r) => {
    const pillCls = r.cls.status === 'EXACT' ? 'pill-emerald' : r.cls.status === 'ROUNDING' ? 'pill-rounding' : 'pill-rose';
    return `<tr>
      <td class="center mono" style="text-transform:uppercase;">${escapeHtml(r.unit)}</td>
      <td class="mono">${escapeHtml(r.maDA)}${r.yrNote}</td>
      <td class="center mono">${escapeHtml(r.nguon)}</td>
      <td class="num" title="${escapeHtml(fmtExactVnd(r.a1466))}">${fmtVnd(r.a1466)}</td>
      <td class="num" title="${escapeHtml(fmtExactVnd(r.a1416))}">${fmtVnd(r.a1416)}</td>
      <td class="num" title="${escapeHtml(fmtExactVnd(r.a8956))}">${fmtVnd(r.a8956)}</td>
      <td class="num bg-sky-soft" style="font-weight:700;" title="${escapeHtml(fmtExactVnd(r.tmTotal))}">${fmtVnd(r.tmTotal)}</td>
      <td class="num bg-teal-soft" style="font-weight:700;" title="${escapeHtml(fmtExactVnd(r.gdnVnd))}">${fmtVnd(r.gdnVnd)}</td>
      <td class="num ${diffCellClass(r.cls)}" style="font-weight:700;" title="${escapeHtml(fmtExactVnd(r.cls.diffVnd))}">${fmtDiffDisplay(r.cls)}</td>
      <td class="center"><span class="pill ${pillCls}">${escapeHtml(r.cls.label)}</span></td>
    </tr>`;
  }).join('') || `<tr><td colspan="10" class="center text-muted" style="padding:16px;">Chưa có dữ liệu nguồn 53/54 từ Tabmis hoặc GDN 9.5.</td></tr>`;
}

function renderTabmisAdvanceCrossCheck() {
  const card = document.getElementById('tabmis-adv-cross-card');
  const badge = document.getElementById('tabmis-adv-cross-badge');
  const sumBox = document.getElementById('tabmis-adv-cross-summary');
  const tbody = document.getElementById('tabmis-adv-cross-tbody');
  if (!card || !badge || !sumBox || !tbody) return;
  if (!state.user?.isAdmin) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');

  const projNames = new Map();
  for (const p of state.projects || []) if (p.code && p.name && !projNames.has(p.code)) projNames.set(p.code, p.name);

  const tmByCode = new Map();
  for (const up of Object.values(state.tabmisUnitProject || {})) {
    if ((up.unit || '') !== 'nv1' || !up.maDA) continue;
    const code = String(up.maDA).trim();
    if (!tmByCode.has(code)) tmByCode.set(code, { a1713: 0, a1416: 0, ckc: 0 });
    const t = tmByCode.get(code);
    t.a1713 += Math.round(Number(up.vnd?.a1713) || 0);
    t.a1416 += Math.round((Number(up.vnd?.a1416) || 0) + (Number(up.vnd?.a1417) || 0));
    t.ckc += Math.round(Number(up.vnd?.ckc) || 0);
  }

  const advSource = (state.advanceGroups && state.advanceGroups.length) ? state.advanceGroups : (state.advanceSummary || []);
  const advByCode = new Map();
  for (const g of advSource) {
    if ((g.unit || 'nv1') !== 'nv1' || !g.maDA) continue;
    const code = String(g.maDA).trim();
    if (g.tenDA && !projNames.has(code)) projNames.set(code, g.tenDA);
    advByCode.set(code, (advByCode.get(code) || 0) + Math.round(Number(g.du) || 0));
  }

  const codes = Array.from(new Set([...tmByCode.keys(), ...advByCode.keys()]));
  let sum1713 = 0, sum1416 = 0, sumCkc = 0, sumAdv = 0, exactCnt = 0, roundCnt = 0, diffCnt = 0;
  const rows = codes.map((code) => {
    const t = tmByCode.get(code) || { a1713: 0, a1416: 0, ckc: 0 };
    const advDu = advByCode.get(code) || 0;
    const tmTotal = t.a1713 + t.a1416;
    if (tmTotal === 0 && advDu === 0 && t.ckc === 0) return null;
    sum1713 += t.a1713; sum1416 += t.a1416; sumCkc += t.ckc; sumAdv += advDu;
    const noteText = state.compareNotes[code]?.text || '';
    const savedCat = state.compareNotes[code]?.category || '';
    const cls = classifyVarianceLocal(advDu, tmTotal, t.ckc, savedCat);
    if (cls.status === 'EXACT') exactCnt++;
    else if (cls.status === 'ROUNDING') roundCnt++;
    else diffCnt++;
    return { code, name: projNames.get(code) || '—', noteText, a1713: t.a1713, a1416: t.a1416, ckc: t.ckc, advDu, cls };
  }).filter(Boolean).sort((a, b) => Math.abs(b.cls.diffVnd) - Math.abs(a.cls.diffVnd));

  const netDiff = sumAdv - (sum1713 + sum1416);
  const netCls = classifyVarianceLocal(sumAdv, sum1713 + sum1416, sumCkc, '');
  badge.textContent = `${rows.length} mã DA`;
  sumBox.innerHTML = `<strong>Tổng hợp KBNN 2261 (NV1):</strong> Tabmis 1713 = <strong>${escapeHtml(fmtExactVnd(sum1713))}</strong> · Tabmis 1416 = <strong>${escapeHtml(fmtExactVnd(sum1416))}</strong> · Tổng TM (1713+1416) = <strong>${escapeHtml(fmtExactVnd(sum1713 + sum1416))}</strong> · Sổ 3–6–9 (NV1) = <strong>${escapeHtml(fmtExactVnd(sumAdv))}</strong> · Chênh lệch = <strong class="${diffCellClass(netCls)}">${escapeHtml(fmtExactVnd(netDiff))}</strong> (${exactCnt} khớp 0 đ · ${roundCnt} lệch ≤1.000đ · ${diffCnt} lệch &gt;1.000đ).`;

  tbody.innerHTML = rows.map((r) => {
    const pillCls = r.cls.status === 'EXACT' ? 'pill-emerald' : r.cls.status === 'ROUNDING' ? 'pill-rounding' : r.cls.status === 'EXPLAINED' ? 'pill-indigo' : (r.cls.suggestedCategory === 'A' ? 'pill-amber' : 'pill-rose');
    return `<tr>
      <td class="mono">${escapeHtml(r.code)}</td>
      <td><div style="font-weight:600;">${escapeHtml(r.name)}</div>${r.noteText ? `<div class="text-muted" style="font-size:10.5px;">Ghi chú mã/GT: ${escapeHtml(r.noteText)}</div>` : ''}</td>
      <td class="num bg-sky-soft" title="${escapeHtml(fmtExactVnd(r.a1713))}">${fmtVnd(r.a1713)}</td>
      <td class="num bg-sky-soft" title="${escapeHtml(fmtExactVnd(r.a1416))}">${fmtVnd(r.a1416)}</td>
      <td class="num text-muted" title="${escapeHtml(fmtExactVnd(r.ckc))}">${r.ckc ? fmtVnd(r.ckc) : '—'}</td>
      <td class="num bg-teal-soft" style="font-weight:700;" title="${escapeHtml(fmtExactVnd(r.advDu))}">${fmtVnd(r.advDu)}</td>
      <td class="num ${diffCellClass(r.cls)}" style="font-weight:700;" title="${escapeHtml(fmtExactVnd(r.cls.diffVnd))}">${fmtDiffDisplay(r.cls)}</td>
      <td class="center"><span class="pill ${pillCls}">${escapeHtml(r.cls.label)}</span></td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="center text-muted" style="padding:16px;">Chưa có dữ liệu đối chiếu chéo Tabmis 1713/1416 ↔ Sổ 3–6–9.</td></tr>`;
}

function renderCompare() {
  const fMode = document.getElementById('cmp-filter').value;
  const q = normKey(document.getElementById('cmp-search').value);
  const isAdmin = Boolean(state.user?.isAdmin);
  const tm = isAdmin ? (state.cmpSources.tabmis || {}) : {};
  const th = state.cmpSources.thbc || {};
  const hasTm = isAdmin && (Object.keys(tm).length > 0 || Object.keys(state.tabmisUnitProject || {}).length > 0);
  const hasTh = Object.keys(th).length > 0;
  const scoped = [...getScopedProjects()].sort(compareProjectCodeAsc);
  const canEditNote = !state.user?.isLeader;

  document.getElementById('tabmis-admin-banner')?.classList.toggle('hidden', !isAdmin);
  document.querySelectorAll('.tabmis-admin-col').forEach((el) => el.classList.toggle('hidden', !isAdmin));

  document.getElementById('cmp-stat-dtkb').textContent = `Đang hiển thị ${scoped.length} dự án (${state.activeUnit.toUpperCase()}).`;
  document.getElementById('cmp-badge-tabmis').textContent = !isAdmin ? 'Chỉ Admin' : (hasTm ? 'Đã nạp 6 TK' : 'Chờ bổ sung đủ file');
  document.getElementById('cmp-stat-tabmis').textContent = !isAdmin
    ? 'Chi tiết 6 TK Tabmis và cảnh báo đối chiếu chỉ hiển thị cho Quản trị viên.'
    : (hasTm
      ? `Đã nạp ${Object.keys(tm).length} mã DA · CKC (*): ${fmtExactVnd(state.tabmisMeta?.ckcTotalVnd || 0)} · ĐTKB khớp 0 đ mới tính Khớp.`
      : 'Chưa nạp bộ 6 file TSV Tabmis — có thể tải lên tại Tab 6.');
  document.getElementById('cmp-badge-thbc').textContent = hasTh ? 'Đã nạp' : 'Chờ bổ sung file';
  document.getElementById('cmp-stat-thbc').textContent = hasTh ? `Đã nạp ${Object.keys(th).length} mã dự án từ THBC.` : 'Chưa có file THBC — có thể tải lên tại Tab 6.';

  let exactCnt = 0, roundCnt = 0, explainedCnt = 0, unexpCnt = 0;
  const rows = scoped.map((p, idx) => {
    const code = p.code || '';
    const dKhv = p.khv25 + p.khv26, dTt = p.tt25 + pTt26Adj(p);
    const dTtVnd = Math.round(dTt * 1e6);
    const tObj = isAdmin ? getTabmisForProjectRow(p, tm) : null;
    const hObj = code && th[code] ? th[code] : null;
    const noteObj = code ? state.compareNotes[code] : null;
    const v = tObj?.vnd || null;
    const tTtVnd = tObj ? (v ? Math.round(Number(v.totalTt) || 0) : Math.round((Number(tObj.tt) || 0) * 1e6)) : 0;
    const tCkcVnd = tObj ? (v ? Math.round(Number(v.ckc) || 0) : Math.round((Number(tObj.ckc) || 0) * 1e6)) : 0;
    const hTtVnd = hObj ? Math.round((Number(hObj.tt) || 0) * 1e6) : 0;

    const tmCls = tObj ? classifyVarianceLocal(dTtVnd, tTtVnd, tCkcVnd, noteObj?.category || '') : null;
    const thCls = hObj ? classifyVarianceLocal(dTtVnd, hTtVnd, 0, '') : null;

    let overall = 'WAITING';
    if (tmCls || thCls) {
      if (tmCls?.status === 'UNEXPLAINED' || thCls?.status === 'UNEXPLAINED') { overall = 'UNEXPLAINED'; unexpCnt++; }
      else if (tmCls?.status === 'EXPLAINED') { overall = 'EXPLAINED'; explainedCnt++; }
      else if (tmCls?.status === 'ROUNDING' || thCls?.status === 'ROUNDING') { overall = 'ROUNDING'; roundCnt++; }
      else { overall = 'EXACT'; exactCnt++; }
    }
    const anyDiff = Boolean((tmCls && tmCls.diffVnd !== 0) || (thCls && thCls.diffVnd !== 0));
    return { idx: idx + 1, p, code, dKhv, dTt, tObj, v, hObj, noteObj, tmCls, thCls, overall, anyDiff, tCkcVnd };
  }).filter((r) => {
    if (fMode === 'UNEXPLAINED' && r.overall !== 'UNEXPLAINED') return false;
    if (fMode === 'ROUNDING' && r.overall !== 'ROUNDING') return false;
    if (fMode === 'DIFF' && !r.anyDiff) return false;
    if (fMode === 'OK' && r.overall !== 'EXACT') return false;
    if (q && !normKey(`${r.code} ${r.p.name} ${r.p.investor} ${r.noteObj?.text || ''}`).includes(q)) return false;
    return true;
  });

  if (isAdmin) {
    const sumEl = document.getElementById('tabmis-admin-summary-text');
    if (sumEl) {
      sumEl.innerHTML = `Quản trị viên (<strong>Tabmis chỉ chốt cuối tháng / quý / năm</strong> — giữa kỳ có thể chưa cập nhật kịp; CKC chưa kết sổ; âm do nộp trả <code>C205a</code>): <strong>Khớp 0 đ: ${exactCnt}</strong> · <span style="color:#854d0e;font-weight:700;">Lệch nhỏ ≤1.000đ: ${roundCnt}</span> · <span style="color:#3730a3;font-weight:700;">Đã GT (A–D): ${explainedCnt}</span> · <span style="color:#9f1239;font-weight:700;">Chưa GT (&gt;1.000đ): ${unexpCnt}</span> · Tổng CKC (*): <strong>${escapeHtml(fmtExactVnd(state.tabmisMeta?.ckcTotalVnd || 0))}</strong>.`;
    }
  }

  const colSpan = isAdmin ? 18 : 12;
  document.getElementById('cmp-tbody').innerHTML = rows.map((r) => {
    const code = r.code;
    const isExp = code && state.expandedCompare.has(code);
    let tdTm = '';
    if (isAdmin) {
      if (r.tObj) {
        const aPrev = Math.round((Number(r.v?.a1813) || 0) + (Number(r.v?.a1466) || 0));
        const aCurAdv = Math.round((Number(r.v?.a1713) || 0) + (Number(r.v?.a1416) || 0) + (Number(r.v?.a1417) || 0));
        const psTu = Math.round((Number(r.v?.newAdvDom) || 0) + (Number(r.v?.newAdvOda) || 0));
        const aPay = Math.round((Number(r.v?.a8211) || 0) + (Number(r.v?.a8956) || 0) + (Number(r.v?.a8957) || 0));
        const tTot = r.v ? Math.round(Number(r.v.totalTt) || 0) : Math.round((Number(r.tObj.tt) || 0) * 1e6);
        tdTm = `<td class="num" title="${escapeHtml(fmtExactVnd(aPrev))}">${fmtVnd(aPrev)}</td>
          <td class="num" title="${escapeHtml(fmtExactVnd(aCurAdv))}">${fmtVnd(aCurAdv)}</td>
          <td class="num" title="${escapeHtml(fmtExactVnd(psTu))}">${fmtVnd(psTu)}</td>
          <td class="num" title="${escapeHtml(fmtExactVnd(aPay))}">${fmtVnd(aPay)}</td>
          <td class="num bg-sky-soft" style="font-weight:700;" title="${escapeHtml(fmtExactVnd(tTot))}">${fmtVnd(tTot)}</td>
          <td class="num text-muted" title="${escapeHtml(fmtExactVnd(r.tCkcVnd))}">${r.tCkcVnd ? fmtVnd(r.tCkcVnd) : '—'}</td>`;
      } else {
        tdTm = `<td class="center text-muted">—</td><td class="center text-muted">—</td><td class="center text-muted">—</td><td class="center text-muted">—</td><td class="center text-muted">—</td><td class="center text-muted">—</td>`;
      }
    }
    const tdTh = r.hObj
      ? `<td class="num ${Math.abs(Math.round((r.hObj.khv || 0) * 1e6) - Math.round(r.dKhv * 1e6)) > 0 ? 'text-amber' : ''}">${fmtNum(r.hObj.khv || 0)}</td><td class="num ${diffCellClass(r.thCls)}">${fmtNum(r.hObj.tt || 0)}</td>`
      : `<td class="center text-muted">—</td><td class="center text-muted">—</td>`;
    const tdDiff = `<td class="num ${diffCellClass(r.tmCls)}" style="font-weight:600;" title="${r.tmCls ? escapeHtml(fmtExactVnd(r.tmCls.diffVnd)) : ''}">${fmtDiffDisplay(r.tmCls)}</td>
      <td class="num ${diffCellClass(r.thCls)}" style="font-weight:600;" title="${r.thCls ? escapeHtml(fmtExactVnd(r.thCls.diffVnd)) : ''}">${fmtDiffDisplay(r.thCls)}</td>`;

    let st = `<span class="pill pill-slate">Chờ nguồn</span>`;
    if (r.overall === 'EXACT') st = `<span class="pill pill-emerald">Khớp 0 đ</span>`;
    else if (r.overall === 'ROUNDING') st = `<span class="pill pill-rounding">Lệch ≤1.000đ</span>`;
    else if (r.overall === 'EXPLAINED') st = `<span class="pill pill-indigo">Đã GT (${escapeHtml(r.tmCls?.suggestedCategory || '')})</span>`;
    else if (r.overall === 'UNEXPLAINED') {
      st = r.tmCls?.suggestedCategory === 'A'
        ? `<span class="pill pill-amber">Gợi ý A (CKC)</span>`
        : `<span class="pill pill-rose">Chưa GT</span>`;
    }

    const savedCat = r.noteObj?.category || '';
    const catSelect = isAdmin && code
      ? `<select class="cmp-cat-sel" data-code="${escapeHtml(code)}" title="Phân loại sai lệch Tabmis">
          <option value="" ${!savedCat ? 'selected' : ''}>—</option>
          <option value="A" ${savedCat === 'A' ? 'selected' : ''}>A: CKC</option>
          <option value="B" ${savedCat === 'B' ? 'selected' : ''}>B: Thời điểm</option>
          <option value="C" ${savedCat === 'C' ? 'selected' : ''}>C: Quy đổi mã</option>
          <option value="D" ${savedCat === 'D' ? 'selected' : ''}>D: Năm/Cấp NS</option>
          <option value="E" ${savedCat === 'E' ? 'selected' : ''}>E: Chưa rõ</option>
        </select>`
      : '';
    const noteCell = code && canEditNote
      ? `<div style="display:flex;gap:4px;align-items:center;">${catSelect}<input type="text" class="inp inp-sm cmp-note-inp" data-code="${escapeHtml(code)}" value="${escapeHtml(r.noteObj?.text || '')}" placeholder="Giải trình..." style="width:140px;" /><button class="btn-xs cmp-note-save" data-code="${escapeHtml(code)}" type="button" title="Lưu giải trình">💾</button></div>`
      : `<span class="text-muted" style="font-size:11px;">${escapeHtml(r.noteObj?.text || '—')}</span>`;

    const mainRow = `<tr>
      <td class="center">${code ? `<button class="btn-xs cmp-drill-btn" data-code="${escapeHtml(code)}" type="button" title="Chi tiết theo nguồn vốn">${isExp ? '▾' : '▸'}</button>` : ''}</td>
      <td class="center text-muted">${r.idx}</td>
      <td class="mono">${escapeHtml(code || '—')}</td>
      <td style="font-weight:600;">${escapeHtml(r.p.name)}</td>
      ${tdTm}
      <td class="num bg-teal-soft" style="font-weight:600;">${fmtNum(r.dKhv)}</td>
      <td class="num bg-teal-soft text-teal" style="font-weight:700;">${fmtNum(r.dTt)}</td>
      ${tdTh}
      ${tdDiff}
      <td class="center">${st}</td>
      <td>${noteCell}</td>
    </tr>`;
    return mainRow + (isExp ? buildDrilldownHtml(r.p, r.tObj, r.hObj, isAdmin) : '');
  }).join('') || `<tr><td colspan="${colSpan}" class="center text-muted" style="padding:20px;">Không có dự án khớp bộ lọc.</td></tr>`;

  document.querySelectorAll('.cmp-drill-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      const c = btn.dataset.code;
      if (state.expandedCompare.has(c)) state.expandedCompare.delete(c);
      else state.expandedCompare.add(c);
      renderCompare();
    })
  );
  document.querySelectorAll('.cmp-note-save').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const code = btn.dataset.code;
      const inp = document.querySelector(`.cmp-note-inp[data-code="${CSS.escape(code)}"]`);
      const catEl = document.querySelector(`.cmp-cat-sel[data-code="${CSS.escape(code)}"]`);
      const text = (inp?.value || '').trim();
      const category = isAdmin ? (catEl?.value || '') : '';
      try {
        const res = await apiFetch('/api/compare/note', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fiscalYear: state.activeYear, projectCode: code, text, category }),
        });
        if (text || category) state.compareNotes[code] = res.note;
        else delete state.compareNotes[code];
        showToast(`Đã lưu giải trình cho mã DA ${code}.`);
        renderCompare();
      } catch (err) { showToast(err.message, 'error'); }
    })
  );

  if (isAdmin) {
    renderTabmisOdaCrossCheck();
    renderTabmisAdvanceCrossCheck();
  } else {
    document.getElementById('tabmis-oda-card')?.classList.add('hidden');
    document.getElementById('tabmis-adv-cross-card')?.classList.add('hidden');
  }
}

function renderAudit() {
  document.getElementById('audit-kpi-formula').textContent = (state.auditStats?.cdt_formula_errors ?? 0).toLocaleString('vi-VN');
  document.getElementById('audit-kpi-div0').textContent = (state.auditStats?.in_div0 ?? 0).toLocaleString('vi-VN');
  document.getElementById('audit-kpi-missing').textContent = (state.auditStats?.missing_voucher_codes ?? 0).toLocaleString('vi-VN');

  const vc = new Set([...state.c301.map((r) => r.c), ...state.c205a.map((r) => r.c), ...state.f53.map((r) => r.c)].filter(Boolean));
  const zeroAlerts = [];
  if (state.activeUnit === 'nv1' || state.activeUnit === 'ALL') {
    state.khvRows.filter((r) => Math.abs(r.total) < 1e-9 && r.decs && r.decs.length > 0).forEach((r) => {
      zeroAlerts.push({ kind: 'Cấp rồi giảm trừ (= 0)', unit: r.unit || 'nv1', name: r.name, code: r.code || '—', investor: r.investor, khv: 0, tt: 0, note: r.decs.map((d) => `${d.qd}: ${d.amt > 0 ? '+' : ''}${fmtNum(d.amt)}`).join(' · ') });
    });
  }
  getScopedProjects().forEach((p) => {
    const m = getProjectMetrics(p, 'ALL', 'ALL');
    if (Math.abs(m.khv) < 1e-9 && Math.abs(m.tt) > 1e-6) {
      const hint = (Math.abs(p.tt25 || 0) > 1e-6 && Math.abs(p.khv25 || 0) < 1e-9)
        ? 'Chưa gắn KHV kéo dài (nạp file khvkd ở Subtab 1 hoặc bổ sung ở Subtab 2)'
        : 'Kiểm tra QĐ giao vốn / mã DA / KHV kéo dài';
      zeroAlerts.push({ kind: 'KHV = 0 nhưng CÓ TT', unit: p.unit || 'nv1', name: p.name, code: p.code || '—', investor: p.investor, khv: m.khv, tt: m.tt, note: hint });
    }
  });
  zeroAlerts.sort((a, b) => {
    const ap = a.kind.includes('CÓ TT') ? 0 : 1;
    const bp = b.kind.includes('CÓ TT') ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return Math.abs(b.tt || 0) - Math.abs(a.tt || 0);
  });
  document.getElementById('rec-zero-badge').textContent = `${zeroAlerts.length} mục`;
  document.getElementById('rec-zero-tbody').innerHTML = zeroAlerts.map((a) => `<tr class="${a.kind.includes('CÓ TT') ? 'row-warn' : ''}"><td><span class="pill ${a.kind.includes('CÓ TT') ? 'pill-rose' : 'pill-amber'}">${escapeHtml(a.kind)}</span></td><td class="center mono">${escapeHtml(TREASURY_UNIT_NAMES[a.unit] || a.unit)}</td><td style="font-weight:600;">${escapeHtml(a.name)}</td><td class="mono">${escapeHtml(a.code)}</td><td>${escapeHtml(shortInvName(a.investor))}</td><td class="num">${fmtNum(a.khv)}</td><td class="num text-rose" style="font-weight:700;">${fmtNum(a.tt)}</td><td class="text-muted">${escapeHtml(a.note)}</td></tr>`).join('') || `<tr><td colspan="8" class="center text-muted" style="padding:16px;">Không có cảnh báo KHV = 0.</td></tr>`;

  renderManualDisbTable();

  const sugs = [];
  state.khvRows.forEach((kr) => {
    if (!kr.code) {
      const m = state.projects.find((p) => p.code && (normKey(p.name) === normKey(kr.name) || jaccard(p.name, kr.name) >= 0.72));
      if (m) sugs.push({ key: `r:${kr.row}:${m.code}`, type: 'KHV thiếu mã', khvRow: kr.row, name: kr.name, curCode: 'Trống', sugCode: m.code, score: normKey(m.name) === normKey(kr.name) ? 100 : Math.round(jaccard(m.name, kr.name) * 100) });
    } else {
      const c = state.projects.find((p) => p.code && p.code !== kr.code && normKey(p.name) === normKey(kr.name));
      if (c) sugs.push({ key: `p:${kr.code}:${c.code}`, type: 'Mã cha ↔ con', khvRow: kr.row, name: kr.name, curCode: kr.code, sugCode: c.code, score: 100 });
    }
  });
  document.getElementById('rec-suggest-badge').textContent = `${sugs.length} gợi ý`;
  document.getElementById('badge-issues').textContent = zeroAlerts.length + sugs.length;
  const canNoteSug = !state.user?.isLeader && !OFFLINE;
  document.getElementById('rec-suggest-tbody').innerHTML = sugs.map((s) => {
    const ap = state.appliedCodes[s.khvRow];
    const savedNote = state.suggestNotes?.[s.key]?.text || '';
    return `<tr>
      <td><span class="pill pill-teal">${escapeHtml(s.type)}</span></td>
      <td style="font-weight:600;">${escapeHtml(s.name)}</td>
      <td class="mono text-muted">${escapeHtml(ap || s.curCode)}</td>
      <td class="mono text-teal" style="font-weight:700;">${escapeHtml(s.sugCode)}</td>
      <td class="center tabular-nums">${s.score}%</td>
      <td><div style="display:flex;gap:4px;align-items:center;">
        <input type="text" class="inp inp-sm sug-note-inp" data-skey="${escapeHtml(s.key)}" value="${escapeHtml(savedNote)}" placeholder="Ghi chú xem lại..." ${canNoteSug ? '' : 'disabled'} style="flex:1;" />
        ${canNoteSug ? `<button type="button" class="btn-xs sug-note-save" data-skey="${escapeHtml(s.key)}" title="Lưu ghi chú">💾</button>` : ''}
      </div></td>
      <td class="num">${ap === s.sugCode ? '<span class="text-emerald" style="font-weight:700;">✓ Đã áp dụng</span>' : `<button data-apply-row="${s.khvRow}" data-apply-code="${escapeHtml(s.sugCode)}" class="btn btn-teal" style="padding:4px 10px;font-size:11px;" type="button">Áp dụng</button>`}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="7" class="center text-muted" style="padding:16px;">Không có gợi ý mới.</td></tr>`;

  document.querySelectorAll('.sug-note-save').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const key = btn.dataset.skey;
      const inp = btn.parentElement?.querySelector('.sug-note-inp');
      const note = (inp?.value || '').trim();
      try {
        const r = await apiFetch('/api/reconcile/suggest-note', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fiscalYear: state.activeYear, key, note }),
        });
        state.suggestNotes = r.suggestNotes || state.suggestNotes;
        showToast('Đã lưu ghi chú gợi ý ghép tên.');
      } catch (err) { showToast(err.message, 'error'); }
    })
  );

  document.querySelectorAll('[data-apply-row]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const row = Number(btn.dataset.applyRow), code = btn.dataset.applyCode;
      state.appliedCodes[row] = code;
      const kr = state.khvRows.find((x) => x.row === row);
      if (kr) kr.code = code;
      persistWorkspace(); renderAudit(); showToast(`Đã lưu mã ${code} cho dòng KHV ${row}.`);
    })
  );
}

function renderManualDisbTable() {
  const tbody = document.getElementById('rec-manual-tbody');
  if (!tbody) return;
  const vc = new Set();
  (state.c301 || []).forEach((v) => { if (v.c) vc.add(String(v.c).trim()); });
  (state.f53 || []).forEach((v) => { if (v.c) vc.add(String(v.c).trim()); });
  const q = normKey(document.getElementById('rec-manual-search')?.value || '');
  const fMode = document.getElementById('rec-manual-filter')?.value || 'ALL';
  const canEditManual = (state.user?.isAdmin || canUpload('dtkb') || canUpload('khv')) && !OFFLINE;
  document.getElementById('btn-manual-save')?.classList.toggle('hidden', !canEditManual);
  document.getElementById('btn-manual-preview')?.classList.toggle('hidden', !canEditManual);

  const scoped = getScopedProjects();
  const allManualList = scoped
    .filter((p) => {
      if (fMode === 'MANUAL') return Boolean(p.manualDisb);
      if (fMode === 'NO_VOUCHER') return !(p.code && vc.has(p.code)) && (p.khv25 + p.khv26 > 0 || p.tt25 + p.tt26 > 0);
      return true;
    })
    .filter((p) => !q || normKey(`${p.name} ${p.code} ${p.investor} ${p.manualDisbNote || ''}`).includes(q))
    .sort((a, b) => {
      const am = a.manualDisb ? 0 : 1;
      const bm = b.manualDisb ? 0 : 1;
      if (am !== bm) return am - bm;
      return compareProjectCodeAsc(a, b);
    });

  const manualProtCount = scoped.filter((p) => Boolean(p.manualDisb)).length;
  const cntEl = document.getElementById('rec-manual-count');
  if (cntEl) cntEl.textContent = manualProtCount;
  const factorToBase = state.outputUnit / state.baseUnitFactor;
  tbody.innerHTML = allManualList.slice(0, 150).map((p) => {
    const k = projKey(p), m = getProjectMetrics(p, 'ALL', 'ALL');
    const isProt = Boolean(p.manualDisb);
    const hasVc = Boolean(p.code && vc.has(p.code));
    const t25Disp = Number(toDisplay(p.tt25 || 0).toFixed(4));
    const t26Disp = Number(toDisplay(p.tt26 || 0).toFixed(4));
    const noteVal = p.manualDisbNote || p.note || '';
    return `<tr class="${isProt ? 'bg-teal-soft' : ''}" data-mkey="${escapeHtml(k)}" data-munit="${escapeHtml(p.unit || 'nv1')}" data-mcode="${escapeHtml(p.code || '')}" data-mname="${escapeHtml(p.name || '')}" data-orig-prot="${isProt ? '1' : '0'}" data-orig-tt25="${Number(p.tt25 || 0)}" data-orig-tt26="${Number(p.tt26 || 0)}" data-orig-note="${escapeHtml(noteVal)}">
      <td class="center"><input type="checkbox" class="manual-prot-chk" ${isProt ? 'checked' : ''} ${canEditManual ? '' : 'disabled'} title="Bảo vệ số thủ công khỏi bị ghi đè khi nạp ĐTKB" /></td>
      <td class="mono" style="font-weight:700;">${escapeHtml(p.code || 'Thiếu mã')}</td>
      <td>
        <div style="font-weight:600;">${escapeHtml(p.name)} ${isProt ? '<span class="pill pill-teal">Nhập thủ công</span>' : ''}${!hasVc ? ' <span class="pill pill-amber">Chưa có ĐTKB</span>' : ''}</div>
        <div class="text-muted" style="font-size:10.5px;">${escapeHtml(shortInvName(p.investor))}</div>
      </td>
      <td class="center mono">${escapeHtml(TREASURY_UNIT_NAMES[p.unit || 'nv1'] || p.unit || 'NV 1')}</td>
      <td class="num tabular-nums">${fmtNum(m.khv)}</td>
      <td class="num"><input type="number" step="any" class="inp inp-sm manual-tt25-inp" value="${t25Disp}" data-factor="${factorToBase}" ${canEditManual ? '' : 'disabled'} style="width:112px;text-align:right;" /></td>
      <td class="num"><input type="number" step="any" class="inp inp-sm manual-tt26-inp" value="${t26Disp}" data-factor="${factorToBase}" ${canEditManual ? '' : 'disabled'} style="width:112px;text-align:right;" /></td>
      <td><input type="text" class="inp inp-sm manual-note-sys-inp" value="${escapeHtml(noteVal)}" placeholder="Lý do nhập thủ công..." ${canEditManual ? '' : 'disabled'} style="width:100%;" /></td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="center text-muted" style="padding:16px;">Không tìm thấy dự án phù hợp.</td></tr>`;
}

function renderDcC205aPanel() {
  const crossTbody = document.getElementById('rec-cross-tbody');
  if (!crossTbody) return;
  const allDcC205a = buildAllDcC205aRows();
  const baseScopedCross = state.activeUnit === 'ALL' ? allDcC205a : allDcC205a.filter((v) => (v.u || 'nv1') === state.activeUnit);
  const countByU = {};
  let nonNv1Count = 0;
  baseScopedCross.forEach((v) => {
    const u = v.u || 'nv1';
    countByU[u] = (countByU[u] || 0) + 1;
    if (u !== 'nv1') nonNv1Count++;
  });
  const unitOrder = ['nv1', 'nv3', 'nv4', 'gd1', 'gd2', 'gd3', 'gd4', 'gd5', 'gd6', 'gd7', 'gd8'].filter((u) => countByU[u]);
  if (state.crossYearUnitFilter !== 'ALL' && state.crossYearUnitFilter !== 'NON_NV1' && !countByU[state.crossYearUnitFilter]) {
    state.crossYearUnitFilter = 'ALL';
  }

  const pillsEl = document.getElementById('rec-cross-unit-pills');
  if (pillsEl) {
    pillsEl.innerHTML = [
      `<button type="button" class="subtab-btn ${state.crossYearUnitFilter === 'ALL' ? 'active' : ''}" data-cy-unit="ALL" style="padding:4px 10px;font-size:11.5px;border:1px solid #cbd5e1;">Tất cả (${baseScopedCross.length})</button>`,
      ...(nonNv1Count > 0 && state.activeUnit === 'ALL'
        ? [`<button type="button" class="subtab-btn ${state.crossYearUnitFilter === 'NON_NV1' ? 'active' : ''}" data-cy-unit="NON_NV1" style="padding:4px 10px;font-size:11.5px;border:1px solid #f59e0b;color:#b45309;">Ngoài NV 1 (${nonNv1Count})</button>`]
        : []),
      ...unitOrder.map((u) => `<button type="button" class="subtab-btn ${state.crossYearUnitFilter === u ? 'active' : ''}" data-cy-unit="${escapeHtml(u)}" style="padding:4px 10px;font-size:11.5px;border:1px solid #cbd5e1;">${escapeHtml(TREASURY_UNIT_NAMES[u] || u)} (${countByU[u]})</button>`),
    ].join('');
    pillsEl.querySelectorAll('[data-cy-unit]').forEach((btn) => {
      btn.addEventListener('click', () => { state.crossYearUnitFilter = btn.dataset.cyUnit; renderDcC205aPanel(); });
    });
  }

  const kindF = document.getElementById('rec-cross-kind-filter')?.value || 'ALL';
  const yearF = document.getElementById('rec-cross-year-filter')?.value || 'ALL';
  const searchF = normKey(document.getElementById('rec-cross-search')?.value || '');
  const yrStr = String(state.activeYear);

  const shownCross = baseScopedCross.filter((v) => {
    const u = v.u || 'nv1';
    if (state.crossYearUnitFilter === 'NON_NV1' && u === 'nv1') return false;
    if (state.crossYearUnitFilter !== 'ALL' && state.crossYearUnitFilter !== 'NON_NV1' && u !== state.crossYearUnitFilter) return false;
    if (kindF !== 'ALL' && v.kind !== kindF) return false;
    const isSameYr = String(v.voucherYear || '') === yrStr;
    if (yearF === 'SAME' && !isSameYr) return false;
    if (yearF === 'DIFF' && isSameYr) return false;
    if (searchF && !`${normKey(v.c)} ${normKey(v.n)} ${normKey(v.srcCode)}`.includes(searchF)) return false;
    return true;
  }).sort(compareProjectCodeAsc);

  const crossBadge = document.getElementById('rec-cross-badge');
  const canResolveCy = (canUpload('dtkb') || state.user?.isAdmin) && !OFFLINE;
  document.getElementById('btn-save-cross-year')?.classList.toggle('hidden', !canResolveCy);
  document.getElementById('btn-cy-save-only')?.classList.toggle('hidden', !canResolveCy);
  document.getElementById('btn-cy-preview')?.classList.toggle('hidden', !canResolveCy);
  document.getElementById('rec-cross-bulk-bar')?.classList.toggle('hidden', !canResolveCy);
  const chkAllEl = document.getElementById('rec-cross-chk-all');
  if (chkAllEl) chkAllEl.checked = false;

  const khvByCodeClient = new Map();
  (state.projects || []).forEach((p) => {
    const c = String(p.code || '').trim();
    if (!c) return;
    const cur = khvByCodeClient.get(c) || { khv26: 0, khv25: 0 };
    cur.khv26 += Number(p.khv26) || 0;
    cur.khv25 += Number(p.khv25) || 0;
    khvByCodeClient.set(c, cur);
  });

  if (crossBadge) crossBadge.textContent = `${shownCross.length} / ${baseScopedCross.length} chứng từ`;
  crossTbody.innerHTML = shownCross.slice(0, 260).map((v) => {
    const k = crossYearVoucherKeyClient(v);
    const dec = state.crossYearDecisions?.[k] || {};
    const act = dec.action || 'pending';
    const note = dec.note || '';
    const isSameYr = String(v.voucherYear || '') === yrStr;
    const hk = khvByCodeClient.get(String(v.c || '').trim());
    const isKdOnly = Boolean(hk && hk.khv26 <= 1e-6 && hk.khv25 > 1e-6);
    const isCurOnly = Boolean(hk && hk.khv25 <= 1e-6 && hk.khv26 > 1e-6);
    const hasKdPrevYr = Boolean(hk && hk.khv25 > 1e-6 && String(v.voucherYear) === String(state.activeYear - 1));
    const defaultApplied = isSameYr || (v.kind === 'DC' && (isKdOnly || hasKdPrevYr));
    const defaultTarget = isKdOnly ? 'tt25' : (isCurOnly ? 'tt26' : (isSameYr ? 'tt26' : 'tt25'));
    let statusPill = '<span class="pill pill-slate">Chưa tính</span>';
    if (act === 'delete') statusPill = '<span class="pill pill-rose">Chờ xóa hẳn</span>';
    else if (act === 'skip') statusPill = '<span class="pill pill-amber">Không tính</span>';
    else if (act === 'tt26') statusPill = '<span class="pill pill-emerald">Tính → Năm nay</span>';
    else if (act === 'tt25') statusPill = '<span class="pill pill-teal">Tính → KHVKD</span>';
    else if (defaultApplied) statusPill = `<span class="pill pill-sky">${defaultTarget === 'tt25' ? 'Mặc định: KHVKD' : 'Mặc định: Năm nay'}</span>`;
    const rowCls = act === 'delete' ? 'row-warn' : (act === 'tt26' || act === 'tt25' ? 'bg-teal-soft' : (act === 'skip' ? 'row-zero-adv' : ''));
    const signedDisp = v.kind === 'C205a' ? (Number(v.a || 0) > 0 ? -Number(v.a || 0) : Number(v.a || 0)) : Number(v.a || 0);
    return `<tr class="${rowCls}">
      <td class="center"><input type="checkbox" class="cy-row-chk" data-cykey="${escapeHtml(k)}" ${canResolveCy ? '' : 'disabled'} /></td>
      <td class="center"><span class="pill ${v.kind === 'C205a' ? 'pill-amber' : 'pill-indigo'}">${escapeHtml(v.kind)}</span>${v.loai ? `<div class="text-muted" style="font-size:10px;margin-top:2px;">${escapeHtml(v.loai)}</div>` : ''}</td>
      <td class="center mono">${escapeHtml(TREASURY_UNIT_NAMES[v.u || 'nv1'] || v.u || 'NV 1')}</td>
      <td class="center tabular-nums" style="font-weight:700;">${escapeHtml(v.voucherYear || '—')}</td>
      <td class="mono">${escapeHtml(v.c || '—')}</td>
      <td style="font-weight:500;">${escapeHtml(v.n || '')}</td>
      <td class="center mono">${escapeHtml(v.srcCode || '—')}</td>
      <td class="num tabular-nums ${signedDisp < 0 ? 'text-rose' : 'text-teal'}" style="font-weight:700;">${fmtNum(signedDisp)}</td>
      <td class="center">${statusPill}</td>
      <td><select class="sel inp-sm cy-action-sel" data-cykey="${escapeHtml(k)}" ${canResolveCy ? '' : 'disabled'}>
        <option value="pending" ${act === 'pending' ? 'selected' : ''}>— Mặc định hệ thống —</option>
        <option value="tt26" ${act === 'tt26' ? 'selected' : ''}>✅ Chấp nhận → Năm nay (${state.activeYear})</option>
        <option value="tt25" ${act === 'tt25' ? 'selected' : ''}>✅ Chấp nhận → KHV kéo dài</option>
        <option value="skip" ${act === 'skip' ? 'selected' : ''}>⏸ Không tính (tạm bỏ qua)</option>
        <option value="delete" ${act === 'delete' ? 'selected' : ''}>🗑 XÓA HẲN khỏi hệ thống</option>
      </select></td>
      <td><input type="text" class="inp inp-sm cy-note-inp" data-cykey="${escapeHtml(k)}" value="${escapeHtml(note)}" placeholder="Ghi chú..." ${canResolveCy ? '' : 'disabled'} style="width:100%;" /></td>
    </tr>`;
  }).join('') || `<tr><td colspan="11" class="center text-muted" style="padding:14px;">Không có chứng từ DC / C205a nào khớp bộ lọc hiện tại.</td></tr>`;
}

function collectManualDisbChanges() {
  const updates = [];
  const tbody = document.getElementById('rec-manual-tbody');
  if (!tbody) return updates;
  tbody.querySelectorAll('tr[data-mkey]').forEach((tr) => {
    const protEl = tr.querySelector('.manual-prot-chk');
    const t25El = tr.querySelector('.manual-tt25-inp');
    const t26El = tr.querySelector('.manual-tt26-inp');
    const noteEl = tr.querySelector('.manual-note-sys-inp');
    if (!protEl || !t25El || !t26El) return;
    const factor = Number(t25El.dataset.factor || 1);
    const origProt = tr.dataset.origProt === '1';
    const orig25 = Number(tr.dataset.origTt25 || 0);
    const orig26 = Number(tr.dataset.origTt26 || 0);
    const origNote = tr.dataset.origNote || '';

    const nextProt = Boolean(protEl.checked);
    const next25 = Number(((Number(t25El.value) || 0) * factor).toFixed(6));
    const next26 = Number(((Number(t26El.value) || 0) * factor).toFixed(6));
    const nextNote = (noteEl?.value || '').trim();

    if (nextProt !== origProt || Math.abs(next25 - orig25) > 1e-4 || Math.abs(next26 - orig26) > 1e-4 || nextNote !== origNote) {
      updates.push({
        unit: tr.dataset.munit || 'nv1',
        code: tr.dataset.mcode || '',
        name: tr.dataset.mname || '',
        manualDisb: nextProt,
        tt25: next25,
        tt26: next26,
        origTt25: orig25,
        origTt26: orig26,
        manualDisbNote: nextNote,
      });
    }
  });
  return updates;
}

function renderManualDisbPreview() {
  const panel = document.getElementById('manual-review-panel');
  const body = document.getElementById('manual-review-body');
  if (!panel || !body) return;
  const updates = collectManualDisbChanges();
  body.innerHTML = updates.length
    ? `<div class="table-wrap-sm" style="max-height:200px;"><table class="data-table"><thead><tr><th>Mã DA</th><th>Tên dự án</th><th class="center">Bảo vệ</th><th class="num">TT KD (Cũ → Mới)</th><th class="num">TT Năm nay (Cũ → Mới)</th><th>Ghi chú</th></tr></thead><tbody>
        ${updates.map((u) => `<tr>
          <td class="mono" style="font-weight:700;">${escapeHtml(u.code || '—')}</td>
          <td>${escapeHtml(u.name)}</td>
          <td class="center">${u.manualDisb ? '<span class="pill pill-teal">Có</span>' : '<span class="pill pill-slate">Không</span>'}</td>
          <td class="num tabular-nums">${fmtNum(u.origTt25)} → <strong>${fmtNum(u.tt25)}</strong></td>
          <td class="num tabular-nums">${fmtNum(u.origTt26)} → <strong class="text-teal">${fmtNum(u.tt26)}</strong></td>
          <td class="text-muted">${escapeHtml(u.manualDisbNote || '—')}</td>
        </tr>`).join('')}
      </tbody></table></div>`
    : `<div class="text-muted" style="font-size:12px;">✓ Chưa có chỉnh sửa số giải ngân thủ công nào. Hãy sửa ô TT Kéo dài / TT Năm nay hoặc tích Bảo vệ rồi bấm lại.</div>`;
  panel.classList.remove('hidden');
}

async function saveManualDisbChanges() {
  const updates = collectManualDisbChanges();
  if (!updates.length) { showToast('Chưa có chỉnh sửa nào để lưu.', 'warn'); return; }
  const btn = document.getElementById('btn-manual-save');
  const origTxt = btn?.textContent || '';
  if (btn) { btn.disabled = true; btn.textContent = 'Đang lưu & đồng bộ…'; }
  try {
    const r = await apiFetch('/api/projects/manual-disb', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fiscalYear: state.activeYear, updates }),
    });
    document.getElementById('manual-review-panel')?.classList.add('hidden');
    await loadDatasetForYear(state.activeYear);
    appendLog(`✅ ${r.summary}`);
    showToast(r.summary || `Đã lưu số giải ngân thủ công cho ${updates.length} dự án!`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt || '💾 Lưu & Đồng bộ'; }
  }
}

// ================= TAB 5: COA 10 SEGMENTS + 2-STEP PREVIEW/PUBLISH =================
function buildCOASegmentUI() {
  document.getElementById('coa-segments-grid').innerHTML = state.segNames.map((name, i) => {
    const vals = state.segValues[i] || [];
    return `<div class="status-box" style="${i === 2 || i === 9 ? 'border-color:#99f6e4;background:#f0fdfa;' : ''}">
      <label class="field-lbl" style="margin-bottom:4px;">${escapeHtml(name)}</label>
      <select data-seg-idx="${i}" class="coa-seg-sel sel inp-sm" style="width:100%;">
        <option value="">Tất cả (${vals.length})</option>
        ${vals.map((v) => `<option value="${escapeHtml(v)}" ${state.coaFilters[i] === v ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}
      </select>
    </div>`;
  }).join('');
  document.querySelectorAll('.coa-seg-sel').forEach((sel) =>
    sel.addEventListener('change', (e) => { state.coaFilters[Number(e.target.dataset.segIdx)] = e.target.value; renderCOA(); })
  );
}
function getFilteredCOA() {
  return getScopedC301().filter((row) => state.coaFilters.every((f, i) => !f || row.s[i] === f));
}
function renderCOA() {
  if (!document.getElementById('coa-segments-grid').children.length && state.segNames.length) buildCOASegmentUI();
  else document.querySelectorAll('.coa-seg-sel').forEach((sel) => (sel.value = state.coaFilters[Number(sel.dataset.segIdx)] || ''));
  const list = getFilteredCOA();
  document.getElementById('coa-match-groups').textContent = list.length.toLocaleString('vi-VN');
  document.getElementById('coa-match-rows').textContent = list.reduce((a, r) => a + r.cnt, 0).toLocaleString('vi-VN');
  document.getElementById('coa-match-amt').textContent = fmtNum(list.reduce((a, r) => a + r.a, 0));
  document.getElementById('coa-tbody').innerHTML = list.slice(0, 150).map((r) => `<tr><td class="mono" style="text-transform:uppercase;">${escapeHtml(r.u || 'nv1')}</td><td class="mono">${escapeHtml(r.s[3] || r.c || '—')}</td><td>${escapeHtml(r.n)}</td><td class="center mono">${escapeHtml(r.s[1])}</td><td class="center" style="font-weight:700;">${escapeHtml(r.s[2])}</td><td class="center mono">${escapeHtml(r.s[4])}</td><td class="center mono">${escapeHtml(r.s[6])}</td><td class="center mono">${escapeHtml(r.s[7])}</td><td class="center text-teal" style="font-weight:700;">${escapeHtml(r.s[9])}</td><td class="center tabular-nums">${r.cnt}</td><td class="num text-teal" style="font-weight:600;">${fmtNum(r.a)}</td></tr>`).join('') || `<tr><td colspan="11" class="center text-muted" style="padding:16px;">Không có chứng từ khớp bộ lọc.</td></tr>`;
}

function renderProcessStatusCard() {
  const grid = document.getElementById('proc-last-uploads-grid');
  if (!grid) return;
  const yr = state.activeYear;
  const yrLbl = document.getElementById('proc-uploads-year-lbl');
  if (yrLbl) yrLbl.textContent = String(yr);
  const slots = [
    { key: 'khv', title: '0. Kế hoạch vốn (KHV)', target: `fiscalDatasets/${yr}_projects` },
    { key: 'dtkb', title: '1. Chứng từ ĐTKB (9.6)', target: `fiscalDatasets/${yr}_vouchers` },
    { key: 'gdn', title: '2. Giấy đề nghị (9.5 — 53/54)', target: `fiscalDatasets/${yr}_vouchers` },
    { key: 'advances', title: '5. Dư tạm ứng (3–6–9)', target: `fiscalDatasets/${yr}_advances` },
    { key: 'tabmis', title: '4a. Đối chiếu Tabmis', target: `fiscalDatasets/${yr}_compare` },
    { key: 'thbc', title: '4b. Đối chiếu THBC', target: `fiscalDatasets/${yr}_compare` },
  ];
  const up = state.lastUploads || {};
  grid.innerHTML = slots.map((s) => {
    const info = up[s.key];
    if (!info) {
      return `<div class="upload-status-item">
        <div style="font-weight:700;color:#334155;">${escapeHtml(s.title)}</div>
        <div class="text-muted" style="margin-top:3px;">Chưa nạp file bổ sung (đang dùng dữ liệu gốc).</div>
        <div class="mono text-muted" style="font-size:10px;margin-top:4px;">Đích lưu: ${escapeHtml(s.target)}</div>
      </div>`;
    }
    const when = info.uploadedAt ? new Date(info.uploadedAt).toLocaleString('vi-VN') : '';
    const extraParts = [];
    if (info.projectCount !== undefined) extraParts.push(`${info.projectCount} dự án`);
    if (info.totalKhv !== undefined) extraParts.push(`KHV: ${Number(info.totalKhv).toLocaleString('vi-VN')} Trđ`);
    if (info.c301Count !== undefined) extraParts.push(`${info.c301Count} nhóm C301`);
    if (info.crossYearCount) extraParts.push(`tách ${info.crossYearCount} khác năm`);
    if (info.groupCount !== undefined) extraParts.push(`${info.groupCount} nhóm`);
    if (info.refDate) extraParts.push(`mốc ${info.refDate}`);
    return `<div class="upload-status-item has-data">
      <div style="font-weight:700;color:#0f766e;">✓ ${escapeHtml(s.title)}</div>
      <div style="font-weight:600;color:#0f172a;margin-top:3px;word-break:break-word;">${escapeHtml(info.filename || s.key.toUpperCase())}</div>
      ${extraParts.length ? `<div style="margin-top:2px;color:#115e59;">${escapeHtml(extraParts.join(' · '))}</div>` : ''}
      <div class="text-muted" style="font-size:10.5px;margin-top:3px;">${escapeHtml(when)}${info.uploadedBy ? ` · ${escapeHtml(info.uploadedBy)}` : ''}</div>
      <div class="mono text-muted" style="font-size:10px;margin-top:2px;">Đích lưu: ${escapeHtml(info.target || s.target)}</div>
    </div>`;
  }).join('');
}

// ================= KHV LEDGER (SỔ QĐ THEO DÕI KẾ HOẠCH VỐN) =================
function setKhvDirty(dirty) {
  state.khvDirty = Boolean(dirty);
  const badge = document.getElementById('khv-dirty-badge');
  if (badge) badge.classList.toggle('hidden', !state.khvDirty);
  const saveOnlyBtn = document.getElementById('btn-khv-save-only');
  if (saveOnlyBtn) {
    saveOnlyBtn.textContent = state.khvDirty ? '💾 Lưu sổ QĐ *' : '💾 Lưu sổ QĐ';
  }
  const syncBtn = document.getElementById('btn-khv-save-sync');
  if (syncBtn) {
    syncBtn.textContent = state.khvDirty ? '🔄 Đồng bộ báo cáo *' : '🔄 Đồng bộ báo cáo';
  }
}

function getKhvLedgerComputedTotals() {
  const ledger = getActiveKhvLedger();
  const decisions = ledger.decisions || [];
  const rows = ledger.rows || [];
  const bySrc = {};
  KHV_SRC_CODES.forEach((c) => { bySrc[c] = 0; });
  const colTotals = {};
  decisions.forEach((d) => { colTotals[d.id] = 0; });
  let grandTotal = 0;
  let noCodeCount = 0;
  rows.forEach((r) => {
    let rTot = 0;
    decisions.forEach((d) => {
      const v = Number(r.amounts?.[d.id] || 0);
      rTot += v;
      colTotals[d.id] = Number((colTotals[d.id] + v).toFixed(4));
    });
    r.total = Number(rTot.toFixed(6));
    grandTotal += r.total;
    const sc = String(r.srcCode || '').trim().replace(/^0+/, '');
    bySrc[sc] = Number(((bySrc[sc] || 0) + r.total).toFixed(4));
    if (!r.code || !/^\d{5,12}$/.test(String(r.code))) noCodeCount++;
  });
  return { bySrc, colTotals, grandTotal: Number(grandTotal.toFixed(4)), noCodeCount };
}

function updateKhvLedgerSummaryDOM() {
  const ledger = getActiveKhvLedger();
  const isKdMode = state.khvLedgerMode === 'khvkd';
  const { bySrc, colTotals, grandTotal, noCodeCount } = getKhvLedgerComputedTotals();
  const kdSum = (state.projects || [])
    .reduce((a, p) => a + (Number(p.khv25) || 0), 0);

  const elYr = document.getElementById('khv-ledger-yr-lbl');
  if (elYr) elYr.textContent = isKdMode ? `${state.activeYear} (Kéo dài)` : String(state.activeYear);
  const elRows = document.getElementById('khv-kpi-rows');
  if (elRows) elRows.textContent = (ledger.rows || []).length.toLocaleString('vi-VN');
  const elQds = document.getElementById('khv-kpi-qds');
  if (elQds) elQds.textContent = String((ledger.decisions || []).length);
  const elTot = document.getElementById('khv-kpi-total');
  if (elTot) elTot.textContent = grandTotal.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const elKd = document.getElementById('khv-kpi-kd');
  if (elKd) elKd.textContent = kdSum.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const elNc = document.getElementById('khv-kpi-nocode');
  if (elNc) elNc.textContent = String(noCodeCount);

  const curSrc = document.getElementById('khv-flt-src')?.value || 'ALL';
  const pillBar = document.getElementById('khv-src-pills');
  if (pillBar) {
    const allCodes = Array.from(new Set([...KHV_SRC_CODES, ...Object.keys(bySrc).filter((k) => Math.abs(bySrc[k]) > 1e-6)]));
    pillBar.innerHTML =
      `<button type="button" class="src-pill ${curSrc === 'ALL' ? 'active' : ''}" data-khv-src-pill="ALL"><span class="src-code">TẤT CẢ</span><span class="src-val">${grandTotal.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}</span></button>` +
      allCodes.map((sc) => `<button type="button" class="src-pill ${curSrc === sc ? 'active' : ''}" data-khv-src-pill="${escapeHtml(sc)}"><span class="src-code">${escapeHtml(sc)}</span><span>${escapeHtml(KHV_SRC_LABELS[sc] || 'Khác')}</span><span class="src-val">${(bySrc[sc] || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}</span></button>`).join('');
    pillBar.querySelectorAll('[data-khv-src-pill]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const sel = document.getElementById('khv-flt-src');
        if (sel) sel.value = btn.dataset.khvSrcPill;
        renderKhvLedger();
      })
    );
  }
  return { bySrc, colTotals, grandTotal, noCodeCount };
}

function getActiveKhvLedger() {
  if (state.khvLedgerMode === 'khvkd') {
    if (!state.khvkdLedger || !Array.isArray(state.khvkdLedger.rows)) {
      state.khvkdLedger = { decisions: [], rows: [], fiscalYear: state.activeYear, kind: 'khvkd' };
    }
    return state.khvkdLedger;
  }
  if (!state.khvLedger || !Array.isArray(state.khvLedger.rows)) {
    state.khvLedger = { decisions: [], rows: [], fiscalYear: state.activeYear, kind: 'khv' };
  }
  return state.khvLedger;
}

function getFilteredKhvRows() {
  const rows = getActiveKhvLedger().rows || [];
  const srcF = document.getElementById('khv-flt-src')?.value || 'ALL';
  const invF = document.getElementById('khv-flt-inv')?.value || 'ALL';
  const q = normKey(document.getElementById('khv-flt-search')?.value || '');
  const onlyNoCode = Boolean(document.getElementById('khv-flt-nocode')?.checked);
  const hideZero = Boolean(document.getElementById('khv-flt-hidezero')?.checked);
  return rows.filter((r) => {
    if (srcF !== 'ALL' && String(r.srcCode || '').replace(/^0+/, '') !== srcF) return false;
    if (invF !== 'ALL' && r.investor !== invF) return false;
    if (onlyNoCode && r.code && /^\d{5,12}$/.test(String(r.code))) return false;
    if (hideZero && Math.abs(Number(r.total) || 0) < 1e-6) return false;
    if (q) {
      const hay = normKey(`${r.name || ''} ${r.code || ''} ${r.investor || ''} ${r.srcCode || ''} ${TREASURY_UNIT_NAMES[r.unit] || r.unit || ''}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateKhvFooterDOM(filteredRows) {
  const decisions = getActiveKhvLedger().decisions || [];
  const tfoot = document.getElementById('khv-ledger-tfoot');
  if (!tfoot) return;
  let fTot = 0;
  const fCol = {};
  decisions.forEach((d) => { fCol[d.id] = 0; });
  filteredRows.forEach((r) => {
    fTot += Number(r.total) || 0;
    decisions.forEach((d) => { fCol[d.id] += Number(r.amounts?.[d.id] || 0); });
  });
  tfoot.innerHTML = `<tr>
    <td class="sticky-col-1 center" colspan="6" style="text-align:right;">TỔNG CỘNG (${filteredRows.length} dòng hiển thị)</td>
    <td class="num text-teal" id="khv-foot-grand">${fTot.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}</td>
    ${decisions.map((d) => `<td class="num">${(fCol[d.id] || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>`).join('')}
  </tr>`;
}

function renderKhvLedger() {
  const panel = document.getElementById('proc-panel-khv-ledger');
  if (!panel) return;
  const isKdMode = state.khvLedgerMode === 'khvkd';
  const modeLbl = document.getElementById('khv-ledger-mode-lbl');
  if (modeLbl) modeLbl.textContent = isKdMode ? 'KHV kéo dài' : 'KHV';
  document.getElementById('btn-khv-mode-cur')?.classList.toggle('active', !isKdMode);
  document.getElementById('btn-khv-mode-kd')?.classList.toggle('active', isKdMode);

  const ledger = getActiveKhvLedger();
  const decisions = ledger.decisions || [];
  const rows = ledger.rows || [];
  const canEdit = canUpload('khv');

  // Populate investor filter & datalist (include newly added CĐT from catalog!)
  const invs = Array.from(new Set([
    ...rows.map((r) => r.investor),
    ...(state.investorCatalog || []),
    ...(state.investorsOrder || []),
  ].filter((i) => i && !isFakeUnitInvestorClient(i)))).sort((a, b) => a.localeCompare(b, 'vi'));
  const invSel = document.getElementById('khv-flt-inv');
  if (invSel) {
    const curInv = invSel.value || 'ALL';
    invSel.innerHTML = `<option value="ALL">Tất cả Chủ đầu tư (${invs.length})</option>` +
      invs.map((i) => `<option value="${escapeHtml(i)}">${escapeHtml(i)}</option>`).join('');
    invSel.value = invs.includes(curInv) ? curInv : 'ALL';
  }
  const dl = document.getElementById('khv-inv-datalist');
  if (dl) dl.innerHTML = invs.map((i) => `<option value="${escapeHtml(i)}"></option>`).join('');

  updateKhvLedgerSummaryDOM();
  setKhvDirty(state.khvDirty);

  const filtered = [...getFilteredKhvRows()].sort((a, b) => compareProjectCodeAsc(a, b) || String(a.srcCode || '').localeCompare(String(b.srcCode || ''), 'en', { numeric: true }));
  const infoEl = document.getElementById('khv-filtered-info');
  if (infoEl) infoEl.textContent = `${filtered.length} / ${rows.length} dòng`;

  const thead = document.getElementById('khv-ledger-thead');
  const tbody = document.getElementById('khv-ledger-tbody');
  if (!thead || !tbody) return;

  const unitOptsHtml = (cur) => `<option value="" ${!cur ? 'selected' : ''}>Tự động</option>` +
    Object.entries(TREASURY_UNIT_NAMES).map(([k, lbl]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${escapeHtml(lbl)}</option>`).join('');

  thead.innerHTML = `<tr>
    <th class="sticky-col-1 center" style="width:42px;">STT</th>
    <th class="sticky-col-2" style="min-width:250px;max-width:310px;">Tên dự án</th>
    <th class="center" style="width:94px;">Mã DA</th>
    <th style="min-width:170px;max-width:220px;">Chủ đầu tư</th>
    <th class="center" style="width:62px;">Nguồn</th>
    <th class="center" style="width:96px;" title="Đơn vị thực hiện giải ngân (chọn khi dự án thanh toán ở 2 nơi)">Đơn vị GN</th>
    <th class="num" style="min-width:105px;background:#e6fffa;color:#0f766e;">Tổng cộng</th>
    ${decisions.map((d) => `<th class="num" style="min-width:98px;" title="${escapeHtml(d.label)}">${escapeHtml(d.label)}</th>`).join('')}
  </tr>`;

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${7 + decisions.length}" class="center text-muted" style="padding:26px;">Chưa có dữ liệu Sổ QĐ ${isKdMode ? 'KHV kéo dài (khvkd)' : 'KHV'} cho niên độ ${state.activeYear}. Hãy nạp file <code>${isKdMode ? 'khvkd.xlsx' : 'khv.xlsx'}</code> ở Subtab 1 hoặc bấm <strong>+ Thêm dự án mới</strong>.</td></tr>`;
    updateKhvFooterDOM([]);
    return;
  }

  tbody.innerHTML = filtered.map((r, idx) => {
    const hasCode = r.code && /^\d{5,12}$/.test(String(r.code));
    const totalStr = (Number(r.total) || 0).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
    const rowUnit = r.unit || '';
    return `<tr class="${hasCode ? '' : 'row-nocode'}" data-row-id="${escapeHtml(r.id)}">
      <td class="sticky-col-1 center tabular-nums text-muted">${escapeHtml(r.stt || String(idx + 1))}</td>
      <td class="sticky-col-2" style="font-weight:500;max-width:310px;white-space:normal;line-height:1.28;">${escapeHtml(r.name)}</td>
      <td class="center">${canEdit
        ? `<input type="text" class="khv-code-inp ${hasCode ? '' : 'missing'}" data-rid="${escapeHtml(r.id)}" value="${escapeHtml(r.code || '')}" placeholder="7 số..." />`
        : `<span class="mono">${escapeHtml(r.code || '—')}</span>`}</td>
      <td style="min-width:185px;max-width:240px;padding:2px 4px;">${canEdit
        ? `<input type="text" list="khv-inv-datalist" class="inp inp-sm khv-inv-inp" data-rid="${escapeHtml(r.id)}" value="${escapeHtml(r.investor || '')}" placeholder="Nhập tên Chủ đầu tư..." style="width:100%;font-size:11.5px;padding:3px 6px;" />`
        : `<span style="color:#334155;white-space:normal;line-height:1.25;">${escapeHtml(r.investor)}</span>`}</td>
      <td class="center mono" style="font-weight:800;color:#0f766e;">${escapeHtml(r.srcCode)}</td>
      <td class="center" style="padding:2px 4px;">${canEdit
        ? `<select class="sel inp-sm khv-unit-sel" data-rid="${escapeHtml(r.id)}" style="font-size:11px;padding:2px 4px;width:88px;">${unitOptsHtml(rowUnit)}</select>`
        : `<span class="mono" style="font-size:11px;">${escapeHtml(TREASURY_UNIT_NAMES[rowUnit] || 'Tự động')}</span>`}</td>
      <td class="num tabular-nums" data-tot-for="${escapeHtml(r.id)}" style="font-weight:800;background:#f0fdfa;color:${(r.total || 0) < 0 ? '#be123c' : '#0f766e'};">${totalStr}</td>
      ${decisions.map((d) => {
        const val = Number(r.amounts?.[d.id] || 0);
        if (!canEdit) {
          return `<td class="num tabular-nums" style="${val < 0 ? 'color:#be123c;font-weight:700;' : (val > 0 ? 'font-weight:600;' : 'color:#cbd5e1;')}">${val !== 0 ? val.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : ''}</td>`;
        }
        const cls = val < 0 ? 'is-neg' : (val > 0 ? 'is-nonzero' : '');
        return `<td class="num" style="padding:2px 3px;"><input type="number" step="any" class="khv-num-inp ${cls}" data-rid="${escapeHtml(r.id)}" data-did="${escapeHtml(d.id)}" value="${val !== 0 ? val : ''}" placeholder="0" /></td>`;
      }).join('')}
    </tr>`;
  }).join('') || `<tr><td colspan="${7 + decisions.length}" class="center text-muted" style="padding:22px;">Không có dòng nào khớp bộ lọc.</td></tr>`;

  updateKhvFooterDOM(filtered);

  // Bind inline edits (update DOM in place without full re-render so focus stays put!)
  tbody.querySelectorAll('.khv-inv-inp').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const rid = e.target.dataset.rid;
      const val = String(e.target.value || '').trim();
      const activeLdg = getActiveKhvLedger();
      const row = (activeLdg.rows || []).find((x) => x.id === rid);
      if (!row) return;
      if (val && isFakeUnitInvestorClient(val)) {
        showToast('Không nhập tên Đơn vị giải ngân (PGD/NV) vào cột Chủ đầu tư.', 'error');
        e.target.value = row.investor || '';
        return;
      }
      const nextInv = val || 'Chưa xác định CĐT';
      row.investor = nextInv;
      if (row.code) {
        (activeLdg.rows || []).forEach((sib) => {
          if (sib.code === row.code && sib.id !== row.id) {
            sib.investor = nextInv;
            const sibInp = tbody.querySelector(`.khv-inv-inp[data-rid="${CSS.escape(sib.id)}"]`);
            if (sibInp) sibInp.value = nextInv;
          }
        });
      }
      setKhvDirty(true);
    });
  });

  tbody.querySelectorAll('.khv-unit-sel').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const rid = e.target.dataset.rid;
      const row = (getActiveKhvLedger().rows || []).find((x) => x.id === rid);
      if (!row) return;
      row.unit = e.target.value || '';
      setKhvDirty(true);
    });
  });

  tbody.querySelectorAll('.khv-num-inp').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const rid = e.target.dataset.rid;
      const did = e.target.dataset.did;
      const raw = String(e.target.value || '').trim();
      const num = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(num)) { e.target.value = ''; return; }
      const activeLdg = getActiveKhvLedger();
      const row = (activeLdg.rows || []).find((x) => x.id === rid);
      if (!row) return;
      if (!row.amounts) row.amounts = {};
      if (Math.abs(num) < 1e-9) delete row.amounts[did];
      else row.amounts[did] = Number(num.toFixed(6));
      e.target.classList.toggle('is-neg', num < 0);
      e.target.classList.toggle('is-nonzero', num > 0);
      let rTot = 0;
      (activeLdg.decisions || []).forEach((d) => { rTot += Number(row.amounts[d.id] || 0); });
      row.total = Number(rTot.toFixed(6));
      const totCell = tbody.querySelector(`[data-tot-for="${CSS.escape(rid)}"]`);
      if (totCell) {
        totCell.textContent = row.total.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
        totCell.style.color = row.total < 0 ? '#be123c' : '#0f766e';
      }
      setKhvDirty(true);
      updateKhvLedgerSummaryDOM();
      updateKhvFooterDOM(getFilteredKhvRows());
    });
  });

  tbody.querySelectorAll('.khv-code-inp').forEach((inp) => {
    const syncCodeVal = (e, propagateSiblings) => {
      const rid = e.target.dataset.rid;
      const val = String(e.target.value || '').trim().replace(/\.0$/, '').replace(/\s+/g, '');
      if (propagateSiblings) e.target.value = val;
      const allRows = getActiveKhvLedger().rows || [];
      const row = allRows.find((x) => x.id === rid);
      if (!row) return;
      const prevCode = String(row.code || '').trim();
      const rowNameKey = normKey(row.name || '');
      row.code = val;
      const ok = /^\d{5,12}$/.test(val);
      e.target.classList.toggle('missing', !ok);
      const tr = e.target.closest('tr');
      if (tr) tr.classList.toggle('row-nocode', !ok);
      if (propagateSiblings && ok) {
        allRows.forEach((sib) => {
          if (sib.id === row.id) return;
          const sameOldCode = prevCode && String(sib.code || '').trim() === prevCode;
          const sameNameUncoded = rowNameKey && normKey(sib.name || '') === rowNameKey && (!sib.code || sib.code === prevCode);
          if (sameOldCode || sameNameUncoded) {
            sib.code = val;
            const sibInp = tbody.querySelector(`.khv-code-inp[data-rid="${CSS.escape(sib.id)}"]`);
            if (sibInp) {
              sibInp.value = val;
              sibInp.classList.remove('missing');
              sibInp.closest('tr')?.classList.remove('row-nocode');
            }
          }
        });
      }
      setKhvDirty(true);
      updateKhvLedgerSummaryDOM();
    };
    inp.addEventListener('input', (e) => syncCodeVal(e, false));
    inp.addEventListener('change', (e) => syncCodeVal(e, true));
  });
}

function buildKhvMergeSuggestions() {
  const rows = getActiveKhvLedger().rows || [];
  const noCode = rows.filter((r) => !r.code || !/^\d{5,12}$/.test(String(r.code)));
  // Candidate pool: coded ledger rows + existing coded projects (dedup by code)
  const candMap = new Map();
  rows.forEach((r) => {
    if (r.code && /^\d{5,12}$/.test(String(r.code)) && !candMap.has(r.code)) {
      candMap.set(r.code, { code: r.code, name: r.name, investor: r.investor, srcLabel: `Sổ QĐ (${r.srcCode})` });
    }
  });
  (state.projects || []).forEach((p) => {
    if (p.code && /^\d{5,12}$/.test(String(p.code)) && !candMap.has(p.code)) {
      candMap.set(p.code, { code: p.code, name: p.name, investor: p.investor, srcLabel: (p.unit || 'nv1').toUpperCase() });
    }
  });
  const cands = Array.from(candMap.values());
  return noCode.map((r) => {
    const rNorm = normKey(r.name);
    let best = null;
    let bestScore = 0;
    for (const c of cands) {
      let sc = 0;
      if (rNorm && rNorm === normKey(c.name)) sc = 1.0;
      else sc = jaccard(r.name, c.name);
      if (sc > bestScore) { bestScore = sc; best = c; }
    }
    return {
      row: r,
      suggested: bestScore >= 0.45 ? best : null,
      score: Math.round(bestScore * 100),
    };
  }).sort((a, b) => b.score - a.score);
}

function renderKhvMergeSuggestions() {
  const panel = document.getElementById('khv-merge-panel');
  const tbody = document.getElementById('khv-merge-tbody');
  const badge = document.getElementById('khv-merge-badge');
  if (!panel || !tbody) return;
  const list = buildKhvMergeSuggestions();
  if (badge) badge.textContent = `${list.length} dòng chưa có mã`;
  tbody.innerHTML = list.map((item) => {
    const r = item.row;
    const high = item.score >= 65;
    const sugTxt = item.suggested
      ? `<span class="mono" style="font-weight:700;color:#0f766e;">${escapeHtml(item.suggested.code)}</span> — ${escapeHtml(item.suggested.name.slice(0, 72))}`
      : `<span class="text-muted">Không có gợi ý đủ gần</span>`;
    const pillCls = high ? 'pill-emerald' : (item.score >= 45 ? 'pill-amber' : 'pill-slate');
    return `<tr>
      <td class="center"><input type="checkbox" class="khv-merge-chk" data-rid="${escapeHtml(r.id)}" ${high ? 'checked' : ''} /></td>
      <td style="font-weight:500;">${escapeHtml(r.name)}<div class="text-muted" style="font-size:10.5px;">${escapeHtml(r.investor)}</div></td>
      <td class="center mono" style="font-weight:700;">${escapeHtml(r.srcCode)}</td>
      <td class="num tabular-nums">${(Number(r.total) || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>
      <td style="font-size:11px;">${sugTxt}</td>
      <td class="center"><span class="pill ${pillCls}">${item.score}%</span></td>
      <td><input type="text" class="khv-code-inp khv-merge-target" data-rid="${escapeHtml(r.id)}" value="${escapeHtml(item.suggested?.code || '')}" placeholder="Nhập mã 7 số..." style="width:96px;" /></td>
    </tr>`;
  }).join('') || `<tr><td colspan="7" class="center text-muted" style="padding:16px;">Tất cả các dòng trong Sổ QĐ đều đã có mã dự án!</td></tr>`;
}

function applyKhvMerges() {
  const checked = document.querySelectorAll('.khv-merge-chk:checked');
  const ledger = getActiveKhvLedger();
  let applied = 0;
  checked.forEach((chk) => {
    const rid = chk.dataset.rid;
    const inp = document.querySelector(`.khv-merge-target[data-rid="${CSS.escape(rid)}"]`);
    const code = String(inp?.value || '').trim().replace(/\.0$/, '');
    if (!/^\d{5,12}$/.test(code)) return;
    const row = (ledger.rows || []).find((x) => x.id === rid);
    if (row) { row.code = code; applied++; }
  });
  if (!applied) {
    showToast('Chưa chọn dòng nào có mã dự án 7 số hợp lệ để ghép.', 'warn');
    return;
  }
  setKhvDirty(true);
  renderKhvLedger();
  renderKhvMergeSuggestions();
  showToast(`Đã ghép mã cho ${applied} dòng. Bấm "💾 Lưu & Đồng bộ báo cáo" để cập nhật toàn hệ thống!`);
}

function openKhvModal(mode) {
  state.khvModalMode = mode;
  const modal = document.getElementById('khv-entry-modal');
  const title = document.getElementById('khv-modal-title');
  const body = document.getElementById('khv-modal-body');
  const ledger = getActiveKhvLedger();
  const isKdMode = state.khvLedgerMode === 'khvkd';
  const decOptions = (ledger.decisions || []).map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.label)}</option>`).join('');
  const srcOptions = KHV_SRC_CODES.map((c) => `<option value="${c}">${c} — ${KHV_SRC_LABELS[c]}</option>`).join('');
  const unitOptions = `<option value="">Tự động theo số thanh toán</option>` +
    Object.entries(TREASURY_UNIT_NAMES).map(([id, lbl]) => `<option value="${id}">${escapeHtml(lbl)}</option>`).join('');

  if (mode === 'qd') {
    title.textContent = `+ Thêm cột Quyết định giao/điều chỉnh vốn${isKdMode ? ' (KHV kéo dài)' : ''}`;
    body.innerHTML = `
      <div><label class="field-lbl">Tên / Số hiệu Quyết định (vd: 4120 - 25/12/2026)</label><input id="khvm-qd-label" type="text" class="inp" placeholder="VD: 4120 - 25/12/2026" /></div>
      <label class="chk-lbl"><input id="khvm-qd-ctmtqg" type="checkbox" /><span>Đánh dấu cột thuộc CTMTQG</span></label>`;
  } else if (mode === 'add-src') {
    title.textContent = `+ Bổ sung nguồn vốn khác cho dự án có sẵn${isKdMode ? ' (KHV kéo dài)' : ''}`;
    const seen = new Map();
    (ledger.rows || []).forEach((r) => {
      const k = r.code || `N:${normKey(r.name)}`;
      if (!seen.has(k)) seen.set(k, r);
    });
    const projOpts = Array.from(seen.values()).map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.code ? `[${r.code}] ` : '')}${escapeHtml(r.name.slice(0, 75))}</option>`).join('');
    body.innerHTML = `
      <div><label class="field-lbl">Chọn dự án hiện có</label><select id="khvm-src-proj" class="sel">${projOpts}</select></div>
      <div class="grid grid-2">
        <div><label class="field-lbl">Nguồn vốn bổ sung</label><select id="khvm-src-code" class="sel">${srcOptions}</select></div>
        <div><label class="field-lbl">Đơn vị GN (tùy chọn)</label><select id="khvm-src-unit" class="sel">${unitOptions}</select></div>
      </div>
      <div class="grid grid-2">
        <div><label class="field-lbl">Cột Quyết định ghi nhận</label><select id="khvm-src-qd" class="sel">${decOptions}</select></div>
        <div><label class="field-lbl">Số tiền bổ sung (Triệu đồng, hỗ trợ số âm ĐC giảm)</label><input id="khvm-src-amt" type="number" step="any" class="inp" placeholder="VD: 1500" /></div>
      </div>`;
  } else if (mode === 'add-proj') {
    title.textContent = `+ Thêm dự án mới vào Sổ QĐ ${isKdMode ? 'KHV kéo dài' : 'KHV năm nay'}`;
    body.innerHTML = `
      <div><label class="field-lbl">Tên dự án *</label><input id="khvm-p-name" type="text" class="inp" placeholder="Nhập đầy đủ tên dự án..." /></div>
      <div class="grid grid-3">
        <div><label class="field-lbl">Mã dự án (7 số, có thể để trống)</label><input id="khvm-p-code" type="text" class="inp" placeholder="VD: 8199999" /></div>
        <div><label class="field-lbl">Nguồn vốn *</label><select id="khvm-p-src" class="sel">${srcOptions}</select></div>
        <div><label class="field-lbl">Đơn vị GN (tùy chọn)</label><select id="khvm-p-unit" class="sel">${unitOptions}</select></div>
      </div>
      <div><label class="field-lbl">Chủ đầu tư *</label><input id="khvm-p-inv" type="text" list="khv-inv-datalist" class="inp" placeholder="Chọn hoặc nhập tên CĐT..." /></div>
      <div class="grid grid-2">
        <div><label class="field-lbl">Cột Quyết định</label><select id="khvm-p-qd" class="sel">${decOptions}</select></div>
        <div><label class="field-lbl">Số tiền (Triệu đồng)</label><input id="khvm-p-amt" type="number" step="any" class="inp" placeholder="VD: 5000" /></div>
      </div>`;
  }
  modal.classList.remove('hidden');
}

function submitKhvModal() {
  const mode = state.khvModalMode;
  const ledger = getActiveKhvLedger();
  const rows = ledger.rows;
  const decisions = ledger.decisions;

  if (mode === 'qd') {
    const label = String(document.getElementById('khvm-qd-label')?.value || '').trim();
    if (!label) { showToast('Vui lòng nhập tên/số hiệu Quyết định.', 'warn'); return; }
    const isCtmtqg = Boolean(document.getElementById('khvm-qd-ctmtqg')?.checked);
    const id = `qd_${Date.now().toString(36)}`;
    decisions.push({ id, label, isCtmtqg });
    showToast(`Đã thêm cột QĐ "${label}".`);
  } else if (mode === 'add-src') {
    const baseId = document.getElementById('khvm-src-proj')?.value;
    const base = rows.find((r) => r.id === baseId);
    if (!base) return;
    const srcCode = document.getElementById('khvm-src-code')?.value || '44';
    const unit = document.getElementById('khvm-src-unit')?.value || base.unit || '';
    const did = document.getElementById('khvm-src-qd')?.value || '';
    const amt = Number(document.getElementById('khvm-src-amt')?.value || 0);
    const amounts = {};
    if (did && Math.abs(amt) > 1e-9) amounts[did] = Number(amt.toFixed(6));
    rows.push({
      id: `r_${Date.now().toString(36)}`,
      row: rows.length + 1,
      stt: String(rows.length + 1),
      name: base.name,
      code: base.code || '',
      investor: base.investor,
      srcCode,
      unit,
      amounts,
      total: Number(amt.toFixed(6)),
    });
    showToast(`Đã bổ sung dòng nguồn ${srcCode} cho "${base.name.slice(0, 45)}".`);
  } else if (mode === 'add-proj') {
    const name = String(document.getElementById('khvm-p-name')?.value || '').trim();
    if (!name) { showToast('Vui lòng nhập tên dự án.', 'warn'); return; }
    const code = String(document.getElementById('khvm-p-code')?.value || '').trim().replace(/\.0$/, '');
    const srcCode = document.getElementById('khvm-p-src')?.value || '44';
    const unit = document.getElementById('khvm-p-unit')?.value || '';
    const investor = String(document.getElementById('khvm-p-inv')?.value || '').trim() || 'Chưa xác định CĐT';
    const did = document.getElementById('khvm-p-qd')?.value || '';
    const amt = Number(document.getElementById('khvm-p-amt')?.value || 0);
    const amounts = {};
    if (did && Math.abs(amt) > 1e-9) amounts[did] = Number(amt.toFixed(6));
    rows.push({
      id: `r_${Date.now().toString(36)}`,
      row: rows.length + 1,
      stt: String(rows.length + 1),
      name,
      code,
      investor,
      srcCode,
      unit,
      amounts,
      total: Number(amt.toFixed(6)),
    });
    showToast(`Đã thêm dự án mới "${name.slice(0, 45)}".`);
  }

  document.getElementById('khv-entry-modal').classList.add('hidden');
  setKhvDirty(true);
  renderKhvLedger();
}

async function saveKhvLedger({ saveOnly = false } = {}) {
  if (!canUpload('khv')) {
    showToast('Tài khoản của bạn không có quyền lưu Sổ QĐ KHV.', 'error');
    return;
  }
  const activeEl = document.activeElement;
  if (activeEl && (activeEl.classList?.contains('khv-num-inp') || activeEl.classList?.contains('khv-code-inp') || activeEl.classList?.contains('khv-inv-inp'))) {
    activeEl.blur();
  }
  const btn = document.getElementById(saveOnly ? 'btn-khv-save-only' : 'btn-khv-save-sync');
  const origTxt = btn?.textContent || '';
  if (btn) { btn.disabled = true; btn.textContent = saveOnly ? 'Đang lưu sổ QĐ…' : 'Đang đồng bộ báo cáo…'; }
  try {
    const ledger = getActiveKhvLedger();
    const isKdMode = state.khvLedgerMode === 'khvkd';
    const { grandTotal } = getKhvLedgerComputedTotals();
    if (!isKdMode && grandTotal <= 0) {
      showToast('Đã chặn lưu vì tổng KHV năm bằng 0.', 'error');
      return;
    }
    const r = await apiFetch(`/api/khv-ledger/${state.activeYear}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: isKdMode ? 'khvkd' : 'khv',
        saveOnly,
        khvLedger: ledger,
        keepExistingKhvKd: true,
        reportDate: state.reportDate,
        note: `${saveOnly ? 'Lưu nháp' : 'Đồng bộ'} Sổ QĐ ${isKdMode ? 'KHV kéo dài' : 'KHV năm'} (${ledger.rows.length} dòng, ${ledger.decisions.length} QĐ)`,
      }),
    });
    state.khvDirty = false;
    document.getElementById('khv-review-panel')?.classList.add('hidden');
    await loadDatasetForYear(state.activeYear);
    appendLog(`✅ ${r.summary}`);
    const warns = Array.isArray(r.warnings) ? r.warnings : [];
    if (warns.length) {
      warns.slice(0, 10).forEach((w) => appendLog(`⚠️ [${w.code}] ${w.name}: ${w.note} (giữ/cũ ${Number(w.prevTt26 || 0).toLocaleString('vi-VN')} Trđ vs chứng từ ${Number(w.voucherTt26 || 0).toLocaleString('vi-VN')} Trđ)`));
    }
    const extraSync = r.syncedVoucherCount ? ` · Đã khớp lại chứng từ cho ${r.syncedVoucherCount} DA` : '';
    const extraWarn = warns.length ? ` · ⚠ ${warns.length} DA cần rà soát thủ công (xem nhật ký)` : '';
    showToast(`${r.summary || (saveOnly ? 'Đã lưu Sổ QĐ (chưa đồng bộ báo cáo)!' : 'Đã đồng bộ Sổ QĐ sang Báo cáo!')}${extraSync}${extraWarn}`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt || (saveOnly ? '💾 Lưu sổ QĐ' : '🔄 Đồng bộ báo cáo'); setKhvDirty(state.khvDirty); }
  }
}

function renderKhvReviewPreview() {
  const panel = document.getElementById('khv-review-panel');
  const body = document.getElementById('khv-review-body');
  if (!panel || !body) return;
  const ledger = getActiveKhvLedger();
  const isKdMode = state.khvLedgerMode === 'khvkd';
  const base = isKdMode ? (state.khvkdLedgerBaseline || { rows: [] }) : (state.khvLedgerBaseline || { rows: [] });
  const { grandTotal, noCodeCount } = getKhvLedgerComputedTotals();
  const baseTotal = Number((base.rows || []).reduce((s, r) => s + (Number(r.total) || 0), 0).toFixed(4));
  const diffTotal = Number((grandTotal - baseTotal).toFixed(4));
  const baseById = new Map((base.rows || []).map((r) => [r.id, r]));
  const changedRows = [];
  for (const r of ledger.rows || []) {
    const old = baseById.get(r.id);
    if (!old) {
      changedRows.push({ status: 'Thêm mới', code: r.code || '—', name: r.name, src: r.srcCode, unit: r.unit, oldVal: 0, newVal: r.total || 0 });
    } else if (
      Math.abs((Number(old.total) || 0) - (Number(r.total) || 0)) > 1e-6 ||
      String(old.code || '') !== String(r.code || '') ||
      String(old.investor || '') !== String(r.investor || '') ||
      String(old.unit || '') !== String(r.unit || '') ||
      String(old.srcCode || '') !== String(r.srcCode || '')
    ) {
      changedRows.push({ status: 'Chỉnh sửa', code: r.code || '—', name: r.name, src: r.srcCode, unit: r.unit, oldVal: old.total || 0, newVal: r.total || 0 });
    }
  }
  const curIds = new Set((ledger.rows || []).map((r) => r.id));
  for (const old of base.rows || []) {
    if (!curIds.has(old.id)) {
      changedRows.push({ status: 'Đã xóa', code: old.code || '—', name: old.name, src: old.srcCode, unit: old.unit, oldVal: old.total || 0, newVal: 0 });
    }
  }
  body.innerHTML = `
    <div class="preview-metric-grid" style="margin-bottom:8px;">
      <div class="preview-metric"><div class="lbl">Loại Sổ QĐ</div><div class="val">${isKdMode ? 'KHV kéo dài' : 'KHV trong năm'}</div></div>
      <div class="preview-metric"><div class="lbl">Số dòng (Trước → Sau)</div><div class="val tabular-nums">${(base.rows || []).length} → ${(ledger.rows || []).length}</div></div>
      <div class="preview-metric"><div class="lbl">Tổng KHV (Trđ)</div><div class="val tabular-nums">${grandTotal.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} (${diffTotal >= 0 ? '+' : ''}${diffTotal.toLocaleString('vi-VN', { maximumFractionDigits: 2 })})</div></div>
      <div class="preview-metric"><div class="lbl">Dòng thay đổi / Thiếu mã</div><div class="val tabular-nums">${changedRows.length} thay đổi · ${noCodeCount} thiếu mã</div></div>
    </div>
    ${changedRows.length ? `<div class="table-wrap-sm" style="max-height:220px;"><table class="data-table"><thead><tr><th>Trạng thái</th><th>Mã DA</th><th>Tên dự án</th><th class="center">Nguồn</th><th class="center">Đơn vị GN</th><th class="num">Cũ (Trđ)</th><th class="num">Mới (Trđ)</th><th class="num">Chênh lệch</th></tr></thead><tbody>
      ${changedRows.slice(0, 60).map((c) => `<tr><td><span class="pill ${c.status === 'Thêm mới' ? 'pill-emerald' : c.status === 'Đã xóa' ? 'pill-rose' : 'pill-amber'}">${c.status}</span></td><td class="mono">${escapeHtml(c.code)}</td><td>${escapeHtml(c.name)}</td><td class="center mono">${escapeHtml(c.src || '')}</td><td class="center">${escapeHtml(TREASURY_UNIT_NAMES[c.unit] || c.unit || 'Tự động')}</td><td class="num">${Number(c.oldVal).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td><td class="num" style="font-weight:600;">${Number(c.newVal).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td><td class="num ${c.newVal - c.oldVal >= 0 ? 'text-teal' : 'text-rose'}">${(c.newVal - c.oldVal >= 0 ? '+' : '') + Number(c.newVal - c.oldVal).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="text-muted" style="font-size:12px;">✓ Chưa có thay đổi nào so với bản đang lưu trên máy chủ. Bạn vẫn có thể bấm <strong>🔄 Đồng bộ báo cáo</strong> để khớp lại dữ liệu sang Tab 1–2.</div>`}
  `;
  panel.classList.remove('hidden');
}

function buildAllDcC205aRows() {
  const seen = new Set();
  const out = [];
  const pushRow = (kind, raw) => {
    const row = {
      kind,
      u: raw.u || 'nv1',
      voucherYear: String(raw.voucherYear ?? raw.y ?? '').trim(),
      c: String(raw.c || '').trim(),
      n: raw.n || '',
      srcCode: String(raw.srcCode ?? raw.s?.[9] ?? '').trim().replace(/^0+/, ''),
      a: Number(raw.a || 0),
      loai: raw.loai || '',
    };
    const k = crossYearVoucherKeyClient(row);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(row);
  };
  (state.dcRows || []).forEach((v) => pushRow('DC', v));
  (state.c205a || []).forEach((v) => pushRow('C205a', v));
  (state.crossYearVouchers || []).forEach((v) => pushRow(v.kind || 'DC', v));
  return out;
}

function applyCyBulkAction(action) {
  let count = 0;
  document.querySelectorAll('.cy-row-chk:checked').forEach((chk) => {
    const key = chk.dataset.cykey;
    if (!key) return;
    const sel = document.querySelector(`.cy-action-sel[data-cykey="${CSS.escape(key)}"]`);
    if (sel && !sel.disabled) {
      sel.value = action;
      const tr = sel.closest('tr');
      if (tr) {
        tr.classList.remove('row-warn', 'bg-teal-soft', 'row-zero-adv');
        if (action === 'delete') tr.classList.add('row-warn');
        else if (action === 'tt26' || action === 'tt25') tr.classList.add('bg-teal-soft');
        else if (action === 'skip') tr.classList.add('row-zero-adv');
      }
      count++;
    }
  });
  if (!count) {
    showToast('Vui lòng tích chọn ít nhất 1 dòng chứng từ trước khi áp dụng hàng loạt.', 'warn');
    return;
  }
  const lblMap = { tt26: 'Chấp nhận → Năm nay', tt25: 'Chấp nhận → KHVKD', skip: 'Không tính', delete: 'XÓA HẲN' };
  showToast(`Đã gán "${lblMap[action] || action}" cho ${count} chứng từ. Bấm "👁 Xem trước" hoặc "🔄 Đồng bộ & Xóa đã chọn" để thực hiện.`);
}

function collectCrossYearDecisionsFromDOM() {
  const decisions = {};
  document.querySelectorAll('.cy-action-sel').forEach((sel) => {
    const key = sel.dataset.cykey;
    if (!key) return;
    const noteEl = document.querySelector(`.cy-note-inp[data-cykey="${CSS.escape(key)}"]`);
    decisions[key] = { action: sel.value || 'pending', note: (noteEl?.value || '').trim() };
  });
  return decisions;
}

function renderCrossYearReviewPreview() {
  const panel = document.getElementById('cy-review-panel');
  const body = document.getElementById('cy-review-body');
  if (!panel || !body) return;
  const decisions = collectCrossYearDecisionsFromDOM();
  const byKey = new Map(buildAllDcC205aRows().map((v) => [crossYearVoucherKeyClient(v), v]));
  let c26 = 0, s26 = 0, c25 = 0, s25 = 0, cSkip = 0, sSkip = 0, cDel = 0, sDel = 0, cPend = 0;
  for (const [k, d] of Object.entries(decisions)) {
    const v = byKey.get(k);
    const rawAmt = Number(v?.a || 0);
    const amt = v?.kind === 'C205a' ? (rawAmt > 0 ? -rawAmt : rawAmt) : rawAmt;
    if (d.action === 'tt26') { c26++; s26 += amt; }
    else if (d.action === 'tt25') { c25++; s25 += amt; }
    else if (d.action === 'skip') { cSkip++; sSkip += amt; }
    else if (d.action === 'delete') { cDel++; sDel += amt; }
    else cPend++;
  }
  body.innerHTML = `
    <div class="preview-metric-grid" style="margin-bottom:8px;">
      <div class="preview-metric"><div class="lbl">Chấp nhận → Năm nay</div><div class="val text-teal tabular-nums">${c26} dòng · ${fmtNum(s26)}</div></div>
      <div class="preview-metric"><div class="lbl">Chấp nhận → KHVKD</div><div class="val text-indigo tabular-nums">${c25} dòng · ${fmtNum(s25)}</div></div>
      <div class="preview-metric"><div class="lbl">Không tính (bỏ qua)</div><div class="val text-amber tabular-nums">${cSkip} dòng · ${fmtNum(sSkip)}</div></div>
      <div class="preview-metric"><div class="lbl text-rose">🗑 XÓA HẲN khỏi hệ thống</div><div class="val text-rose tabular-nums">${cDel} dòng · ${fmtNum(sDel)}</div></div>
    </div>
    <div class="text-muted" style="font-size:11.5px;">
      ${cDel > 0 ? `<strong style="color:#b91c1c;">⚠ Lưu ý:</strong> ${cDel} chứng từ đánh dấu <strong>XÓA HẲN</strong> sẽ bị gỡ vĩnh viễn khỏi dữ liệu DC/C205a khi bấm <strong>🔄 Đồng bộ &amp; Xóa đã chọn</strong> (hệ thống tự động tạo bản sao lưu trước khi xóa). ` : ''}
      Mặc định hệ thống: ${cPend} dòng đang hiển thị.
    </div>
  `;
  panel.classList.remove('hidden');
}

async function submitCrossYearDecisions({ saveOnly = false } = {}) {
  const decisions = collectCrossYearDecisionsFromDOM();
  if (!Object.keys(decisions).length) {
    showToast('Không có chứng từ DC / C205a nào đang hiển thị để xử lý.', 'warn');
    return;
  }
  const delCount = Object.values(decisions).filter((d) => d.action === 'delete').length;
  if (!saveOnly && delCount > 0) {
    const ok = window.confirm(`Bạn sắp XÓA HẲN ${delCount} chứng từ DC / C205a khỏi hệ thống và tính lại toàn bộ báo cáo.\nHệ thống sẽ tự động sao lưu trước khi xóa.\n\nXác nhận tiếp tục?`);
    if (!ok) return;
  }
  const btn = document.getElementById(saveOnly ? 'btn-cy-save-only' : 'btn-save-cross-year');
  const origTxt = btn?.textContent || '';
  if (btn) { btn.disabled = true; btn.textContent = saveOnly ? 'Đang lưu…' : 'Đang đồng bộ…'; }
  try {
    const r = await apiFetch('/api/cross-year/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fiscalYear: state.activeYear, decisions, saveOnly }),
    });
    document.getElementById('cy-review-panel')?.classList.add('hidden');
    await loadDatasetForYear(state.activeYear);
    showToast(saveOnly
      ? `Đã lưu nháp quyết định cho ${r.appliedCount || 0} chứng từ DC / C205a (chưa xóa/đồng bộ báo cáo).`
      : `Đã đồng bộ DC / C205a (${r.appliedCount || 0} dòng, xóa hẳn ${r.deletedCount || 0} dòng, cập nhật ${r.syncedCount || 0} DA)!`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt || (saveOnly ? '💾 Lưu nháp' : '🔄 Đồng bộ & Xóa đã chọn'); }
  }
}

async function runSyncReports(btnEl) {
  const origTxt = btnEl?.textContent || '';
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Đang đồng bộ…'; }
  try {
    const r = await apiFetch(`/api/sync-reports/${state.activeYear}`, { method: 'POST' });
    await loadDatasetForYear(state.activeYear);
    appendLog(`✅ ${r.summary}`);
    showToast(r.summary || 'Đã đồng bộ lại toàn bộ báo cáo!');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = origTxt || '🔄 Đồng bộ báo cáo'; }
  }
}

function buildKhvSheetDef(sheetName, decisions, rowList) {
  const isKdMode = state.khvLedgerMode === 'khvkd';
  const colTotals = decisions.map((d) => Number(rowList.reduce((a, r) => a + Number(r.amounts?.[d.id] || 0), 0).toFixed(4)));
  const grand = Number(rowList.reduce((a, r) => a + Number(r.total || 0), 0).toFixed(4));
  const aoa = [
    [`${isKdMode ? 'KẾ HOẠCH VỐN KÉO DÀI' : 'KẾ HOẠCH VỐN ĐẦU TƯ CÔNG'} NĂM ${state.activeYear} — SHEET ${sheetName} (ĐVT: Triệu đồng)`],
    ['', '', '', '', '', '', 'TỔNG CỘNG', ...decisions.map((d) => d.label)],
    ['STT', 'TÊN DỰ ÁN', 'MÃ DỰ ÁN', 'CHỦ ĐẦU TƯ', 'Nguồn vốn', 'Đơn vị GN', grand, ...colTotals],
  ];
  rowList.forEach((r, idx) => {
    aoa.push([
      r.stt || idx + 1,
      r.name || '',
      r.code || '',
      r.investor || '',
      r.srcCode || '',
      r.unit ? (TREASURY_UNIT_NAMES[r.unit] || r.unit) : '',
      Number((Number(r.total) || 0).toFixed(4)),
      ...decisions.map((d) => {
        const v = Number(r.amounts?.[d.id] || 0);
        return Math.abs(v) > 1e-9 ? Number(v.toFixed(4)) : '';
      }),
    ]);
  });
  const totalColCount = 7 + decisions.length;
  return {
    name: sheetName,
    rows: aoa,
    merges: [{ r1: 0, c1: 0, r2: 0, c2: totalColCount - 1 }],
    titleRows: [0],
    headerRows: [1],
    totalRows: [2],
    centerCols: [0, 2, 4, 5],
    moneyCols: Array.from({ length: 1 + decisions.length }, (_, i) => 6 + i),
    intMoney: false,
    colWidths: [6, 48, 12, 30, 10, 12, 15, ...decisions.map(() => 14)],
    freezeRow: 3,
    landscape: true,
  };
}

function exportKhvLedgerWorkbook() {
  const ledger = getActiveKhvLedger();
  const isKdMode = state.khvLedgerMode === 'khvkd';
  const decisions = ledger.decisions || [];
  const rows = ledger.rows || [];
  if (!rows.length) { showToast(`Không có dữ liệu Sổ QĐ ${isKdMode ? 'KHV kéo dài' : 'KHV'} để xuất.`, 'warn'); return; }
  // Recompute row totals before export
  getKhvLedgerComputedTotals();
  const sheets = [
    buildKhvSheetDef(isKdMode ? 'KHVKD' : 'KHV', decisions, rows),
    ...KHV_SRC_CODES.map((sc) => buildKhvSheetDef(sc, decisions, rows.filter((r) => String(r.srcCode || '').replace(/^0+/, '') === sc))),
  ];
  const fn = isKdMode ? `BCVDT_KHVKD_${state.activeYear}_8Sheet.xlsx` : `BCVDT_KHV_${state.activeYear}_8Sheet.xlsx`;
  exportMultiSheetExcel(sheets, fn);
  showToast(`Đã xuất file ${isKdMode ? 'KHV kéo dài' : 'KHV'} 8 sheet — ${rows.length} dòng!`);
}

function showUploadPreview(res) {
  const panel = document.getElementById('proc-preview-panel');
  if (!res?.preview) { panel.classList.add('hidden'); return; }
  state.stagedPreview = res;
  panel.classList.remove('hidden');
  document.getElementById('preview-title').textContent = res.preview.title;
  document.getElementById('pub-report-date').value = state.reportDate;
  document.getElementById('pub-note').value = '';

  document.getElementById('preview-metrics').innerHTML = (res.preview.metrics || [])
    .map((m) => `<div class="preview-metric"><div class="lbl">${escapeHtml(m.label)}</div><div class="val tabular-nums">${escapeHtml(typeof m.value === 'number' ? m.value.toLocaleString('vi-VN') : m.value)}</div></div>`)
    .join('');

  const warns = res.preview.warnings || [];
  document.getElementById('preview-warnings').innerHTML = warns
    .map((w) => `<div class="hl-box ${String(w).startsWith('CHẶN GHI NHẬN') ? '' : 'hl-amber'}" style="padding:8px 12px;${String(w).startsWith('CHẶN GHI NHẬN') ? 'background:#fff1f2;border-color:#fb7185;color:#9f1239;font-weight:700;' : ''}">⚠ ${escapeHtml(w)}</div>`)
    .join('');

  const diagBox = document.getElementById('preview-diag-box');
  if (diagBox) {
    const dc = res.preview.diagnosticColumns;
    if (res.preview.zeroKhvBlocked && dc) {
      diagBox.classList.remove('hidden');
      diagBox.innerHTML = `
        <div style="font-weight:800;margin-bottom:6px;">🛑 Chẩn đoán cấu trúc file KHV (Tổng KHV đọc được = 0 — đã chặn Ghi nhận để bảo vệ dữ liệu)</div>
        <div><strong>Các sheet trong file:</strong> ${escapeHtml((dc.sheetsFound || []).join(', ') || '—')}</div>
        <div><strong>Sheet đã phân tích:</strong> ${escapeHtml((dc.sheetsParsed || []).join(', ') || '—')}</div>
        <div><strong>Tiêu đề cột nhận diện:</strong> <code>${escapeHtml((dc.detectedHeaders || []).filter(Boolean).join(' | ') || '—')}</code></div>
        <div><strong>Cột QĐ giao vốn phát hiện:</strong> <code>${escapeHtml((dc.detectedQdCols || []).join(' | ') || 'Không có')}</code></div>
        <div><strong>Mẫu dòng dữ liệu đầu:</strong> <code>${escapeHtml((dc.sampleRow || []).filter(Boolean).slice(0, 8).join(' | ') || '—')}</code></div>
        <div style="margin-top:6px;"><em>Gợi ý: Kiểm tra lại hàng tiêu đề có chứa "Tên dự án", "Mã dự án" và các cột số tiền (hoặc cột QĐ giao vốn), sau đó tải lại file.</em></div>`;
    } else {
      diagBox.classList.add('hidden');
      diagBox.innerHTML = '';
    }
  }

  const khvBox = document.getElementById('preview-khv-diffs');
  if (res.preview.type === 'khv' && !res.preview.zeroKhvBlocked) {
    khvBox.classList.remove('hidden');
    const diffs = res.preview.investorDiffs || [];
    const miss = res.preview.missingCodes || [];
    const dups = res.preview.duplicateCodes || [];
    const hasKdData = Boolean(res.preview.hasKdData);
    const existingKhvKd = Number(res.preview.existingKhvKd || 0);
    let html = '';

    if (!hasKdData && existingKhvKd > 0) {
      html += `<label class="hl-box hl-teal chk-lbl" style="display:flex;align-items:center;gap:10px;width:100%;">
        <input type="checkbox" id="khv-keep-existing-kd" checked />
        <span><strong>Giữ nguyên KHV kéo dài hiện có</strong> trên hệ thống (<strong>${existingKhvKd.toLocaleString('vi-VN')} Trđ</strong>) vì file vừa tải lên chưa có số KHV kéo dài.</span>
      </label>`;
    } else if (existingKhvKd > 0 && hasKdData) {
      html += `<label class="hl-box hl-teal chk-lbl" style="display:flex;align-items:center;gap:10px;width:100%;">
        <input type="checkbox" id="khv-keep-existing-kd" />
        <span>Nếu dự án nào trong file mới để trống KHV kéo dài, tự động giữ lại số cũ (hiện có ${existingKhvKd.toLocaleString('vi-VN')} Trđ).</span>
      </label>`;
    }
    if (diffs.length) {
      html += `<div class="card-flush card-amber"><div class="card-head card-head-amber"><strong>Dự án đổi Chủ đầu tư so với niên độ trước (${diffs.length})</strong><span>Chọn xử lý trước khi Ghi nhận</span></div><div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Mã DA</th><th>Tên dự án</th><th>CĐT cũ</th><th>CĐT mới (File KHV)</th><th>Quyết định</th></tr></thead><tbody>${diffs.map((d) => `<tr><td class="mono">${escapeHtml(d.code)}</td><td>${escapeHtml(d.name)}</td><td class="text-muted">${escapeHtml(d.oldInvestor)}</td><td style="font-weight:600;">${escapeHtml(d.newInvestor)}</td><td><select class="sel inp-sm khv-diff-choice" data-code="${escapeHtml(d.code)}"><option value="use_new" selected>Dùng CĐT mới</option><option value="keep_old">Giữ CĐT cũ</option></select></td></tr>`).join('')}</tbody></table></div></div>`;
    }
    if (miss.length) {
      html += `<div class="card-flush"><div class="card-head"><strong>Dòng KHV chưa có mã dự án (${miss.length})</strong></div><div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Dòng</th><th>Tên dự án</th><th>Gợi ý mã (niên độ cũ)</th><th>Áp dụng mã</th></tr></thead><tbody>${miss.map((m) => `<tr><td class="center">${m.row}</td><td>${escapeHtml(m.name)}</td><td class="mono text-teal">${escapeHtml(m.suggestedCode || '—')} ${m.matchScore ? `(${m.matchScore}%)` : ''}</td><td><input type="text" class="inp inp-sm khv-miss-code" data-row="${m.row}" value="${escapeHtml(m.suggestedCode || '')}" placeholder="Nhập mã DA..." style="width:110px;" /></td></tr>`).join('')}</tbody></table></div></div>`;
    }
    if (dups.length) {
      const mergedList = dups.filter((d) => d.merged);
      const multiInvList = dups.filter((d) => d.multiInvestor);
      if (mergedList.length) {
        html += `<div class="hl-box hl-teal"><strong>ℹ Đã tự động cộng gộp ${mergedList.length} mã DA xuất hiện ở nhiều dòng/QĐ thành 1 dự án duy nhất:</strong> ${mergedList.slice(0, 12).map((d) => `<span class="mono">${escapeHtml(d.code)}</span> (${d.count} dòng → ${Number(d.mergedKhvTotal || 0).toLocaleString('vi-VN')} Trđ)`).join(', ')}${mergedList.length > 12 ? ` … (+${mergedList.length - 12} mã)` : ''}</div>`;
      }
      if (multiInvList.length) {
        html += `<div class="hl-box hl-amber"><strong>⚠ Mã DA có tên CĐT khác nhau giữa các dòng trong file KHV:</strong> ${multiInvList.map((d) => `<span class="mono">${escapeHtml(d.code)}</span> (${escapeHtml((d.investors || []).join(' / '))})`).join('; ')}</div>`;
      }
    }
    khvBox.innerHTML = html || `<div class="hl-box hl-teal">✓ Toàn bộ dự án và Chủ đầu tư khớp sạch với dữ liệu niên độ trước.</div>`;
  } else {
    khvBox.classList.add('hidden');
    khvBox.innerHTML = '';
  }

  const vdiffBox = document.getElementById('preview-vdiff-box');
  if (vdiffBox) {
    const vd = res.preview.incrementalDiff;
    if (vd && vd.unitMeta && Object.keys(vd.unitMeta).length) {
      vdiffBox.classList.remove('hidden');
      const isGdn = vd.kind === 'gdn5354';
      const unitRows = Object.values(vd.unitMeta).map((um) => `<tr>
        <td class="center" style="font-weight:700;">${escapeHtml(TREASURY_UNIT_NAMES[um.unit] || um.unit)}</td>
        <td class="center"><span class="pill ${um.isInitialBaseline ? 'pill-indigo' : (um.isCumulative ? 'pill-teal' : 'pill-sky')}">${escapeHtml(um.modeLabel)}</span></td>
        <td class="center mono">${escapeHtml(um.prevMaxNgayCT || '—')} / ${escapeHtml(um.prevMaxNgayHT || '—')}</td>
        <td class="center mono">${escapeHtml(um.newMaxNgayCT || '—')} / ${escapeHtml(um.newMaxNgayHT || '—')}</td>
        <td class="center tabular-nums">${um.matchedCount}</td>
        <td class="center tabular-nums text-teal" style="font-weight:700;">+${um.newCount}</td>
        <td class="center tabular-nums ${um.pastCount ? 'text-amber' : ''}" style="font-weight:700;">${um.pastCount}</td>
        <td class="center tabular-nums ${um.missingCount ? 'text-rose' : ''}" style="font-weight:700;">${um.missingCount}</td>
      </tr>`).join('');

      let html = `<div class="card-flush card-teal">
        <div class="card-head card-head-teal row-between">
          <strong>📅 Đối soát theo Ngày chứng từ &amp; Ngày hạch toán (${isGdn ? 'Giấy đề nghị 9.5 — Nguồn 53/54' : 'Chứng từ ĐTKB 9.6'})</strong>
          <span class="pill pill-teal">+${vd.newCount} mới · ${vd.matchedCount} trùng bỏ qua</span>
        </div>
        <div class="table-wrap-sm">
          <table class="data-table"><thead><tr><th class="center">Đơn vị GN</th><th class="center">Chế độ nhận diện</th><th class="center">Mốc cũ (CT / HT)</th><th class="center">Mốc file mới (CT / HT)</th><th class="center">Trùng (Bỏ qua)</th><th class="center">Mới (Tự cập nhật)</th><th class="center">Quá khứ thêm</th><th class="center">Không còn trên file</th></tr></thead><tbody>${unitRows}</tbody></table>
        </div>
      </div>`;

      const past = Array.isArray(vd.pastAdditions) ? vd.pastAdditions : [];
      if (past.length) {
        html += `<div class="card-flush card-amber">
          <div class="card-head card-head-amber row-between" style="flex-wrap:wrap;gap:8px;">
            <strong>⚠ Gợi ý rà soát ${vd.pastCount} chứng từ NGÀY QUÁ KHỨ mới xuất hiện (${Number(vd.pastAmountMillion || 0).toLocaleString('vi-VN')} Trđ — KHÔNG tự động cộng)</strong>
            <div class="row-wrap" style="gap:6px;">
              <button type="button" class="btn btn-light btn-sm" id="btn-vdiff-past-rec">Chọn mục gợi ý</button>
              <button type="button" class="btn btn-light btn-sm" id="btn-vdiff-past-all">Chọn tất cả</button>
              <button type="button" class="btn btn-light btn-sm" id="btn-vdiff-past-none">Bỏ chọn hết</button>
            </div>
          </div>
          <div class="table-wrap-sm" style="max-height:240px;overflow-y:auto;">
            <table class="data-table"><thead><tr><th class="center" style="width:36px;">Duyệt</th><th class="center">Loại</th><th class="center">ĐV</th><th>Số CT</th><th class="center">Ngày CT</th><th class="center">Ngày HT</th><th>Mã DA</th><th class="center">Nguồn</th><th class="num">Số tiền (đ)</th><th>Hướng gợi ý rà soát</th></tr></thead><tbody>
              ${past.map((r) => `<tr>
                <td class="center"><input type="checkbox" class="vdiff-past-chk" data-vkey="${escapeHtml(r.vKey)}" data-rec="${r.recommended ? '1' : '0'}" ${r.recommended ? 'checked' : ''} /></td>
                <td class="center"><span class="pill ${r.sheet === 'DC' ? 'pill-indigo' : r.sheet === 'C205a' ? 'pill-amber' : 'pill-slate'}">${escapeHtml(r.sheet)}</span></td>
                <td class="center mono">${escapeHtml(TREASURY_UNIT_NAMES[r.u] || r.u)}</td>
                <td class="mono" style="font-size:11px;">${escapeHtml(r.soCT || '—')}</td>
                <td class="center mono">${escapeHtml(r.ngayCT || '—')}</td>
                <td class="center mono">${escapeHtml(r.ngayHT || '—')}</td>
                <td class="mono">${escapeHtml(r.c || '—')}</td>
                <td class="center mono">${escapeHtml(r.src || '—')}</td>
                <td class="num tabular-nums">${Math.round(Number(r.amtVnd) || 0).toLocaleString('vi-VN')}</td>
                <td style="font-size:11px;">${r.recommended ? '<span class="pill pill-emerald" style="margin-right:4px;">Gợi ý bổ sung</span>' : '<span class="pill pill-amber" style="margin-right:4px;">Cần kiểm tra</span>'}${escapeHtml(r.suggestion)}</td>
              </tr>`).join('')}
            </tbody></table>
          </div>
        </div>`;
      }

      const miss = Array.isArray(vd.missingOld) ? vd.missingOld : [];
      if (miss.length) {
        html += `<div class="card-flush card-rose">
          <div class="card-head card-head-rose row-between" style="flex-wrap:wrap;gap:8px;">
            <strong>🛑 Cảnh báo ${vd.missingCount} chứng từ cũ KHÔNG còn trên file lũy kế mới (có thể đã hủy trên KBNN)</strong>
            <span class="text-muted" style="font-size:11px;color:#881337;">Mặc định GIỮ LẠI. Chỉ tích chọn dòng muốn GỠ BỎ khỏi hệ thống.</span>
          </div>
          <div class="table-wrap-sm" style="max-height:200px;overflow-y:auto;">
            <table class="data-table"><thead><tr><th class="center" style="width:48px;">Gỡ bỏ</th><th class="center">Loại</th><th class="center">ĐV</th><th>Số CT</th><th class="center">Ngày CT</th><th class="center">Ngày HT</th><th>Mã DA</th><th class="center">Nguồn</th><th class="num">Số tiền (đ)</th></tr></thead><tbody>
              ${miss.map((r) => `<tr>
                <td class="center"><input type="checkbox" class="vdiff-miss-chk" data-vkey="${escapeHtml(r.vKey)}" /></td>
                <td class="center"><span class="pill pill-rose">${escapeHtml(r.sheet)}</span></td>
                <td class="center mono">${escapeHtml(TREASURY_UNIT_NAMES[r.u] || r.u)}</td>
                <td class="mono" style="font-size:11px;">${escapeHtml(r.soCT || '—')}</td>
                <td class="center mono">${escapeHtml(r.ngayCT || '—')}</td>
                <td class="center mono">${escapeHtml(r.ngayHT || '—')}</td>
                <td class="mono">${escapeHtml(r.c || '—')}</td>
                <td class="center mono">${escapeHtml(r.src || '—')}</td>
                <td class="num tabular-nums">${Math.round(Number(r.amtVnd) || 0).toLocaleString('vi-VN')}</td>
              </tr>`).join('')}
            </tbody></table>
          </div>
        </div>`;
      }

      vdiffBox.innerHTML = html;
      vdiffBox.querySelector('#btn-vdiff-past-rec')?.addEventListener('click', () => {
        vdiffBox.querySelectorAll('.vdiff-past-chk').forEach((c) => { c.checked = c.dataset.rec === '1'; });
      });
      vdiffBox.querySelector('#btn-vdiff-past-all')?.addEventListener('click', () => {
        vdiffBox.querySelectorAll('.vdiff-past-chk').forEach((c) => { c.checked = true; });
      });
      vdiffBox.querySelector('#btn-vdiff-past-none')?.addEventListener('click', () => {
        vdiffBox.querySelectorAll('.vdiff-past-chk').forEach((c) => { c.checked = false; });
      });
    } else {
      vdiffBox.classList.add('hidden');
      vdiffBox.innerHTML = '';
    }
  }

  const dcBox = document.getElementById('preview-dc-box');
  if (dcBox) {
    const dcRows = Array.isArray(res.preview.dcReview) ? res.preview.dcReview : [];
    if (dcRows.length) {
      const flagLabel = (f) => ({
        EXCLUDED_CAP: '<span class="pill pill-slate">Khác cấp 2</span>',
        EXCLUDED_SOURCE: '<span class="pill pill-amber">Ngoài nguồn ĐTC</span>',
        CROSS_YEAR_RECLASS: '<span class="pill pill-indigo">Xuyên năm</span>',
        PROJECT_TRANSFER: '<span class="pill pill-teal">Chuyển mã DA</span>',
      }[f] || escapeHtml(f));
      dcBox.classList.remove('hidden');
      dcBox.innerHTML = `<div class="card-flush card-amber">
        <div class="card-head card-head-amber" style="flex-wrap:wrap;gap:8px;">
          <strong>⚠ Rà soát chứng từ Điều chỉnh (DC) trước khi nạp — ${dcRows.length} nhóm</strong>
          <label class="chk-lbl" style="font-size:12px;"><input type="checkbox" id="prev-dc-apply" checked /><span>Áp dụng các dòng DC hợp lệ (nguồn ĐTC, cấp 2) khi Publish</span></label>
        </div>
        <div class="table-wrap-sm" style="max-height:220px;overflow-y:auto;">
          <table class="data-table"><thead><tr><th>ĐV</th><th>Mã DA</th><th>Tên dự án</th><th class="center">Cấp</th><th class="center">Nguồn</th><th class="center">Năm</th><th class="num">Số tiền (Trđ)</th><th>Cảnh báo</th></tr></thead><tbody>
          ${dcRows.map((d) => `<tr class="${d.included ? '' : 'row-dim'}">
            <td class="mono" style="text-transform:uppercase;">${escapeHtml(d.u)}</td>
            <td class="mono">${escapeHtml(d.c)}</td>
            <td style="max-width:260px;">${escapeHtml(d.n)}</td>
            <td class="center">${escapeHtml(d.cap || '—')}</td>
            <td class="center mono">${escapeHtml(d.src)}</td>
            <td class="center">${escapeHtml(d.y || '—')}</td>
            <td class="num ${d.a < 0 ? 'text-rose' : 'text-teal'}" style="font-weight:600;">${d.a > 0 ? '+' : ''}${fmtNum(d.a)}</td>
            <td>${(d.flags || []).map(flagLabel).join(' ') || '<span class="pill pill-teal">Hợp lệ</span>'}</td>
          </tr>`).join('')}
          </tbody></table>
        </div>
      </div>`;
    } else {
      dcBox.classList.add('hidden');
      dcBox.innerHTML = '';
    }
  }

  const advBox = document.getElementById('preview-adv-box');
  if (advBox) {
    const ap = res.preview.advancePreview;
    if (ap) {
      const mList = ap.missingHmTm || [];
      const uList = ap.unmatchedYear || [];
      const dcList = ap.dcPending || [];
      let aHtml = `<div class="hl-box hl-teal"><strong>🔎 Rà soát ảnh hưởng Dư tạm ứng 3–6–9 (NV1 · cắt CT &gt; ${escapeHtml(ap.cutoffDate)}):</strong> +${ap.appliedTuCount} TU (${escapeHtml(fmtExactVnd(ap.appliedTuVnd))}) · −${ap.appliedHuCount} HU (${escapeHtml(fmtExactVnd(ap.appliedHuVnd))}) · −${ap.appliedNtCount} NT (${escapeHtml(fmtExactVnd(ap.appliedNtVnd))}) · Bỏ qua trùng: ${ap.skippedDuplicates || 0}.</div>`;
      if (mList.length) {
        aHtml += `<div class="card-flush card-indigo"><div class="card-head" style="background:#eef2ff;color:#312e81;"><strong>Thiếu mã HM-TM (Cột I) — ${mList.length} chứng từ</strong><span>Bổ sung trước khi Publish hoặc để chờ rà soát tại Tab 3</span></div>
          <div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Loại</th><th>Ngày CT</th><th>Số CT</th><th>Mã DA</th><th>NDKT</th><th>Năm</th><th class="num">Số tiền (đ)</th><th>Bổ sung HM-TM</th></tr></thead><tbody>
          ${mList.map((m) => {
            const dlId = `prev-dl-${String(m.id || '').replace(/[^a-z0-9]/gi, '_')}`;
            const opts = (m.suggestions || []).map((sg) => `<option value="${escapeHtml(sg.hmTm)}">${escapeHtml(sg.hmTm)} (${sg.maNDKT}${sg.exactNdkt ? ' ★' : ''})</option>`).join('');
            return `<tr><td>${escapeHtml(m.sheet)}</td><td class="mono">${escapeHtml(m.ngayCT)}</td><td class="mono">${escapeHtml(m.soCT)}</td><td class="mono">${escapeHtml(m.maDA)}</td><td class="center">${escapeHtml(m.maNDKT)}</td><td class="center">${escapeHtml(m.namKHV)}</td><td class="num">${escapeHtml(fmtExactVnd(m.amtVnd))}</td><td><input type="text" class="inp inp-sm prev-adv-hm" list="${dlId}" data-id="${escapeHtml(m.id)}" value="${escapeHtml(m.suggestions?.[0]?.hmTm || '')}" placeholder="Nhập/chọn HM-TM..." style="width:170px;" /><datalist id="${dlId}">${opts}</datalist></td></tr>`;
          }).join('')}</tbody></table></div></div>`;
      }
      if (uList.length) {
        aHtml += `<div class="card-flush card-amber"><div class="card-head card-head-amber"><strong>Lệch / thiếu dư cùng Năm KHV — ${uList.length} chứng từ</strong><span>Chọn năm cần trừ hoặc giữ chờ xử lý</span></div>
          <div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Loại</th><th>Ngày CT</th><th>HM-TM</th><th>NDKT</th><th>Năm CT</th><th class="num">Số tiền (đ)</th><th>Năm KHV trừ</th></tr></thead><tbody>
          ${uList.map((m) => `<tr><td>${escapeHtml(m.sheet)}</td><td class="mono">${escapeHtml(m.ngayCT)}</td><td class="mono">${escapeHtml(m.hmTm)}</td><td class="center">${escapeHtml(m.maNDKT)}</td><td class="center">${escapeHtml(m.namKHV)}</td><td class="num">${escapeHtml(fmtExactVnd(m.amtVnd))}</td><td><select class="sel inp-sm prev-adv-year" data-id="${escapeHtml(m.id)}"><option value="">— Giữ chờ —</option>${(m.availableYears || []).map((y) => `<option value="${escapeHtml(y)}">Trừ năm ${escapeHtml(y)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div></div>`;
      }
      if (dcList.length) {
        aHtml += `<div class="card-flush card-sky"><div class="card-head" style="background:#f0f9ff;color:#0c4a6e;"><strong>Chứng từ Điều chỉnh (DC) liên quan tạm ứng — ${dcList.length} chứng từ</strong><span>Giữ nguyên dấu gốc để tránh sai lệch</span></div>
          <div class="table-wrap-sm"><table class="data-table"><thead><tr><th>Ngày CT</th><th>Số CT</th><th>HM-TM</th><th>NDKT</th><th>Loại</th><th class="num">Số tiền gốc (đ)</th><th>Quyết định</th></tr></thead><tbody>
          ${dcList.map((m) => `<tr><td class="mono">${escapeHtml(m.ngayCT)}</td><td class="mono">${escapeHtml(m.soCT)}</td><td class="mono">${escapeHtml(m.hmTm)}</td><td class="center">${escapeHtml(m.maNDKT)}</td><td>${escapeHtml(m.loai)}</td><td class="num">${escapeHtml(fmtExactVnd(m.amtVnd))}</td><td><select class="sel inp-sm prev-adv-dc" data-id="${escapeHtml(m.id)}"><option value="">— Giữ chờ —</option><option value="signed">Giữ đúng dấu (${m.amtVnd >= 0 ? '+' : '−'})</option><option value="increase">Tăng dư TU (+)</option><option value="reduce">Giảm dư TU (−)</option><option value="skip">Bỏ qua</option></select></td></tr>`).join('')}</tbody></table></div></div>`;
      }
      advBox.classList.remove('hidden');
      advBox.innerHTML = aHtml;
    } else {
      advBox.classList.add('hidden');
      advBox.innerHTML = '';
    }
  }

  const pubBar = document.getElementById('preview-publish-bar');
  const blocked = Boolean(res.preview.zeroKhvBlocked);
  pubBar.classList.toggle('hidden', blocked || !res.canPublish || !res.stageId);
  const pubBtn = document.getElementById('btn-publish-staged');
  if (pubBtn) pubBtn.disabled = blocked;
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ================= 4-SLIDE EXECUTIVE PRESENTATION DECK & A4 LANDSCAPE PDF =================
function renderDeckCharts() {
  const uLbl = UNIT_LABELS[state.outputUnit];
  const scoped = getScopedProjects();
  let totKhv = 0, totTt = 0;
  const byInv = {}, slowList = [];
  scoped.forEach((p) => {
    const m = getProjectMetrics(p, 'ALL', 'ALL');
    totKhv += m.khv; totTt += m.tt;
    if (m.khv > 0 && (m.tt / m.khv) < 0.5) slowList.push({ p, m });
    if (!byInv[p.investor]) byInv[p.investor] = { name: p.investor, khv: 0, tt: 0 };
    byInv[p.investor].khv += m.khv; byInv[p.investor].tt += m.tt;
  });
  const pct = totKhv > 0 ? (totTt / totKhv) * 100 : 0;
  const unitObj = (state.meta.units || []).find((u) => u.id === state.activeUnit);
  const subText = `${unitObj?.label || state.activeUnit} · Niên độ ${state.activeYear} · Số liệu đến ${state.reportDate} · ĐVT: ${uLbl}`;

  document.getElementById('deck-meta-lbl').textContent = subText;
  ['deck-s1-sub', 'deck-s2-sub', 'deck-s3-sub', 'deck-s4-sub'].forEach((id) => (document.getElementById(id).textContent = subText));
  document.getElementById('deck-kpi-khv').textContent = fmtNum(totKhv);
  document.getElementById('deck-kpi-tt').textContent = fmtNum(totTt);
  document.getElementById('deck-kpi-rem').textContent = fmtNum(totKhv - totTt);
  document.getElementById('deck-kpi-pct').textContent = totKhv > 0 ? `${pct.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%` : '—';
  document.getElementById('deck-kpi-bar').style.width = `${Math.min(Math.max(pct, 0), 100)}%`;

  // Slide 1 Line Chart
  const snaps = [...state.snapshots].sort((a, b) => a.date.split('/').reverse().join('').localeCompare(b.date.split('/').reverse().join('')));
  BCVDTCharts.drawLine(document.getElementById('deck-chart-line'), snaps.map((s) => s.date), snaps.map((s) => (s.khv > 0 ? Number(((s.tt / s.khv) * 100).toFixed(2)) : 0)), 95);

  // Slide 2 Stack, Donut, Unit Comparison
  const invList = Object.values(byInv).filter((x) => x.khv > 0 || x.tt > 0);
  const top10 = [...invList].sort((a, b) => b.khv - a.khv).slice(0, 10);
  BCVDTCharts.drawStackedBar(document.getElementById('deck-chart-stack'), top10.map((x) => shortInvName(x.name)), top10.map((x) => Number(toDisplay(x.tt).toFixed(2))), top10.map((x) => Number(toDisplay(Math.max(x.khv - x.tt, 0)).toFixed(2))), uLbl);

  const srcItems = getSourceBreakdownItems(scoped, 'ALL', 'ALL', 'ALL');
  BCVDTCharts.drawDonut(document.getElementById('deck-chart-donut'), srcItems, `${srcItems.length} nguồn`, uLbl);
  document.getElementById('deck-source-list').innerHTML = srcItems.slice(0, 8)
    .map((x) => `<div class="breakdown-row"><span><span class="breakdown-dot" style="background:${x.color};margin-right:5px;"></span>${escapeHtml(x.label)}</span><strong class="tabular-nums">${fmtNum(x.val)}</strong></div>`)
    .join('');

  const unitComp = computeUnitComparison();
  BCVDTCharts.drawUnitComparison(document.getElementById('deck-chart-unit'), unitComp.map((x) => ({ label: x.label.replace('KV VII - ', ''), khv: toDisplay(x.khv), tt: toDisplay(x.tt) })), uLbl);

  // Slide 3 Advances + Top 5 Slow Projects
  const advRows = getScopedAdvancesLive();
  const { s, topO9 } = summarizeAdvancesForCharts(advRows);
  BCVDTCharts.drawAdvanceAging(document.getElementById('deck-chart-adv'), [
    { label: '< 3T', cur: toDisplayFromVnd(s.u3), prior: 0, colorCur: '#0f766e', colorPrior: '#64748b' },
    { label: '3–<6T', cur: toDisplayFromVnd(s.m36c), prior: toDisplayFromVnd(s.m36p), colorCur: '#10b981', colorPrior: '#047857' },
    { label: '6–<9T', cur: toDisplayFromVnd(s.m69c), prior: toDisplayFromVnd(s.m69p), colorCur: '#f59e0b', colorPrior: '#b45309' },
    { label: '≥ 9T', cur: toDisplayFromVnd(s.o9c), prior: toDisplayFromVnd(s.o9p), colorCur: '#fb7185', colorPrior: '#be123c' },
  ], uLbl);
  BCVDTCharts.drawHorizontalMoney(document.getElementById('deck-chart-o9'), topO9.map(([inv]) => shortInvName(inv)), topO9.map(([, val]) => Number(toDisplayFromVnd(val).toFixed(2))), uLbl, '#be123c');
  document.getElementById('deck-9251-badge').textContent = `Tổng dư TU: ${fmtVnd(s.du)} ${uLbl} · Quá hạn ≥9T: ${fmtVnd(s.o9c + s.o9p)} · ${s.cnt9251} mục NDKT 9251`;
  document.getElementById('deck-slow-tbody').innerHTML = slowList.sort((a, b) => b.m.rem - a.m.rem).slice(0, 5)
    .map(({ p, m }) => `<tr><td style="font-weight:600;">${escapeHtml(p.name)}</td><td>${escapeHtml(shortInvName(p.investor))}</td><td class="num">${fmtNum(m.khv)}</td><td class="num text-teal">${fmtNum(m.tt)}</td><td class="num text-rose" style="font-weight:700;">${fmtNum(m.rem)}</td><td class="num text-amber" style="font-weight:700;">${fmtPct(m.tt, m.khv)}</td></tr>`)
    .join('') || `<tr><td colspan="6" class="center text-muted">Không có dự án giải ngân chậm.</td></tr>`;

  // Slide 4 Highlights & Commentary
  const topByPct = [...invList].filter((x) => x.khv > 0).sort((a, b) => (b.tt / b.khv) - (a.tt / a.khv));
  const lowInv = [...invList].filter((x) => x.khv > 0 && (x.tt / x.khv) < 0.5).sort((a, b) => (b.khv - b.tt) - (a.khv - a.tt)).slice(0, 3);
  document.getElementById('deck-highlights').innerHTML = `
    <div class="hl-box hl-teal"><strong>★ Dẫn đầu tỷ lệ giải ngân</strong><div style="margin-top:4px;">${topByPct.slice(0, 3).map((x, i) => `<div>${i + 1}. ${escapeHtml(shortInvName(x.name))}: <strong>${((x.tt / x.khv) * 100).toFixed(2)}%</strong></div>`).join('') || '—'}</div></div>
    <div class="hl-box hl-amber"><strong>⚠ Trọng tâm đôn đốc (&lt; 50%)</strong><div style="margin-top:4px;">${lowInv.map((x) => `<div>• ${escapeHtml(shortInvName(x.name))}: ${((x.tt / x.khv) * 100).toFixed(1)}% (còn ${fmtNum(x.khv - x.tt)} ${uLbl})</div>`).join('') || 'Tất cả đơn vị đạt ≥ 50%.'}</div></div>
  `;
  const pNote = state.periodNotes[state.reportDate] || {};
  document.getElementById('deck-commentary').textContent = pNote.commentary || 'Chưa có nhận xét cho kỳ báo cáo này (nhập tại mục Nhận xét & Kiến nghị trên Tab 1).';
  document.getElementById('deck-recommendations').textContent = pNote.recommendations || 'Chưa có kiến nghị cho kỳ báo cáo này.';
}

function setDeckSlide(idx) {
  state.deckSlide = Math.max(0, Math.min(3, idx));
  document.querySelectorAll('#presentation-deck .present-slide').forEach((el) => {
    el.classList.toggle('hidden', Number(el.dataset.slide) !== state.deckSlide);
  });
  document.querySelectorAll('#deck-dots .slide-dot').forEach((d) => {
    d.classList.toggle('active', Number(d.dataset.slideIdx) === state.deckSlide);
  });
  document.getElementById('deck-counter').textContent = `${state.deckSlide + 1} / 4`;
  requestAnimationFrame(renderDeckCharts);
}
function openDeck() {
  state.deckOpen = true;
  document.getElementById('presentation-deck').classList.remove('hidden');
  setDeckSlide(0);
}
function closeDeck() {
  state.deckOpen = false;
  document.getElementById('presentation-deck').classList.add('hidden');
}
function printDeckA4Landscape() {
  // Unhide all 4 slides momentarily to render every canvas at full crisp resolution, snapshot to PNG <img>, then print!
  const slides = document.querySelectorAll('#presentation-deck .present-slide');
  slides.forEach((el) => el.classList.remove('hidden'));
  renderDeckCharts();
  const pairs = [
    ['deck-chart-line', 'deck-img-line'],
    ['deck-chart-stack', 'deck-img-stack'],
    ['deck-chart-donut', 'deck-img-donut'],
    ['deck-chart-unit', 'deck-img-unit'],
    ['deck-chart-adv', 'deck-img-adv'],
    ['deck-chart-o9', 'deck-img-o9'],
  ];
  pairs.forEach(([cid, iid]) => {
    const c = document.getElementById(cid), img = document.getElementById(iid);
    if (c && img && c.width > 0) img.src = c.toDataURL('image/png');
  });
  document.body.classList.add('allow-print', 'print-deck');
  const cleanup = () => {
    document.body.classList.remove('allow-print', 'print-deck');
    setDeckSlide(state.deckSlide);
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 120);
}

// ================= ADMIN CONSOLE =================
function renderNewUserExtraTabs(role) {
  const wrap = document.getElementById('rbac-new-extra-tabs-wrap');
  const box = document.getElementById('rbac-new-extra-tabs-chips');
  if (!wrap || !box) return;
  if (role === 'admin') {
    box.innerHTML = `<span class="pill pill-emerald">Admin mặc định mở đủ 7/7 tab</span>`;
    return;
  }
  const defaults = ROLE_DEFAULT_TABS[role] || ROLE_DEFAULT_TABS.specialist;
  const optional = ALL_TAB_META.filter((t) => !defaults.includes(t.key));
  box.innerHTML = optional.length
    ? optional.map((t) => `<label class="perm-chip"><input type="checkbox" class="rbac-new-extra-tab-chk" value="${t.key}" />${escapeHtml(t.label)}</label>`).join('')
    : `<span class="text-muted" style="font-size:11px;">Không có tab bổ sung nào khác.</span>`;
}

function renderRbacTable() {
  const tbody = document.getElementById('rbac-tbody');
  tbody.innerHTML = state.rbacDraft.map((u, idx) => {
    const isPrimary = u.email === 'dzungnguyen1703@gmail.com';
    const perms = Array.isArray(u.allowedUploads) ? u.allowedUploads : (u.role === 'admin' ? UPLOAD_TYPE_META.map((m) => m.key) : []);
    const uList = Array.isArray(u.units) && u.units.length ? u.units : (u.role === 'admin' ? ['ALL'] : ['nv1']);
    const isFullScope = u.role === 'admin' || uList.includes('ALL') || ((u.role === 'leader' || u.role === 'aggregator') && uList.includes('nv1'));
    let scopeCell = '';
    if (u.role === 'admin') {
      scopeCell = `<span class="pill pill-emerald">Toàn KV VII (ALL)</span>`;
    } else {
      const scopeHint = isFullScope
        ? `<span class="pill pill-teal" style="font-size:10px;">Xem toàn KV VII</span>`
        : `<span class="pill pill-amber" style="font-size:10px;">Chỉ xem ĐV đã chọn</span>`;
      const unitInputHtml = `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:${u.role === 'aggregator' ? '6px' : '0'};">
        <input type="text" class="inp inp-sm rbac-edit-units" data-idx="${idx}" value="${escapeHtml(uList.join(','))}" placeholder="nv1, nv3, gd4..." style="width:115px;" />
        ${scopeHint}
      </div>`;
      if (u.role === 'aggregator') {
        scopeCell = unitInputHtml + `<div class="perm-chips">${UPLOAD_TYPE_META.map((m) => `<label class="perm-chip"><input type="checkbox" class="rbac-edit-upload" data-idx="${idx}" data-utype="${m.key}" ${perms.includes(m.key) ? 'checked' : ''} />${m.label}</label>`).join('')}</div>`;
      } else {
        scopeCell = unitInputHtml;
      }
    }

    const defaults = ROLE_DEFAULT_TABS[u.role] || ROLE_DEFAULT_TABS.specialist;
    const optionalTabs = ALL_TAB_META.filter((t) => !defaults.includes(t.key));
    const extras = Array.isArray(u.extraTabs) ? u.extraTabs : [];
    let tabsCell = '';
    if (u.role === 'admin') {
      tabsCell = `<span class="pill pill-emerald">Đủ 7/7 tab mặc định</span>`;
    } else {
      const defShort = defaults.map((k) => (ALL_TAB_META.find((t) => t.key === k)?.label || k).split('.')[0]).join(', ');
      tabsCell = `<div class="rbac-default-note">Mặc định: Tab ${escapeHtml(defShort)}</div>` +
        `<div class="perm-chips">${optionalTabs.map((t) => `<label class="perm-chip"><input type="checkbox" class="rbac-edit-extra-tab" data-idx="${idx}" data-tabkey="${t.key}" ${extras.includes(t.key) ? 'checked' : ''} />${escapeHtml(t.label)}</label>`).join('')}</div>`;
    }

    return `<tr>
      <td class="mono">${escapeHtml(u.email)}</td>
      <td><input type="text" class="inp inp-sm rbac-edit-name" data-idx="${idx}" value="${escapeHtml(u.name || '')}" style="width:120px;" /></td>
      <td><select class="sel inp-sm rbac-edit-role" data-idx="${idx}" ${isPrimary ? 'disabled' : ''}>
        <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
        <option value="aggregator" ${u.role === 'aggregator' ? 'selected' : ''}>Tổng hợp</option>
        <option value="specialist" ${u.role === 'specialist' ? 'selected' : ''}>Chuyên viên</option>
        <option value="leader" ${u.role === 'leader' ? 'selected' : ''}>Lãnh đạo</option>
      </select></td>
      <td>${scopeCell}</td>
      <td class="rbac-tabs-cell">${tabsCell}</td>
      <td class="center"><input type="checkbox" class="rbac-edit-active" data-idx="${idx}" ${u.active !== false ? 'checked' : ''} ${isPrimary ? 'disabled' : ''} /></td>
      <td class="center">${isPrimary ? '🔒' : `<button class="btn-xs rbac-del" data-idx="${idx}" type="button">✕</button>`}</td>
    </tr>`;
  }).join('');
  tbody.querySelectorAll('.rbac-edit-name').forEach((el) => el.addEventListener('change', (e) => { state.rbacDraft[Number(e.target.dataset.idx)].name = e.target.value.trim(); }));
  tbody.querySelectorAll('.rbac-edit-role').forEach((el) => el.addEventListener('change', (e) => {
    const u = state.rbacDraft[Number(e.target.dataset.idx)];
    u.role = e.target.value;
    if (u.role === 'admin') {
      u.units = ['ALL'];
      u.allowedUploads = UPLOAD_TYPE_META.map((m) => m.key);
      u.extraTabs = [];
    } else {
      const curUnits = Array.isArray(u.units) && u.units.length ? u.units.filter((x) => x !== 'ALL') : [];
      u.units = curUnits.length ? curUnits : ['nv1'];
      const nextDefaults = ROLE_DEFAULT_TABS[u.role] || ROLE_DEFAULT_TABS.specialist;
      u.extraTabs = (Array.isArray(u.extraTabs) ? u.extraTabs : []).filter((k) => !nextDefaults.includes(k));
      if (u.role === 'aggregator') u.allowedUploads = Array.isArray(u.allowedUploads) && u.allowedUploads.length ? u.allowedUploads : ['khv', 'dtkb'];
      else u.allowedUploads = [];
    }
    renderRbacTable();
  }));
  tbody.querySelectorAll('.rbac-edit-units').forEach((el) => el.addEventListener('change', (e) => {
    const parsedUnits = e.target.value.split(/[,;\s]+/).map((x) => {
      const s = x.trim();
      return s.toUpperCase() === 'ALL' ? 'ALL' : s.toLowerCase();
    }).filter(Boolean);
    state.rbacDraft[Number(e.target.dataset.idx)].units = parsedUnits.length ? parsedUnits : ['nv1'];
    renderRbacTable();
  }));
  tbody.querySelectorAll('.rbac-edit-upload').forEach((el) => el.addEventListener('change', (e) => {
    const u = state.rbacDraft[Number(e.target.dataset.idx)];
    const ut = e.target.dataset.utype;
    const set = new Set(Array.isArray(u.allowedUploads) ? u.allowedUploads : []);
    if (e.target.checked) set.add(ut);
    else set.delete(ut);
    u.allowedUploads = Array.from(set);
  }));
  tbody.querySelectorAll('.rbac-edit-extra-tab').forEach((el) => el.addEventListener('change', (e) => {
    const u = state.rbacDraft[Number(e.target.dataset.idx)];
    const tk = e.target.dataset.tabkey;
    const set = new Set(Array.isArray(u.extraTabs) ? u.extraTabs : []);
    if (e.target.checked) set.add(tk);
    else set.delete(tk);
    u.extraTabs = Array.from(set);
  }));
  tbody.querySelectorAll('.rbac-edit-active').forEach((el) => el.addEventListener('change', (e) => { state.rbacDraft[Number(e.target.dataset.idx)].active = e.target.checked; }));
  tbody.querySelectorAll('.rbac-del').forEach((btn) => btn.addEventListener('click', () => { state.rbacDraft.splice(Number(btn.dataset.idx), 1); renderRbacTable(); }));
}

async function loadAdminBackups() {
  const tbody = document.getElementById('backups-tbody');
  tbody.innerHTML = `<tr><td colspan="5" class="center text-muted">Đang tải…</td></tr>`;
  try {
    const r = await apiFetch(`/api/admin/backups/${state.activeYear}`);
    tbody.innerHTML = (r.backups || []).map((b) => `<tr>
      <td class="tabular-nums">${new Date(b.createdAt).toLocaleString('vi-VN')}</td>
      <td class="mono">${escapeHtml(b.createdBy)}</td>
      <td>${escapeHtml(b.reason)}</td>
      <td class="num">${b.sizeKB} KB</td>
      <td class="center"><button class="btn-xs btn-rollback-item" data-bkid="${escapeHtml(b.id)}" type="button">↺ Khôi phục</button></td>
    </tr>`).join('') || `<tr><td colspan="5" class="center text-muted">Chưa có bản sao lưu nào cho niên độ ${state.activeYear}.</td></tr>`;
    tbody.querySelectorAll('.btn-rollback-item').forEach((btn) =>
      btn.addEventListener('click', async () => {
        if (!confirm(`Khôi phục toàn bộ dữ liệu niên độ ${state.activeYear} về bản sao lưu này? (Hệ thống tự lưu 1 bản an toàn trước khi khôi phục.)`)) return;
        try {
          await apiFetch('/api/admin/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fiscalYear: state.activeYear, backupId: btn.dataset.bkid }) });
          await loadDatasetForYear(state.activeYear);
          await loadAdminBackups();
          showToast('Đã khôi phục dữ liệu thành công!');
        } catch (err) { showToast(err.message, 'error'); }
      })
    );
  } catch (err) { tbody.innerHTML = `<tr><td colspan="5" class="center text-rose">${escapeHtml(err.message)}</td></tr>`; }
}

async function loadAdminLogs() {
  const tbody = document.getElementById('audit-logs-tbody');
  tbody.innerHTML = `<tr><td colspan="5" class="center text-muted">Đang tải…</td></tr>`;
  try {
    const r = await apiFetch('/api/admin/audit-logs');
    tbody.innerHTML = (r.logs || []).map((l) => `<tr>
      <td class="tabular-nums" style="white-space:nowrap;">${new Date(l.timestamp).toLocaleString('vi-VN')}</td>
      <td class="mono">${escapeHtml(l.actorEmail)}</td>
      <td><span class="pill pill-slate">${escapeHtml(l.actorRole || '')}</span></td>
      <td class="mono" style="font-weight:700;">${escapeHtml(l.action)}</td>
      <td>${escapeHtml(l.summary || l.target)}</td>
    </tr>`).join('') || `<tr><td colspan="5" class="center text-muted">Chưa có nhật ký hoạt động.</td></tr>`;
  } catch (err) { tbody.innerHTML = `<tr><td colspan="5" class="center text-rose">${escapeHtml(err.message)}</td></tr>`; }
}

function renderAdminYearsTable() {
  const tbody = document.getElementById('admin-years-tbody');
  if (!tbody) return;
  const years = [...(state.availableYears || [2026])].sort((a, b) => b - a);
  tbody.innerHTML = years.map((yr) => {
    const ym = state.yearMeta[yr] || {};
    const status = ym.status === 'closed' ? 'closed' : 'active';
    const winText = ym.tracking_window || `01/01/${yr} – 28/02/${yr + 1}`;
    const btnLbl = status === 'closed' ? '↺ Mở lại hiển thị' : '⏸ Dừng hiển thị';
    const badge = status === 'closed'
      ? '<span class="pill pill-slate">Đã dừng hiển thị</span>'
      : '<span class="pill pill-emerald">Đang theo dõi</span>';
    return `<tr>
      <td class="center" style="font-weight:800;">${yr}</td>
      <td>${escapeHtml(winText)}</td>
      <td class="center">${badge}</td>
      <td class="center"><button class="btn-xs btn-toggle-yr" data-yr="${yr}" data-next="${status === 'closed' ? 'active' : 'closed'}" type="button">${btnLbl}</button></td>
    </tr>`;
  }).join('') || `<tr><td colspan="4" class="center text-muted">Chưa có niên độ.</td></tr>`;

  tbody.querySelectorAll('.btn-toggle-yr').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const yr = Number(btn.dataset.yr);
      const nextStatus = btn.dataset.next;
      try {
        await apiFetch(`/api/years/${yr}/status`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        });
        const yRes = await apiFetch('/api/years');
        state.availableYears = yRes.years || state.availableYears;
        state.yearMeta = yRes.yearMeta || state.yearMeta;
        if (yr === state.activeYear) state.meta.status = nextStatus;
        renderAdminYearsTable();
        syncHeaderAndControls();
        showToast(nextStatus === 'closed' ? `Đã dừng hiển thị niên độ ${yr} với người dùng thường.` : `Đã mở lại hiển thị niên độ ${yr}.`);
      } catch (err) { showToast(err.message, 'error'); }
    })
  );
}

function getDemoMockRows() {
  return [
    { kind: 'DEMO', u: 'gd1', lvl: '4', src: '44', ndkt: '9201', y: String(state.activeYear), c: 'DEMO401', n: '[DEMO] Hạ tầng khu dân cư trung tâm xã Thành Công (Cấp 4)', khv: 3200, a: 2450 },
    { kind: 'DEMO', u: 'gd4', lvl: '4', src: '12', ndkt: '9251', y: String(state.activeYear), c: 'DEMO402', n: '[DEMO] Sửa chữa trường mầm non & nhà văn hóa xã (Cấp 4)', khv: 1200, a: 860 },
    { kind: 'DEMO', u: 'gd6', lvl: '4', src: '42', ndkt: '9201', y: String(state.activeYear), c: 'DEMO403', n: '[DEMO] Đường giao thông liên thôn đạt chuẩn NTM (Cấp 4)', khv: 5000, a: 4120 },
    { kind: 'DEMO', u: 'gd7', lvl: '4', src: '36', ndkt: '9249', y: String(state.activeYear), c: 'DEMO404', n: '[DEMO] Nâng cấp trạm y tế & công trình nước sạch xã (Cấp 4)', khv: 1850, a: 1120 },
  ];
}

function renderDemoTab() {
  const sec = document.getElementById('tab-demo');
  if (!sec || !state.user?.isAdmin) return;
  const lvl = document.getElementById('demo-level-filter')?.value || '4';
  const unit = document.getElementById('demo-unit-filter')?.value || 'ALL';
  const src = document.getElementById('demo-src-filter')?.value || 'ALL';
  const uLbl = UNIT_LABELS[state.outputUnit];

  const realRows = (state.c301 || []).map((v) => ({
    kind: 'REAL',
    u: v.u || 'nv1',
    lvl: String(v.s?.[2] || '0').replace(/^0+/, '') || '0',
    src: String(v.s?.[9] || '0').replace(/^0+/, '') || '0',
    ndkt: String(v.s?.[1] || ''),
    y: String(v.y || ''),
    c: v.c || v.s?.[3] || '—',
    n: v.n || '',
    khv: 0,
    a: Number(v.a) || 0,
  }));

  const combined = [...realRows, ...getDemoMockRows()].filter((r) => {
    if (lvl !== 'ALL' && r.lvl !== lvl) return false;
    if (unit !== 'ALL' && r.u !== unit) return false;
    if (src !== 'ALL') {
      if (src === '42' && !['42', '62'].includes(r.src)) return false;
      else if (src === '43' && !['43', '63'].includes(r.src)) return false;
      else if (src === '44' && !['44', '64'].includes(r.src)) return false;
      else if (src === '45' && !['45', '65'].includes(r.src)) return false;
      else if (!['42', '43', '44', '45'].includes(src) && r.src !== src) return false;
    }
    return true;
  });

  const totKhv = combined.reduce((a, r) => a + r.khv, 0);
  const totTt = combined.reduce((a, r) => a + r.a, 0);
  const realCnt = combined.filter((r) => r.kind === 'REAL').length;
  const demoCnt = combined.filter((r) => r.kind === 'DEMO').length;
  const pendingCnt = (state.demoApprovals || []).filter((x) => x.status === 'pending').length;

  document.getElementById('demo-kpi-cnt').textContent = combined.length.toLocaleString('vi-VN');
  document.getElementById('demo-kpi-cnt-sub').textContent = `${realCnt} dòng thật · ${demoCnt} mẫu [DEMO]`;
  document.getElementById('demo-kpi-khv').textContent = fmtNum(totKhv);
  document.getElementById('demo-kpi-tt').textContent = fmtNum(totTt);
  document.getElementById('demo-kpi-pending').textContent = String(pendingCnt);
  document.getElementById('demo-real-badge').textContent = `${combined.length} dòng (${realCnt} thật)`;

  // Unit comparison chart inside Demo tab
  const byU = new Map();
  combined.forEach((r) => {
    const lbl = TREASURY_UNIT_NAMES[r.u] || r.u.toUpperCase();
    if (!byU.has(r.u)) byU.set(r.u, { label: lbl.replace('KV VII - ', ''), khv: 0, tt: 0 });
    const g = byU.get(r.u);
    g.khv += r.khv; g.tt += r.a;
  });
  const chartItems = Array.from(byU.values()).map((x) => ({ label: x.label, khv: toDisplay(x.khv), tt: toDisplay(x.tt) }));
  BCVDTCharts.drawUnitComparison(document.getElementById('chart-demo-comp'), chartItems, uLbl);

  // Interactive PGD approval workflow simulator
  const appList = document.getElementById('demo-approval-list');
  appList.innerHTML = (state.demoApprovals || []).map((item) => `
    <div class="status-box row-between" style="${item.status === 'approved' ? 'background:#f0fdfa;border-color:#99f6e4;' : ''}">
      <div style="min-width:0;flex:1;">
        <div style="font-weight:700;font-size:12px;">${escapeHtml(item.unit)} · <span class="text-teal">${fmtNum(item.amt)} ${uLbl}</span></div>
        <div class="text-muted" style="font-size:11px;">${escapeHtml(item.title)}</div>
      </div>
      <div class="row-wrap">
        ${item.status === 'approved'
          ? `<span class="pill pill-emerald">✓ Đã duyệt</span><button class="btn-xs demo-app-btn" data-id="${item.id}" data-act="pending" type="button">↺</button>`
          : `<button class="btn btn-teal demo-app-btn" style="padding:4px 9px;font-size:11px;" data-id="${item.id}" data-act="approved" type="button">✓ Duyệt demo</button>`}
      </div>
    </div>
  `).join('');
  appList.querySelectorAll('.demo-app-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      const target = state.demoApprovals.find((x) => x.id === btn.dataset.id);
      if (target) {
        target.status = btn.dataset.act;
        renderDemoTab();
        showToast(target.status === 'approved' ? `[Mô phỏng] Đã duyệt báo cáo ${target.unit}!` : `[Mô phỏng] Đã hoàn lại trạng thái chờ duyệt.`);
      }
    })
  );

  // Detail table (prioritize [DEMO] and real M=4 rows first)
  const ordered = [...combined].sort((a, b) => (a.kind === 'DEMO' ? -1 : 1) - (b.kind === 'DEMO' ? -1 : 1) || (b.a - a.a));
  document.getElementById('demo-real-m4-tbody').innerHTML = ordered.slice(0, 120).map((r) => `
    <tr class="${r.kind === 'DEMO' ? 'bg-sky-soft' : ''}">
      <td class="center"><span class="pill ${r.kind === 'DEMO' ? 'pill-indigo' : 'pill-emerald'}">${r.kind === 'DEMO' ? 'DEMO' : 'THẬT'}</span></td>
      <td class="center mono" style="text-transform:uppercase;">${escapeHtml(r.u)}</td>
      <td class="center" style="font-weight:700;">M=${escapeHtml(r.lvl)}</td>
      <td class="center mono text-teal" style="font-weight:700;">${escapeHtml(r.src)}</td>
      <td class="center mono">${escapeHtml(r.ndkt)}</td>
      <td class="center tabular-nums">${escapeHtml(r.y)}</td>
      <td class="mono">${escapeHtml(r.c)}</td>
      <td style="font-weight:500;">${escapeHtml(r.n)}</td>
      <td class="num">${r.khv > 0 ? fmtNum(r.khv) : '—'}</td>
      <td class="num text-teal" style="font-weight:700;">${fmtNum(r.a)}</td>
    </tr>
  `).join('') || `<tr><td colspan="10" class="center text-muted" style="padding:18px;">Không có dòng chứng từ/mẫu nào khớp bộ lọc Demo.</td></tr>`;
}

function switchAdminTab(tab) {
  state.adminTab = tab;
  document.querySelectorAll('.admin-tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.adminTab === tab));
  ['users', 'years', 'offline', 'logs', 'sources', 'bots'].forEach((t) => document.getElementById(`admin-panel-${t}`)?.classList.toggle('hidden', t !== tab));
  if (tab === 'years') { renderAdminYearsTable(); loadAdminBackups(); }
  if (tab === 'offline') document.getElementById('offline-export-year').textContent = String(state.activeYear);
  if (tab === 'logs') loadAdminLogs();
  if (tab === 'sources') renderAdminReportSources();
  if (tab === 'bots') loadAdminBotConfig();
}

function getAllDiscoveredSourceCodes() {
  const set = new Set([...DEFAULT_REPORT_SOURCES]);
  for (const r of state.khvLedger?.rows || []) {
    const c = String(r.srcCode || '').trim().replace(/^0+/, '');
    if (c && c !== '0') set.add(c);
  }
  for (const v of state.c301 || []) {
    const c = String(v.s?.[9] || '').trim().replace(/^0+/, '');
    if (c && c !== '0') set.add(c);
  }
  for (const v of state.dcRows || []) {
    const c = String(v.s?.[9] || '').trim().replace(/^0+/, '');
    if (c && c !== '0') set.add(c);
  }
  return Array.from(set).sort((a, b) => Number(a) - Number(b));
}

async function renderAdminReportSources() {
  const grid = document.getElementById('admin-src-grid');
  const sumEl = document.getElementById('admin-src-summary');
  if (!grid) return;
  try {
    const cfg = await apiFetch('/api/admin/report-sources');
    if (Array.isArray(cfg.allowedReportSources) && cfg.allowedReportSources.length) {
      state.reportSources = cfg.allowedReportSources;
    }
  } catch (_e) { /* keep cached state.reportSources */ }
  const activeSet = new Set(state.reportSources || DEFAULT_REPORT_SOURCES);
  const allCodes = getAllDiscoveredSourceCodes();
  grid.innerHTML = allCodes.map((code) => {
    const isDef = DEFAULT_REPORT_SOURCES.includes(code);
    const label = REPORT_SRC_NAMES[code] || (isDef ? 'Nguồn đầu tư' : 'Ngoài nguồn ĐTC');
    return `<label class="chk-lbl" style="padding:8px 10px;border:1px solid ${activeSet.has(code) ? '#0f766e' : '#e2e8f0'};border-radius:8px;background:${activeSet.has(code) ? '#f0fdfa' : '#ffffff'};align-items:flex-start;">
      <input type="checkbox" class="admin-src-chk" value="${escapeHtml(code)}" ${activeSet.has(code) ? 'checked' : ''} style="margin-top:2px;" />
      <span style="display:flex;flex-direction:column;gap:1px;">
        <strong class="mono" style="font-size:12px;">Nguồn ${escapeHtml(code)}</strong>
        <span class="text-muted" style="font-size:11px;">${escapeHtml(label)}</span>
      </span>
    </label>`;
  }).join('');
  if (sumEl) sumEl.textContent = `Đang chọn ${activeSet.size} / ${allCodes.length} mã nguồn`;
}

// ================= ADMIN TAB 6: BOT TELEGRAM & ZALO WIZARD =================
function getBotActiveRbacUsers() {
  const list = Array.isArray(state.rbacDraft) && state.rbacDraft.length
    ? state.rbacDraft
    : (state.accessControl?.users || []);
  return list.filter((u) => u && u.active !== false && u.email);
}

function buildBotEmailOptionsHtml(selectedEmail) {
  const users = getBotActiveRbacUsers();
  const sel = String(selectedEmail || '').trim().toLowerCase();
  const roleNames = { admin: 'Admin', aggregator: 'Tổng hợp', leader: 'Lãnh đạo', specialist: 'Chuyên viên' };
  const opts = users.map((u) => {
    const em = String(u.email).toLowerCase();
    const label = `${u.email} (${roleNames[u.role] || u.role} · ${(u.units || ['nv1']).join(',')})`;
    return `<option value="${escapeHtml(em)}" ${em === sel ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  });
  if (sel && !users.some((u) => String(u.email).toLowerCase() === sel)) {
    opts.unshift(`<option value="${escapeHtml(sel)}" selected>${escapeHtml(sel)} (chưa có trong RBAC)</option>`);
  }
  return opts.join('') || '<option value="">-- Chưa có tài khoản --</option>';
}

function renderAdminBotPanel(cfg) {
  if (!cfg) return;
  state.botConfig = cfg;
  const pol = cfg.securityPolicy || {};
  const activeGroups = (cfg.approvedChats || []).filter((c) => c.active !== false).length;

  // Top status pills & emergency kill switch
  const setPill = (id, text, ok) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = `pill ${ok ? 'pill-emerald' : 'pill-slate'}`;
  };
  setPill('bot-status-gemini', cfg.gemini?.apiKeyStatus?.configured ? 'Gemini AI: Đã có khóa' : 'Gemini AI: Chưa cấu hình', cfg.gemini?.apiKeyStatus?.configured);
  setPill('bot-status-tg', cfg.telegram?.webhookRegistered && cfg.telegram?.enabled ? `Telegram: @${cfg.telegram.botUsername || 'Đã kết nối'}` : 'Telegram: Chưa bật', Boolean(cfg.telegram?.webhookRegistered && cfg.telegram?.enabled));
  setPill('bot-status-zalo', cfg.zalo?.webhookRegistered && cfg.zalo?.enabled ? `Zalo: ${cfg.zalo.botName || 'Đã kết nối'}` : 'Zalo: Chưa bật', Boolean(cfg.zalo?.webhookRegistered && cfg.zalo?.enabled));
  const grpPill = document.getElementById('bot-status-groups');
  if (grpPill) grpPill.textContent = `${activeGroups} nhóm hoạt động`;

  const killBtn = document.getElementById('btn-bot-kill-switch');
  if (killBtn) {
    if (cfg.enabled) {
      killBtn.textContent = '⛔ Tạm dừng khẩn cấp toàn bộ Bot';
      killBtn.className = 'btn btn-rose btn-sm';
    } else {
      killBtn.textContent = '▶ Đang TẠM DỪNG — Bấm để Bật Bot';
      killBtn.className = 'btn btn-teal btn-sm';
    }
  }

  // Bước 1: defaults & data policy
  const defEmail = cfg.defaultBoundEmail || state.user?.email || '';
  const defEmailEl = document.getElementById('bot-default-email');
  if (defEmailEl) defEmailEl.innerHTML = buildBotEmailOptionsHtml(defEmail);
  const testEmailEl = document.getElementById('bot-test-email');
  if (testEmailEl) testEmailEl.innerHTML = buildBotEmailOptionsHtml(testEmailEl.value || defEmail);

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };

  setVal('bot-default-year', String(cfg.defaultYear || state.activeYear || 2026));
  setVal('bot-pol-rate', String(pol.rateLimitPerChatPerHour || 30));
  setChk('bot-pol-legal', pol.allowLegalDocs !== false);
  setChk('bot-pol-disb', pol.allowDisbursement !== false);
  setChk('bot-pol-adv', pol.allowAdvances !== false);
  setChk('bot-pol-rec', pol.allowReconcile === true);

  // Bước 2: Gemini (never populate password input with masked value)
  setVal('bot-gemini-key', '');
  const gemMask = document.getElementById('bot-gemini-masked');
  if (gemMask) {
    if (cfg.gemini?.apiKeyStatus?.configured) {
      gemMask.textContent = `Đã cấu hình • ${cfg.gemini.apiKeyStatus.masked}`;
      gemMask.className = 'pill pill-emerald';
    } else {
      gemMask.textContent = 'Chưa nhập khóa';
      gemMask.className = 'pill pill-amber';
    }
  }
  setVal('bot-gemini-model', cfg.gemini?.model || 'gemini-helium');
  setVal('bot-gemini-fallback', cfg.gemini?.fallbackModel || 'gemini-3.5-flash-lite');

  // Bước 3: Telegram & Zalo
  setChk('bot-tg-enabled', cfg.telegram?.enabled);
  setVal('bot-tg-token', '');
  const tgStat = document.getElementById('bot-tg-status');
  if (tgStat) {
    tgStat.textContent = cfg.telegram?.webhookRegistered
      ? `✅ Đã kết nối @${cfg.telegram.botUsername || 'bot'} (${cfg.telegram.botTokenStatus?.masked || 'đã lưu'})`
      : (cfg.telegram?.botTokenStatus?.configured ? `Đã lưu token (${cfg.telegram.botTokenStatus.masked}) — chưa bấm kết nối` : 'Chưa nhập Mã Bot Telegram');
  }

  setChk('bot-zalo-enabled', cfg.zalo?.enabled);
  setVal('bot-zalo-token', '');
  const zlStat = document.getElementById('bot-zalo-status');
  if (zlStat) {
    zlStat.textContent = cfg.zalo?.webhookRegistered
      ? `✅ Đã kết nối "${cfg.zalo.botName || 'Zalo Bot'}" (${cfg.zalo.botTokenStatus?.masked || 'đã lưu'})`
      : (cfg.zalo?.botTokenStatus?.configured ? `Đã lưu token (${cfg.zalo.botTokenStatus.masked}) — chưa bấm kết nối` : 'Chưa nhập Mã Bot Zalo');
  }

  // Bước 4A: Pending chats
  const pendingBody = document.getElementById('bot-pending-tbody');
  if (pendingBody) {
    const pend = cfg.pendingChats || [];
    pendingBody.innerHTML = pend.length ? pend.map((c) => `
      <tr>
        <td><span class="pill ${c.platform === 'zalo' ? 'pill-indigo' : 'pill-teal'}">${c.platform === 'zalo' ? 'Zalo' : 'Telegram'}</span></td>
        <td><strong>${escapeHtml(c.title || '')}</strong><div class="text-muted" style="font-size:11px;">Người gửi: ${escapeHtml(c.lastSenderName || '—')}</div></td>
        <td class="mono" style="font-size:11.5px;">${escapeHtml(c.chatId)}</td>
        <td><select class="sel inp-sm bot-pend-email" data-plat="${escapeHtml(c.platform)}" data-cid="${escapeHtml(c.chatId)}" style="min-width:180px;">${buildBotEmailOptionsHtml(defEmail)}</select></td>
        <td class="center">
          <button class="btn btn-teal btn-xs bot-pend-approve" data-plat="${escapeHtml(c.platform)}" data-cid="${escapeHtml(c.chatId)}" type="button">✓ Cho phép</button>
          <button class="btn btn-light btn-xs bot-pend-dismiss" data-plat="${escapeHtml(c.platform)}" data-cid="${escapeHtml(c.chatId)}" type="button">Bỏ qua</button>
        </td>
      </tr>
    `).join('') : '<tr><td colspan="5" class="center text-muted">Chưa có nhóm chờ duyệt. Hãy thêm bot vào nhóm và gõ <code>/id</code>.</td></tr>';
  }

  // Bước 4B: Approved chats
  const appBody = document.getElementById('bot-approved-tbody');
  if (appBody) {
    const list = cfg.approvedChats || [];
    appBody.innerHTML = list.length ? list.map((c, idx) => `
      <tr>
        <td><span class="pill ${c.platform === 'zalo' ? 'pill-indigo' : 'pill-teal'}">${c.platform === 'zalo' ? 'Zalo' : 'Telegram'}</span></td>
        <td><strong>${escapeHtml(c.title || '')}</strong><div class="text-muted" style="font-size:10.5px;">${c.chatType === 'private' ? 'Chat 1-1' : 'Nhóm chat'}</div></td>
        <td class="mono" style="font-size:11px;">${escapeHtml(c.chatId)}</td>
        <td><select class="sel inp-sm bot-app-email" data-idx="${idx}" style="min-width:180px;">${buildBotEmailOptionsHtml(c.boundEmail)}</select></td>
        <td class="center"><input type="number" class="inp inp-sm bot-app-year" data-idx="${idx}" value="${Number(c.defaultYear) || 2026}" style="width:74px;text-align:center;" /></td>
        <td class="center"><span class="pill ${c.active !== false ? 'pill-emerald' : 'pill-rose'}">${c.active !== false ? 'Đang chạy' : 'Tạm khóa'}</span></td>
        <td class="center">
          <button class="btn btn-light btn-xs bot-app-toggle" data-idx="${idx}" type="button">${c.active !== false ? 'Tạm khóa' : 'Mở lại'}</button>
          <button class="btn btn-rose btn-xs bot-app-del" data-idx="${idx}" type="button">Xóa</button>
        </td>
      </tr>
    `).join('') : '<tr><td colspan="7" class="center text-muted">Chưa có nhóm nào được cấp quyền hoạt động.</td></tr>';
  }
}

async function loadAdminBotConfig() {
  try {
    const cfg = await apiFetch('/api/admin/bot-config');
    renderAdminBotPanel(cfg);
  } catch (err) {
    showToast(`Không tải được cấu hình Bot: ${err.message}`, 'error');
  }
}

function buildAdminBotPatchFromUi(extra = {}) {
  const cur = state.botConfig || {};
  const gemKey = document.getElementById('bot-gemini-key')?.value.trim() || '';
  const tgTok = document.getElementById('bot-tg-token')?.value.trim() || '';
  const zlTok = document.getElementById('bot-zalo-token')?.value.trim() || '';
  const patch = {
    enabled: typeof extra.enabled === 'boolean' ? extra.enabled : Boolean(cur.enabled),
    defaultBoundEmail: document.getElementById('bot-default-email')?.value || cur.defaultBoundEmail || '',
    defaultYear: Number(document.getElementById('bot-default-year')?.value) || state.activeYear || 2026,
    securityPolicy: {
      allowLegalDocs: Boolean(document.getElementById('bot-pol-legal')?.checked),
      allowDisbursement: Boolean(document.getElementById('bot-pol-disb')?.checked),
      allowAdvances: Boolean(document.getElementById('bot-pol-adv')?.checked),
      allowReconcile: Boolean(document.getElementById('bot-pol-rec')?.checked),
      blockTabmisAlways: true,
      rateLimitPerChatPerHour: Number(document.getElementById('bot-pol-rate')?.value) || 30,
    },
    gemini: {
      model: document.getElementById('bot-gemini-model')?.value.trim() || 'gemini-helium',
      fallbackModel: document.getElementById('bot-gemini-fallback')?.value.trim() || 'gemini-3.5-flash-lite',
      accountEmail: document.getElementById('bot-default-email')?.value || '',
      ...(gemKey ? { apiKey: gemKey } : {}),
    },
    telegram: {
      enabled: Boolean(document.getElementById('bot-tg-enabled')?.checked),
      ...(tgTok ? { botToken: tgTok } : {}),
    },
    zalo: {
      enabled: Boolean(document.getElementById('bot-zalo-enabled')?.checked),
      ...(zlTok ? { botToken: zlTok } : {}),
    },
    ...(Array.isArray(extra.approvedChats) ? { approvedChats: extra.approvedChats } : {}),
  };
  return patch;
}

async function saveAdminBotConfig(extra = {}, silent = false) {
  const patch = buildAdminBotPatchFromUi(extra);
  const updated = await apiFetch('/api/admin/bot-config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  renderAdminBotPanel(updated);
  if (!silent) showToast('Đã lưu cấu hình Trợ lý Bot Chat!');
  return updated;
}

async function connectBotPlatform(platform) {
  const btnId = platform === 'zalo' ? 'btn-bot-connect-zalo' : 'btn-bot-connect-tg';
  const btn = document.getElementById(btnId);
  const origTxt = btn?.textContent || '';
  if (btn) { btn.disabled = true; btn.textContent = 'Đang kết nối…'; }
  try {
    // Save current token & enable this platform without overriding global Emergency Kill Switch
    const patch = buildAdminBotPatchFromUi();
    patch[platform].enabled = true;
    await apiFetch('/api/admin/bot-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const res = await apiFetch('/api/admin/bot-webhook/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform }),
    });
    if (res.config) renderAdminBotPanel(res.config);
    const label = platform === 'telegram'
      ? `@${res.botInfo?.username || 'Telegram Bot'}`
      : (res.botInfo?.displayName || 'Zalo Bot');
    const hint = platform === 'zalo'
      ? `Trong nhóm Zalo, gõ @ chọn "${label}" rồi gõ /id (hoặc nhắn 1-1 /id).`
      : 'Hãy thêm bot vào nhóm Telegram và gõ /id.';
    showToast(`Kết nối tự động thành công ${label}! ${hint}`);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt; }
  }
}

async function testGeminiBotConnection() {
  const btn = document.getElementById('btn-bot-test-gemini');
  const msgEl = document.getElementById('bot-gemini-test-msg');
  if (btn) { btn.disabled = true; btn.textContent = 'Đang kiểm tra…'; }
  if (msgEl) msgEl.textContent = 'Đang lưu khóa và gửi yêu cầu kiểm tra tới Gemini…';
  try {
    await saveAdminBotConfig({}, true);
    const res = await apiFetch('/api/admin/bot-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'gemini' }),
    });
    if (msgEl) msgEl.textContent = `✅ Thành công (${res.model}): ${res.reply}`;
    showToast('Kết nối Gemini AI thành công!');
  } catch (err) {
    if (msgEl) msgEl.textContent = `❌ ${err.message}`;
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✓ Lưu & Kiểm tra AI'; }
  }
}

async function runAdminBotTestQuery() {
  const qEl = document.getElementById('bot-test-question');
  const outEl = document.getElementById('bot-test-output');
  const btn = document.getElementById('btn-bot-run-test');
  const question = qEl?.value.trim() || '';
  if (!question) { showToast('Vui lòng nhập hoặc bấm chọn 1 câu hỏi mẫu.', 'warn'); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'Đang hỏi Bot…'; }
  if (outEl) { outEl.classList.remove('hidden'); outEl.textContent = '⏳ Bot đang tra cứu số liệu & văn bản theo đúng quyền tài khoản Gmail đã chọn…'; }
  try {
    await saveAdminBotConfig({}, true);
    const res = await apiFetch('/api/admin/bot-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'query',
        email: document.getElementById('bot-test-email')?.value || '',
        year: Number(document.getElementById('bot-default-year')?.value) || state.activeYear || 2026,
        question,
      }),
    });
    if (outEl) {
      const metaLine = `Quyền: ${res.boundEmail} (${res.role}) · Model: ${res.modelUsed} · Công cụ đã gọi: ${res.toolsUsed?.length ? res.toolsUsed.join(', ') : 'không'}`;
      outEl.textContent = `${metaLine}\n────────────────────────\n${res.answer}`;
    }
  } catch (err) {
    if (outEl) outEl.textContent = `❌ Lỗi: ${err.message}`;
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '▶ Gửi câu hỏi thử'; }
  }
}

// ================= TAB 5: TRA CỨU VĂN BẢN PHÁP QUY (NĐ 254 / NĐ 347) =================
function renderDocsTab() {
  const activeKey = DOCS_META[state.docsSub] ? state.docsSub : 'nd254';
  state.docsSub = activeKey;
  const meta = DOCS_META[activeKey];

  document.querySelectorAll('[data-docs-sub]').forEach((b) => {
    const isAct = b.dataset.docsSub === activeKey;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-selected', isAct ? 'true' : 'false');
  });

  const metaEl = document.getElementById('docs-cur-meta');
  if (metaEl) metaEl.textContent = meta.label;
  const openLink = document.getElementById('docs-open-new');
  const reloadBtn = document.getElementById('btn-docs-reload');
  const offNotice = document.getElementById('docs-offline-notice');
  const frameWrap = document.getElementById('docs-frame-wrap');

  if (OFFLINE) {
    offNotice?.classList.remove('hidden');
    frameWrap?.classList.add('hidden');
    openLink?.classList.add('hidden');
    reloadBtn?.classList.add('hidden');
    return;
  }

  offNotice?.classList.add('hidden');
  frameWrap?.classList.remove('hidden');
  openLink?.classList.remove('hidden');
  reloadBtn?.classList.remove('hidden');
  if (openLink) openLink.setAttribute('href', meta.url);

  Object.entries(DOCS_META).forEach(([k, info]) => {
    const frame = document.getElementById(info.frameId);
    if (!frame) return;
    const isAct = k === activeKey;
    frame.classList.toggle('hidden', !isAct);
    if (isAct && !frame.getAttribute('src') && frame.dataset.src) {
      frame.setAttribute('src', frame.dataset.src);
    }
  });
}

// ================= NAVIGATION & DATA LOADING =================
function switchTab(tabId) {
  if (!canAccessTab(tabId)) return;
  state.activeTab = tabId;
  document.querySelectorAll('main > section').forEach((sec) => sec.classList.toggle('hidden', sec.id !== `tab-${tabId}`));
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tabId));
  rerenderActive();
}
function rerenderActive() {
  syncHeaderAndControls();
  if (state.activeTab === 'dashboard') renderDashboard();
  if (state.activeTab === 'reports') {
    document.getElementById('rep-panel-summary').classList.toggle('hidden', state.repSub !== 'summary');
    document.getElementById('rep-panel-hop').classList.toggle('hidden', state.repSub !== 'hop');
    if (state.repSub === 'summary') renderSummary();
    else renderHop();
  }
  if (state.activeTab === 'advances') renderAdvances();
  if (state.activeTab === 'reconcile') {
    renderCompare();
  }
  if (state.activeTab === 'docs') renderDocsTab();
  if (state.activeTab === 'process') {
    const panels = [
      ['tools', 'proc-panel-tools'],
      ['khv-ledger', 'proc-panel-khv-ledger'],
      ['khv-audit', 'proc-panel-khv-audit'],
      ['dc-c205a', 'proc-panel-dc-c205a'],
      ['coa', 'proc-panel-coa'],
    ];
    if (state.procSub === 'investors') state.procSub = 'khv-ledger';
    panels.forEach(([sub, id]) => {
      document.getElementById(id)?.classList.toggle('hidden', state.procSub !== sub);
    });
    document.querySelectorAll('[data-proc-sub]').forEach((b) => b.classList.toggle('active', b.dataset.procSub === state.procSub));
    renderProcessStatusCard();
    if (state.procSub === 'khv-ledger') renderKhvLedger();
    if (state.procSub === 'khv-audit') renderAudit();
    if (state.procSub === 'dc-c205a') renderDcC205aPanel();
    if (state.procSub === 'coa') renderCOA();
  }
  if (state.activeTab === 'demo') renderDemoTab();
}

async function loadDatasetForYear(year) {
  const data = await apiFetch(`/api/dataset/${year}`);
  state.activeYear = year;
  state.meta = data.meta || {};
  state.lastUploads = state.meta.last_uploads || {};
  state.auditStats = data.audit_stats || {};
  state.segNames = data.seg_names || [];
  state.segValues = data.seg_values || [];
  state.investorsOrder = data.investors_order || [];
  state.projects = [...(data.projects || [])].sort(compareProjectCodeAsc);
  state.khvRows = data.khv_rows || [];
  state.khvLedger = data.khv_ledger && Array.isArray(data.khv_ledger.rows)
    ? JSON.parse(JSON.stringify(data.khv_ledger))
    : { decisions: [], rows: [], fiscalYear: year, kind: 'khv' };
  state.khvkdLedger = data.khvkd_ledger && Array.isArray(data.khvkd_ledger.rows)
    ? JSON.parse(JSON.stringify(data.khvkd_ledger))
    : { decisions: [], rows: [], fiscalYear: year, kind: 'khvkd' };
  state.khvLedgerBaseline = JSON.parse(JSON.stringify(state.khvLedger));
  state.khvkdLedgerBaseline = JSON.parse(JSON.stringify(state.khvkdLedger));
  state.khvDirty = false;
  state.c301 = data.c301_summary || [];
  state.c302 = data.c302_rows || [];
  state.c205a = data.c205a_rows || [];
  state.dcRows = data.dc_rows || [];
  state.crossYearVouchers = data.cross_year_vouchers || [];
  state.crossYearDecisions = data.cross_year_decisions || {};
  state.f53 = data.f53_summary || [];
  state.sourceBreakdown = data.source_breakdown || {};
  state.reportSources = Array.isArray(state.meta.report_sources) && state.meta.report_sources.length
    ? state.meta.report_sources
    : [...DEFAULT_REPORT_SOURCES];
  state.dashboardVisibility = normalizeClientDashVis(state.meta.dashboard_visibility);
  state.investorCatalog = Array.isArray(data.investor_catalog) ? data.investor_catalog : (state.meta.investor_catalog || []);
  state.investorShortNames = data.investor_short_names || state.meta.investor_short_names || {};
  state.advanceSummary = data.advance_summary || [];
  state.advanceBaseline = data.advance_baseline || null;
  state.advanceGroups = data.advance_groups || [];
  state.advancePending = data.advance_pending || { missingHmTm: [], unmatchedYear: [], dcPending: [] };
  state.advanceInvestorOverrides = data.advance_investor_overrides || {};
  state.cmpSources = { tabmis: data.tabmis || {}, thbc: data.thbc || {} };
  state.tabmisUnitProject = data.tabmisUnitProject || {};
  state.tabmisKbnn = data.tabmisKbnn || {};
  state.tabmisOda = data.tabmisOda || {};
  state.tabmisMeta = data.tabmisMeta || null;
  state.compareNotes = data.compareNotes || {};
  state.suggestNotes = data.suggestNotes || {};
  state.periodNotes = state.meta.period_notes || {};
  state.expandedCompare.clear();
  if (Array.isArray(data.snapshots) && data.snapshots.length) state.snapshots = data.snapshots;
  if (state.meta.report_date) state.reportDate = state.meta.report_date;
  state.advRefDate = state.meta.advance_ref_date || state.advanceBaseline?.refDate || `${year}-12-07`;
  const advRefEl = document.getElementById('adv-ref-date');
  if (advRefEl) advRefEl.value = state.advRefDate;
  const procAdvRefEl = document.getElementById('proc-adv-refdate');
  if (procAdvRefEl) procAdvRefEl.value = state.advRefDate;
  if (!canAccessTab(state.activeTab)) {
    state.activeTab = 'dashboard';
    document.querySelectorAll('main > section').forEach((sec) => sec.classList.toggle('hidden', sec.id !== 'tab-dashboard'));
    document.querySelectorAll('.tab-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === 'dashboard'));
  }
  document.getElementById('coa-segments-grid').innerHTML = '';
  populateDashFilters();
  renderAudit(); // keeps Tab 6.3 badge count accurate on load
  rerenderActive();
}

async function runMultiFileUpload(inputId, endpoint, statusId, downloadExcel, extraFields = {}) {
  const files = Array.from(document.getElementById(inputId).files || []);
  if (!files.length) { showToast('Vui lòng chọn ít nhất 1 file.', 'warn'); return null; }
  const statusEl = document.getElementById(statusId);
  statusEl.textContent = 'Đang phân tích file…';
  try {
    const fd = new FormData();
    files.forEach((f) => fd.append(extraFields.singleField || 'files', f));
    fd.append('fiscalYear', String(state.activeYear));
    Object.entries(extraFields).forEach(([k, v]) => { if (k !== 'singleField') fd.append(k, String(v)); });
    const res = await apiFetch(endpoint, { method: 'POST', body: fd });
    if (downloadExcel && res.xlsxBase64) downloadBase64Xlsx(res.xlsxBase64, res.filename || 'BCVDT_Output.xlsx');
    if (res.offlineApplied) await loadDatasetForYear(state.activeYear);
    return res;
  } catch (err) {
    statusEl.textContent = `❌ ${err.message}`;
    showToast(err.message, 'error');
    return null;
  }
}

function bindEvents() {
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  document.querySelectorAll('[data-goto-tab]').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.gotoTab === 'process' && btn.dataset.gotoSub) state.procSub = btn.dataset.gotoSub;
    switchTab(btn.dataset.gotoTab);
  }));
  document.querySelectorAll('[data-rep-sub]').forEach((btn) => btn.addEventListener('click', () => { state.repSub = btn.dataset.repSub; document.querySelectorAll('[data-rep-sub]').forEach((b) => b.classList.toggle('active', b === btn)); rerenderActive(); }));
  document.querySelectorAll('[data-docs-sub]').forEach((btn) => btn.addEventListener('click', () => { state.docsSub = btn.dataset.docsSub; renderDocsTab(); }));
  document.getElementById('btn-docs-reload')?.addEventListener('click', () => {
    const info = DOCS_META[state.docsSub];
    const frame = info ? document.getElementById(info.frameId) : null;
    if (frame && info?.url) frame.setAttribute('src', info.url);
  });
  document.querySelectorAll('[data-proc-sub]').forEach((btn) => btn.addEventListener('click', () => { state.procSub = btn.dataset.procSub; document.querySelectorAll('[data-proc-sub]').forEach((b) => b.classList.toggle('active', b === btn)); rerenderActive(); }));

  document.getElementById('global-year').addEventListener('change', async (e) => { await loadDatasetForYear(Number(e.target.value)); persistWorkspace(); showToast(`Đã chuyển sang Niên độ ${state.activeYear}.`); });
  document.getElementById('global-unit').addEventListener('change', (e) => { state.activeUnit = e.target.value; persistWorkspace(); populateDashFilters(); rerenderActive(); });
  document.getElementById('global-output-unit').addEventListener('change', (e) => { state.outputUnit = Number(e.target.value); persistWorkspace(); rerenderActive(); });

  // 4-Slide Presentation Deck
  document.getElementById('btn-present-toggle').addEventListener('click', openDeck);
  document.getElementById('deck-close').addEventListener('click', closeDeck);
  document.getElementById('deck-prev').addEventListener('click', () => setDeckSlide(state.deckSlide - 1));
  document.getElementById('deck-next').addEventListener('click', () => setDeckSlide(state.deckSlide + 1));
  document.querySelectorAll('#deck-dots .slide-dot').forEach((d) => d.addEventListener('click', () => setDeckSlide(Number(d.dataset.slideIdx))));
  document.getElementById('deck-print-pdf').addEventListener('click', printDeckA4Landscape);
  window.addEventListener('resize', () => {
    if (state.deckOpen) renderDeckCharts();
    else if (state.activeTab === 'dashboard' && state.projects.length) renderDashboard();
    else if (state.activeTab === 'advances' && state.advanceSummary.length) renderAdvances();
  });

  document.getElementById('btn-quick-export-hop').addEventListener('click', exportAll4SheetsWorkbook);
  document.getElementById('btn-export-hop-main').addEventListener('click', exportAll4SheetsWorkbook);

  document.getElementById('btn-save-snap').addEventListener('click', () => {
    const dt = document.getElementById('snap-date-input').value.trim() || state.reportDate;
    const scoped = getScopedProjects();
    const totKhv = scoped.reduce((a, p) => a + p.khv25 + p.khv26, 0);
    const totTt = scoped.reduce((a, p) => a + p.tt25 + pTt26Adj(p), 0);
    const ex = state.snapshots.find((s) => s.date === dt);
    if (ex) { ex.khv = totKhv; ex.tt = totTt; } else state.snapshots.push({ id: `snap_${Date.now()}`, date: dt, label: dt, khv: totKhv, tt: totTt });
    persistWorkspace(); renderDashboard(); showToast(`Đã lưu mốc tiến độ ngày ${dt}.`);
  });

  document.getElementById('btn-save-period-note').addEventListener('click', async () => {
    const commentary = document.getElementById('period-commentary').value.trim();
    const recommendations = document.getElementById('period-recommendations').value.trim();
    try {
      const r = await apiFetch('/api/period-note', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalYear: state.activeYear, reportDate: state.reportDate, commentary, recommendations }),
      });
      state.periodNotes[state.reportDate] = r.periodNote;
      renderDashboard();
      showToast(`Đã lưu Nhận xét & Kiến nghị cho kỳ ${state.reportDate}.`);
    } catch (err) { showToast(err.message, 'error'); }
  });

  document.getElementById('dash-investor').addEventListener('change', () => { populateDashProjectSelect(); renderDashboard(); });
  ['dash-project', 'dash-plan-type', 'dash-source-type', 'dash-hide-zero'].forEach((id) => document.getElementById(id).addEventListener('change', renderDashboard));
  document.getElementById('dash-stack-mode-khv')?.addEventListener('click', () => { state.dashStackMode = 'khv'; renderDashboard(); });
  document.getElementById('dash-stack-mode-rem')?.addEventListener('click', () => { state.dashStackMode = 'rem'; renderDashboard(); });
  document.getElementById('dash-stack-group-other')?.addEventListener('change', (e) => { state.dashGroupOther = Boolean(e.target.checked); renderDashboard(); });
  const renderDashboardDeb = debounce(renderDashboard, 180);
  document.getElementById('dash-pct-min-khv')?.addEventListener('input', (e) => { state.dashPctMinKhvBillion = Number(e.target.value) || 0; renderDashboardDeb(); });
  document.getElementById('btn-clear-src-filter')?.addEventListener('click', () => {
    document.getElementById('dash-source-type').value = 'ALL';
    renderDashboard();
  });
  document.getElementById('dash-reset').addEventListener('click', () => {
    document.getElementById('dash-investor').value = 'ALL'; populateDashProjectSelect();
    document.getElementById('dash-project').value = 'ALL'; document.getElementById('dash-plan-type').value = 'ALL';
    document.getElementById('dash-source-type').value = 'ALL'; document.getElementById('dash-hide-zero').checked = true;
    renderDashboard();
  });
  document.querySelectorAll('[data-dash-vis-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.dashVisKey;
      saveDashboardVisibility({ ...state.dashboardVisibility, [k]: !state.dashboardVisibility[k] }, k);
    });
  });
  document.getElementById('btn-dash-vis-all-on')?.addEventListener('click', () => {
    saveDashboardVisibility(Object.fromEntries(DASHBOARD_CHART_META.map((c) => [c.key, true])));
  });
  document.getElementById('btn-dash-vis-all-off')?.addEventListener('click', () => {
    saveDashboardVisibility(Object.fromEntries(DASHBOARD_CHART_META.map((c) => [c.key, false])));
  });

  // Tab 6 Demo filters
  ['demo-level-filter', 'demo-unit-filter', 'demo-src-filter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderDemoTab);
  });
  document.getElementById('btn-demo-reset')?.addEventListener('click', () => {
    const lf = document.getElementById('demo-level-filter'); if (lf) lf.value = '4';
    const uf = document.getElementById('demo-unit-filter'); if (uf) uf.value = 'ALL';
    const sf = document.getElementById('demo-src-filter'); if (sf) sf.value = 'ALL';
    renderDemoTab();
  });

  document.getElementById('sum-view-inv').addEventListener('click', () => { state.sumView = 'inv'; renderSummary(); });
  document.getElementById('sum-view-proj').addEventListener('click', () => { state.sumView = 'proj'; renderSummary(); });
  document.getElementById('btn-sum-expand-all')?.addEventListener('click', () => {
    getScopedProjects().forEach((p) => { if (p.investor && !isFakeUnitInvestorClient(p.investor)) state.expandedSummaryInvs.add(p.investor); });
    renderSummary();
  });
  document.getElementById('btn-sum-collapse-all')?.addEventListener('click', () => {
    state.expandedSummaryInvs.clear();
    renderSummary();
  });
  const renderSummaryDeb = debounce(renderSummary, 160);
  document.getElementById('sum-search')?.addEventListener('input', renderSummaryDeb);
  ['sum-sort', 'sum-hide-zero'].forEach((id) => { document.getElementById(id)?.addEventListener('change', renderSummary); });
  document.querySelectorAll('.hop-tab-btn').forEach((b) => b.addEventListener('click', () => { state.hopView = b.dataset.hopView; renderHop(); }));
  document.getElementById('btn-hop-expand-all')?.addEventListener('click', () => {
    state.collapsedHopInvs.clear();
    renderHop();
  });
  document.getElementById('btn-hop-collapse-all')?.addEventListener('click', () => {
    getScopedProjects().forEach((p) => {
      const inv = (!p.investor || isFakeUnitInvestorClient(p.investor)) ? 'Chưa xác định CĐT' : p.investor;
      state.collapsedHopInvs.add(inv);
    });
    renderHop();
  });
  const renderHopDeb = debounce(renderHop, 180);
  document.getElementById('hop-source-mode').addEventListener('change', renderHop);
  document.getElementById('hop-report-date').addEventListener('input', renderHopDeb);
  document.getElementById('hop-hide-zero')?.addEventListener('change', renderHop);

  // Tab 3 Real-time Date & Filters
  document.getElementById('adv-ref-date').addEventListener('change', (e) => {
    if (e.target.value) { state.advRefDate = e.target.value; renderAdvances(); }
  });
  document.getElementById('btn-adv-save-refdate')?.addEventListener('click', async () => {
    if (!state.user?.isAdmin || OFFLINE) return;
    const refDate = document.getElementById('adv-ref-date')?.value || state.advRefDate;
    if (!refDate) return;
    const btn = document.getElementById('btn-adv-save-refdate');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Đang lưu…';
    try {
      const res = await apiFetch('/api/advances/ref-date', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalYear: state.activeYear, refDate }),
      });
      state.meta.advance_ref_date = res.refDate;
      state.advRefDate = res.refDate;
      const procAdvRefEl = document.getElementById('proc-adv-refdate');
      if (procAdvRefEl) procAdvRefEl.value = res.refDate;
      renderAdvances();
      showToast(`Đã lưu mốc chốt mặc định ${fmtDateVN(parseIsoOrVnDate(res.refDate))} cho toàn hệ thống và Bot Chat!`);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = orig;
      showToast(err.message, 'error');
    }
  });
  document.querySelectorAll('[data-adv-preset]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const p = btn.dataset.advPreset;
      const now = new Date();
      if (p === 'base') state.advRefDate = state.advanceBaseline?.refDate || state.meta.advance_ref_date || `${state.activeYear}-12-07`;
      else if (p === 'today') state.advRefDate = now.toISOString().slice(0, 10);
      else if (p === 'qend') {
        const qm = Math.ceil((now.getMonth() + 1) / 3) * 3;
        const d = new Date(state.activeYear, qm, 0);
        state.advRefDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      } else if (p === 'yend') state.advRefDate = `${state.activeYear}-12-31`;
      document.getElementById('adv-ref-date').value = state.advRefDate;
      renderAdvances();
    })
  );
  const renderAdvancesDeb = debounce(renderAdvances, 180);
  ['adv-flt-hm', 'adv-flt-ndkt', 'adv-search'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', renderAdvancesDeb);
  });
  ['adv-bucket', 'adv-only-9251', 'adv-show-zero', 'adv-show-source'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderAdvances);
  });
  document.getElementById('adv-reset').addEventListener('click', () => {
    document.getElementById('adv-bucket').value = 'ALL'; document.getElementById('adv-flt-hm').value = '';
    document.getElementById('adv-flt-ndkt').value = ''; document.getElementById('adv-search').value = '';
    document.getElementById('adv-only-9251').checked = false;
    const sz = document.getElementById('adv-show-zero'); if (sz) sz.checked = false;
    const ss = document.getElementById('adv-show-source'); if (ss) ss.checked = false;
    state.advRefDate = state.meta.advance_ref_date || state.advanceBaseline?.refDate || `${state.activeYear}-12-07`;
    document.getElementById('adv-ref-date').value = state.advRefDate;
    renderAdvances();
  });
  document.getElementById('btn-adv-purge-open')?.addEventListener('click', () => {
    const panel = document.getElementById('adv-purge-panel');
    const body = document.getElementById('adv-purge-body');
    if (!panel || !body) return;
    const cands = getPurgeCandidatesLocal();
    if (!cands.length) { showToast('Không có dự án nào hết số dư ≥ 365 ngày.', 'warn'); return; }
    body.innerHTML = `<div class="table-wrap-sm"><table class="data-table"><thead><tr><th class="center" style="width:36px;">Chọn</th><th>Mã DA</th><th>Tên dự án</th><th class="center">Số nhóm</th><th class="center">Ngày về 0</th><th class="center">Số ngày</th></tr></thead><tbody>
      ${cands.map((c) => `<tr><td class="center"><input type="checkbox" class="adv-purge-chk" value="${escapeHtml(c.maDA)}" checked /></td><td class="mono">${escapeHtml(c.maDA)}</td><td>${escapeHtml(c.tenDA)}</td><td class="center">${c.groupCount}</td><td class="center tabular-nums">${escapeHtml(fmtDateVN(parseIsoOrVnDate(c.maxSettledAt)) || c.maxSettledAt)}</td><td class="center tabular-nums">${c.daysZero}</td></tr>`).join('')}
    </tbody></table></div>`;
    panel.classList.remove('hidden');
  });
  document.getElementById('btn-adv-purge-close')?.addEventListener('click', () => {
    document.getElementById('adv-purge-panel')?.classList.add('hidden');
  });
  document.getElementById('btn-adv-purge-confirm')?.addEventListener('click', async () => {
    const maDAs = Array.from(document.querySelectorAll('.adv-purge-chk:checked')).map((el) => el.value).filter(Boolean);
    if (!maDAs.length) { showToast('Vui lòng tích chọn ít nhất 1 mã dự án.', 'warn'); return; }
    const btn = document.getElementById('btn-adv-purge-confirm');
    btn.disabled = true;
    try {
      const r = await apiFetch('/api/advances/purge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalYear: state.activeYear, maDAs }),
      });
      document.getElementById('adv-purge-panel')?.classList.add('hidden');
      await loadDatasetForYear(state.activeYear);
      showToast(`Đã dọn ${r.purgedProjects?.length || maDAs.length} dự án = 0 ≥ 1 năm (đã sao lưu).`);
    } catch (err) { showToast(err.message, 'error'); } finally { btn.disabled = false; }
  });
  document.getElementById('btn-adv-resolve-submit')?.addEventListener('click', async () => {
    const manualHmMap = {};
    const crossYearChoices = {};
    const reassignTargetMap = {};
    const dcDecisions = {};
    const dismissIds = [];
    document.querySelectorAll('.adv-res-hm').forEach((el) => { if (el.value.trim()) manualHmMap[el.dataset.id] = el.value.trim(); });
    document.querySelectorAll('.adv-res-year').forEach((el) => { if (el.value) crossYearChoices[el.dataset.id] = el.value; });
    document.querySelectorAll('.adv-res-reassign').forEach((el) => {
      const val = el.value;
      if (!val) return;
      const [groupKey, targetYear] = val.split('||');
      if (groupKey && targetYear) {
        reassignTargetMap[el.dataset.id] = {
          groupKey,
          targetYear,
          assignHmTm: (el.dataset.hmtm || '').trim(),
        };
      }
    });
    document.querySelectorAll('.adv-res-dc').forEach((el) => { if (el.value) dcDecisions[el.dataset.id] = el.value; });
    document.querySelectorAll('.adv-res-dismiss:checked').forEach((el) => { if (el.dataset.id) dismissIds.push(el.dataset.id); });
    if (!Object.keys(manualHmMap).length && !Object.keys(crossYearChoices).length && !Object.keys(reassignTargetMap).length && !Object.keys(dcDecisions).length && !dismissIds.length) {
      showToast('Chưa có lựa chọn nào để áp dụng.', 'warn');
      return;
    }
    const btn = document.getElementById('btn-adv-resolve-submit');
    btn.disabled = true;
    try {
      const r = await apiFetch('/api/advances/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalYear: state.activeYear, manualHmMap, crossYearChoices, reassignTargetMap, dcDecisions, dismissIds }),
      });
      await loadDatasetForYear(state.activeYear);
      showToast(`Đã xử lý chờ rà soát 3–6–9: +${r.preview?.appliedTu?.length || 0} TU / −${r.preview?.appliedHu?.length || 0} HU / −${r.preview?.appliedNt?.length || 0} NT / ${r.preview?.appliedDc?.length || 0} ĐC.`);
    } catch (err) { showToast(err.message, 'error'); } finally { btn.disabled = false; }
  });
  document.getElementById('btn-export-adv').addEventListener('click', exportAdvancesWorkbook);

  // Tab 4 Compare & Export (exact integer VND)
  const renderCompareDeb = debounce(renderCompare, 160);
  document.getElementById('cmp-search')?.addEventListener('input', renderCompareDeb);
  document.getElementById('cmp-filter')?.addEventListener('change', renderCompare);
  document.getElementById('btn-export-cmp').addEventListener('click', () => {
    const isAdmin = Boolean(state.user?.isAdmin);
    const tm = isAdmin ? (state.cmpSources.tabmis || {}) : {};
    const th = state.cmpSources.thbc || {};
    const rnd = (v) => Math.round(Number(v) || 0);
    const hdr = isAdmin
      ? ['STT', 'Đơn vị', 'Mã DA', 'Tên dự án', '1813/1466 (đ)', '1713/1416/1417 (đ)', 'PS TU (đ)', '8211/8956/8957 (đ)', 'Tabmis Tổng GN (đ)', 'CKC (*) (đ)', 'ĐTKB KHV (đ)', 'ĐTKB GN (đ)', 'THBC KHV (đ)', 'THBC GN (đ)', 'Lệch ĐTKB−TM (đ)', 'Lệch ĐTKB−TH (đ)', 'Trạng thái', 'Phân loại', 'Giải trình']
      : ['STT', 'Đơn vị', 'Mã DA', 'Tên dự án', 'ĐTKB KHV (đ)', 'ĐTKB GN (đ)', 'THBC KHV (đ)', 'THBC GN (đ)', 'Lệch ĐTKB−TH (đ)', 'Giải trình'];
    const aoa = [hdr];
    getScopedProjects().forEach((p, i) => {
      const code = p.code || '';
      const dKhvVnd = rnd((p.khv25 + p.khv26) * 1e6);
      const dTtVnd = rnd((p.tt25 + pTt26Adj(p)) * 1e6);
      const h = code && th[code] ? th[code] : null;
      const hKhvVnd = h ? rnd((h.khv || 0) * 1e6) : '';
      const hTtVnd = h ? rnd((h.tt || 0) * 1e6) : '';
      const thCls = h ? classifyVarianceLocal(dTtVnd, hTtVnd, 0, '') : null;
      const note = code ? state.compareNotes[code] : null;
      if (isAdmin) {
        const t = getTabmisForProjectRow(p, tm);
        const v = t?.vnd || null;
        const aPrev = t ? rnd((v?.a1813 || 0) + (v?.a1466 || 0)) : '';
        const aCur = t ? rnd((v?.a1713 || 0) + (v?.a1416 || 0) + (v?.a1417 || 0)) : '';
        const psTu = t ? rnd((v?.newAdvDom || 0) + (v?.newAdvOda || 0)) : '';
        const aPay = t ? rnd((v?.a8211 || 0) + (v?.a8956 || 0) + (v?.a8957 || 0)) : '';
        const tTot = t ? (v ? rnd(v.totalTt) : rnd((t.tt || 0) * 1e6)) : '';
        const tCkc = t ? (v ? rnd(v.ckc) : rnd((t.ckc || 0) * 1e6)) : '';
        const tmCls = t ? classifyVarianceLocal(dTtVnd, tTot, tCkc, note?.category || '') : null;
        aoa.push([i + 1, TREASURY_UNIT_NAMES[p.unit || 'nv1'] || p.unit, code, p.name, aPrev, aCur, psTu, aPay, tTot, tCkc, dKhvVnd, dTtVnd, hKhvVnd, hTtVnd, tmCls ? tmCls.diffVnd : '', thCls ? thCls.diffVnd : '', tmCls ? tmCls.label : (thCls ? thCls.label : 'Chờ nguồn'), note?.category || (tmCls?.suggestedCategory || ''), note?.text || '']);
      } else {
        aoa.push([i + 1, TREASURY_UNIT_NAMES[p.unit || 'nv1'] || p.unit, code, p.name, dKhvVnd, dTtVnd, hKhvVnd, hTtVnd, thCls ? thCls.diffVnd : '', note?.text || '']);
      }
    });
    const sheets = [
      isAdmin
        ? { name: 'So_sanh', rows: aoa, headerRows: [0], centerCols: [0, 1, 2, 16, 17], moneyCols: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], intMoney: true, colWidths: [6, 13, 12, 42, 15, 15, 15, 15, 16, 14, 15, 15, 15, 15, 16, 16, 16, 10, 28], freezeRow: 1, landscape: true }
        : { name: 'So_sanh', rows: aoa, headerRows: [0], centerCols: [0, 1, 2], moneyCols: [4, 5, 6, 7, 8], intMoney: true, colWidths: [6, 13, 12, 42, 15, 15, 15, 15, 16, 28], freezeRow: 1, landscape: true },
    ];
    if (isAdmin) {
      const odaRows = [['Đơn vị', 'Mã DA', 'Nguồn', '1466 (đ)', '1416+1417 (đ)', '8956+8957 (đ)', 'Tổng Tabmis (đ)', 'GDN 9.5 (đ)', 'Chênh lệch GDN−TM (đ)', 'Trạng thái']];
      const gdnMap = new Map();
      for (const r of state.f53 || []) {
        const key = `${r.u || 'nv1'}|${String(r.c || '').trim()}|${String(r.t || '').replace(/^0+/, '')}`;
        gdnMap.set(key, (gdnMap.get(key) || 0) + rnd((Number(r.a) || 0) * 1e6));
      }
      const odaMap = state.tabmisOda || {};
      Array.from(new Set([...Object.keys(odaMap), ...gdnMap.keys()])).sort().forEach((k) => {
        const tmO = odaMap[k];
        const [unit, maDA, nguon] = k.split('|');
        const v = tmO?.vnd || {};
        const tmTot = rnd(v.totalOda);
        const gdnVnd = gdnMap.get(k) || 0;
        const cls = classifyVarianceLocal(gdnVnd, tmTot, 0, '');
        odaRows.push([unit, maDA, nguon, rnd(v.a1466), rnd((v.a1416 || 0) + (v.a1417 || 0)), rnd((v.a8956 || 0) + (v.a8957 || 0)), tmTot, gdnVnd, cls.diffVnd, cls.label]);
      });
      sheets.push({ name: 'GDN_53_54', rows: odaRows, headerRows: [0], centerCols: [0, 1, 2, 9], moneyCols: [3, 4, 5, 6, 7, 8], intMoney: true, colWidths: [10, 12, 8, 16, 16, 16, 17, 17, 17, 18], freezeRow: 1, landscape: true });

      const crossRows = [['Mã DA', 'Tên DA', 'Tabmis 1713 (2261) (đ)', 'Tabmis 1416+1417 (2261) (đ)', 'CKC (*) (đ)', 'Sổ 3-6-9 NV1 (đ)', 'Chênh lệch 3-6-9−TM (đ)', 'Trạng thái', 'Ghi chú']];
      const names = new Map();
      (state.projects || []).forEach((p) => { if (p.code && p.name && !names.has(p.code)) names.set(p.code, p.name); });
      const tmA = new Map(), advA = new Map();
      Object.values(state.tabmisUnitProject || {}).forEach((up) => {
        if ((up.unit || '') !== 'nv1' || !up.maDA) return;
        const cur = tmA.get(up.maDA) || { a1713: 0, a1416: 0, ckc: 0 };
        cur.a1713 += rnd(up.vnd?.a1713); cur.a1416 += rnd((up.vnd?.a1416 || 0) + (up.vnd?.a1417 || 0)); cur.ckc += rnd(up.vnd?.ckc);
        tmA.set(up.maDA, cur);
      });
      ((state.advanceGroups?.length ? state.advanceGroups : state.advanceSummary) || []).forEach((g) => {
        if ((g.unit || 'nv1') !== 'nv1' || !g.maDA) return;
        if (g.tenDA && !names.has(g.maDA)) names.set(g.maDA, g.tenDA);
        advA.set(g.maDA, (advA.get(g.maDA) || 0) + rnd(g.du));
      });
      Array.from(new Set([...tmA.keys(), ...advA.keys()])).sort().forEach((code) => {
        const t = tmA.get(code) || { a1713: 0, a1416: 0, ckc: 0 };
        const du = advA.get(code) || 0;
        const tmTot = t.a1713 + t.a1416;
        if (!tmTot && !du && !t.ckc) return;
        const cls = classifyVarianceLocal(du, tmTot, t.ckc, state.compareNotes[code]?.category || '');
        crossRows.push([code, names.get(code) || '', t.a1713, t.a1416, t.ckc, du, cls.diffVnd, cls.label, state.compareNotes[code]?.text || '']);
      });
      sheets.push({ name: 'Cheo_Tam_Ung_1713', rows: crossRows, headerRows: [0], centerCols: [0, 7], moneyCols: [2, 3, 4, 5, 6], intMoney: true, colWidths: [12, 40, 17, 17, 15, 17, 18, 18, 28], freezeRow: 1, landscape: true });
    }
    exportMultiSheetExcel(sheets, `BCVDT_So_sanh_${state.activeYear}.xlsx`);
    showToast(`Đã xuất bảng so sánh chính xác (Đồng) — ${sheets.length} sheet!`);
  });
  const renderManualDisbDeb = debounce(renderManualDisbTable, 150);
  document.getElementById('rec-manual-search')?.addEventListener('input', renderManualDisbDeb);
  document.getElementById('rec-manual-filter')?.addEventListener('change', renderManualDisbTable);
  document.getElementById('btn-manual-preview')?.addEventListener('click', renderManualDisbPreview);
  document.getElementById('btn-manual-review-close')?.addEventListener('click', () => document.getElementById('manual-review-panel')?.classList.add('hidden'));
  document.getElementById('btn-manual-save')?.addEventListener('click', saveManualDisbChanges);

  // Tab 5 COA + 2-Step Preview & Publish
  document.getElementById('coa-preset-cap2').addEventListener('click', () => { state.coaFilters = Array(10).fill(''); state.coaFilters[2] = '2'; renderCOA(); });
  document.getElementById('coa-reset').addEventListener('click', () => { state.coaFilters = Array(10).fill(''); renderCOA(); });
  document.getElementById('btn-export-coa').addEventListener('click', () => {
    const rows = [['Đơn vị', 'Mã DA', 'Tên dự án', ...state.segNames, 'Năm KHV', 'Số CT', `Số tiền (${UNIT_LABELS[state.outputUnit]})`]];
    getFilteredCOA().forEach((r) => rows.push([r.u || 'nv1', r.c, r.n, ...r.s, r.y, r.cnt, Number(toDisplay(r.a).toFixed(2))]));
    exportMultiSheetExcel([{
      name: 'Loc_10_Phan_Doan', rows, headerRows: [0],
      centerCols: [0, 1, 13, 14], moneyCols: [15], intMoney: false,
      colWidths: [10, 12, 42, 9, 9, 8, 12, 9, 9, 9, 9, 9, 9, 10, 9, 16], freezeRow: 1, landscape: true,
    }], `BCVDT_Loc_10_Phan_Doan_${state.activeYear}.xlsx`);
    showToast('Đã xuất bảng lọc 10 phân đoạn (.xlsx)!');
  });

  document.getElementById('btn-cancel-preview').addEventListener('click', () => {
    state.stagedPreview = null;
    document.getElementById('proc-preview-panel').classList.add('hidden');
    const vdB = document.getElementById('preview-vdiff-box');
    if (vdB) { vdB.classList.add('hidden'); vdB.innerHTML = ''; }
    const dcB = document.getElementById('preview-dc-box');
    if (dcB) { dcB.classList.add('hidden'); dcB.innerHTML = ''; }
    const ab = document.getElementById('preview-adv-box');
    if (ab) { ab.classList.add('hidden'); ab.innerHTML = ''; }
  });
  document.getElementById('btn-publish-staged').addEventListener('click', async () => {
    if (!state.stagedPreview?.stageId) return;
    if (state.stagedPreview?.preview?.zeroKhvBlocked) {
      showToast('Đã chặn Ghi nhận vì tổng KHV = 0.', 'error');
      return;
    }
    const keepKdEl = document.getElementById('khv-keep-existing-kd');
    const khvResolutions = {
      investorChoice: {},
      missingCodeMap: {},
      keepExistingKhvKd: Boolean(keepKdEl && keepKdEl.checked),
    };
    document.querySelectorAll('.khv-diff-choice').forEach((el) => { khvResolutions.investorChoice[el.dataset.code] = el.value; });
    document.querySelectorAll('.khv-miss-code').forEach((el) => { if (el.value.trim()) khvResolutions.missingCodeMap[el.dataset.row] = el.value.trim(); });
    const advanceResolutions = { manualHmMap: {}, crossYearChoices: {}, dcDecisions: {} };
    document.querySelectorAll('.prev-adv-hm').forEach((el) => { if (el.value.trim()) advanceResolutions.manualHmMap[el.dataset.id] = el.value.trim(); });
    document.querySelectorAll('.prev-adv-year').forEach((el) => { if (el.value) advanceResolutions.crossYearChoices[el.dataset.id] = el.value; });
    document.querySelectorAll('.prev-adv-dc').forEach((el) => { if (el.value) advanceResolutions.dcDecisions[el.dataset.id] = el.value; });
    const voucherDiffDecisions = {
      approvePastKeys: Array.from(document.querySelectorAll('.vdiff-past-chk:checked')).map((el) => el.dataset.vkey).filter(Boolean),
      removeMissingKeys: Array.from(document.querySelectorAll('.vdiff-miss-chk:checked')).map((el) => el.dataset.vkey).filter(Boolean),
    };
    const dcApplyEl = document.getElementById('prev-dc-apply');
    const applyDc = dcApplyEl ? Boolean(dcApplyEl.checked) : true;
    const btn = document.getElementById('btn-publish-staged');
    btn.disabled = true; btn.textContent = 'Đang ghi nhận & sao lưu…';
    try {
      const r = await apiFetch('/api/publish', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stageId: state.stagedPreview.stageId,
          reportDate: document.getElementById('pub-report-date').value.trim() || state.reportDate,
          note: document.getElementById('pub-note').value.trim(),
          khvResolutions,
          advanceResolutions,
          voucherDiffDecisions,
          applyDc,
        }),
      });
      state.stagedPreview = null;
      document.getElementById('proc-preview-panel').classList.add('hidden');
      const vdB = document.getElementById('preview-vdiff-box');
      if (vdB) { vdB.classList.add('hidden'); vdB.innerHTML = ''; }
      const dcB = document.getElementById('preview-dc-box');
      if (dcB) { dcB.classList.add('hidden'); dcB.innerHTML = ''; }
      const ab = document.getElementById('preview-adv-box');
      if (ab) { ab.classList.add('hidden'); ab.innerHTML = ''; }
      await loadDatasetForYear(state.activeYear);
      appendLog(`✅ PUBLISH thành công: ${r.summary}`);
      const pWarns = Array.isArray(r.warnings) ? r.warnings : [];
      if (pWarns.length) {
        pWarns.slice(0, 10).forEach((w) => appendLog(`⚠️ [${w.code}] ${w.name}: ${w.note} (giữ/cũ ${Number(w.prevTt26 || 0).toLocaleString('vi-VN')} Trđ vs chứng từ ${Number(w.voucherTt26 || 0).toLocaleString('vi-VN')} Trđ)`));
      }
      const pWarnNote = pWarns.length ? ` ⚠ ${pWarns.length} DA cần rà soát thủ công (xem nhật ký).` : '';
      showToast(`Đã ghi nhận dữ liệu vào niên độ ${state.activeYear} (đã tạo bản sao lưu tự động)!${pWarnNote}`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false; btn.textContent = '✓ Ghi nhận vào hệ thống (Publish)';
    }
  });

  document.getElementById('btn-khv-preview').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-khv-file', '/api/process/khv', 'proc-khv-status', false, { singleField: 'file' });
    if (r) {
      if (r.preview?.zeroKhvBlocked) {
        document.getElementById('proc-khv-status').innerHTML = `🛑 <strong>ĐÃ CHẶN GHI NHẬN:</strong> Tổng KHV đọc được = 0 (tìm thấy ${r.summary.projectCount} dòng). Xem hộp chẩn đoán màu đỏ bên trên.`;
      } else {
        document.getElementById('proc-khv-status').innerHTML = `✅ Đọc được <strong>${r.summary.projectCount}</strong> dự án duy nhất · Tổng KHV: <strong>${Number(r.summary.totalKhvAll || 0).toLocaleString('vi-VN')} Trđ</strong> · Lệch CĐT: <strong>${r.summary.investorDiffCount}</strong> · Thiếu mã: <strong>${r.summary.missingCodeCount}</strong>.`;
      }
      showUploadPreview(r);
      appendLog(`KHV ${state.activeYear}: ${r.preview?.zeroKhvBlocked ? 'CHẶN (tổng KHV = 0)' : `${r.summary.projectCount} DA (${Number(r.summary.totalKhvAll || 0).toLocaleString('vi-VN')} Trđ)`}.`);
    }
  });
  document.getElementById('btn-khvkd-preview')?.addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-khvkd-file', '/api/process/khvkd', 'proc-khv-status', false, { singleField: 'file' });
    if (r) {
      if (r.preview?.zeroKhvBlocked) {
        document.getElementById('proc-khv-status').innerHTML = `🛑 <strong>ĐÃ CHẶN GHI NHẬN KHV KÉO DÀI:</strong> Tổng KHV kéo dài đọc được = 0 (tìm thấy ${r.summary.projectCount} dòng).`;
      } else {
        document.getElementById('proc-khv-status').innerHTML = `✅ [KHV KÉO DÀI] Đọc được <strong>${r.summary.projectCount}</strong> dự án · Tổng KHV kéo dài: <strong>${Number(r.summary.totalKhvAll || 0).toLocaleString('vi-VN')} Trđ</strong> · Thiếu mã: <strong>${r.summary.missingCodeCount}</strong>.`;
      }
      showUploadPreview(r);
      appendLog(`KHVKD ${state.activeYear}: ${r.preview?.zeroKhvBlocked ? 'CHẶN (tổng = 0)' : `${r.summary.projectCount} DA (${Number(r.summary.totalKhvAll || 0).toLocaleString('vi-VN')} Trđ)`}.`);
    }
  });
  document.getElementById('btn-dtkb-run').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-dtkb-file', '/api/process/dtkb', 'proc-dtkb-status', true);
    if (r) { const s = Object.entries(r.sheetStats || {}).map(([k, v]) => `${k}: ${v}`).join(' · '); document.getElementById('proc-dtkb-status').innerHTML = `✅ Đã tách động &amp; tải Excel: <strong>${s}</strong> (${r.totalRows} dòng).`; appendLog(`ĐTKB (tải Excel): ${s}`); showToast('Đã xử lý & tải file Chứng từ ĐTKB!'); }
  });
  document.getElementById('btn-dtkb-apply').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-dtkb-file', '/api/process/dtkb', 'proc-dtkb-status', false);
    if (r) { document.getElementById('proc-dtkb-status').innerHTML = `✅ Đã tạo bản xem trước (${r.totalRows} dòng). Bấm <strong>Ghi nhận (Publish)</strong> bên trên để áp dụng.`; showUploadPreview(r); }
  });
  document.getElementById('btn-gdn-run').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-gdn-file', '/api/process/gdn', 'proc-gdn-status', true);
    if (r) { document.getElementById('proc-gdn-status').innerHTML = `✅ Xong ${r.totalRows} dòng — Nguồn 53 &amp; 54: <strong>${r.rows5354Count}</strong> dòng.`; appendLog(`GDN: ${r.totalRows} dòng.`); showToast('Đã tải file Giấy đề nghị!'); }
  });
  document.getElementById('btn-gdn-apply').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-gdn-file', '/api/process/gdn', 'proc-gdn-status', false);
    if (r) { document.getElementById('proc-gdn-status').innerHTML = `✅ Đã tạo bản xem trước nguồn 53–54 (${r.rows5354Count} dòng).`; showUploadPreview(r); }
  });
  document.getElementById('btn-tracuu-run').addEventListener('click', async () => {
    const tcFiles = Array.from(document.getElementById('proc-tracuu-files').files || []);
    const dtkbFile = document.getElementById('proc-tracuu-dtkb').files?.[0] || null;
    if (!tcFiles.length) { showToast('Chọn ít nhất 1 file Tra cứu chứng từ (8.11).', 'warn'); return; }
    const fd = new FormData();
    tcFiles.forEach((f) => fd.append('tracuu', f));
    if (dtkbFile) fd.append('dtkb', dtkbFile);
    document.getElementById('proc-tracuu-status').textContent = 'Đang đối chiếu và bổ sung cột I…';
    try {
      const r = await apiFetch('/api/process/tracuu', { method: 'POST', body: fd });
      if (r.xlsxBase64) downloadBase64Xlsx(r.xlsxBase64, r.filename);
      document.getElementById('proc-tracuu-status').innerHTML = `✅ Đã bù <strong>${r.filledI}/${r.emptyIFound}</strong> ô trống cột I.`;
      appendLog(`Tra cứu 8.11: bù ${r.filledI}/${r.emptyIFound} ô trống cột I.`);
      showToast('Đã bổ sung cột I!');
    } catch (err) { document.getElementById('proc-tracuu-status').textContent = `❌ ${err.message}`; showToast(err.message, 'error'); }
  });
  document.getElementById('btn-tabmis-run')?.addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-tabmis-file', '/api/process/tabmis?exportOnly=true', 'proc-cmp-status', true);
    if (r) {
      const warnTxt = r.balanceMismatchCount ? ` · <span class="text-rose">Lệch đối soát DT: ${r.balanceMismatchCount} dòng</span>` : ' · Đối soát DT khớp 100%';
      document.getElementById('proc-cmp-status').innerHTML = `✅ Đã tách 12 phân đoạn &amp; tải Excel: <strong>${r.nonZeroRows}/${r.totalRows}</strong> dòng có số (${r.projectCount} mã DA)${warnTxt}.`;
      appendLog(`Tabmis (tải Excel): ${r.nonZeroRows}/${r.totalRows} dòng, ${r.projectCount} mã DA.`);
      showToast('Đã chuẩn hóa 12 phân đoạn & tải file Excel Tabmis!');
    }
  });
  document.getElementById('btn-tabmis-apply').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-tabmis-file', '/api/process/tabmis', 'proc-cmp-status', false);
    if (r) { document.getElementById('proc-cmp-status').innerHTML = `✅ Đã xử lý ${r.nonZeroRows}/${r.totalRows} dòng Tabmis (${r.projectCount} mã dự án). Bấm <strong>Ghi nhận (Publish)</strong> để đối chiếu 6 TK.`; if (!r.offlineApplied) showUploadPreview(r); else showToast(`Đã nạp ${r.projectCount} mã DA Tabmis (offline)!`); }
  });
  document.getElementById('btn-thbc-apply').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-thbc-file', '/api/process/thbc', 'proc-cmp-status', false, { singleField: 'file' });
    if (r) { document.getElementById('proc-cmp-status').innerHTML = `✅ Đã phân tích THBC (${r.projectCount} mã dự án).`; showUploadPreview(r); }
  });
  document.getElementById('btn-adv-apply').addEventListener('click', async () => {
    const r = await runMultiFileUpload('proc-adv-file', '/api/process/advances', 'proc-log', false, {
      singleField: 'file', refDate: document.getElementById('proc-adv-refdate').value || `${state.activeYear}-12-07`,
    });
    if (r) { appendLog(`Dư tạm ứng 3-6-9: xem trước ${r.count} nhóm.`); showUploadPreview(r); }
  });

  document.getElementById('btn-tools-sync-reports')?.addEventListener('click', (e) => runSyncReports(e.currentTarget));

  // KHV Ledger (Sổ QĐ) Controls — support both khv (trong năm) & khvkd (kéo dài)
  document.getElementById('btn-khv-mode-cur')?.addEventListener('click', () => {
    state.khvLedgerMode = 'khv';
    document.getElementById('khv-review-panel')?.classList.add('hidden');
    renderKhvLedger();
  });
  document.getElementById('btn-khv-mode-kd')?.addEventListener('click', () => {
    state.khvLedgerMode = 'khvkd';
    document.getElementById('khv-review-panel')?.classList.add('hidden');
    renderKhvLedger();
  });
  ['khv-flt-src', 'khv-flt-inv', 'khv-flt-nocode', 'khv-flt-hidezero'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderKhvLedger);
  });
  const renderKhvLedgerDeb = debounce(renderKhvLedger, 180);
  document.getElementById('khv-flt-search')?.addEventListener('input', renderKhvLedgerDeb);
  document.getElementById('btn-khv-add-qd')?.addEventListener('click', () => openKhvModal('qd'));
  document.getElementById('btn-khv-add-src')?.addEventListener('click', () => openKhvModal('add-src'));
  document.getElementById('btn-khv-add-proj')?.addEventListener('click', () => openKhvModal('add-proj'));
  document.getElementById('btn-khv-export-xlsx')?.addEventListener('click', exportKhvLedgerWorkbook);
  document.getElementById('btn-khv-preview-diff')?.addEventListener('click', renderKhvReviewPreview);
  document.getElementById('btn-khv-review-close')?.addEventListener('click', () => document.getElementById('khv-review-panel')?.classList.add('hidden'));
  document.getElementById('btn-khv-save-only')?.addEventListener('click', () => saveKhvLedger({ saveOnly: true }));
  document.getElementById('btn-khv-save-sync')?.addEventListener('click', () => saveKhvLedger({ saveOnly: false }));
  document.getElementById('btn-khv-merge-toggle')?.addEventListener('click', () => {
    const p = document.getElementById('khv-merge-panel');
    if (!p) return;
    p.classList.toggle('hidden');
    if (!p.classList.contains('hidden')) renderKhvMergeSuggestions();
  });
  document.getElementById('btn-khv-close-merge')?.addEventListener('click', () => {
    document.getElementById('khv-merge-panel')?.classList.add('hidden');
  });
  document.getElementById('khv-merge-chk-all')?.addEventListener('change', (e) => {
    document.querySelectorAll('.khv-merge-chk').forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById('btn-khv-apply-merges')?.addEventListener('click', applyKhvMerges);
  document.getElementById('btn-close-khv-modal')?.addEventListener('click', () => document.getElementById('khv-entry-modal')?.classList.add('hidden'));
  document.getElementById('btn-khv-modal-cancel')?.addEventListener('click', () => document.getElementById('khv-entry-modal')?.classList.add('hidden'));
  document.getElementById('btn-khv-modal-submit')?.addEventListener('click', submitKhvModal);

  // Tab 6.4 Unified DC & C205a resolver (Xem trước / Lưu nháp / Đồng bộ & Xóa hẳn)
  const renderDcC205aDeb = debounce(renderDcC205aPanel, 150);
  document.getElementById('btn-cy-preview')?.addEventListener('click', renderCrossYearReviewPreview);
  document.getElementById('btn-cy-review-close')?.addEventListener('click', () => document.getElementById('cy-review-panel')?.classList.add('hidden'));
  document.getElementById('btn-cy-save-only')?.addEventListener('click', () => submitCrossYearDecisions({ saveOnly: true }));
  document.getElementById('btn-save-cross-year')?.addEventListener('click', () => submitCrossYearDecisions({ saveOnly: false }));
  document.getElementById('rec-cross-kind-filter')?.addEventListener('change', renderDcC205aPanel);
  document.getElementById('rec-cross-year-filter')?.addEventListener('change', renderDcC205aPanel);
  document.getElementById('rec-cross-search')?.addEventListener('input', renderDcC205aDeb);
  document.getElementById('rec-cross-chk-all')?.addEventListener('change', (e) => {
    document.querySelectorAll('.cy-row-chk').forEach((c) => { if (!c.disabled) c.checked = e.target.checked; });
  });
  document.getElementById('btn-cy-bulk-26')?.addEventListener('click', () => applyCyBulkAction('tt26'));
  document.getElementById('btn-cy-bulk-25')?.addEventListener('click', () => applyCyBulkAction('tt25'));
  document.getElementById('btn-cy-bulk-skip')?.addEventListener('click', () => applyCyBulkAction('skip'));
  document.getElementById('btn-cy-bulk-delete')?.addEventListener('click', () => applyCyBulkAction('delete'));

  // Admin Console
  document.getElementById('btn-admin-modal').addEventListener('click', async () => {
    try {
      const ac = await apiFetch('/api/admin/access');
      state.accessControl = ac;
      state.rbacDraft = (ac.users || []).map((u) => ({
        ...u,
        units: [...(u.units || [])],
        allowedUploads: [...(u.allowedUploads || [])],
        extraTabs: [...(u.extraTabs || [])],
      }));
      renderNewUserExtraTabs(document.getElementById('rbac-new-role').value);
      renderRbacTable();
      switchAdminTab('users');
      document.getElementById('admin-modal').classList.remove('hidden');
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('btn-close-admin').addEventListener('click', () => document.getElementById('admin-modal').classList.add('hidden'));
  document.querySelectorAll('.admin-tab-btn').forEach((b) => b.addEventListener('click', () => switchAdminTab(b.dataset.adminTab)));
  document.getElementById('btn-src-preset-default')?.addEventListener('click', () => {
    const defSet = new Set(DEFAULT_REPORT_SOURCES);
    document.querySelectorAll('.admin-src-chk').forEach((el) => { el.checked = defSet.has(el.value); });
    const sumEl = document.getElementById('admin-src-summary');
    if (sumEl) sumEl.textContent = `Đã chọn mẫu mặc định ĐTC (${defSet.size} mã nguồn — bấm Lưu để áp dụng)`;
  });
  document.getElementById('btn-src-preset-khv')?.addEventListener('click', () => {
    const khvSet = new Set((state.khvLedger?.rows || []).map((r) => String(r.srcCode || '').trim().replace(/^0+/, '')).filter((c) => c && c !== '0'));
    if (!khvSet.size) { showToast('Sổ QĐ KHV hiện chưa có mã nguồn nào.', 'warn'); return; }
    document.querySelectorAll('.admin-src-chk').forEach((el) => { el.checked = khvSet.has(el.value); });
    const sumEl = document.getElementById('admin-src-summary');
    if (sumEl) sumEl.textContent = `Đã chọn ${khvSet.size} mã nguồn theo KHV (bấm Lưu để áp dụng)`;
  });
  document.getElementById('btn-save-report-sources')?.addEventListener('click', async () => {
    const picked = [...document.querySelectorAll('.admin-src-chk:checked')].map((el) => el.value);
    if (!picked.length) { showToast('Vui lòng chọn ít nhất 1 mã nguồn báo cáo.', 'warn'); return; }
    const btn = document.getElementById('btn-save-report-sources');
    btn.disabled = true; btn.textContent = 'Đang lưu & đồng bộ…';
    try {
      const r = await apiFetch('/api/admin/report-sources', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowedReportSources: picked, fiscalYear: state.activeYear }),
      });
      state.reportSources = r.allowedReportSources || picked;
      await loadDatasetForYear(state.activeYear);
      await renderAdminReportSources();
      const si = r.syncInfo;
      const warnTxt = si?.warnings?.length ? ` · ⚠ ${si.warnings.length} DA cần rà soát` : '';
      showToast(`Đã lưu ${state.reportSources.length} mã nguồn hiển thị${si ? ` & đồng bộ ${si.syncedCount} DA` : ''}${warnTxt}!`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false; btn.textContent = '✓ Lưu & Đồng bộ lại báo cáo';
    }
  });
  // Admin Tab 6: Bot Telegram & Zalo Wizard listeners
  document.getElementById('btn-bot-kill-switch')?.addEventListener('click', async () => {
    const nextEnabled = !state.botConfig?.enabled;
    try {
      await saveAdminBotConfig({ enabled: nextEnabled }, true);
      showToast(nextEnabled ? 'Đã BẬT lại toàn bộ Trợ lý Bot Chat!' : '⛔ Đã TẠM DỪNG khẩn cấp toàn bộ Bot!');
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('btn-bot-save-all')?.addEventListener('click', async () => {
    try { await saveAdminBotConfig(); } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('btn-bot-test-gemini')?.addEventListener('click', () => testGeminiBotConnection());
  document.getElementById('btn-bot-connect-tg')?.addEventListener('click', () => connectBotPlatform('telegram'));
  document.getElementById('btn-bot-connect-zalo')?.addEventListener('click', () => connectBotPlatform('zalo'));
  document.getElementById('btn-bot-refresh')?.addEventListener('click', () => loadAdminBotConfig());
  document.getElementById('btn-bot-run-test')?.addEventListener('click', () => runAdminBotTestQuery());
  document.getElementById('bot-test-question')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runAdminBotTestQuery(); }
  });
  document.querySelectorAll('.bot-sample-q').forEach((b) => {
    b.addEventListener('click', () => {
      const inp = document.getElementById('bot-test-question');
      if (inp) { inp.value = b.dataset.q || ''; inp.focus(); }
    });
  });
  document.getElementById('bot-pending-tbody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.bot-pend-approve, .bot-pend-dismiss');
    if (!btn) return;
    const platform = btn.dataset.plat;
    const chatId = btn.dataset.cid;
    const action = btn.classList.contains('bot-pend-approve') ? 'approve' : 'dismiss';
    const row = btn.closest('tr');
    const boundEmail = row?.querySelector('.bot-pend-email')?.value || document.getElementById('bot-default-email')?.value || '';
    const defaultYear = Number(document.getElementById('bot-default-year')?.value) || state.activeYear || 2026;
    btn.disabled = true;
    try {
      const updated = await apiFetch('/api/admin/bot-pending/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, chatId, boundEmail, defaultYear, action }),
      });
      renderAdminBotPanel(updated);
      showToast(action === 'approve' ? `Đã cấp quyền cho nhóm (${boundEmail})!` : 'Đã bỏ qua yêu cầu.');
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
  document.getElementById('bot-approved-tbody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.bot-app-toggle, .bot-app-del');
    if (!btn || !state.botConfig) return;
    const idx = Number(btn.dataset.idx);
    const list = (state.botConfig.approvedChats || []).map((c) => ({ ...c }));
    if (!Number.isInteger(idx) || !list[idx]) return;
    if (btn.classList.contains('bot-app-toggle')) {
      list[idx].active = list[idx].active === false;
    } else {
      list.splice(idx, 1);
    }
    try { await saveAdminBotConfig({ approvedChats: list }); } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('bot-approved-tbody')?.addEventListener('change', async (e) => {
    const el = e.target.closest('.bot-app-email, .bot-app-year');
    if (!el || !state.botConfig) return;
    const idx = Number(el.dataset.idx);
    const list = (state.botConfig.approvedChats || []).map((c) => ({ ...c }));
    if (!Number.isInteger(idx) || !list[idx]) return;
    if (el.classList.contains('bot-app-email')) list[idx].boundEmail = el.value;
    if (el.classList.contains('bot-app-year')) list[idx].defaultYear = Number(el.value) || 2026;
    try { await saveAdminBotConfig({ approvedChats: list }); } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('rbac-new-role').addEventListener('change', (e) => {
    const role = e.target.value;
    const inp = document.getElementById('rbac-new-units');
    if (role === 'admin') {
      inp.value = 'ALL';
      inp.disabled = true;
    } else {
      if (!inp.value || inp.value.trim().toUpperCase() === 'ALL') inp.value = 'nv1';
      inp.disabled = false;
    }
    document.getElementById('rbac-new-uploads-wrap')?.classList.toggle('hidden', role !== 'aggregator');
    renderNewUserExtraTabs(role);
  });
  document.getElementById('btn-rbac-add').addEventListener('click', () => {
    const email = document.getElementById('rbac-new-email').value.trim().toLowerCase();
    const name = document.getElementById('rbac-new-name').value.trim();
    const role = document.getElementById('rbac-new-role').value;
    const unitsRaw = document.getElementById('rbac-new-units').value;
    if (!email.includes('@')) { showToast('Vui lòng nhập email hợp lệ.', 'warn'); return; }
    if (state.rbacDraft.some((u) => u.email === email)) { showToast('Email đã tồn tại trong bảng.', 'warn'); return; }
    const units = role === 'admin'
      ? ['ALL']
      : unitsRaw.split(/[,;\s]+/).map((x) => {
          const s = x.trim();
          return s.toUpperCase() === 'ALL' ? 'ALL' : s.toLowerCase();
        }).filter(Boolean);
    let allowedUploads = [];
    if (role === 'admin') allowedUploads = UPLOAD_TYPE_META.map((m) => m.key);
    else if (role === 'aggregator') {
      allowedUploads = Array.from(document.querySelectorAll('.rbac-new-upload-chk:checked')).map((c) => c.value);
    }
    const extraTabs = role === 'admin'
      ? []
      : Array.from(document.querySelectorAll('.rbac-new-extra-tab-chk:checked')).map((c) => c.value);
    state.rbacDraft.push({ email, name: name || email.split('@')[0], role, units: units.length ? units : ['nv1'], allowedUploads, extraTabs, active: true });
    document.getElementById('rbac-new-email').value = ''; document.getElementById('rbac-new-name').value = '';
    renderNewUserExtraTabs(role);
    renderRbacTable();
  });
  document.getElementById('btn-save-access').addEventListener('click', async () => {
    try {
      const r = await apiFetch('/api/admin/access', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ users: state.rbacDraft }) });
      state.accessControl = r.accessControl;
      state.rbacDraft = r.accessControl.users.map((u) => ({
        ...u,
        units: [...(u.units || [])],
        allowedUploads: [...(u.allowedUploads || [])],
        extraTabs: [...(u.extraTabs || [])],
      }));
      renderRbacTable();
      showToast(`Đã lưu ${r.accessControl.users.length} tài khoản RBAC.`);
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('btn-create-year').addEventListener('click', async () => {
    const yr = Number(document.getElementById('admin-new-year').value);
    try {
      const res = await apiFetch('/api/years', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fiscalYear: yr }) });
      const yRes = await apiFetch('/api/years');
      state.availableYears = yRes.years;
      state.yearMeta = yRes.yearMeta || {};
      await loadDatasetForYear(yr);
      renderAdminYearsTable();
      showToast(`Đã khởi tạo niên độ ${yr} (chuyển tiếp ${res.carriedAdvanceGroups || 0} nhóm tạm ứng)!`);
      document.getElementById('admin-modal').classList.add('hidden');
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('btn-refresh-backups').addEventListener('click', loadAdminBackups);
  document.getElementById('btn-refresh-logs').addEventListener('click', loadAdminLogs);
  document.getElementById('btn-export-offline-enc').addEventListener('click', async () => {
    const p1 = document.getElementById('offline-export-pwd').value;
    const p2 = document.getElementById('offline-export-pwd2').value;
    const st = document.getElementById('offline-export-status');
    if (p1.length < 8) { showToast('Mật khẩu phải có tối thiểu 8 ký tự.', 'warn'); return; }
    if (p1 !== p2) { showToast('Mật khẩu xác nhận không khớp.', 'warn'); return; }
    st.classList.remove('hidden'); st.textContent = 'Đang tạo và mã hóa AES-256-GCM trên máy chủ…';
    try {
      const r = await apiFetch('/api/admin/export-offline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fiscalYear: state.activeYear, password: p1 }) });
      downloadTextFile(r.html, r.filename);
      document.getElementById('offline-export-pwd').value = '';
      document.getElementById('offline-export-pwd2').value = '';
      st.innerHTML = `✅ Đã tạo &amp; tải tệp <strong>${escapeHtml(r.filename)}</strong> (${r.sizeKB} KB, mã hóa AES-256-GCM).`;
      showToast('Đã tải bản dự phòng Offline mã hóa AES-256-GCM!');
    } catch (err) {
      st.textContent = `❌ ${err.message}`;
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => { if (!OFFLINE) await signOutUser(); });
  document.getElementById('btn-signout-gate')?.addEventListener('click', async () => { if (!OFFLINE) await signOutUser(); });
}

// ================= BOOTSTRAP (UNIFIED SERVER + OFFLINE ADAPTER) =================
async function bootstrap() {
  installCopyGuards();
  bindEvents();

  if (OFFLINE) {
    state.user = OFFLINE.user;
    document.getElementById('auth-gate').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');
    document.getElementById('btn-logout').classList.add('hidden');
    document.getElementById('hdr-mode-badge').textContent = OFFLINE.modeLabel;
    applyWatermark(OFFLINE.watermarkLabel);
    applyRoleUI();
    const saved = OFFLINE.loadWorkspace() || {};
    if (saved.activeUnit) state.activeUnit = saved.activeUnit;
    if (saved.outputUnit) state.outputUnit = saved.outputUnit;
    if (saved.manualAdj) state.manualAdj = saved.manualAdj;
    if (saved.manualNote) state.manualNote = saved.manualNote;
    if (saved.appliedCodes) state.appliedCodes = saved.appliedCodes;
    if (Array.isArray(saved.snapshots) && saved.snapshots.length) state.snapshots = saved.snapshots;
    const yRes = await apiFetch('/api/years');
    state.availableYears = yRes.years || [2026];
    state.yearMeta = yRes.yearMeta || {};
    await loadDatasetForYear(state.availableYears[0] || 2026);
    if (saved.compareNotes) Object.assign(state.compareNotes, saved.compareNotes);
    if (saved.periodNotes) Object.assign(state.periodNotes, saved.periodNotes);
    rerenderActive();
    return;
  }

  const fb = await initFirebaseClient();
  if (!fb) return;
  state.fbAuth = fb.auth;

  const fallbackBox = document.getElementById('embedded-fallback');
  document.getElementById('standalone-open-link').href = fb.standaloneUrl;
  if (window.self !== window.top) fallbackBox.classList.remove('hidden');

  const errBox = document.getElementById('auth-error-box');
  document.getElementById('btn-google-signin')?.addEventListener('click', async () => {
    errBox.classList.add('hidden');
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = err?.code || '';
      if (['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/unauthorized-domain'].includes(code)) {
        fallbackBox.classList.remove('hidden');
      }
      errBox.textContent = `Không thể đăng nhập (${code || err.message}). Hãy thử lại hoặc mở trực tiếp trên trình duyệt.`;
      errBox.classList.remove('hidden');
    }
  });

  watchAuth(async (fbUser) => {
    if (state.workspaceUnsub) { state.workspaceUnsub(); state.workspaceUnsub = null; }
    state.workspaceLoaded = false;
    if (!fbUser) {
      state.user = null;
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('auth-gate').classList.remove('hidden');
      document.getElementById('btn-signout-gate')?.classList.add('hidden');
      applyWatermark('BCVDT NỘI BỘ');
      return;
    }
    try {
      const me = await apiFetch('/api/me');
      state.user = me.user;
      state.accessControl = me.accessControl;
      errBox.classList.add('hidden');
      document.getElementById('auth-gate').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      document.getElementById('hdr-user-short').textContent = me.user.email;
      applyRoleUI();
      applyWatermark(`${me.user.email} (${me.user.role.toUpperCase()})`);

      state.workspaceUnsub = subscribeUserWorkspace(fbUser.uid, (ws) => {
        if (ws) {
          if (ws.activeUnit) state.activeUnit = ws.activeUnit;
          if (ws.outputUnit) state.outputUnit = ws.outputUnit;
          if (ws.manualAdj) state.manualAdj = ws.manualAdj;
          if (ws.manualNote) state.manualNote = ws.manualNote;
          if (ws.appliedCodes) state.appliedCodes = ws.appliedCodes;
          if (Array.isArray(ws.snapshots) && ws.snapshots.length) state.snapshots = ws.snapshots;
          if (state.projects.length) rerenderActive();
        }
        state.workspaceLoaded = true;
      });

      const yRes = await apiFetch('/api/years');
      state.availableYears = yRes.years || [2026];
      state.yearMeta = yRes.yearMeta || {};
      await loadDatasetForYear(state.availableYears[0] || 2026);
    } catch (err) {
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('auth-gate').classList.remove('hidden');
      document.getElementById('btn-signout-gate')?.classList.remove('hidden');
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap);
else bootstrap();
