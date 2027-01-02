import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripVietnameseTones,
  loadLegalDocsIndex,
  searchLegalDocs,
} from '../lib/legal-docs-index.js';
import {
  DEFAULT_SECURITY_POLICY,
  normalizeSecurityPolicy,
  getAvailableToolDeclarations,
  executeBotTool,
} from '../lib/bot-tools.js';
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_FALLBACK_MODEL,
  maskSecret,
  normalizeBotConfig,
  mergeBotConfigUpdate,
  sanitizeBotConfigForAdmin,
  verifySecretHeader,
  parseTelegramUpdate,
  parseZaloUpdate,
  chunkChatMessage,
  createBotController,
} from '../lib/chat-bot.js';
import {
  createAppServer,
  resolveScopedDatasetForBotUser,
} from '../server.js';

test('Task 1: stripVietnameseTones normalizes accented Vietnamese and đ/Đ', () => {
  assert.equal(
    stripVietnameseTones('Tạm ứng Đầu tư công - ĐBHC'),
    'tam ung dau tu cong - dbhc'
  );
  assert.equal(stripVietnameseTones('  Định   mức   9251  '), 'dinh muc 9251');
  assert.equal(stripVietnameseTones(null), '');
});

test('Task 1: searchLegalDocs indexes all 3 public/docs HTML files and returns relevant bounded excerpts', () => {
  const sections = loadLegalDocsIndex();
  assert.ok(Array.isArray(sections) && sections.length > 0, 'expected indexed legal sections');
  const keys = new Set(sections.map((s) => s.docKey));
  assert.deepEqual(Array.from(keys).sort(), ['cv3545', 'nd254', 'nd347']);

  for (const s of sections) {
    assert.ok(!/<script|<style|<section|<div/i.test(s.text), `residual HTML tag in ${s.docKey}/${s.sectionId}`);
    assert.ok(s.text.length > 0);
  }

  const res1 = searchLegalDocs('tạm ứng vốn đầu tư');
  assert.ok(res1.matches.length >= 1 && res1.matches.length <= 4);
  assert.ok(res1.matches.some((m) => m.docKey === 'nd254'), 'expected NĐ 254 match for tạm ứng vốn đầu tư');
  for (const m of res1.matches) {
    assert.ok(m.excerpt.length <= 1800, `excerpt exceeded 1800 chars (${m.excerpt.length})`);
    assert.ok(m.docTitle.length > 0);
    assert.ok(m.score > 0);
  }

  const res2 = searchLegalDocs('hạch toán', { doc: 'cv3545', limit: 2 });
  assert.ok(res2.matches.length >= 1 && res2.matches.length <= 2);
  assert.ok(res2.matches.every((m) => m.docKey === 'cv3545'));

  const res3 = searchLegalDocs('khong_ton_tai_xyz_999');
  assert.deepEqual(res3.matches, []);
  assert.equal(res3.totalMatches, 0);
});

function makeMockDataset() {
  return {
    meta: {
      fiscal_year: 2026,
      report_date: '2026-12-15',
      advance_ref_date: '2026-12-07',
      period_notes: {
        '2026-12-15': { commentary: 'Tiến độ giải ngân đạt khá.', recommendations: 'Đôn đốc CĐT chậm.' },
      },
      units: [
        { id: 'ALL', label: 'Thái Nguyên' },
        { id: 'nv1', label: 'NV 1' },
        { id: 'gd1', label: 'PGD 1' },
      ],
    },
    projects: [
      {
        code: '8181001',
        name: 'Đường vành đai V tỉnh Thái Nguyên',
        investor: 'Ban QLDA Giao thông',
        unit: 'nv1',
        khv26: 1000,
        tt26: 650,
        khv25: 200,
        tt25: 150,
      },
      {
        code: '8181002',
        name: 'Trường tiểu học Tân Lập',
        investor: 'UBND TP Thái Nguyên',
        unit: 'gd1',
        khv26: 500,
        tt26: 100,
        khv25: 0,
        tt25: 0,
      },
      {
        code: '8181003',
        name: 'Dự án ngoài KHV',
        investor: 'Ban QLDA Giao thông',
        unit: 'nv1',
        khv26: 0,
        tt26: 25,
        khv25: 0,
        tt25: 0,
        outsideKhv: true,
      },
    ],
    advance_baseline: { refDate: '2026-12-07' },
    advance_groups: [
      {
        id: 'g1',
        unit: 'nv1',
        maDA: '8181001',
        tenDA: 'Đường vành đai V tỉnh Thái Nguyên',
        hmTm: 'HM01',
        maNDKT: '9251',
        investor: 'Ban QLDA Giao thông',
        sources: { '42': 1500000000 },
        lots: [{ date: '2026-01-10', amt: 1500000000, namKHV: '2026' }],
      },
      {
        id: 'g2',
        unit: 'nv1',
        maDA: '8181002',
        tenDA: 'Trường tiểu học Tân Lập',
        hmTm: 'HM02',
        maNDKT: '9252',
        investor: 'UBND TP Thái Nguyên',
        sources: { '42': 0 },
        lots: [{ date: '2026-09-15', amt: 0, namKHV: '2026' }],
      },
      {
        id: 'g3',
        unit: 'gd1',
        maDA: '8181002',
        tenDA: 'Trường tiểu học Tân Lập',
        hmTm: 'HM03',
        maNDKT: '9252',
        investor: 'UBND TP Thái Nguyên',
        sources: { '44': 400000000 },
        lots: [{ date: '2026-10-20', amt: 400000000, namKHV: '2026' }],
      },
    ],
    thbc: {
      '8181001': { khv: 1200, tt: 790 },
      '8181002': { khv: 500, tt: 100 },
    },
    tabmis: {
      '8181001': { a1813: -100, a1713: 200, a8211: 700, totalTt: 800, ckc: 50 },
    },
  };
}

