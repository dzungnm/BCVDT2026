import crypto from 'node:crypto';
import {
  DEFAULT_SECURITY_POLICY,
  normalizeSecurityPolicy,
  getAvailableToolDeclarations,
  executeBotTool,
} from './bot-tools.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
export const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const ZALO_API_BASE = 'https://bot-api.zaloplatforms.com';

const SESSION_MAX_AGE_MS = 4 * 60 * 60 * 1000; // 4 hours
const RAM_DEDUP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RAM_DEDUP_MAX_SIZE = 500;
const FS_DEDUP_TTL_MS = 15 * 60 * 1000; // 15 minutes
const GEMINI_WEBHOOK_BUDGET_MS = 35_000;
const GEMINI_ADMIN_TEST_BUDGET_MS = 45_000;
const GEMINI_PER_CALL_CAP_MS = 20_000;
const MAX_TOOL_ROUNDS = 5;

function resolveThinkingLevel(model, preferMinimal = false) {
  const m = String(model || '').toLowerCase();
  if (preferMinimal && (m === 'gemini-helium' || m.includes('flash-lite'))) {
    return 'minimal';
  }
  return 'low';
}

const ALL_TAB_KEYS = ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process', 'demo'];
const ROLE_DEFAULT_TABS = {
  admin: [...ALL_TAB_KEYS],
  aggregator: ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process'],
  specialist: ['dashboard', 'reports', 'advances', 'reconcile', 'docs', 'process'],
  leader: ['dashboard', 'reports', 'advances', 'docs'],
};

function normEmail(e) {
  return String(e || '').trim().toLowerCase();
}

function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeDocIdPart(raw, maxLen = 80) {
  return String(raw || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, maxLen) || 'unknown';
}

export function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return { configured: false, masked: '' };
  if (s.length <= 8) return { configured: true, masked: `${s.slice(0, 2)}...${s.slice(-2)}` };
  return { configured: true, masked: `${s.slice(0, 4)}...${s.slice(-4)}` };
}

function isMaskedPlaceholder(val, existingSecret) {
  const s = String(val || '').trim();
  if (!s) return true;
  if (existingSecret && s === maskSecret(existingSecret).masked) return true;
  if (/^[A-Za-z0-9:_-]{2,6}\.\.\.[A-Za-z0-9:_-]{2,6}$/.test(s)) return true;
  return false;
}

function resolveSecretUpdate(existingVal, incomingVal, clearFlag) {
  if (clearFlag === true) return '';
  if (incomingVal === undefined || incomingVal === null) return String(existingVal || '');
  const trimmed = String(incomingVal).trim();
  if (!trimmed || isMaskedPlaceholder(trimmed, existingVal)) return String(existingVal || '');
  return trimmed;
}

function normalizeApprovedChat(item, fallbackYear) {
  const platform = item?.platform === 'zalo' ? 'zalo' : (item?.platform === 'telegram' ? 'telegram' : '');
  const chatId = String(item?.chatId || '').trim();
  if (!platform || !chatId) return null;
  return {
    platform,
    chatId,
    chatType: item?.chatType === 'private' ? 'private' : 'group',
    title: String(item?.title || `${platform === 'zalo' ? 'Nhóm Zalo' : 'Nhóm Telegram'} ${chatId.slice(0, 12)}`).trim().slice(0, 120),
    boundEmail: normEmail(item?.boundEmail),
    defaultYear: Number(item?.defaultYear) || fallbackYear || 2026,
    active: item?.active !== false,
    approvedAt: String(item?.approvedAt || new Date().toISOString()),
    approvedBy: normEmail(item?.approvedBy),
  };
}

function normalizePendingChat(item) {
  const platform = item?.platform === 'zalo' ? 'zalo' : (item?.platform === 'telegram' ? 'telegram' : '');
  const chatId = String(item?.chatId || '').trim();
  if (!platform || !chatId) return null;
  return {
    platform,
    chatId,
    chatType: item?.chatType === 'private' ? 'private' : 'group',
    title: String(item?.title || `${platform === 'zalo' ? 'Zalo' : 'Telegram'} ${chatId.slice(0, 12)}`).trim().slice(0, 120),
    lastSenderName: String(item?.lastSenderName || '').trim().slice(0, 80),
    lastSeenAt: String(item?.lastSeenAt || new Date().toISOString()),
  };
}

export function normalizeBotConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const defaultYear = Number(src.defaultYear) >= 2020 && Number(src.defaultYear) <= 2100 ? Number(src.defaultYear) : 2026;
  const approvedMap = new Map();
  for (const c of Array.isArray(src.approvedChats) ? src.approvedChats : []) {
    const n = normalizeApprovedChat(c, defaultYear);
    if (n) approvedMap.set(`${n.platform}:${n.chatId}`, n);
  }
  const pendingMap = new Map();
  for (const c of Array.isArray(src.pendingChats) ? src.pendingChats : []) {
    const n = normalizePendingChat(c);
    if (n && !approvedMap.has(`${n.platform}:${n.chatId}`)) pendingMap.set(`${n.platform}:${n.chatId}`, n);
  }

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : false,
    defaultYear,
    defaultBoundEmail: normEmail(src.defaultBoundEmail),
    securityPolicy: normalizeSecurityPolicy(src.securityPolicy),
    gemini: {
      apiKey: String(src.gemini?.apiKey || '').trim(),
      model: String(src.gemini?.model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL,
      fallbackModel: String(src.gemini?.fallbackModel || DEFAULT_GEMINI_FALLBACK_MODEL).trim() || DEFAULT_GEMINI_FALLBACK_MODEL,
      accountEmail: normEmail(src.gemini?.accountEmail),
    },
    telegram: {
      enabled: typeof src.telegram?.enabled === 'boolean' ? src.telegram.enabled : false,
      botToken: String(src.telegram?.botToken || '').trim(),
      botUsername: String(src.telegram?.botUsername || '').replace(/^@/, '').trim(),
      webhookSecret: String(src.telegram?.webhookSecret || '').trim(),
      webhookUrl: String(src.telegram?.webhookUrl || '').trim(),
    },
    zalo: {
      enabled: typeof src.zalo?.enabled === 'boolean' ? src.zalo.enabled : false,
      botToken: String(src.zalo?.botToken || '').trim(),
      botName: String(src.zalo?.botName || '').trim(),
      botAccountName: String(src.zalo?.botAccountName || '').trim(),
      webhookSecret: String(src.zalo?.webhookSecret || '').trim(),
      webhookUrl: String(src.zalo?.webhookUrl || '').trim(),
    },
    approvedChats: Array.from(approvedMap.values()),
    pendingChats: Array.from(pendingMap.values()).slice(0, 30),
    updatedAt: String(src.updatedAt || new Date().toISOString()),
    updatedBy: normEmail(src.updatedBy),
  };
}

