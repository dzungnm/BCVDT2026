import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '../public');
const PBKDF2_ITERATIONS = 150000;

/**
 * Build a 100% self-contained, zero-CDN HTML backup encrypted with AES-256-GCM + PBKDF2-SHA256.
 * Zero plaintext business data or runtime application code appears anywhere in the output HTML.
 */
export function buildEncryptedOfflineHtml({ dataset, password, generatedBy = 'Admin', publicDir = DEFAULT_PUBLIC_DIR }) {
  const pwd = String(password || '');
  if (pwd.length < 8) {
    throw new Error('Mật khẩu mã hóa bản dự phòng Offline phải có ít nhất 8 ký tự.');
  }
  if (!dataset || typeof dataset !== 'object') {
    throw new Error('Thiếu dữ liệu niên độ để tạo bản dự phòng Offline.');
  }

  const templatePath = path.join(publicDir, 'index.html');
  const cssPath = path.join(publicDir, 'styles.css');
  const chartsPath = path.join(publicDir, 'charts.js');
  const xlsxClientPath = path.join(publicDir, 'xlsx-client.js');
  const appJsPath = path.join(publicDir, 'app.js');
  const logoPath = path.join(publicDir, 'logo.png');

  const cleanDataset = { ...dataset };
  delete cleanDataset.logo;
  const fiscalYear = Number(cleanDataset.meta?.fiscal_year || 2026);
  const generatedAt = new Date().toISOString();

  const logoDataUri = `data:image/png;base64,${fs.readFileSync(logoPath).toString('base64')}`;
  const cssRaw = fs
    .readFileSync(cssPath, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,])\s*/g, '$1')
    .trim();

  // Strip ESM import/export so charts.js + xlsx-client.js + app.js run cleanly in a single strict closure
  const chartsCode = fs.readFileSync(chartsPath, 'utf8').replace(/^\s*export\s+/gm, '');
  const xlsxClientCode = fs.existsSync(xlsxClientPath)
    ? fs.readFileSync(xlsxClientPath, 'utf8').replace(/^\s*export\s+/gm, '')
    : '';
  let appCode = fs.readFileSync(appJsPath, 'utf8');
  appCode = appCode.replace(/^import\s+\{[\s\S]*?\}\s+from\s+'\.\/firebase-client\.js';\s*/m, '');
  appCode = appCode.replace(/^import\s+\{\s*BCVDTCharts\s*\}\s+from\s+'\.\/charts\.js';\s*/m, '');
  appCode = appCode.replace(/^import\s+\{[\s\S]*?\}\s+from\s+'\.\/xlsx-client\.js';\s*/m, '');

  // Inject the offline adapter so the exact same app.js codebase runs with zero regex patching
  const offlineBootstrap = `
(function(){
  'use strict';
  const __SKEY = 'bcvdt_offline_aes_ws_v2_' + ${JSON.stringify(fiscalYear)};
  const __DB = { years: {} };
  const __SEED = window.__BCVDT_DECRYPTED_DATA__;
  delete window.__BCVDT_DECRYPTED_DATA__;
  const __FY = Number((__SEED && __SEED.meta && __SEED.meta.fiscal_year) || ${JSON.stringify(fiscalYear)});
  __DB.years[__FY] = __SEED;

  function __loadLocal() {
    try { return JSON.parse(localStorage.getItem(__SKEY) || '{}'); } catch (_e) { return {}; }
  }
  function __saveLocal(obj) {
    try { localStorage.setItem(__SKEY, JSON.stringify(obj)); } catch (_e) {}
  }

  async function __parseTabmisOffline(files) {
    const byProject = {}; let totalRows = 0, nonZeroRows = 0, totalKhv = 0, totalTt = 0;
    const mapSrc = (c) => {
      const s = String(c || '').trim().replace(/^0+/, '');
      if (s === '42' || s === '62') return 'xdcb';
      if (s === '43' || s === '63') return 'ht';
      if (s === '44' || s === '64') return 'dat';
      if (s === '45' || s === '65') return 'xoso';
      if (s === '49') return 'duphong';
      if (s === '53') return 'oda';
      if (s === '54') return 'vaylai';
      return 'other';
    };
    for (const f of files) {
      const txt = (await f.text()).replace(/^\\uFEFF/, '');
      for (const l of txt.split(/\\r?\\n/).filter((x) => x.trim()).slice(1)) {
        totalRows++;
        const cols = l.split('\\t');
        const parts = String(cols[0] || '').trim().split('.');
        if (parts.length < 11) continue;
        const maDA = parts[4], nguon = parts[10], bucket = mapSrc(nguon);
        const dt = Number(String(cols[1] || '0').replace(/,/g, '')) / 1e6;
        const tt = Number(String(cols[3] || '0').replace(/,/g, '')) / 1e6;
        if (Math.abs(dt) < 1e-9 && Math.abs(tt) < 1e-9) continue;
        nonZeroRows++;
        if (!byProject[maDA]) byProject[maDA] = { khv: 0, tt: 0, bySource: {} };
        byProject[maDA].khv += dt; byProject[maDA].tt += tt;
        if (!byProject[maDA].bySource[bucket]) byProject[maDA].bySource[bucket] = { khv: 0, tt: 0 };
        byProject[maDA].bySource[bucket].khv += dt; byProject[maDA].bySource[bucket].tt += tt;
        totalKhv += dt; totalTt += tt;
      }
    }
    return {
      totalRows, nonZeroRows, projectCount: Object.keys(byProject).length,
      totalKhvMillion: Number(totalKhv.toFixed(4)), totalTtMillion: Number(totalTt.toFixed(4)),
      byProject,
    };
  }

  window.__BCVDT_OFFLINE_ADAPTER__ = {
    modeLabel: '🔒 Dự phòng Offline (AES-256-GCM)',
    watermarkLabel: 'BCVDT OFFLINE MỨC 2 — ' + ${JSON.stringify(generatedBy)} + ' — ' + new Date(${JSON.stringify(generatedAt)}).toLocaleDateString('vi-VN'),
    user: { uid: 'offline', email: ${JSON.stringify(generatedBy)} || 'offline@local', name: 'Chế độ Offline', role: 'admin', units: ['ALL'], isAdmin: true, isLeader: false, isSpecialist: false },
    loadWorkspace: () => __loadLocal(),
    saveWorkspace: (ws) => { const cur = __loadLocal(); __saveLocal({ ...cur, ...ws }); },
    apiFetch: async (url, options = {}) => {
      if (url === '/api/me') return { user: window.__BCVDT_OFFLINE_ADAPTER__.user, accessControl: null };
      if (url === '/api/years') {
        const ys = Object.keys(__DB.years).map(Number).sort((a, b) => b - a);
        const ym = {};
        ys.forEach((y) => {
          const m = (__DB.years[y] && __DB.years[y].meta) || {};
          ym[y] = { fiscalYear: y, status: m.status || 'active', tracking_window: m.tracking_window || ('01/01/' + y + ' – 28/02/' + (y + 1)) };
        });
        return { years: ys, yearMeta: ym };
      }
      if (url.startsWith('/api/dataset/')) {
        const y = Number(url.split('/').pop());
        if (!__DB.years[y]) throw new Error('Không có dữ liệu niên độ ' + y + ' trong bản backup này.');
        return __DB.years[y];
      }
      if (url === '/api/process/tabmis') {
        const files = options.body && options.body.getAll ? options.body.getAll('files') : [];
        const r = await __parseTabmisOffline(files);
        __DB.years[__FY].tabmis = r.byProject;
        if (__DB.years[__FY].meta) __DB.years[__FY].meta.tabmis_status = 'loaded';
        return { preview: { type: 'tabmis', title: 'Tabmis (.tsv offline)', stats: r }, canPublish: true, offlineApplied: true, ...r };
      }
      if (url === '/api/compare/note' && options.method === 'PUT') {
        const body = JSON.parse(options.body || '{}');
        if (!__DB.years[body.fiscalYear].compareNotes) __DB.years[body.fiscalYear].compareNotes = {};
        __DB.years[body.fiscalYear].compareNotes[body.projectCode] = { text: body.text, updatedAt: new Date().toISOString(), updatedBy: 'Offline' };
        const cur = __loadLocal();
        __saveLocal({ ...cur, compareNotes: { ...(cur.compareNotes || {}), [body.projectCode]: __DB.years[body.fiscalYear].compareNotes[body.projectCode] } });
        return { ok: true, note: __DB.years[body.fiscalYear].compareNotes[body.projectCode] };
      }
      if (url === '/api/period-note' && options.method === 'PUT') {
        const body = JSON.parse(options.body || '{}');
        if (!__DB.years[body.fiscalYear].meta.period_notes) __DB.years[body.fiscalYear].meta.period_notes = {};
        const rec = { commentary: body.commentary, recommendations: body.recommendations, updatedAt: new Date().toISOString(), updatedBy: 'Offline' };
        __DB.years[body.fiscalYear].meta.period_notes[body.reportDate] = rec;
        const cur = __loadLocal();
        __saveLocal({ ...cur, periodNotes: { ...(cur.periodNotes || {}), [body.reportDate]: rec } });
        return { ok: true, periodNote: rec };
      }
      throw new Error('Thao tác này chỉ khả dụng trên bản Máy chủ trực tuyến (Mức 3).');
    },
  };

  ${xlsxClientCode}
  ${chartsCode}
  ${appCode}
})();`;

  // Verify combined JS syntax BEFORE encrypting!
  new vm.Script(offlineBootstrap, { filename: 'bcvdt-offline-bundle.js' });

  // Package & encrypt { code, data } using gzip + PBKDF2-SHA256 + AES-256-GCM
  const bundleJson = Buffer.from(JSON.stringify({ code: offlineBootstrap, data: cleanDataset }), 'utf8');
  const gzPayload = zlib.gzipSync(bundleJson, { level: 9 });
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(pwd, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(gzPayload), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const ctWithTag = Buffer.concat([encrypted, authTag]);

  const envelope = {
    v: 2,
    iter: PBKDF2_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ctWithTag.toString('base64'),
    fiscalYear,
    generatedAt,
  };

  const unlockScript = `(function(){
  'use strict';
  const ENV = ${JSON.stringify(envelope)};
  const b64ToBytes = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  async function unlock(password) {
    const enc = new TextEncoder();
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64ToBytes(ENV.salt), iterations: ENV.iter, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainGz = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(ENV.iv) }, aesKey, b64ToBytes(ENV.ct));
    const ds = new DecompressionStream('gzip');
    const w = ds.writable.getWriter();
    w.write(new Uint8Array(plainGz));
    w.close();
    const jsonBytes = await new Response(ds.readable).arrayBuffer();
    return JSON.parse(new TextDecoder('utf-8').decode(jsonBytes));
  }
  function bindGate() {
    const form = document.getElementById('offline-unlock-form');
    const inp = document.getElementById('offline-pwd-input');
    const err = document.getElementById('auth-error-box');
    const btn = document.getElementById('btn-offline-unlock');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.classList.add('hidden');
      const pwd = (inp.value || '').trim();
      if (!pwd) { err.textContent = 'Vui lòng nhập mật khẩu mở khóa.'; err.classList.remove('hidden'); return; }
      btn.disabled = true; btn.textContent = 'Đang giải mã AES-256-GCM…';
      try {
        const bundle = await unlock(pwd);
        inp.value = '';
        window.__BCVDT_DECRYPTED_DATA__ = bundle.data;
        (0, eval)(bundle.code);
      } catch (_ex) {
        err.textContent = 'Mật khẩu không đúng hoặc tệp đã bị thay đổi.';
        err.classList.remove('hidden');
        btn.disabled = false; btn.textContent = '🔓 Mở khóa dữ liệu';
      }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindGate);
  else bindGate();
})();`;
  new vm.Script(unlockScript, { filename: 'bcvdt-offline-loader.js' });

  const offlineAuthCard = `<section id="auth-gate" class="auth-gate">
    <div class="auth-card">
      <div class="auth-center">
        <div class="auth-logo-wrap">
          <img id="gate-logo" src="${logoDataUri}" alt="Logo BCVDT" />
        </div>
        <span class="auth-pill">🔒 Dự phòng Offline · AES-256-GCM</span>
        <h1 class="auth-title">BCVDT (${fiscalYear})</h1>
        <p class="auth-sub">Tệp dữ liệu đã được mã hóa. Nhập mật khẩu do Quản trị viên cấp để giải mã cục bộ trên trình duyệt.</p>
      </div>
      <div id="auth-error-box" class="auth-error hidden" role="alert"></div>
      <form id="offline-unlock-form" class="section-stack" style="gap:10px;">
        <input id="offline-pwd-input" type="password" class="inp" placeholder="Nhập mật khẩu mở khóa..." autocomplete="current-password" required />
        <button id="btn-offline-unlock" class="btn-google" type="submit">🔓 Mở khóa dữ liệu</button>
      </form>
      <div class="auth-notes">
        <div>✓ Mã hóa chuẩn AES-256-GCM + PBKDF2-SHA256 (${PBKDF2_ITERATIONS.toLocaleString('vi-VN')} vòng)</div>
        <div>✓ Ngày tạo: ${new Date(generatedAt).toLocaleString('vi-VN')}</div>
      </div>
    </div>
  </section>`;

  let html = fs.readFileSync(templatePath, 'utf8');
  html = html.replace('<link rel="stylesheet" href="/styles.css" />', `<style>${cssRaw}</style>`);
  html = html.replace(/<section id="auth-gate"[\s\S]*?<\/section>/, offlineAuthCard);
  html = html.replace(/src="\/logo\.png"/g, `src="${logoDataUri}"`);
  html = html.replace('<script type="module" src="/app.js"></script>', `<script>${unlockScript}</script>`);
  html = html.replace(
    '<title>BCVDT — Hệ thống Báo cáo &amp; Xử lý Dữ liệu Chi Đầu Tư Công</title>',
    `<title>BCVDT (Offline AES-256-GCM) — Niên độ ${fiscalYear}</title>`
  );

  return {
    html,
    filename: `BCVDT_Offline_${fiscalYear}_${generatedAt.slice(0, 10)}.html`,
    sizeBytes: Buffer.byteLength(html, 'utf8'),
    fiscalYear,
    generatedAt,
  };
}