test('Task 2: getAvailableToolDeclarations enforces securityPolicy toggles and leader reconcile RBAC', () => {
  const admin = { email: 'admin@gmail.com', role: 'admin', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };
  const leaderNoRec = { email: 'ld@gmail.com', role: 'leader', isAdmin: false, isLeader: true, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] };
  const leaderWithRec = { email: 'ld2@gmail.com', role: 'leader', isAdmin: false, isLeader: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };

  const defPol = normalizeSecurityPolicy();
  assert.deepEqual(defPol, DEFAULT_SECURITY_POLICY);
  const adminDefNames = getAvailableToolDeclarations(admin, defPol).map((t) => t.name);
  assert.ok(!adminDefNames.includes('get_reconcile_summary'), 'default policy must omit reconcile');
  assert.equal(adminDefNames.length, 6);

  const allowRecPol = normalizeSecurityPolicy({ allowReconcile: true });
  assert.ok(!getAvailableToolDeclarations(leaderNoRec, allowRecPol).some((t) => t.name === 'get_reconcile_summary'));
  assert.ok(getAvailableToolDeclarations(leaderWithRec, allowRecPol).some((t) => t.name === 'get_reconcile_summary'));
  assert.ok(getAvailableToolDeclarations(admin, allowRecPol).some((t) => t.name === 'get_reconcile_summary'));

  const legalOnlyPol = normalizeSecurityPolicy({ allowDisbursement: false, allowAdvances: false, allowReconcile: false, allowLegalDocs: true });
  assert.deepEqual(
    getAvailableToolDeclarations(admin, legalOnlyPol).map((t) => t.name),
    ['search_legal_docs']
  );
});

test('Task 2: get_overview_kpi, search_projects, get_investor_summary, get_unit_comparison compute exact figures without #DIV/0! and keep CĐT separate from 11 disbursement units', async () => {
  const ds = makeMockDataset();
  const ctx = {
    boundUser: { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] },
    securityPolicy: normalizeSecurityPolicy(),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  };

  const kpi = await executeBotTool('get_overview_kpi', { year: 2026 }, ctx);
  assert.equal(kpi.totalKhvMillion, 1700);
  assert.equal(kpi.totalDisbursedMillion, 925);
  assert.equal(kpi.remainingMillion, 775);
  assert.equal(kpi.disbursementRatePct, 54.41);
  assert.match(kpi.latestPeriodNote.commentary, /Tiến độ giải ngân/);

  const zeroRes = await executeBotTool('search_projects', { filter: 'zero_khv' }, ctx);
  assert.equal(zeroRes.projects.length, 1);
  assert.equal(zeroRes.projects[0].code, '8181003');
  assert.equal(zeroRes.projects[0].pct, null);

  const searchRes = await executeBotTool('search_projects', { query: 'vanh dai', limit: 99 }, ctx);
  assert.equal(searchRes.projects.length, 1);
  assert.equal(searchRes.projects[0].code, '8181001');
  assert.equal(searchRes.appliedLimit, 20);

  const invRes = await executeBotTool('get_investor_summary', { investor: 'giao thong' }, ctx);
  assert.equal(invRes.investors.length, 1);
  assert.equal(invRes.investors[0].investor, 'Ban QLDA Giao thông');
  assert.equal(invRes.investors[0].projectCount, 2);
  assert.equal(invRes.investors[0].totalKhvMillion, 1200);

  const unitRes = await executeBotTool('get_unit_comparison', { year: 2026 }, ctx);
  assert.deepEqual(unitRes.units.map((u) => u.unitId), ['ALL', 'nv1', 'gd1']);
  assert.equal(unitRes.units[1].totalKhvMillion, 1200);
  assert.equal(unitRes.units[2].totalKhvMillion, 500);
});

test('Task 2: get_advances_report uses deriveAdvanceSummaryFromGroups with baseline refDate default and converts exact VND to Triệu đồng', async () => {
  const ds = makeMockDataset();
  const ctx = {
    boundUser: { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] },
    securityPolicy: normalizeSecurityPolicy(),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  };

  const advDefault = await executeBotTool('get_advances_report', {}, ctx);
  assert.equal(advDefault.asOfDate, '2026-12-07');
  assert.equal(advDefault.totalOpenVnd, 1900000000);
  assert.equal(advDefault.totalOpenMillion, 1900);
  assert.equal(advDefault.openGroupCount, 2); // zero-balance g2 hidden
  assert.equal(advDefault.bucketsMillion.o9, 1500);
  assert.equal(advDefault.bucketsMillion.u3, 400);

  const advLater = await executeBotTool('get_advances_report', { asOfDate: '2027-06-01' }, ctx);
  assert.equal(advLater.asOfDate, '2027-06-01');
  assert.equal(advLater.bucketsMillion.u3, 0);
  assert.equal(advLater.bucketsMillion.m69, 400);
  assert.equal(advLater.bucketsMillion.o9, 1500);

  const adv9251 = await executeBotTool('get_advances_report', { ndkt9251Only: true }, ctx);
  assert.equal(adv9251.items.length, 1);
  assert.equal(adv9251.items[0].maNDKT, '9251');
});

test('Task 2: get_reconcile_summary hard-blocks Tabmis when blockTabmisAlways is true (even for Admin) and rejects unauthorized leader calls', async () => {
  const ds = makeMockDataset();
  const admin = { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };
  const leaderNoRec = { email: 'ld@gmail.com', isAdmin: false, isLeader: true, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] };

  const blockedByPol = await executeBotTool('get_reconcile_summary', {}, {
    boundUser: admin,
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: false }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  });
  assert.equal(blockedByPol.blocked, true);

  const blockedLeader = await executeBotTool('get_reconcile_summary', {}, {
    boundUser: leaderNoRec,
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: true }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  });
  assert.equal(blockedLeader.blocked, true);

  const adminSafeRec = await executeBotTool('get_reconcile_summary', {}, {
    boundUser: admin,
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: true, blockTabmisAlways: true }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  });
  assert.equal(adminSafeRec.blocked, false);
  assert.equal(adminSafeRec.tabmisBlocked, true);
  assert.equal('tabmis' in adminSafeRec, false);
  assert.equal(adminSafeRec.discrepancies.length, 1);
  assert.equal(adminSafeRec.discrepancies[0].code, '8181001');
  assert.equal(adminSafeRec.discrepancies[0].diffDtkbMinusThbcMillion, 10);
});