export function mergeBotConfigUpdate(existing, patch = {}, actorEmail = '') {
  const cur = normalizeBotConfig(existing);
  const p = patch && typeof patch === 'object' ? patch : {};
  const next = normalizeBotConfig({
    ...cur,
    enabled: typeof p.enabled === 'boolean' ? p.enabled : cur.enabled,
    defaultYear: p.defaultYear !== undefined ? p.defaultYear : cur.defaultYear,
    defaultBoundEmail: p.defaultBoundEmail !== undefined ? p.defaultBoundEmail : cur.defaultBoundEmail,
    securityPolicy: p.securityPolicy ? { ...cur.securityPolicy, ...p.securityPolicy } : cur.securityPolicy,
    gemini: {
      ...cur.gemini,
      ...(p.gemini && typeof p.gemini === 'object' ? {
        model: p.gemini.model !== undefined ? p.gemini.model : cur.gemini.model,
        fallbackModel: p.gemini.fallbackModel !== undefined ? p.gemini.fallbackModel : cur.gemini.fallbackModel,
        accountEmail: p.gemini.accountEmail !== undefined ? p.gemini.accountEmail : cur.gemini.accountEmail,
      } : {}),
      apiKey: resolveSecretUpdate(cur.gemini.apiKey, p.gemini?.apiKey, p.gemini?.clearApiKey),
    },
    telegram: {
      ...cur.telegram,
      ...(p.telegram && typeof p.telegram === 'object' ? {
        enabled: typeof p.telegram.enabled === 'boolean' ? p.telegram.enabled : cur.telegram.enabled,
        botUsername: p.telegram.botUsername !== undefined ? p.telegram.botUsername : cur.telegram.botUsername,
        webhookUrl: p.telegram.webhookUrl !== undefined ? p.telegram.webhookUrl : cur.telegram.webhookUrl,
      } : {}),
      botToken: resolveSecretUpdate(cur.telegram.botToken, p.telegram?.botToken, p.telegram?.clearBotToken),
      webhookSecret: cur.telegram.webhookSecret,
    },
    zalo: {
      ...cur.zalo,
      ...(p.zalo && typeof p.zalo === 'object' ? {
        enabled: typeof p.zalo.enabled === 'boolean' ? p.zalo.enabled : cur.zalo.enabled,
        botName: p.zalo.botName !== undefined ? p.zalo.botName : cur.zalo.botName,
        botAccountName: p.zalo.botAccountName !== undefined ? p.zalo.botAccountName : cur.zalo.botAccountName,
        webhookUrl: p.zalo.webhookUrl !== undefined ? p.zalo.webhookUrl : cur.zalo.webhookUrl,
      } : {}),
      botToken: resolveSecretUpdate(cur.zalo.botToken, p.zalo?.botToken, p.zalo?.clearBotToken),
      webhookSecret: cur.zalo.webhookSecret,
    },
    approvedChats: Array.isArray(p.approvedChats) ? p.approvedChats : cur.approvedChats,
    pendingChats: Array.isArray(p.pendingChats) ? p.pendingChats : cur.pendingChats,
    updatedAt: new Date().toISOString(),
    updatedBy: normEmail(actorEmail) || cur.updatedBy,
  });
  return next;
}

export function sanitizeBotConfigForAdmin(cfg) {
  const n = normalizeBotConfig(cfg);
  const effGeminiKey = n.gemini.apiKey || String(process.env.GEMINI_API_KEY || '').trim();
  const effTgToken = n.telegram.botToken || String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const effZaloToken = n.zalo.botToken || String(process.env.ZALO_BOT_TOKEN || '').trim();

  return {
    enabled: n.enabled,
    defaultYear: n.defaultYear,
    defaultBoundEmail: n.defaultBoundEmail,
    securityPolicy: n.securityPolicy,
    gemini: {
      apiKeyStatus: maskSecret(effGeminiKey),
      fromEnv: !n.gemini.apiKey && Boolean(process.env.GEMINI_API_KEY),
      model: n.gemini.model,
      fallbackModel: n.gemini.fallbackModel,
      accountEmail: n.gemini.accountEmail,
    },
    telegram: {
      enabled: n.telegram.enabled,
      botTokenStatus: maskSecret(effTgToken),
      fromEnv: !n.telegram.botToken && Boolean(process.env.TELEGRAM_BOT_TOKEN),
      botUsername: n.telegram.botUsername,
      webhookRegistered: Boolean(n.telegram.webhookUrl && n.telegram.webhookSecret),
      webhookUrl: n.telegram.webhookUrl,
    },
    zalo: {
      enabled: n.zalo.enabled,
      botTokenStatus: maskSecret(effZaloToken),
      fromEnv: !n.zalo.botToken && Boolean(process.env.ZALO_BOT_TOKEN),
      botName: n.zalo.botName,
      botAccountName: n.zalo.botAccountName,
      webhookRegistered: Boolean(n.zalo.webhookUrl && n.zalo.webhookSecret),
      webhookUrl: n.zalo.webhookUrl,
    },
    approvedChats: n.approvedChats,
    pendingChats: n.pendingChats,
    updatedAt: n.updatedAt,
    updatedBy: n.updatedBy,
  };
}