test('Task 3: maskSecret, sanitizeBotConfigForAdmin, and mergeBotConfigUpdate preserve existing secrets when blank or masked', () => {
  assert.deepEqual(maskSecret(''), { configured: false, masked: '' });
  const m = maskSecret('AIzaSySuperSecretKey9999');
  assert.equal(m.configured, true);
  assert.ok(!m.masked.includes('SuperSecret'));
  assert.ok(m.masked.startsWith('AIza') && m.masked.endsWith('9999'));

  const initial = normalizeBotConfig({
    enabled: true,
    gemini: { apiKey: 'AIzaSyRealKey12345678', model: DEFAULT_GEMINI_MODEL, fallbackModel: DEFAULT_GEMINI_FALLBACK_MODEL },
    telegram: { enabled: true, botToken: '111222:TG_SECRET_TOKEN', webhookSecret: 'tgsec_abcdef123456' },
    zalo: { enabled: true, botToken: '333444:ZALO_SECRET_TOKEN', webhookSecret: 'zlsec_abcdef123456' },
  });

  const sanitized = sanitizeBotConfigForAdmin(initial);
  const rawStr = JSON.stringify(sanitized);
  assert.ok(!rawStr.includes('AIzaSyRealKey12345678'), 'raw gemini apiKey leaked');
  assert.ok(!rawStr.includes('TG_SECRET_TOKEN'), 'raw telegram botToken leaked');
  assert.ok(!rawStr.includes('ZALO_SECRET_TOKEN'), 'raw zalo botToken leaked');
  assert.ok(!rawStr.includes('tgsec_abcdef123456'), 'raw telegram webhookSecret leaked');
  assert.ok(!rawStr.includes('zlsec_abcdef123456'), 'raw zalo webhookSecret leaked');
  assert.equal(sanitized.gemini.apiKeyStatus.configured, true);

  // Blank or masked update preserves existing secrets
  const preserved = mergeBotConfigUpdate(
    initial,
    {
      gemini: { apiKey: sanitized.gemini.apiKeyStatus.masked },
      telegram: { botToken: '' },
      zalo: { botToken: sanitized.zalo.botTokenStatus.masked },
    },
    'admin@gmail.com'
  );
  assert.equal(preserved.gemini.apiKey, 'AIzaSyRealKey12345678');
  assert.equal(preserved.telegram.botToken, '111222:TG_SECRET_TOKEN');
  assert.equal(preserved.zalo.botToken, '333444:ZALO_SECRET_TOKEN');

  // Explicit clear flag clears secret, new raw key replaces it
  const updated = mergeBotConfigUpdate(
    preserved,
    {
      gemini: { apiKey: 'AIzaSyNewKey98765432' },
      telegram: { clearBotToken: true },
    },
    'admin@gmail.com'
  );
  assert.equal(updated.gemini.apiKey, 'AIzaSyNewKey98765432');
  assert.equal(updated.telegram.botToken, '');
});

test('Task 3: verifySecretHeader performs constant-time check and rejects empty/mismatched tokens', () => {
  assert.equal(verifySecretHeader('abc123456789', 'abc123456789'), true);
  assert.equal(verifySecretHeader('abc123456780', 'abc123456789'), false);
  assert.equal(verifySecretHeader('short', 'abc123456789'), false);
  assert.equal(verifySecretHeader('', 'abc123456789'), false);
  assert.equal(verifySecretHeader('abc123456789', ''), false);
});

test('Task 3: parseTelegramUpdate and parseZaloUpdate normalize 1-1 & group payloads, strip @mentions, and classify Zalo zgr-/mismatched chat.id as group', () => {
  const zaloWrapped = {
    ok: true,
    result: {
      event_name: 'message.text.received',
      message: {
        message_id: 'm1',
        from: { id: 'u1', display_name: 'Lan', is_bot: false },
        chat: { id: 'zgr-abc123', chat_type: '' },
        text: '@Bot BCVDT KV7 /id',
      },
    },
  };
  const zParsed = parseZaloUpdate(zaloWrapped, { displayName: 'Bot BCVDT KV7', accountName: 'bot.bcvdt' });
  assert.equal(zParsed.platform, 'zalo');
  assert.equal(zParsed.chatType, 'group');
  assert.equal(zParsed.chatId, 'zgr-abc123');
  assert.equal(zParsed.cleanText, '/id');
  assert.equal(zParsed.command, 'id');

  const zaloBotSelf = parseZaloUpdate({
    event_name: 'message.text.received',
    message: {
      message_id: 'm2',
      from: { id: 'bot1', display_name: 'Bot', is_bot: true },
      chat: { id: 'zgr-abc123', chat_type: 'GROUP' },
      text: 'Hello',
    },
  });
  assert.equal(zaloBotSelf, null);

  const tgUntriggered = parseTelegramUpdate(
    {
      update_id: 101,
      message: {
        message_id: 5,
        from: { id: 9, first_name: 'Minh', is_bot: false },
        chat: { id: -100555, type: 'supergroup', title: 'Nhóm NV1' },
        text: 'Hôm nay họp mấy giờ nhỉ?',
      },
    },
    'bcvdt_kv7_bot'
  );
  assert.equal(tgUntriggered.chatType, 'group');
  assert.equal(tgUntriggered.isTriggered, false);

  const tgTriggered = parseTelegramUpdate(
    {
      update_id: 102,
      message: {
        message_id: 6,
        from: { id: 9, first_name: 'Minh', is_bot: false },
        chat: { id: -100555, type: 'supergroup', title: 'Nhóm NV1' },
        text: '/hoi@bcvdt_kv7_bot tiến độ giải ngân',
      },
    },
    'bcvdt_kv7_bot'
  );
  assert.equal(tgTriggered.isTriggered, true);
  assert.equal(tgTriggered.command, 'hoi');
  assert.equal(tgTriggered.questionText, 'tiến độ giải ngân');
});

test('Task 3: chunkChatMessage splits long Vietnamese replies cleanly at newlines within 1900 (Zalo) and 3900 (Telegram) chars', () => {
  const para = '• Dự án giao thông số 1: KHV 100 triệu, giải ngân 80 triệu (80%).\n'.repeat(50);
  const zaloChunks = chunkChatMessage(para, 1900);
  assert.ok(zaloChunks.length >= 2);
  for (const c of zaloChunks) assert.ok(c.length <= 1900 && c.length > 0);
  assert.equal(zaloChunks.join('\n').replace(/\n+/g, '\n').trim(), para.replace(/\n+/g, '\n').trim());

  const tgChunks = chunkChatMessage('A'.repeat(4500), 3900);
  assert.equal(tgChunks.length, 2);
  assert.equal(tgChunks[0].length, 3900);
  assert.equal(tgChunks[1].length, 600);
});

function createInMemoryBotEnv(initialCfg = {}, fetchHandler) {
  const store = new Map();
  store.set('botConfig/settings', normalizeBotConfig(initialCfg));
  const audits = [];
  const ds = makeMockDataset();
  const users = [
    { email: 'admin@gmail.com', name: 'Admin', role: 'admin', units: ['ALL'], allowedUploads: ['khv', 'dtkb'], extraTabs: [], active: true },
    { email: 'tonghop@gmail.com', name: 'Tổng hợp NV1', role: 'aggregator', units: ['nv1'], allowedUploads: ['khv'], extraTabs: [], active: true },
  ];

  const ctrl = createBotController({
    fsGet: async (col, id) => (store.has(`${col}/${id}`) ? structuredClone(store.get(`${col}/${id}`)) : null),
    fsSet: async (col, id, data) => { store.set(`${col}/${id}`, structuredClone(data)); return data; },
    fsDelete: async (col, id) => { store.delete(`${col}/${id}`); return true; },
    fsListCollection: async (col) => Array.from(store.entries())
      .filter(([k]) => k.startsWith(`${col}/`))
      .map(([k, v]) => ({ id: k.slice(col.length + 1), data: structuredClone(v) })),
    getAccessControl: async () => ({ users }),
    loadScopedDatasetForEmail: async (year, boundUser) => ({ year, dataset: ds, availableYears: [2026], boundUser }),
    logAudit: async (entry) => { audits.push(entry); },
    fetchImpl: fetchHandler,
  });

  return { ctrl, store, audits };
}