export function verifySecretHeader(provided, expected) {
  const a = String(provided || '');
  const b = String(expected || '');
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractCommandAndQuestion(cleanText) {
  const trimmed = String(cleanText || '').trim();
  const m = trimmed.match(/^\/([a-zA-Z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/);
  if (!m) return { command: '', questionText: trimmed };
  const cmd = m[1].toLowerCase();
  const rest = String(m[2] || '').trim();
  return { command: cmd, questionText: rest };
}

export function parseTelegramUpdate(body, botUsername = '') {
  if (!body || typeof body !== 'object') return null;
  const msg = body.message || body.edited_message;
  if (!msg || typeof msg !== 'object') return null;
  if (msg.from?.is_bot) return null;
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!text) return null;

  const chatId = String(msg.chat?.id ?? '').trim();
  if (!chatId) return null;
  const rawType = String(msg.chat?.type || '').toLowerCase();
  const chatType = rawType === 'private' ? 'private' : 'group';
  const senderName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.from?.username || 'Người dùng';
  const chatTitle = chatType === 'private'
    ? senderName
    : (String(msg.chat?.title || '').trim() || `Nhóm Telegram ${chatId}`);

  const uname = String(botUsername || '').replace(/^@/, '').trim();
  const mentionRe = uname ? new RegExp(`@${escapeRegExp(uname)}\\b`, 'i') : null;
  const hasMention = Boolean(mentionRe && mentionRe.test(text));
  const isReplyToBot = Boolean(
    msg.reply_to_message?.from?.is_bot &&
    (!uname || String(msg.reply_to_message?.from?.username || '').toLowerCase() === uname.toLowerCase())
  );

  let stripped = text;
  if (mentionRe) stripped = stripped.replace(mentionRe, ' ').replace(/\s+/g, ' ').trim();
  const { command, questionText } = extractCommandAndQuestion(stripped);
  const isKnownCmd = ['id', 'hoi', 'ask', 'help', 'start', 'reset', 'moi'].includes(command);
  const isTriggered = chatType === 'private' || hasMention || isReplyToBot || isKnownCmd;

  return {
    platform: 'telegram',
    updateKey: String(body.update_id ?? msg.message_id ?? ''),
    chatId,
    chatType,
    chatTitle,
    senderId: String(msg.from?.id ?? ''),
    senderName,
    text,
    cleanText: stripped,
    command: isKnownCmd ? command : '',
    questionText: isKnownCmd ? questionText : stripped,
    isTriggered,
  };
}

export function parseZaloUpdate(body, botMeta = {}) {
  if (!body || typeof body !== 'object') return null;
  const evt = body.result && typeof body.result === 'object' && body.result.message
    ? body.result
    : body;
  const msg = evt.message;
  if (!msg || typeof msg !== 'object') return null;
  if (msg.from?.is_bot === true) return null;

  const eventName = String(evt.event_name || '').trim();
  const msgType = String(msg.message_type || '').trim();
  const isText = eventName === 'message.text.received' || msgType === 'CHAT_TEXT' || (!eventName && typeof msg.text === 'string');
  if (!isText) return null;

  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!text) return null;

  const chatId = String(msg.chat?.id ?? '').trim();
  if (!chatId) return null;
  const fromId = String(msg.from?.id ?? '').trim();
  const rawChatType = String(msg.chat?.chat_type || msg.chat?.type || '').toUpperCase();
  const isGroup = rawChatType === 'GROUP' || chatId.startsWith('zgr-') || (Boolean(fromId) && chatId !== fromId);
  const chatType = isGroup ? 'group' : 'private';

  const senderName = String(msg.from?.display_name || msg.from?.name || 'Người dùng Zalo').trim();
  const chatTitle = chatType === 'private'
    ? senderName
    : (String(msg.chat?.title || msg.chat?.name || '').trim() || `Nhóm Zalo ${chatId.slice(0, 12)}`);

  const normalizedRaw = text.replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
  let stripped = normalizedRaw;
  const candidates = [botMeta?.displayName, botMeta?.accountName].filter(Boolean);
  for (const cand of candidates) {
    const cleanCand = String(cand).replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanCand) continue;
    const re = new RegExp(`(?:^|\\s)@${escapeRegExp(cleanCand)}(?=$|\\s|[,:;.!?])`, 'ig');
    stripped = stripped.replace(re, ' ').replace(/\s+/g, ' ').trim();
  }
  let { command, questionText } = extractCommandAndQuestion(stripped);
  let isKnownCmd = ['id', 'hoi', 'ask', 'help', 'start', 'reset', 'moi'].includes(command);
  // Fallback: Zalo group mention display text may differ slightly from botMeta.displayName before a /command
  if (!isKnownCmd) {
    const m = normalizedRaw.match(/^@[^\n/]{1,80}\s+\/([a-zA-Z0-9_]+)(?:\s+([\s\S]*))?$/);
    if (m) {
      const candCmd = String(m[1] || '').toLowerCase();
      if (['id', 'hoi', 'ask', 'help', 'start', 'reset', 'moi'].includes(candCmd)) {
        command = candCmd;
        questionText = String(m[2] || '').trim();
        isKnownCmd = true;
      }
    }
  }

  return {
    platform: 'zalo',
    updateKey: String(msg.message_id || `${chatId}_${msg.date || Date.now()}`),
    chatId,
    chatType,
    chatTitle,
    senderId: fromId,
    senderName,
    text,
    cleanText: stripped,
    command: isKnownCmd ? command : '',
    questionText: isKnownCmd ? questionText : stripped,
    // Zalo filters group events server-side (delivers only on @mention or reply to bot)
    isTriggered: true,
  };
}