test('Task 3: handleWebhook handles Zalo verification ping, rejects bad secret (403), deduplicates retries across RAM+Firestore, and enforces rate limit', async () => {
  const sent = [];
  let geminiCalls = 0;
  const { ctrl } = createInMemoryBotEnv(
    {
      enabled: true,
      gemini: { apiKey: 'AIzaTestKey1234567890' },
      zalo: { enabled: true, botToken: '999:zalo_tok', botName: 'Bot BCVDT', webhookSecret: 'zalo_secret_123456' },
      securityPolicy: { rateLimitPerChatPerHour: 2 },
      approvedChats: [
        { platform: 'zalo', chatId: 'zgr-room1', chatType: 'group', title: 'Nhóm 1', boundEmail: 'tonghop@gmail.com', defaultYear: 2026, active: true },
      ],
    },
    async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (String(url).includes('generativelanguage.googleapis.com')) {
        geminiCalls++;
        return new Response(JSON.stringify({
          id: `int_${geminiCalls}`,
          steps: [{ type: 'model_output', content: [{ type: 'text', text: `Trả lời #${geminiCalls}` }] }],
        }), { status: 200 });
      }
      if (String(url).includes('/sendMessage')) sent.push(body);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 's1' } }), { status: 200 });
    }
  );

  // Bad secret -> 403
  const bad = await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'wrong' }, {});
  assert.equal(bad.status, 403);

  // Verification ping (empty body) -> 200 immediately without calling Gemini
  const ping = await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'zalo_secret_123456' }, {});
  assert.equal(ping.status, 200);
  assert.equal(ping.body.message, 'Success');
  assert.equal(geminiCalls, 0);

  // Normal message + duplicate retry
  const msg1 = {
    event_name: 'message.text.received',
    message: {
      message_id: 'dup_001',
      from: { id: 'user_A', display_name: 'A', is_bot: false },
      chat: { id: 'zgr-room1', chat_type: 'GROUP' },
      text: '@Bot BCVDT tổng quan năm nay',
    },
  };
  const r1 = await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'zalo_secret_123456' }, msg1);
  const r1Dup = await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'zalo_secret_123456' }, msg1);
  assert.equal(r1.status, 200);
  assert.equal(r1Dup.status, 200);
  assert.equal(r1Dup.body.dedup, true);
  assert.equal(geminiCalls, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 'zgr-room1'); // NEVER sent to user_A!

  // 2nd message allowed, 3rd hits rateLimitPerChatPerHour = 2
  await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'zalo_secret_123456' }, {
    ...msg1, message: { ...msg1.message, message_id: 'msg_002', text: 'câu 2' },
  });
  await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'zalo_secret_123456' }, {
    ...msg1, message: { ...msg1.message, message_id: 'msg_003', text: 'câu 3' },
  });
  assert.equal(geminiCalls, 2);
  assert.equal(sent.length, 3);
  assert.match(sent[2].text, /giới hạn/i);
});

test('Task 3: handleWebhook runs Gemini Interactions Function Calling loop, falls back on 429, and recovers from expired previous_interaction_id', async () => {
  const geminiRequests = [];
  const sent = [];
  let callIdx = 0;

  const { ctrl, store } = createInMemoryBotEnv(
    {
      enabled: true,
      gemini: { apiKey: 'AIzaTestKey1234567890', model: 'gemini-helium', fallbackModel: 'gemini-3.5-flash-lite' },
      zalo: { enabled: true, botToken: '999:zalo_tok', botName: 'Bot BCVDT', webhookSecret: 'zalo_secret_123456' },
      approvedChats: [
        { platform: 'zalo', chatId: 'zgr-room2', chatType: 'group', title: 'Nhóm 2', boundEmail: 'tonghop@gmail.com', defaultYear: 2026, active: true },
      ],
    },
    async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (String(url).includes('generativelanguage.googleapis.com')) {
        geminiRequests.push(body);
        callIdx++;
        // Call 1: stale previous_interaction_id -> 404
        if (callIdx === 1) {
          return new Response(JSON.stringify({ error: { message: 'Interaction not found' } }), { status: 404 });
        }
        // Call 2: retried without previous_interaction_id -> rate limit 429 on primary model
        if (callIdx === 2) {
          return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 });
        }
        // Call 3: fallback model requests function_call
        if (callIdx === 3) {
          return new Response(JSON.stringify({
            id: 'int_fc_1',
            steps: [{ type: 'function_call', id: 'fc_1', name: 'get_overview_kpi', arguments: { year: 2026 } }],
          }), { status: 200 });
        }
        // Call 4: after function_result -> final answer
        return new Response(JSON.stringify({
          id: 'int_final_2',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Tổng KHV 2026 là 1.700 triệu đồng.' }] }],
        }), { status: 200 });
      }
      if (String(url).includes('/sendMessage')) sent.push(body);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 's2' } }), { status: 200 });
    }
  );

  // Pre-seed stale session
  store.set('botSessions/zalo_zgr-room2', {
    platform: 'zalo',
    chatId: 'zgr-room2',
    lastInteractionId: 'stale_old_id',
    lastInteractionAt: new Date().toISOString(),
    boundEmail: 'tonghop@gmail.com',
    turnCount: 1,
  });

  const res = await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'zalo_secret_123456' }, {
    event_name: 'message.text.received',
    message: {
      message_id: 'fc_msg_1',
      from: { id: 'user_B', display_name: 'B', is_bot: false },
      chat: { id: 'zgr-room2', chat_type: 'GROUP' },
      text: 'Tổng KHV năm 2026?',
    },
  });

  assert.equal(res.status, 200);
  assert.equal(geminiRequests.length, 4);
  assert.equal(geminiRequests[0].previous_interaction_id, 'stale_old_id');
  assert.equal(geminiRequests[1].previous_interaction_id, undefined);
  assert.equal(geminiRequests[2].model, 'gemini-3.5-flash-lite');
  assert.equal(geminiRequests[3].previous_interaction_id, 'int_fc_1');
  assert.equal(geminiRequests[3].input[0].type, 'function_result');
  assert.equal(geminiRequests[3].input[0].call_id, 'fc_1');
  assert.ok(Array.isArray(geminiRequests[3].tools) && geminiRequests[3].tools.length > 0, 'tools must be re-sent on every turn');
  assert.ok(typeof geminiRequests[3].system_instruction === 'string' && geminiRequests[3].system_instruction.length > 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 'zgr-room2');
  assert.match(sent[0].text, /1\.700/);
  assert.equal(store.get('botSessions/zalo_zgr-room2').lastInteractionId, 'int_final_2');
});