export function chunkChatMessage(text, maxLen = 1900) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const cap = Math.max(200, Number(maxLen) || 1900);
  if (clean.length <= cap) return [clean];

  const chunks = [];
  let rest = clean;
  while (rest.length > cap) {
    let splitAt = rest.lastIndexOf('\n', cap);
    if (splitAt < cap * 0.4) splitAt = rest.lastIndexOf(' ', cap);
    if (splitAt < cap * 0.3) splitAt = cap;
    const part = rest.slice(0, splitAt).trim();
    if (part) chunks.push(part);
    rest = rest.slice(splitAt).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function buildBoundUserObject(entry) {
  if (!entry || entry.active === false) return null;
  const role = entry.role || 'specialist';
  const extraTabs = role === 'admin' ? [] : (Array.isArray(entry.extraTabs) ? entry.extraTabs : []);
  const baseTabs = ROLE_DEFAULT_TABS[role] || ROLE_DEFAULT_TABS.specialist;
  const allowedTabs = role === 'admin' ? [...ALL_TAB_KEYS] : Array.from(new Set([...baseTabs, ...extraTabs]));
  return {
    email: normEmail(entry.email),
    name: entry.name || entry.email,
    role,
    isAdmin: role === 'admin',
    isAggregator: role === 'aggregator',
    isLeader: role === 'leader',
    isSpecialist: role === 'specialist',
    units: Array.isArray(entry.units) ? entry.units : ['nv1'],
    allowedTabs,
    extraTabs,
    active: true,
  };
}

function buildSystemInstruction({ platform, boundUser, defaultYear, securityPolicy }) {
  const maxHint = platform === 'zalo'
    ? 'Giữ câu trả lời ngắn gọn, rõ ràng, ưu tiên gói gọn trong 1 tin nhắn dưới 1.700 ký tự để tiết kiệm hạn mức tin nhắn Zalo.'
    : 'Trình bày rõ ràng, súc tích, dễ đọc trên điện thoại.';
  const enabledGroups = [
    securityPolicy.allowLegalDocs ? 'Văn bản pháp lý (NĐ 254, NĐ 347, CV 3545/2888)' : null,
    securityPolicy.allowDisbursement ? 'Tiến độ giải ngân, Dự án, Chủ đầu tư, So sánh đơn vị' : null,
    securityPolicy.allowAdvances ? 'Dư tạm ứng (3–6–9 tháng)' : null,
    securityPolicy.allowReconcile ? 'Đối chiếu ĐTKB ↔ THBC (Tabmis bị khóa)' : null,
  ].filter(Boolean).join('; ');

  return [
    'Bạn là Trợ lý AI tra cứu nghiệp vụ của Hệ thống BCVDT (KBNN Khu vực VII - Thái Nguyên).',
    'Vai trò của bạn là CHỈ ĐỌC: tra cứu số liệu thật, phân tích tiến độ, trích dẫn điều khoản văn bản chế độ và gợi ý giải pháp nghiệp vụ.',
    `Phạm vi dữ liệu đang mở: ${enabledGroups || 'Chỉ hướng dẫn chung'}. Niên độ mặc định: ${defaultYear}. Quyền tra cứu: tài khoản ${boundUser.email} (vai trò: ${boundUser.role}).`,
    'QUY TẮC BẮT BUỘC:',
    '1. TUYỆT ĐỐI KHÔNG bịa hoặc tự ước lượng số liệu. Mọi con số phải lấy từ kết quả gọi công cụ (tools). Nếu công cụ không có dữ liệu hoặc báo bị chặn quyền/chính sách, phải thông báo trung thực.',
    '2. Ghi rõ đơn vị tính (triệu đồng hoặc tỷ đồng; khi ≥ 1.000 triệu đồng có thể ghi cả tỷ đồng và triệu đồng). Khi KHV = 0 thì hiển thị tỷ lệ là "—" (không chia cho 0).',
    '3. Phân biệt rõ Chủ đầu tư (CĐT) với 11 Đơn vị thực hiện giải ngân KBNN (NV 1, NV 3, NV 4, PGD 1–8; Thái Nguyên ALL).',
    '4. Với Dư tạm ứng 3–6–9, luôn nêu rõ ngày chốt (asOfDate) mà công cụ trả về. C302 không cộng vào giải ngân Tab 1–2.',
    '5. Khi tư vấn quy định hoặc giải pháp, gọi search_legal_docs để trích đúng tên văn bản (NĐ 254/2025/NĐ-CP, NĐ 347/2025/NĐ-CP, CV 3545/2888) và mục/điều tương ứng.',
    '6. Không dùng bảng Markdown phức tạp (|---|) vì vỡ khung trên Zalo/Telegram; dùng gạch đầu dòng (-) và xuống dòng rõ ràng.',
    `7. ${maxHint}`,
  ].join('\n');
}

function extractModelOutputText(interaction) {
  if (!interaction || typeof interaction !== 'object') return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  const texts = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    if (st?.type !== 'model_output') {
      if (texts.length) break;
      continue;
    }
    const parts = Array.isArray(st.content) ? st.content : [];
    const block = parts
      .filter((c) => c?.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('');
    if (block) texts.unshift(block);
  }
  return texts.join('\n').trim();
}

function extractFunctionCalls(interaction) {
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  return steps.filter((s) => s?.type === 'function_call' && s.name);
}

export function createBotController(deps = {}) {
  const {
    fsGet,
    fsSet,
    fsDelete,
    fsListCollection,
    getAccessControl,
    loadScopedDatasetForEmail,
    logAudit,
    fetchImpl = globalThis.fetch,
    docsDir,
  } = deps;

  const ramDedup = new Map();
  const rateBuckets = new Map();
  let lastDedupPruneAt = 0;

  async function loadConfig() {
    const raw = await fsGet('botConfig', 'settings');
    return normalizeBotConfig(raw || {});
  }

  async function saveConfig(cfg) {
    const normalized = normalizeBotConfig(cfg);
    await fsSet('botConfig', 'settings', normalized);
    return normalized;
  }

  function getEffectiveSecrets(cfg) {
    return {
      geminiApiKey: cfg.gemini.apiKey || String(process.env.GEMINI_API_KEY || '').trim(),
      telegramToken: cfg.telegram.botToken || String(process.env.TELEGRAM_BOT_TOKEN || '').trim(),
      zaloToken: cfg.zalo.botToken || String(process.env.ZALO_BOT_TOKEN || '').trim(),
    };
  }

  async function callPlatformApi(platform, token, method, payload, httpMethod = 'POST') {
    const base = platform === 'zalo' ? ZALO_API_BASE : TELEGRAM_API_BASE;
    const url = `${base}/bot${token}/${method}`;
    const opts = {
      method: httpMethod,
      signal: AbortSignal.timeout(10_000),
    };
    if (httpMethod !== 'GET') {
      opts.headers = { 'Content-Type': 'application/json; charset=utf-8' };
      opts.body = JSON.stringify(payload || {});
    }
    let res;
    try {
      res = await fetchImpl(url, opts);
    } catch (_err) {
      throw Object.assign(
        new Error(`Lỗi kết nối mạng tới ${platform === 'zalo' ? 'Zalo' : 'Telegram'} (${method}).`),
        { status: 502 }
      );
    }
    const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
    return { ok: res.ok && data?.ok !== false, status: res.status, data };
  }

  async function sendPlatformText(platform, token, chatId, text) {
    if (!token || !chatId) return;
    const maxLen = platform === 'zalo' ? 1900 : 3900;
    const chunks = chunkChatMessage(text, maxLen);
    for (const part of chunks) {
      await callPlatformApi(platform, token, 'sendMessage', {
        chat_id: String(chatId),
        text: part,
      });
    }
  }

  async function sendTypingIndicator(platform, token, chatId) {
    if (!token || !chatId) return;
    try {
      await callPlatformApi(platform, token, 'sendChatAction', {
        chat_id: String(chatId),
        action: 'typing',
      });
    } catch (_e) {
      // best-effort only
    }
  }

  async function checkAndMarkDedup(platform, updateKey) {
    if (!updateKey) return false;
    const now = Date.now();
    const key = `${platform}_${safeDocIdPart(updateKey, 96)}`;

    // Tier 1: RAM LRU
    for (const [k, exp] of ramDedup.entries()) {
      if (exp <= now) ramDedup.delete(k);
    }
    if (ramDedup.has(key)) return true;
    while (ramDedup.size >= RAM_DEDUP_MAX_SIZE) {
      const oldest = ramDedup.keys().next().value;
      ramDedup.delete(oldest);
    }
    ramDedup.set(key, now + RAM_DEDUP_TTL_MS);

    // Tier 2: Firestore botDedup (prune throttled to at most once every 5 minutes)
    try {
      const existing = await fsGet('botDedup', key);
      if (existing && Number(existing.expiresAtMs) > now) return true;
      await fsSet('botDedup', key, {
        platform,
        updateKey: String(updateKey).slice(0, 120),
        createdAt: new Date(now).toISOString(),
        expiresAtMs: now + FS_DEDUP_TTL_MS,
      });
      if (fsListCollection && fsDelete && now - lastDedupPruneAt >= 5 * 60 * 1000) {
        lastDedupPruneAt = now;
        const docs = await fsListCollection('botDedup', 30).catch(() => []);
        let pruned = 0;
        for (const d of docs) {
          if (pruned >= 10) break;
          if (d.id !== key && Number(d.data?.expiresAtMs || 0) <= now) {
            await fsDelete('botDedup', d.id).catch(() => {});
            pruned++;
          }
        }
      }
    } catch (_e) {
      // Fall back cleanly to RAM dedup if Firestore dedup fails
    }
    return false;
  }

  function checkRateLimit(platform, chatId, maxPerHour) {
    const now = Date.now();
    const cutoff = now - 3600 * 1000;
    const key = `${platform}:${chatId}`;
    const list = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= maxPerHour) {
      rateBuckets.set(key, list);
      return false;
    }
    list.push(now);
    rateBuckets.set(key, list);
    return true;
  }

  async function callGeminiInteraction({
    apiKey,
    model,
    input,
    tools,
    systemInstruction,
    previousInteractionId,
    remainingMs,
    thinkingLevel,
  }) {
    const level = thinkingLevel || resolveThinkingLevel(model, false);
    const body = {
      model,
      input,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: level },
      ...(tools.length ? { tools } : {}),
      ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
    };
    let res;
    try {
      res = await fetchImpl(GEMINI_INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'Api-Revision': '2026-05-20',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.max(2000, remainingMs)),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || /aborted due to timeout/i.test(String(err?.message || ''))) {
        return { ok: false, status: 504, isTimeout: true, data: { error: { message: 'TIMEOUT_CALL' } } };
      }
      throw Object.assign(new Error('Lỗi kết nối mạng tới Gemini AI. Vui lòng thử lại sau ít giây.'), { status: 502 });
    }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, isTimeout: false, data };
  }

  async function runGeminiAgent({
    cfg,
    platform,
    boundUser,
    defaultYear,
    question,
    previousInteractionId,
    budgetMs = GEMINI_WEBHOOK_BUDGET_MS,
  }) {
    const { geminiApiKey } = getEffectiveSecrets(cfg);
    if (!geminiApiKey) {
      throw Object.assign(new Error('Chưa cấu hình Gemini API Key.'), { status: 400 });
    }
    const policy = normalizeSecurityPolicy(cfg.securityPolicy);
    const tools = getAvailableToolDeclarations(boundUser, policy);
    const systemInstruction = buildSystemInstruction({ platform, boundUser, defaultYear, securityPolicy: policy });

    const deadline = Date.now() + budgetMs;
    const toolsUsed = [];
    let activeModel = cfg.gemini.model || DEFAULT_GEMINI_MODEL;
    const fallbackModel = cfg.gemini.fallbackModel || DEFAULT_GEMINI_FALLBACK_MODEL;
    let prevId = previousInteractionId || undefined;
    let currentInput = question;
    let lastInteractionId = '';

    const makeTimeoutError = () => Object.assign(
      new Error('Gemini AI phản hồi quá thời gian chờ. Anh/chị vui lòng thử lại sau ít giây (hoặc chuyển sang model gemini-3.5-flash-lite).'),
      { code: 'TIMEOUT_BUDGET', status: 504 }
    );

    const callWithResilience = async (inputPayload, prevInteraction) => {
      const invoke = async (modelToUse, prevToUse, capMs = GEMINI_PER_CALL_CAP_MS) => {
        const rem = deadline - Date.now();
        if (rem < 1500) {
          throw makeTimeoutError();
        }
        return callGeminiInteraction({
          apiKey: geminiApiKey,
          model: modelToUse,
          input: inputPayload,
          tools,
          systemInstruction,
          previousInteractionId: prevToUse,
          remainingMs: Math.min(rem, capMs),
          thinkingLevel: resolveThinkingLevel(modelToUse, false),
        });
      };

      const canResetStale = (resp, usedPrev) =>
        !resp.ok && !resp.isTimeout && Boolean(usedPrev) && (resp.status === 404 || resp.status === 400) && typeof inputPayload === 'string';

      let usedPrev = prevInteraction;
      const canFallback = Boolean(fallbackModel && activeModel !== fallbackModel);
      // Reserve headroom for fallback if primary model is slow
      const primaryCap = canFallback ? Math.min(GEMINI_PER_CALL_CAP_MS, Math.floor(budgetMs * 0.55)) : GEMINI_PER_CALL_CAP_MS;
      let resp = await invoke(activeModel, usedPrev, primaryCap);

      // Stale previous_interaction_id recovery on primary model
      if (canResetStale(resp, usedPrev)) {
        prevId = undefined;
        usedPrev = undefined;
        resp = await invoke(activeModel, undefined, primaryCap);
      }

      // Automatic fallback model on 429 / 503 / timeout
      if (!resp.ok && (resp.status === 429 || resp.status === 503 || resp.isTimeout) && canFallback) {
        activeModel = fallbackModel;
        resp = await invoke(activeModel, usedPrev, GEMINI_PER_CALL_CAP_MS);
        // Also recover if the fallback model rejects a stale previous_interaction_id
        if (canResetStale(resp, usedPrev)) {
          prevId = undefined;
          usedPrev = undefined;
          resp = await invoke(activeModel, undefined, GEMINI_PER_CALL_CAP_MS);
        }
      }

      if (!resp.ok) {
        if (resp.isTimeout) throw makeTimeoutError();
        const msg = resp.data?.error?.message || `Gemini HTTP ${resp.status}`;
        throw Object.assign(new Error(msg), { status: resp.status });
      }
      return resp.data;
    };

    const datasetCache = new Map();
    const loadDatasetForYear = async (yr) => {
      const key = Number(yr) || defaultYear;
      if (datasetCache.has(key)) return datasetCache.get(key);
      const loaded = await loadScopedDatasetForEmail(key, boundUser);
      datasetCache.set(key, loaded);
      return loaded;
    };

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const interaction = await callWithResilience(currentInput, prevId);
      lastInteractionId = interaction?.id || lastInteractionId;
      const fnCalls = extractFunctionCalls(interaction);
      if (!fnCalls.length || round === MAX_TOOL_ROUNDS) {
        const answer = extractModelOutputText(interaction)
          || 'Xin lỗi, tôi chưa tổng hợp được câu trả lời cho yêu cầu này. Anh/chị vui lòng đặt câu hỏi cụ thể hơn.';
        return { answer, interactionId: lastInteractionId, modelUsed: activeModel, toolsUsed };
      }

      const fnResults = [];
      for (const fc of fnCalls) {
        toolsUsed.push(fc.name);
        let resultObj;
        try {
          resultObj = await executeBotTool(fc.name, fc.arguments || {}, {
            boundUser,
            securityPolicy: policy,
            defaultYear,
            loadDatasetForYear,
            docsDir,
          });
        } catch (err) {
          resultObj = { error: err?.message || 'Lỗi khi tra cứu dữ liệu.' };
        }
        fnResults.push({
          type: 'function_result',
          name: fc.name,
          call_id: fc.id,
          result: [{ type: 'text', text: JSON.stringify(resultObj) }],
        });
      }

      prevId = interaction.id;
      currentInput = fnResults;
    }

    return {
      answer: 'Hệ thống cần quá nhiều bước tra cứu. Anh/chị vui lòng chia nhỏ câu hỏi giúp tôi.',
      interactionId: lastInteractionId,
      modelUsed: activeModel,
      toolsUsed,
    };
  }

  return {
    async getAdminConfig() {
      const cfg = await loadConfig();
      return sanitizeBotConfigForAdmin(cfg);
    },

    async saveAdminConfig(patch, actorEmail) {
      const cur = await loadConfig();
      const next = mergeBotConfigUpdate(cur, patch, actorEmail);
      await saveConfig(next);
      if (logAudit) {
        await logAudit({
          action: 'UPDATE_BOT_CONFIG',
          actorEmail,
          actorRole: 'admin',
          target: 'botConfig/settings',
          summary: `Cập nhật cấu hình Bot (Bật=${next.enabled}, TG=${next.telegram.enabled}, Zalo=${next.zalo.enabled}, ${next.approvedChats.length} nhóm duyệt)`,
        });
      }
      return sanitizeBotConfigForAdmin(next);
    },

    async registerWebhook({ platform, baseUrl, actorEmail }) {
      if (platform !== 'telegram' && platform !== 'zalo') {
        throw Object.assign(new Error('Nền tảng không hợp lệ (chỉ hỗ trợ telegram hoặc zalo).'), { status: 400 });
      }
      const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
      if (!/^https:\/\/[^/\s]+/i.test(cleanBase)) {
        throw Object.assign(new Error('Địa chỉ máy chủ Webhook phải dùng HTTPS công khai (vd: https://bcvdt-kv7.cloud.run).'), { status: 400 });
      }

      const cfg = await loadConfig();
      const secrets = getEffectiveSecrets(cfg);
      const token = platform === 'zalo' ? secrets.zaloToken : secrets.telegramToken;
      if (!token) {
        throw Object.assign(new Error(`Chưa nhập Mã Bot ${platform === 'zalo' ? 'Zalo' : 'Telegram'}.`), { status: 400 });
      }

      // 1. Verify token via getMe
      const me = await callPlatformApi(platform, token, 'getMe', null, 'GET');
      if (!me.ok) {
        throw Object.assign(
          new Error(`Mã Bot ${platform === 'zalo' ? 'Zalo' : 'Telegram'} không hợp lệ (${me.data?.description || me.status}).`),
          { status: 400 }
        );
      }

      // 2. Persist ONLY webhookSecret & bot identity BEFORE calling setWebhook so Zalo verification ping succeeds
      const secret = cfg[platform].webhookSecret || `${platform === 'zalo' ? 'zls' : 'tgs'}_${crypto.randomBytes(16).toString('hex')}`;
      const webhookUrl = `${cleanBase}/api/webhooks/${platform}`;
      cfg[platform].webhookSecret = secret;

      if (platform === 'telegram') {
        cfg.telegram.botUsername = String(me.data?.result?.username || cfg.telegram.botUsername || '').replace(/^@/, '');
      } else {
        cfg.zalo.botName = String(me.data?.result?.display_name || cfg.zalo.botName || '').trim();
        cfg.zalo.botAccountName = String(me.data?.result?.account_name || cfg.zalo.botAccountName || '').trim();
      }
      cfg.updatedAt = new Date().toISOString();
      cfg.updatedBy = normEmail(actorEmail);
      await saveConfig(cfg);

      // 3. Call setWebhook on platform and verify Zalo verification.ok before marking registered
      const setRes = await callPlatformApi(platform, token, 'setWebhook', {
        url: webhookUrl,
        secret_token: secret,
      }, 'POST');
      if (!setRes.ok) {
        throw Object.assign(
          new Error(`Đăng ký Webhook ${platform === 'zalo' ? 'Zalo' : 'Telegram'} thất bại: ${setRes.data?.description || setRes.status}`),
          { status: 502 }
        );
      }
      const verification = setRes.data?.result?.verification || null;
      if (platform === 'zalo' && verification && verification.ok === false) {
        throw Object.assign(
          new Error(`Zalo không xác minh được Webhook (${verification.outcome || 'failed'}): ${verification.hint || 'Kiểm tra lại địa chỉ HTTPS.'}`),
          { status: 502 }
        );
      }

      // 4. Persist webhookUrl & enabled ONLY after verification succeeds
      cfg[platform].webhookUrl = webhookUrl;
      cfg[platform].enabled = true;
      cfg.updatedAt = new Date().toISOString();
      cfg.updatedBy = normEmail(actorEmail);
      await saveConfig(cfg);

      if (logAudit) {
        await logAudit({
          action: 'REGISTER_BOT_WEBHOOK',
          actorEmail,
          actorRole: 'admin',
          target: `webhook/${platform}`,
          summary: `Kích hoạt Webhook ${platform} (${platform === 'telegram' ? `@${cfg.telegram.botUsername}` : cfg.zalo.botName})`,
        });
      }

      return {
        ok: true,
        platform,
        botInfo: platform === 'telegram'
          ? { username: cfg.telegram.botUsername }
          : { displayName: cfg.zalo.botName, accountName: cfg.zalo.botAccountName },
        webhookUrl,
        verification,
        config: sanitizeBotConfigForAdmin(cfg),
      };
    },

    async testGeminiConnection() {
      const cfg = await loadConfig();
      const { geminiApiKey } = getEffectiveSecrets(cfg);
      if (!geminiApiKey) {
        throw Object.assign(new Error('Chưa nhập Gemini API Key.'), { status: 400 });
      }
      const primaryModel = cfg.gemini.model || DEFAULT_GEMINI_MODEL;
      const fallbackModel = cfg.gemini.fallbackModel || DEFAULT_GEMINI_FALLBACK_MODEL;
      let usedModel = primaryModel;
      let resp = await callGeminiInteraction({
        apiKey: geminiApiKey,
        model: primaryModel,
        input: 'Trả lời ngắn gọn đúng 1 câu: Kết nối Gemini BCVDT thành công.',
        tools: [],
        systemInstruction: 'Trả lời bằng tiếng Việt ngắn gọn.',
        remainingMs: 18_000,
        thinkingLevel: resolveThinkingLevel(primaryModel, true),
      });
      if (!resp.ok && (resp.isTimeout || resp.status === 429 || resp.status === 503) && fallbackModel && fallbackModel !== primaryModel) {
        usedModel = fallbackModel;
        resp = await callGeminiInteraction({
          apiKey: geminiApiKey,
          model: fallbackModel,
          input: 'Trả lời ngắn gọn đúng 1 câu: Kết nối Gemini BCVDT thành công.',
          tools: [],
          systemInstruction: 'Trả lời bằng tiếng Việt ngắn gọn.',
          remainingMs: 15_000,
          thinkingLevel: resolveThinkingLevel(fallbackModel, true),
        });
      }
      if (!resp.ok) {
        if (resp.isTimeout) {
          throw Object.assign(
            new Error('Gemini AI phản hồi quá thời gian chờ. Anh/chị vui lòng bấm kiểm tra lại sau ít giây (hoặc chọn model gemini-3.5-flash-lite).'),
            { status: 504, code: 'TIMEOUT_BUDGET' }
          );
        }
        throw Object.assign(
          new Error(`Kết nối Gemini thất bại (${resp.status}): ${resp.data?.error?.message || 'Kiểm tra lại API Key.'}`),
          { status: 400 }
        );
      }
      return {
        ok: true,
        model: usedModel,
        reply: extractModelOutputText(resp.data) || 'Kết nối thành công.',
      };
    },

    async approvePendingChat({ platform, chatId, boundEmail, defaultYear, title, action = 'approve', actorEmail }) {
      const cfg = await loadConfig();
      const cid = String(chatId || '').trim();
      const plat = platform === 'zalo' ? 'zalo' : (platform === 'telegram' ? 'telegram' : '');
      if (!plat || !cid) throw Object.assign(new Error('Thiếu thông tin nền tảng hoặc mã nhóm.'), { status: 400 });

      const pending = cfg.pendingChats.find((x) => x.platform === plat && x.chatId === cid);
      cfg.pendingChats = cfg.pendingChats.filter((x) => !(x.platform === plat && x.chatId === cid));

      if (action === 'approve') {
        const email = normEmail(boundEmail || cfg.defaultBoundEmail);
        if (!email) throw Object.assign(new Error('Vui lòng chọn tài khoản Gmail phân quyền cho nhóm này.'), { status: 400 });
        const ac = await getAccessControl();
        const exists = (ac?.users || []).find((u) => normEmail(u.email) === email && u.active !== false);
        if (!exists) {
          throw Object.assign(new Error(`Tài khoản ${email} chưa có trong danh sách RBAC BCVDT hoặc đang bị khóa.`), { status: 400 });
        }
        const entry = {
          platform: plat,
          chatId: cid,
          chatType: pending?.chatType || 'group',
          title: String(title || pending?.title || `${plat === 'zalo' ? 'Nhóm Zalo' : 'Nhóm Telegram'} ${cid.slice(0, 12)}`).trim().slice(0, 120),
          boundEmail: email,
          defaultYear: Number(defaultYear) || cfg.defaultYear || 2026,
          active: true,
          approvedAt: new Date().toISOString(),
          approvedBy: normEmail(actorEmail),
        };
        cfg.approvedChats = [
          ...cfg.approvedChats.filter((x) => !(x.platform === plat && x.chatId === cid)),
          entry,
        ];
      }

      cfg.updatedAt = new Date().toISOString();
      cfg.updatedBy = normEmail(actorEmail);
      await saveConfig(cfg);

      if (logAudit) {
        await logAudit({
          action: action === 'approve' ? 'APPROVE_BOT_CHAT' : 'DISMISS_BOT_CHAT',
          actorEmail,
          actorRole: 'admin',
          target: `${plat}:${cid}`,
          summary: action === 'approve' ? `Duyệt nhóm ${plat}:${cid} gắn quyền ${normEmail(boundEmail || cfg.defaultBoundEmail)}` : `Bỏ qua yêu cầu ${plat}:${cid}`,
        });
      }
      return sanitizeBotConfigForAdmin(cfg);
    },

    async runAdminTestQuery({ email, year, question, actorEmail }) {
      const q = String(question || '').trim();
      if (!q) throw Object.assign(new Error('Vui lòng nhập câu hỏi thử nghiệm.'), { status: 400 });
      const cfg = await loadConfig();
      const targetEmail = normEmail(email || cfg.defaultBoundEmail || actorEmail);
      const ac = await getAccessControl();
      const rbacEntry = (ac?.users || []).find((u) => normEmail(u.email) === targetEmail);
      const boundUser = buildBoundUserObject(rbacEntry);
      if (!boundUser) {
        throw Object.assign(new Error(`Tài khoản ${targetEmail} chưa được cấp quyền hoặc đang bị khóa trên BCVDT.`), { status: 403 });
      }
      const res = await runGeminiAgent({
        cfg,
        platform: 'telegram',
        boundUser,
        defaultYear: Number(year) || cfg.defaultYear || 2026,
        question: q,
        previousInteractionId: undefined,
        budgetMs: GEMINI_ADMIN_TEST_BUDGET_MS,
      });
      return {
        ok: true,
        boundEmail: boundUser.email,
        role: boundUser.role,
        modelUsed: res.modelUsed,
        toolsUsed: Array.from(new Set(res.toolsUsed)),
        answer: res.answer,
      };
    },

    async handleWebhook(platform, headers = {}, body = {}) {
      if (platform !== 'telegram' && platform !== 'zalo') {
        return { status: 404, body: { error: 'Unknown webhook platform' } };
      }

      const cfg = await loadConfig();
      const expectedSecret = cfg[platform]?.webhookSecret || '';
      const headerName = platform === 'zalo' ? 'x-bot-api-secret-token' : 'x-telegram-bot-api-secret-token';
      const providedSecret = headers[headerName] || headers[headerName.toUpperCase()] || '';
      if (!verifySecretHeader(providedSecret, expectedSecret)) {
        return { status: 403, body: { error: 'Invalid webhook secret' } };
      }

      // Fast-ack verification ping (e.g., Zalo setWebhook / testWebhook with empty or non-message body)
      const parsed = platform === 'zalo'
        ? parseZaloUpdate(body, { displayName: cfg.zalo.botName, accountName: cfg.zalo.botAccountName })
        : parseTelegramUpdate(body, cfg.telegram.botUsername);

      if (!parsed) {
        return { status: 200, body: { ok: true, message: 'Success' } };
      }

      const secrets = getEffectiveSecrets(cfg);
      const botToken = platform === 'zalo' ? secrets.zaloToken : secrets.telegramToken;

      // Handle /id even before whitelist approval (exempt from kill switch so Admin can onboard groups)
      if (parsed.command === 'id') {
        if (await checkAndMarkDedup(platform, parsed.updateKey)) {
          return { status: 200, body: { ok: true, dedup: true, message: 'Success' } };
        }
        const existingApproved = cfg.approvedChats.find(
          (c) => c.platform === platform && c.chatId === parsed.chatId && c.active !== false
        );
        if (!existingApproved) {
          const updatedPending = [
            {
              platform,
              chatId: parsed.chatId,
              chatType: parsed.chatType,
              title: parsed.chatTitle,
              lastSenderName: parsed.senderName,
              lastSeenAt: new Date().toISOString(),
            },
            ...cfg.pendingChats.filter((x) => !(x.platform === platform && x.chatId === parsed.chatId)),
          ].slice(0, 30);
          cfg.pendingChats = updatedPending;
          await saveConfig(cfg);
        }
        const statusMsg = existingApproved
          ? `✅ Nhóm/tài khoản này ĐÃ ĐƯỢC DUYỆT (gắn quyền: ${existingApproved.boundEmail}, niên độ ${existingApproved.defaultYear}).`
          : '⏳ Đã ghi nhận vào danh sách Chờ duyệt trên web BCVDT (Quản trị → Tab 6. Trợ lý Bot Chat). Vui lòng báo Quản trị viên bấm "Cho phép".';
        await sendPlatformText(
          platform,
          botToken,
          parsed.chatId,
          `Mã hội thoại (${platform === 'zalo' ? 'Zalo' : 'Telegram'}): ${parsed.chatId}\nTên: ${parsed.chatTitle}\n${statusMsg}`
        );
        return { status: 200, body: { ok: true, message: 'Success' } };
      }

      // Gate enabled / trigger / whitelist BEFORE Firestore botDedup to avoid burning Firestore reads on ignored chatter
      if (!cfg.enabled || !cfg[platform]?.enabled) {
        return { status: 200, body: { ok: true, paused: true, message: 'Success' } };
      }

      if (!parsed.isTriggered) {
        return { status: 200, body: { ok: true, ignored: 'not_triggered', message: 'Success' } };
      }

      const approved = cfg.approvedChats.find(
        (c) => c.platform === platform && c.chatId === parsed.chatId && c.active !== false
      );
      if (!approved) {
        if (parsed.chatType === 'private') {
          if (await checkAndMarkDedup(platform, parsed.updateKey)) {
            return { status: 200, body: { ok: true, dedup: true, message: 'Success' } };
          }
          await sendPlatformText(
            platform,
            botToken,
            parsed.chatId,
            'Tài khoản/nhóm chat này chưa được cấp quyền sử dụng Trợ lý BCVDT. Hãy nhắn /id để lấy mã gửi Quản trị viên duyệt.'
          );
        }
        return { status: 200, body: { ok: true, ignored: 'not_approved', message: 'Success' } };
      }

      // 2-tier dedup (RAM + Firestore) only for actionable messages
      if (await checkAndMarkDedup(platform, parsed.updateKey)) {
        return { status: 200, body: { ok: true, dedup: true, message: 'Success' } };
      }

      const sessionDocId = `${platform}_${safeDocIdPart(parsed.chatId, 96)}`;

      // Quick commands (zero Gemini quota)
      if (parsed.command === 'help' || parsed.command === 'start') {
        const helpText = [
          'Trợ lý BCVDT (KBNN Khu vực VII) — Chế độ chỉ đọc, tra cứu số liệu & văn bản.',
          'Cách hỏi trong nhóm: @tag tên bot hoặc gõ /hoi <câu hỏi>.',
          'Ví dụ câu hỏi:',
          '- Tiến độ giải ngân năm 2026 hiện tại đạt bao nhiêu %?',
          '- Top 5 dự án còn tồn kế hoạch vốn lớn nhất?',
          '- Tình hình dư tạm ứng quá hạn từ 9 tháng trở lên?',
          '- Hồ sơ tạm ứng vốn đầu tư công theo NĐ 254 cần những gì?',
          'Lệnh nhanh: /id (xem mã nhóm), /reset (làm mới hội thoại), /help (hướng dẫn).',
        ].join('\n');
        await sendPlatformText(platform, botToken, parsed.chatId, helpText);
        return { status: 200, body: { ok: true, message: 'Success' } };
      }

      if (parsed.command === 'reset' || parsed.command === 'moi') {
        if (fsDelete) await fsDelete('botSessions', sessionDocId).catch(() => {});
        await sendPlatformText(platform, botToken, parsed.chatId, 'Đã làm mới mạch hội thoại. Anh/chị có thể đặt câu hỏi mới.');
        return { status: 200, body: { ok: true, message: 'Success' } };
      }

      const question = parsed.questionText || parsed.cleanText;
      if (!question) {
        await sendPlatformText(platform, botToken, parsed.chatId, 'Anh/chị vui lòng nhập nội dung câu hỏi sau tên bot hoặc sau lệnh /hoi.');
        return { status: 200, body: { ok: true, message: 'Success' } };
      }

      // Per-chat hourly rate limit
      const maxPerHour = cfg.securityPolicy?.rateLimitPerChatPerHour || DEFAULT_SECURITY_POLICY.rateLimitPerChatPerHour;
      if (!checkRateLimit(platform, parsed.chatId, maxPerHour)) {
        await sendPlatformText(
          platform,
          botToken,
          parsed.chatId,
          `Nhóm đã đạt giới hạn ${maxPerHour} câu hỏi/giờ để bảo vệ hạn mức miễn phí. Vui lòng thử lại sau ít phút.`
        );
        return { status: 200, body: { ok: true, rateLimited: true, message: 'Success' } };
      }

      // Load bound RBAC user from accessControl/settings
      const ac = await getAccessControl();
      const rbacEntry = (ac?.users || []).find((u) => normEmail(u.email) === normEmail(approved.boundEmail));
      const boundUser = buildBoundUserObject(rbacEntry);
      if (!boundUser) {
        await sendPlatformText(
          platform,
          botToken,
          parsed.chatId,
          'Tài khoản Gmail gắn với nhóm chat đang bị khóa hoặc chưa được phân quyền trên BCVDT. Vui lòng báo Quản trị viên kiểm tra.'
        );
        return { status: 200, body: { ok: true, message: 'Success' } };
      }

      await sendTypingIndicator(platform, botToken, parsed.chatId);

      // Load recent session if valid (< 4h and same boundEmail)
      let prevInteractionId;
      let prevTurnCount = 0;
      try {
        const sess = await fsGet('botSessions', sessionDocId);
        if (sess && sess.lastInteractionId && normEmail(sess.boundEmail) === boundUser.email) {
          const age = Date.now() - Date.parse(sess.lastInteractionAt || 0);
          if (Number.isFinite(age) && age >= 0 && age <= SESSION_MAX_AGE_MS) {
            prevInteractionId = sess.lastInteractionId;
            prevTurnCount = Number(sess.turnCount) || 0;
          }
        }
      } catch (_e) { /* start fresh */ }

      try {
        const res = await runGeminiAgent({
          cfg,
          platform,
          boundUser,
          defaultYear: approved.defaultYear || cfg.defaultYear || 2026,
          question,
          previousInteractionId: prevInteractionId,
        });

        await sendPlatformText(platform, botToken, parsed.chatId, res.answer);

        if (res.interactionId) {
          await fsSet('botSessions', sessionDocId, {
            platform,
            chatId: parsed.chatId,
            lastInteractionId: res.interactionId,
            lastInteractionAt: new Date().toISOString(),
            boundEmail: boundUser.email,
            turnCount: prevTurnCount + 1,
          }).catch(() => {});
        }

        if (logAudit) {
          await logAudit({
            action: 'BOT_QUERY',
            actorEmail: boundUser.email,
            actorRole: boundUser.role,
            fiscalYear: approved.defaultYear || cfg.defaultYear || 2026,
            target: `${platform}:${parsed.chatId}`,
            summary: `[${platform}] ${parsed.senderName}: ${question.slice(0, 120)} (tools: ${Array.from(new Set(res.toolsUsed)).join(', ') || 'none'})`,
          });
        }
      } catch (err) {
        const userMsg = err?.code === 'TIMEOUT_BUDGET' || err?.name === 'TimeoutError'
          ? 'Hệ thống đang bận hoặc xử lý lâu hơn dự kiến. Anh/chị vui lòng thử lại sau ít giây.'
          : 'Không thể xử lý câu hỏi lúc này do lỗi kết nối AI tạm thời. Anh/chị vui lòng thử lại sau.';
        await sendPlatformText(platform, botToken, parsed.chatId, userMsg).catch(() => {});
      }

      return { status: 200, body: { ok: true, message: 'Success' } };
    },
  };
}