test('Task 3: /id records pendingChats and unapproved group stays silent on non-/id text', async () => {
  const sent = [];
  const { ctrl, store } = createInMemoryBotEnv(
    {
      enabled: true,
      telegram: { enabled: true, botToken: '111:tg_tok', botUsername: 'bcvdt_kv7_bot', webhookSecret: 'tg_sec_123456' },
      approvedChats: [],
    },
    async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (String(url).includes('/sendMessage')) sent.push(body);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    }
  );

  // Unapproved group normal mention -> silent
  await ctrl.handleWebhook('telegram', { 'x-telegram-bot-api-secret-token': 'tg_sec_123456' }, {
    update_id: 501,
    message: {
      message_id: 1,
      from: { id: 1, first_name: 'An', is_bot: false },
      chat: { id: -100999, type: 'supergroup', title: 'Nhóm Lạ' },
      text: '@bcvdt_kv7_bot báo cáo giải ngân',
    },
  });
  assert.equal(sent.length, 0);

  // Unapproved group /id -> replies with chatId and records in pendingChats
  await ctrl.handleWebhook('telegram', { 'x-telegram-bot-api-secret-token': 'tg_sec_123456' }, {
    update_id: 502,
    message: {
      message_id: 2,
      from: { id: 1, first_name: 'An', is_bot: false },
      chat: { id: -100999, type: 'supergroup', title: 'Nhóm Lạ' },
      text: '/id@bcvdt_kv7_bot',
    },
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /-100999/);
  const cfg = store.get('botConfig/settings');
  assert.equal(cfg.pendingChats.length, 1);
  assert.equal(cfg.pendingChats[0].chatId, '-100999');
});

test('Task 4: resolveScopedDatasetForBotUser blocks closed fiscal years for non-Admin and falls back to latest active year while Admin can access closed years', async () => {
  const mkChunks = (yr, status) => ({
    meta: { meta: { fiscal_year: yr, status, report_date: `${yr}-12-15` }, investors_order: ['Ban QLDA Giao thông'] },
    projects: {
      projects: [
        { code: `${yr}01`, name: `DA NV1 ${yr}`, investor: 'Ban QLDA Giao thông', unit: 'nv1', khv26: 100, tt26: 50, khv25: 0, tt25: 0 },
        { code: `${yr}02`, name: `DA PGD1 ${yr}`, investor: 'UBND TP', unit: 'gd1', khv26: 200, tt26: 80, khv25: 0, tt25: 0 },
      ],
    },
    vouchers: {},
    advances: { groups: [], advance_summary: [] },
    compare: { tabmis: { [`${yr}01`]: { totalTt: 50 } }, thbc: {}, notes: {} },
  });

  const deps = {
    listYearsMeta: async () => ({
      allYears: [2026, 2025],
      yearMeta: {
        2026: { fiscalYear: 2026, status: 'active' },
        2025: { fiscalYear: 2025, status: 'closed' },
      },
    }),
    loadYearChunks: async (yr) => (yr === 2026 ? mkChunks(2026, 'active') : (yr === 2025 ? mkChunks(2025, 'closed') : null)),
    getAccessControl: async () => ({ allowedReportSources: ['42'], dashboardVisibility: {} }),
  };

  const nonAdmin = { email: 'pgd1@gmail.com', role: 'specialist', isAdmin: false, isLeader: false, isAggregator: false, units: ['gd1'], allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] };
  const nonAdminRes = await resolveScopedDatasetForBotUser(2025, nonAdmin, deps);
  assert.equal(nonAdminRes.year, 2026);
  assert.equal(nonAdminRes.fallbackFromClosedYear, 2025);
  assert.deepEqual(nonAdminRes.availableYears, [2026]);
  assert.equal(nonAdminRes.dataset.projects.length, 1);
  assert.equal(nonAdminRes.dataset.projects[0].unit, 'gd1');
  assert.deepEqual(nonAdminRes.dataset.tabmis, {});

  const admin = { email: 'admin@gmail.com', role: 'admin', isAdmin: true, units: ['ALL'], allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] };
  const adminRes = await resolveScopedDatasetForBotUser(2025, admin, deps);
  assert.equal(adminRes.year, 2025);
  assert.equal(adminRes.fallbackFromClosedYear, undefined);
  assert.deepEqual(adminRes.availableYears, [2026, 2025]);
  assert.equal(adminRes.dataset.projects.length, 2);
});

test('Task 4: createAppServer routes /api/webhooks/telegram and /api/webhooks/zalo without Firebase JWT and rejects bad secret with 403', async () => {
  const { ctrl } = createInMemoryBotEnv({
    enabled: true,
    zalo: { enabled: true, botToken: '999:tok', webhookSecret: 'zalo_srv_secret_123' },
    telegram: { enabled: true, botToken: '111:tok', webhookSecret: 'tg_srv_secret_123' },
  }, async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

  const srv = createAppServer({ botController: ctrl });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Public Zalo webhook with invalid secret -> 403 (NOT 401 Firebase Auth)
    const rBad = await fetch(`${base}/api/webhooks/zalo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-api-secret-token': 'wrong' },
      body: JSON.stringify({}),
    });
    assert.equal(rBad.status, 403);

    // Public Zalo webhook verification ping with valid secret -> 200
    const rPing = await fetch(`${base}/api/webhooks/zalo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-api-secret-token': 'zalo_srv_secret_123' },
      body: JSON.stringify({}),
    });
    assert.equal(rPing.status, 200);
    const pingJson = await rPing.json();
    assert.equal(pingJson.message, 'Success');

    // Public Telegram webhook with bad secret -> 403
    const rTgBad = await fetch(`${base}/api/webhooks/telegram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'nope' },
      body: JSON.stringify({}),
    });
    assert.equal(rTgBad.status, 403);

    // Admin bot config without Firebase JWT -> 401
    const rAdmin = await fetch(`${base}/api/admin/bot-config`);
    assert.equal(rAdmin.status, 401);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('Final Fix #1: Gemini REST requests include Api-Revision: 2026-05-20 header', async () => {
  const seenHeaders = [];
  const { ctrl } = createInMemoryBotEnv(
    {
      enabled: true,
      gemini: { apiKey: 'AIzaTestKeyHeaderCheck' },
    },
    async (url, init) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        seenHeaders.push(init?.headers || {});
        return new Response(JSON.stringify({
          id: 'int_hdr_1',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'OK' }] }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  );
  const res = await ctrl.testGeminiConnection();
  assert.equal(res.ok, true);
  assert.equal(seenHeaders.length, 1);
  assert.equal(seenHeaders[0]['Api-Revision'], '2026-05-20');
});

test('Final Fix #2: registerWebhook does not mark webhookRegistered on failed setWebhook or Zalo verification.ok === false', async () => {
  // Case A: setWebhook fails
  const envFail = createInMemoryBotEnv(
    {
      enabled: false,
      telegram: { enabled: false, botToken: '111:tg_fail_tok' },
    },
    async (url) => {
      if (String(url).endsWith('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'test_bot' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: false, description: 'Bad webhook' }), { status: 400 });
    }
  );
  await assert.rejects(
    () => envFail.ctrl.registerWebhook({ platform: 'telegram', baseUrl: 'https://bcvdt-kv7.cloud.run', actorEmail: 'admin@gmail.com' }),
    /thất bại/i
  );
  const afterFail = await envFail.ctrl.getAdminConfig();
  assert.equal(afterFail.telegram.webhookRegistered, false);
  assert.equal(afterFail.telegram.enabled, false);

  // Case B: Zalo returns ok: true but verification.ok: false
  const envZaloBad = createInMemoryBotEnv(
    {
      enabled: false,
      zalo: { enabled: false, botToken: '222:zalo_fail_tok' },
    },
    async (url) => {
      if (String(url).endsWith('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { display_name: 'Bot Test', account_name: 'bot.test' } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        ok: true,
        result: { url: 'https://bcvdt-kv7.cloud.run/api/webhooks/zalo', verification: { ok: false, outcome: 'webhook.http.403', hint: 'Check secret' } },
      }), { status: 200 });
    }
  );
  await assert.rejects(
    () => envZaloBad.ctrl.registerWebhook({ platform: 'zalo', baseUrl: 'https://bcvdt-kv7.cloud.run', actorEmail: 'admin@gmail.com' }),
    /Check secret/i
  );
  const afterZaloBad = await envZaloBad.ctrl.getAdminConfig();
  assert.equal(afterZaloBad.zalo.webhookRegistered, false);
});

test('Final Fix #3 & #7: ignored chatter skips Firestore botDedup, Tier-2 dedup works across instances, and network error hides bot token', async () => {
  const sharedStore = new Map();
  sharedStore.set('botConfig/settings', normalizeBotConfig({
    enabled: true,
    gemini: { apiKey: 'AIzaTestKey12345' },
    telegram: { enabled: true, botToken: '555:SUPER_SECRET_TG_TOKEN', botUsername: 'bcvdt_bot', webhookSecret: 'tg_sec_999' },
    approvedChats: [
      { platform: 'telegram', chatId: '-1001', chatType: 'group', title: 'G1', boundEmail: 'tonghop@gmail.com', defaultYear: 2026, active: true },
    ],
  }));

  let dedupWrites = 0;
  let dedupLists = 0;
  let geminiCalls = 0;
  const ds = makeMockDataset();
  const users = [
    { email: 'tonghop@gmail.com', name: 'TH', role: 'aggregator', units: ['nv1'], allowedUploads: [], extraTabs: [], active: true },
  ];

  const mkCtrl = (fetchImpl) => createBotController({
    fsGet: async (col, id) => (sharedStore.has(`${col}/${id}`) ? structuredClone(sharedStore.get(`${col}/${id}`)) : null),
    fsSet: async (col, id, data) => {
      if (col === 'botDedup') dedupWrites++;
      sharedStore.set(`${col}/${id}`, structuredClone(data));
      return data;
    },
    fsDelete: async (col, id) => { sharedStore.delete(`${col}/${id}`); return true; },
    fsListCollection: async (col) => {
      if (col === 'botDedup') dedupLists++;
      return Array.from(sharedStore.entries())
        .filter(([k]) => k.startsWith(`${col}/`))
        .map(([k, v]) => ({ id: k.slice(col.length + 1), data: structuredClone(v) }));
    },
    getAccessControl: async () => ({ users }),
    loadScopedDatasetForEmail: async (year, boundUser) => ({ year, dataset: ds, availableYears: [2026], boundUser }),
    logAudit: async () => {},
    fetchImpl,
  });

  const okFetch = async (url) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      geminiCalls++;
      return new Response(JSON.stringify({ id: `g_${geminiCalls}`, steps: [{ type: 'model_output', content: [{ type: 'text', text: 'OK' }] }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  };

  const ctrlA = mkCtrl(okFetch);
  const ctrlB = mkCtrl(okFetch); // Separate instance sharing only Firestore store (empty RAM dedup)

  // Un-triggered chatter in group MUST NOT write or list botDedup
  await ctrlA.handleWebhook('telegram', { 'x-telegram-bot-api-secret-token': 'tg_sec_999' }, {
    update_id: 9001,
    message: { message_id: 1, from: { id: 1, first_name: 'A' }, chat: { id: -1001, type: 'supergroup', title: 'G1' }, text: 'chào mọi người' },
  });
  assert.equal(dedupWrites, 0, 'ignored chatter must not write botDedup');
  assert.equal(dedupLists, 0, 'ignored chatter must not list botDedup');

  // Triggered message processed on ctrlA, then retried on ctrlB -> Tier-2 Firestore dedup blocks duplicate!
  const trigUpdate = {
    update_id: 9002,
    message: { message_id: 2, from: { id: 1, first_name: 'A' }, chat: { id: -1001, type: 'supergroup', title: 'G1' }, text: '/hoi tiến độ' },
  };
  await ctrlA.handleWebhook('telegram', { 'x-telegram-bot-api-secret-token': 'tg_sec_999' }, trigUpdate);
  const dupAcrossInstance = await ctrlB.handleWebhook('telegram', { 'x-telegram-bot-api-secret-token': 'tg_sec_999' }, trigUpdate);
  assert.equal(dupAcrossInstance.body.dedup, true);
  assert.equal(geminiCalls, 1);

  // Network error inside callPlatformApi must NOT leak SUPER_SECRET_TG_TOKEN
  const ctrlFailNet = mkCtrl(async (url) => {
    throw new Error(`fetch failed for ${url}`);
  });
  await assert.rejects(
    () => ctrlFailNet.registerWebhook({ platform: 'telegram', baseUrl: 'https://bcvdt-kv7.cloud.run', actorEmail: 'admin@gmail.com' }),
    (err) => !String(err.message).includes('SUPER_SECRET_TG_TOKEN')
  );
});

test('Final Fix #4: 429 fallback recovers from expired previous_interaction_id AND boundEmail change resets session', async () => {
  const reqs = [];
  let n = 0;
  const { ctrl, store } = createInMemoryBotEnv(
    {
      enabled: true,
      gemini: { apiKey: 'AIzaTestKey1234567890', model: 'gemini-helium', fallbackModel: 'gemini-3.5-flash-lite' },
      zalo: { enabled: true, botToken: '999:tok', botName: 'Bot BCVDT', webhookSecret: 'z_sec_123' },
      approvedChats: [
        { platform: 'zalo', chatId: 'zgr-r4', chatType: 'group', title: 'R4', boundEmail: 'tonghop@gmail.com', defaultYear: 2026, active: true },
      ],
    },
    async (url, init) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        const b = JSON.parse(init.body);
        reqs.push(b);
        n++;
        // Call 1: primary model 429 while carrying stale prevId
        if (n === 1) return new Response(JSON.stringify({ error: { message: 'Quota' } }), { status: 429 });
        // Call 2: fallback model returns 404 because prevId is expired
        if (n === 2) return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
        // Call 3: fallback model retried without prevId succeeds!
        return new Response(JSON.stringify({ id: 'int_ok_3', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Recovered!' }] }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  );

  store.set('botSessions/zalo_zgr-r4', {
    platform: 'zalo', chatId: 'zgr-r4', lastInteractionId: 'expired_prev', lastInteractionAt: new Date().toISOString(), boundEmail: 'tonghop@gmail.com', turnCount: 1,
  });

  await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'z_sec_123' }, {
    event_name: 'message.text.received',
    message: { message_id: 'f4_1', from: { id: 'u1', display_name: 'U' }, chat: { id: 'zgr-r4', chat_type: 'GROUP' }, text: 'Hỏi 1' },
  });
  assert.equal(reqs.length, 3);
  assert.equal(reqs[0].model, 'gemini-helium');
  assert.equal(reqs[1].model, 'gemini-3.5-flash-lite');
  assert.equal(reqs[1].previous_interaction_id, 'expired_prev');
  assert.equal(reqs[2].model, 'gemini-3.5-flash-lite');
  assert.equal(reqs[2].previous_interaction_id, undefined);

  // Now change boundEmail on approved chat -> next call MUST NOT send previous_interaction_id
  const cfg = store.get('botConfig/settings');
  cfg.approvedChats[0].boundEmail = 'admin@gmail.com';
  store.set('botConfig/settings', cfg);
  await ctrl.handleWebhook('zalo', { 'x-bot-api-secret-token': 'z_sec_123' }, {
    event_name: 'message.text.received',
    message: { message_id: 'f4_2', from: { id: 'u1', display_name: 'U' }, chat: { id: 'zgr-r4', chat_type: 'GROUP' }, text: 'Hỏi 2' },
  });
  assert.equal(reqs[3].previous_interaction_id, undefined);
});

test('Final Fix #5: bot-tools matches NV1 linkedFromKhvLedger, shared-KHV unit attribution, and matched-only THBC reconcile diff', async () => {
  const ds = {
    meta: { fiscal_year: 2026, units: [{ id: 'ALL', label: 'Thái Nguyên' }, { id: 'nv1', label: 'NV 1' }, { id: 'gd1', label: 'PGD 1' }] },
    projects: [
      // Shared KHV on nv1, payment happened at gd1 (same code)
      { code: 'P100', name: 'DA P100', investor: 'CĐT A', unit: 'nv1', khv26: 1000, tt26: 0, khv25: 0, tt25: 0 },
      { code: 'P100', name: 'DA P100', investor: 'CĐT A', unit: 'gd1', khv26: 0, tt26: 400, khv25: 0, tt25: 0, linkedFromKhvLedger: true },
      // Project without THBC entry
      { code: 'P200', name: 'DA P200', investor: 'CĐT B', unit: 'nv1', khv26: 300, tt26: 150, khv25: 0, tt25: 0 },
    ],
    thbc: {
      P100: { khv: 1000, tt: 390 },
    },
    tabmis: {},
  };
  const ctx = {
    boundUser: { email: 'admin@gmail.com', isAdmin: true, allowedTabs: ['dashboard', 'reports', 'advances', 'reconcile', 'docs'] },
    securityPolicy: normalizeSecurityPolicy({ allowReconcile: true, blockTabmisAlways: true }),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  };

  // NV1 KPI includes linkedFromKhvLedger PGD row
  const nv1Kpi = await executeBotTool('get_overview_kpi', { unit: 'nv1' }, ctx);
  assert.equal(nv1Kpi.totalDisbursedMillion, 550);

  // Unit comparison attributes P100's 1000 KHV to gd1 (paying unit) without double-counting
  const comp = await executeBotTool('get_unit_comparison', {}, ctx);
  const nv1Row = comp.units.find((u) => u.unitId === 'nv1');
  const gd1Row = comp.units.find((u) => u.unitId === 'gd1');
  assert.equal(gd1Row.totalKhvMillion, 1000);
  assert.equal(gd1Row.totalDisbursedMillion, 400);
  assert.equal(nv1Row.totalKhvMillion, 300);
  assert.equal(nv1Row.totalDisbursedMillion, 150);

  // Reconcile aggregates P100 across rows (400) vs THBC (390) = +10 diff, ignoring unmatched P200 in totalDiff
  const rec = await executeBotTool('get_reconcile_summary', {}, ctx);
  assert.equal(rec.matchedProjectCount, 1);
  assert.equal(rec.totalDiffDtkbMinusThbcMillion, 10);
  assert.equal(rec.discrepancies.length, 1);
  assert.equal(rec.discrepancies[0].diffDtkbMinusThbcMillion, 10);
});

test('Final Fix #6: resolveScopedDatasetForBotUser blocks non-Admin when all fiscal years are closed', async () => {
  const deps = {
    listYearsMeta: async () => ({
      allYears: [2026],
      yearMeta: { 2026: { fiscalYear: 2026, status: 'closed' } },
    }),
    loadYearChunks: async () => ({ meta: { meta: { fiscal_year: 2026, status: 'closed' } }, projects: { projects: [] }, vouchers: {}, advances: {}, compare: {} }),
    getAccessControl: async () => ({ allowedReportSources: ['42'], dashboardVisibility: {} }),
  };
  const nonAdmin = { email: 'u@gmail.com', role: 'specialist', isAdmin: false, units: ['nv1'], allowedTabs: ['dashboard'] };
  const res = await resolveScopedDatasetForBotUser(2026, nonAdmin, deps);
  assert.equal(res.dataset, null);
  assert.deepEqual(res.availableYears, []);
  assert.equal(res.fallbackFromClosedYear, 2026);
});

test('Hotfix #1 & #2: Gemini calls set low/minimal thinking_level, fall back on timeout, and return friendly Vietnamese 504', async () => {
  const seenBodies = [];
  let callNo = 0;
  const { ctrl } = createInMemoryBotEnv(
    {
      enabled: true,
      defaultBoundEmail: 'admin@gmail.com',
      gemini: { apiKey: 'AIzaTestTimeoutFix', model: 'gemini-helium', fallbackModel: 'gemini-3.5-flash-lite' },
    },
    async (url, init) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        callNo++;
        const body = JSON.parse(init.body);
        seenBodies.push(body);
        // Call 1 (testGeminiConnection primary): simulate TimeoutError
        if (callNo === 1) {
          throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
        }
        // Call 2 (testGeminiConnection fallback): succeeds
        if (callNo === 2) {
          return new Response(JSON.stringify({
            id: 'int_ping_fb',
            steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Kết nối thành công.' }] }],
          }), { status: 200 });
        }
        // Call 3 (runAdminTestQuery primary): simulate TimeoutError
        if (callNo === 3) {
          throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
        }
        // Call 4 (runAdminTestQuery fallback): succeeds
        return new Response(JSON.stringify({
          id: 'int_q_fb',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Giải ngân đạt 50%.' }] }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  );

  // testGeminiConnection sends minimal thinking_level on gemini-helium and falls back to flash-lite on timeout
  const pingRes = await ctrl.testGeminiConnection();
  assert.equal(pingRes.ok, true);
  assert.equal(pingRes.model, 'gemini-3.5-flash-lite');
  assert.equal(seenBodies[0].generation_config?.thinking_level, 'minimal');
  assert.equal(seenBodies[1].model, 'gemini-3.5-flash-lite');
  assert.equal(seenBodies[1].generation_config?.thinking_level, 'minimal');

  // runAdminTestQuery sends low thinking_level on gemini-helium and falls back on timeout
  const qRes = await ctrl.runAdminTestQuery({
    email: 'admin@gmail.com',
    year: 2026,
    question: 'Tiến độ giải ngân?',
    actorEmail: 'admin@gmail.com',
  });
  assert.equal(qRes.ok, true);
  assert.equal(qRes.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(seenBodies[2].generation_config?.thinking_level, 'low');
  assert.equal(seenBodies[3].model, 'gemini-3.5-flash-lite');
  assert.equal(seenBodies[3].generation_config?.thinking_level, 'low');

  // When both primary & fallback time out, returns friendly Vietnamese error (not raw TIMEOUT_BUDGET / DOMException)
  const { ctrl: ctrlTimeout } = createInMemoryBotEnv(
    {
      enabled: true,
      defaultBoundEmail: 'admin@gmail.com',
      gemini: { apiKey: 'AIzaTestTimeoutFix2', model: 'gemini-helium', fallbackModel: 'gemini-3.5-flash-lite' },
    },
    async () => {
      throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    }
  );
  await assert.rejects(
    () => ctrlTimeout.testGeminiConnection(),
    (err) => err.status === 504 && /quá thời gian chờ/i.test(err.message) && !/aborted due to timeout/i.test(err.message)
  );
  await assert.rejects(
    () => ctrlTimeout.runAdminTestQuery({ email: 'admin@gmail.com', year: 2026, question: 'Hỏi thử', actorEmail: 'admin@gmail.com' }),
    (err) => err.status === 504 && /quá thời gian chờ/i.test(err.message) && !/TIMEOUT_BUDGET/i.test(err.message)
  );
});

test('Hotfix #3: parseZaloUpdate recognizes /id across Zalo group @mention variants (NBSP, suffix mention, alias display)', () => {
  const mk = (text) => ({
    event_name: 'message.text.received',
    message: {
      message_id: 'm_z_1',
      from: { id: 'u1', display_name: 'Dũng' },
      chat: { id: 'zgr-abc', chat_type: 'GROUP' },
      text,
    },
  });

  // 1. Standard prefix mention with NBSP
  const p1 = parseZaloUpdate(mk('@Bot BCVDT\u00A0/id'), { displayName: 'Bot BCVDT', accountName: 'bot.bcvdt' });
  assert.equal(p1.command, 'id');

  // 2. Mention placed AFTER /id
  const p2 = parseZaloUpdate(mk('/id @Bot BCVDT'), { displayName: 'Bot BCVDT', accountName: 'bot.bcvdt' });
  assert.equal(p2.command, 'id');

  // 3. Zalo renders a slightly different mention display text before /id
  const p3 = parseZaloUpdate(mk('@Bot BCVDT KV7 /id'), { displayName: 'Bot BCVDT', accountName: 'bot.bcvdt' });
  assert.equal(p3.command, 'id');

  // 4. Mention before /hoi question with different display text
  const p4 = parseZaloUpdate(mk('@Bot BCVDT KV7 /hoi Tiến độ 2026?'), { displayName: 'Bot BCVDT', accountName: 'bot.bcvdt' });
  assert.equal(p4.command, 'hoi');
  assert.equal(p4.questionText, 'Tiến độ 2026?');
});

test('Advance default refDate: get_advances_report prefers saved meta.advance_ref_date over advance_baseline.refDate', async () => {
  const ds = makeMockDataset();
  ds.advance_baseline = { refDate: '2026-12-07' };
  ds.meta.advance_ref_date = '2026-12-31';

  const ctx = {
    boundUser: { email: 'tonghop@gmail.com', isAdmin: false, allowedTabs: ['dashboard', 'reports', 'advances', 'docs'] },
    securityPolicy: normalizeSecurityPolicy({}),
    defaultYear: 2026,
    loadDatasetForYear: async () => ({ year: 2026, dataset: ds, availableYears: [2026] }),
  };

  const adv = await executeBotTool('get_advances_report', {}, ctx);
  assert.equal(adv.asOfDate, '2026-12-31');

  // Explicit asOfDate still overrides both
  const advExplicit = await executeBotTool('get_advances_report', { asOfDate: '2026-12-07' }, ctx);
  assert.equal(advExplicit.asOfDate, '2026-12-07');
});


