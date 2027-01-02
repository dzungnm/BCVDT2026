# BCVDT Telegram & Zalo Gemini Read-Only Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-cost, read-only Telegram & Zalo Q&A bot inside BCVDT's existing Node.js 22 Cloud Run backend powered by Gemini Interactions API Function Calling, strict Gmail-bound RBAC + KBNN security guardrails, a beginner-friendly 4-step Admin UI wizard, and a step-by-step setup guide.

**Architecture:** Three focused zero-dependency ES modules (`lib/legal-docs-index.js`, `lib/bot-tools.js`, `lib/chat-bot.js`) plug cleanly into `server.js` for public webhook endpoints (`POST /api/webhooks/telegram`, `POST /api/webhooks/zalo`) and Admin-only config/test endpoints (`/api/admin/bot-*`). All bot secrets, approved/pending chats, sessions, and dedup markers live in server-only Firestore collections (`botConfig`, `botSessions`, `botDedup`) already protected by the default-deny rule in `firestore.rules`. Admin Tab 6 (`6. Trợ lý Bot Chat`) in `public/index.html` and `public/app.js` exposes a non-technical 4-step wizard, emergency kill switch, per-category data switches, 1-click webhook registration, `/id` group approval, and an in-browser test chat box.

**Tech Stack:** Node.js 22 ESM (zero npm dependencies, native `fetch`, `node:crypto`, `node:test`), Firestore REST API, Gemini Interactions API v1 (`gemini-helium` + fallback `gemini-3.5-flash-lite`), Telegram Bot API, Zalo Bot Platform API (`bot-api.zaloplatforms.com`), vanilla HTML/CSS/JS frontend.

**Spec:** `docs/superpowers/specs/2027-01-02-chat-bot-gemini-design.md`

## Global Constraints

- **Node.js >= 22, zero npm dependencies** — keep `package.json` dependency-free; use native `fetch`, `crypto`, `fs`, `path`.
- **Immutable files/functions** — NEVER modify `rebuildProjectsFromLedger` in `lib/processors.js` and NEVER modify `lib/offline-builder.js`.
- **Existing tests stay green** — all 32 existing tests in `tests/*.test.mjs` must continue passing without regression.
- **No secrets in responses, logs, or git** — `GET /api/admin/bot-config` returns only masked secrets (`configured` + `masked`); never log API keys, bot tokens, or webhook secrets; never commit raw data or credentials.
- **Strict RBAC & KBNN data guardrails** — every dataset query runs through `scopeDatasetForUser(merged, boundUser)`; non-Admins can only query `active` fiscal years; `blockTabmisAlways` defaults to `true` (hard-blocks Tabmis even for Admin chats); default `securityPolicy` enables `allowLegalDocs: true`, `allowDisbursement: true`, `allowAdvances: true`, `allowReconcile: false`, `rateLimitPerChatPerHour: 30`.
- **Exact accounting units & formulas** — `projects` values are in Triệu đồng; `advance_groups` values are in exact VND and must be aged via `deriveAdvanceSummaryFromGroups` (defaulting `asOfDate` to `advance_baseline.refDate || meta.advance_ref_date`) then converted to Triệu đồng (`/ 1e6`); display `—` (never `#DIV/0!`) when `KHV = 0`; keep Chủ đầu tư separate from 11 disbursement units (`ALL`, `nv1`, `nv3`, `nv4`, `gd1..gd8`).
- **Synchronous Cloud Run webhook lifecycle** — run within the HTTP request with a 18s total Gemini timeout budget and 2-tier dedup (RAM LRU 10m + Firestore `botDedup` 15m); return `200 OK` in `< 50ms` on verification pings and quick commands.
- **Platform message limits** — chunk replies at ≤ 3,900 chars for Telegram and ≤ 1,900 chars for Zalo (`sendMessage` limit 2,000 chars); plain text preferred to prevent Markdown formatting crashes on project codes.

## Review Focus

1. **Zalo group classification & reply target**: Payload with missing/unexpected `chat_type` or `chat.id` starting with `zgr-` (or `chat.id !== from.id`) must classify as `'group'` and ALWAYS send replies to `chat.id`, never `from.id`. *(Pinned in Task 3)*
2. **Secret preservation on Admin save**: `PUT /api/admin/bot-config` receiving empty strings or masked placeholders (`AIza...xxxx`) must preserve existing Firestore secrets, only overwriting on new non-masked values or explicit `clear*` flags. *(Pinned in Task 3 & Task 4)*
3. **Expired Gemini interaction / changed `boundEmail` recovery**: When `previous_interaction_id` returns HTTP 400/404 or `boundEmail` changed, reset session and retry once cleanly without leaking raw API errors to users. *(Pinned in Task 3)*
4. **Closed-year fallback & 3-layer reconcile/Tabmis blocking**: Non-Admin chats whose `defaultYear` is closed must fall back to the newest `active` year; `leader` chats without `reconcile` tab never receive `get_reconcile_summary`; Tabmis stays blocked when `blockTabmisAlways: true` even for Admin chats. *(Pinned in Task 2 & Task 4)*
5. **Zalo verification ping & retried duplicate webhook**: Empty/non-message verification POST with valid `X-Bot-Api-Secret-Token` returns `200 { ok: true, message: "Success" }` immediately (invalid secret returns `403`); duplicate `updateKey` across RAM or Firestore dedup skips Gemini and returns `200` with `dedup: true`. *(Pinned in Task 3 & Task 4)*

---

### Task 1: Legal Documents Search Index (`lib/legal-docs-index.js`)

**Files:**
- Create: `lib/legal-docs-index.js`
- Test: `tests/chat-bot.test.mjs`

**Interfaces:**
- Consumes: `public/docs/nd254-von-dau-tu.html`, `public/docs/nd347-tthc-kbnn.html`, `public/docs/cv3545-2888-ke-toan-kbnn.html`
- Produces:
  - `stripVietnameseTones(str: string): string`
  - `loadLegalDocsIndex(docsDir?: string): Array<{ docKey: 'nd254' | 'nd347' | 'cv3545', docTitle: string, sectionId: string, heading: string, sourceTag: string, text: string, normHeading: string, normText: string }>`
  - `searchLegalDocs(query: string, opts?: { doc?: 'all' | 'nd254' | 'nd347' | 'cv3545', limit?: number, maxChars?: number, docsDir?: string }): { query: string, docFilter: string, totalMatches: number, matches: Array<{ docKey: string, docTitle: string, heading: string, sourceTag: string, excerpt: string, score: number }> }`

- [ ] **Step 1: Write failing tests in `tests/chat-bot.test.mjs`**

Create `tests/chat-bot.test.mjs` using `node:test` and `node:assert/strict` with tests:
- `Task 1: stripVietnameseTones normalizes accented Vietnamese and đ/Đ` — asserts `stripVietnameseTones('Tạm ứng Đầu tư công - ĐBHC') === 'tam ung dau tu cong - dbhc'`.
- `Task 1: searchLegalDocs indexes all 3 public/docs HTML files and returns relevant bounded excerpts` — asserts:
  - `loadLegalDocsIndex()` returns sections covering all three keys `nd254`, `nd347`, `cv3545` with zero residual `<script>`/`<style>`/`<tag>` markup.
  - `searchLegalDocs('tạm ứng vốn đầu tư')` returns `matches.length >= 1` and `<= 4`, top match includes `nd254`, every `excerpt.length <= 1800`.
  - `searchLegalDocs('hạch toán', { doc: 'cv3545', limit: 2 })` returns only `docKey === 'cv3545'` matches (`<= 2`).
  - `searchLegalDocs('khong_ton_tai_xyz_999')` returns `matches: []` and `totalMatches: 0`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/chat-bot.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../lib/legal-docs-index.js`.

- [ ] **Step 3: Implement `lib/legal-docs-index.js`**

Implement:
- `stripVietnameseTones(str)` using Unicode `NFD` decomposition, diacritic removal (`[\u0300-\u036f]`), `đ/Đ -> d`, lowercasing, and whitespace collapsing.
- HTML entity decoder + tag stripper (`<style>`, `<script>`, `<nav>` stripped first; block tags replaced with newlines; HTML entities `&nbsp;`, `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#...;` decoded).
- `loadLegalDocsIndex(docsDir)` parsing each `<section ...>...</section>` block (falling back to whole `<main>`/`<body>` if no `<section>` tags exist), extracting `<h2>`/`<h3>` as `heading` and `<span class="src">` as `sourceTag`, caching by resolved `docsDir`.
- `searchLegalDocs(query, opts)` tokenizing normalized query words (len >= 2 or numeric codes like `254`, `347`, `3545`, `9251`), scoring phrase match + heading hits (3x weight) + body hits, clipping best window around first hit to `maxChars` (default `1800`), returning up to `limit` (default `4`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/chat-bot.test.mjs`
Expected: PASS (all Task 1 tests pass).

- [ ] **Step 5: Commit**

```bash
git add lib/legal-docs-index.js tests/chat-bot.test.mjs
git commit -m "feat(bot): add Vietnamese legal docs search index for ND254, ND347, CV3545"
```

---

### Task 2: Read-Only BCVDT Tool Suite & RBAC/Policy Gating (`lib/bot-tools.js`)

**Files:**
- Create: `lib/bot-tools.js`
- Test: `tests/chat-bot.test.mjs`

**Interfaces:**
- Consumes:
  - `lib/legal-docs-index.js`: `stripVietnameseTones`, `searchLegalDocs`
  - `lib/processors.js`: `UNIT_LABELS`, `normalizeUnitCode`, `deriveAdvanceSummaryFromGroups`, `fmtDateISO`
- Produces:
  - `DEFAULT_SECURITY_POLICY`: `{ allowLegalDocs: true, allowDisbursement: true, allowAdvances: true, allowReconcile: false, blockTabmisAlways: true, rateLimitPerChatPerHour: 30 }`
  - `normalizeSecurityPolicy(raw?: object): SecurityPolicy`
  - `getAvailableToolDeclarations(boundUser: object, securityPolicy: SecurityPolicy): Array<object>` (Gemini Interactions API `{ type: 'function', name, description, parameters }`)
  - `executeBotTool(name: string, args: object, ctx: { boundUser: object, securityPolicy: SecurityPolicy, defaultYear: number, loadDatasetForYear: (year: number) => Promise<{ year: number, dataset: object, availableYears: number[], fallbackFromClosedYear?: number }>, docsDir?: string }): Promise<object>`

- [ ] **Step 1: Append failing tests to `tests/chat-bot.test.mjs`**

Add tests covering:
- `Task 2: getAvailableToolDeclarations enforces securityPolicy toggles and leader reconcile RBAC` — asserts:
  - Default policy (`allowReconcile: false`) omits `get_reconcile_summary` even for `admin` and exposes the other 6 tools.
  - When `allowReconcile: true`, `leader` without `reconcile` in `allowedTabs` STILL does not receive `get_reconcile_summary`; `leader` with `allowedTabs: ['dashboard', 'reconcile']` or `admin` DOES receive it.
  - Turning `allowDisbursement: false` removes `get_overview_kpi`, `search_projects`, `get_investor_summary`, `get_unit_comparison`.
- `Task 2: get_overview_kpi, search_projects, get_investor_summary, get_unit_comparison compute exact figures without #DIV/0! and keep CĐT separate from 11 disbursement units` — asserts:
  - Zero-KHV project yields `pct: null` (never `NaN`/`Infinity`).
  - `search_projects` finds accented Vietnamese project names using unaccented query, respects `filter: 'slow' | 'zero_khv' | 'has_khvkd' | 'top_remaining'` and clamps `limit <= 20`.
  - `get_unit_comparison` follows canonical order (`ALL`, `nv1`, `nv3`, `nv4`, `gd1..gd8`) and only includes units present in scoped dataset.
- `Task 2: get_advances_report uses deriveAdvanceSummaryFromGroups with baseline refDate default and converts exact VND to Triệu đồng` — asserts:
  - Default `asOfDate` equals `dataset.advance_baseline.refDate` (`'2026-12-07'`), returning `totalOpenMillion` matching `Math.round((vnd / 1e6) * 100) / 100`, hiding zero-balance groups, and recalculating aging buckets when explicit `asOfDate: '2027-06-01'` is passed.
- `Task 2: get_reconcile_summary hard-blocks Tabmis when blockTabmisAlways is true (even for Admin) and rejects unauthorized leader calls` — *(Review Focus #4)* — asserts:
  - Calling `executeBotTool('get_reconcile_summary', ...)` with `allowReconcile: false` returns `{ blocked: true, reason: ... }`.
  - Calling with `allowReconcile: true`, `blockTabmisAlways: true`, and `boundUser.isAdmin === true` returns ĐTKB ↔ THBC rows only, with `tabmis` absent and `tabmisBlocked: true`.
  - Calling with `boundUser.isLeader === true` and `allowedTabs: ['dashboard', 'reports']` returns `{ blocked: true }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/chat-bot.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../lib/bot-tools.js`.

- [ ] **Step 3: Implement `lib/bot-tools.js`**

Implement:
- Exact schemas for all 7 tools matching Section 5.4 of the spec: `get_overview_kpi`, `search_projects`, `get_investor_summary`, `get_unit_comparison`, `get_advances_report`, `get_reconcile_summary`, `search_legal_docs`.
- `normalizeSecurityPolicy(raw)` defaulting to `{ allowLegalDocs: true, allowDisbursement: true, allowAdvances: true, allowReconcile: false, blockTabmisAlways: true, rateLimitPerChatPerHour: 30 }` (clamping `rateLimitPerChatPerHour` to `1..500`).
- `canUseTool(name, boundUser, policy)` shared by both `getAvailableToolDeclarations` and `executeBotTool` (defense in depth — never rely solely on Gemini omitting a tool).
- Tool implementations:
  - All numbers rounded cleanly (`round2`), `pct = khv > 0 ? round2((tt / khv) * 100) : null`.
  - `get_advances_report`: resolves `asOfDate = args.asOfDate || dataset.advance_baseline?.refDate || dataset.meta?.advance_ref_date || todayVN()`, runs `deriveAdvanceSummaryFromGroups(dataset.advance_groups || [], asOfDate, resolvedYear)` when `advance_groups` has entries (falling back to `dataset.advance_summary` if only summary exists), filters out `duHienTai <= 0`, supports `ageBucket` (`'u3' | '3_6' | '6_9' | 'o9'`), `ndkt9251Only`, `query`, and returns both `Million` (`vnd / 1e6`) and `Vnd` totals plus top `limit` (default 10, max 20) items.
  - `get_reconcile_summary`: returns ĐTKB vs THBC discrepancy summary; strips all Tabmis fields whenever `policy.blockTabmisAlways !== false || !boundUser.isAdmin`.
  - `search_legal_docs`: delegates directly to `searchLegalDocs` from `lib/legal-docs-index.js`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/chat-bot.test.mjs`
Expected: PASS (Task 1 + Task 2 tests pass).

- [ ] **Step 5: Commit**

```bash
git add lib/bot-tools.js tests/chat-bot.test.mjs
git commit -m "feat(bot): implement 7 read-only BCVDT query tools with RBAC and Tabmis hard-block"
```

---

### Task 3: Chat Bot Core Engine, Webhook Parsers, Dedup & Gemini Interactions Loop (`lib/chat-bot.js`)

**Files:**
- Create: `lib/chat-bot.js`
- Test: `tests/chat-bot.test.mjs`

**Interfaces:**
- Consumes:
  - `lib/bot-tools.js`: `DEFAULT_SECURITY_POLICY`, `normalizeSecurityPolicy`, `getAvailableToolDeclarations`, `executeBotTool`
- Produces:
  - `DEFAULT_GEMINI_MODEL = 'gemini-helium'`, `DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite'`
  - `maskSecret(val: string): { configured: boolean, masked: string }`
  - `normalizeBotConfig(raw?: object): BotConfig`
  - `mergeBotConfigUpdate(existing: BotConfig, patch: object, actorEmail: string): BotConfig`
  - `sanitizeBotConfigForAdmin(cfg: BotConfig): object` (never contains raw keys/tokens/webhookSecrets)
  - `verifySecretHeader(provided: string, expected: string): boolean` (constant-time `crypto.timingSafeEqual`)
  - `parseTelegramUpdate(body: object, botUsername?: string): NormalizedIncoming | null`
  - `parseZaloUpdate(body: object, botMeta?: { displayName?: string, accountName?: string }): NormalizedIncoming | null`
  - `chunkChatMessage(text: string, maxLen: number): string[]`
  - `createBotController(deps: { fsGet, fsSet, fsDelete, fsListCollection, getAccessControl, loadScopedDatasetForEmail, logAudit, fetchImpl?, docsDir? }): { getAdminConfig, saveAdminConfig, registerWebhook, testGeminiConnection, approvePendingChat, runAdminTestQuery, handleWebhook }`

- [ ] **Step 1: Append failing tests to `tests/chat-bot.test.mjs`**

Add tests covering all core behaviors and Review Focus items #1, #2, #3, #5:
- `Task 3: maskSecret, sanitizeBotConfigForAdmin, and mergeBotConfigUpdate preserve existing secrets when blank or masked` — *(Review Focus #2)* — asserts:
  - `sanitizeBotConfigForAdmin` never leaks raw `apiKey`, `botToken`, or `webhookSecret`.
  - Passing `apiKey: ''` or `apiKey: 'AIza...9999'` keeps the stored key intact; passing `clearApiKey: true` clears it; passing a new raw key updates it.
- `Task 3: verifySecretHeader performs constant-time check and rejects empty/mismatched tokens`.
- `Task 3: parseTelegramUpdate and parseZaloUpdate normalize 1-1 & group payloads, strip @mentions, and classify Zalo zgr-/mismatched chat.id as group` — *(Review Focus #1)* — asserts:
  - Zalo `{ ok: true, result: { event_name: 'message.text.received', message: { message_id: 'm1', from: { id: 'u1', display_name: 'Lan', is_bot: false }, chat: { id: 'zgr-abc123', chat_type: '' }, text: '@Bot BCVDT KV7 /id' } } }` parses as `chatType: 'group'`, `chatId: 'zgr-abc123'`, `cleanText: '/id'`, `isCommandId: true`.
  - Zalo `from.is_bot: true` returns `null`.
  - Telegram group message without `@botUsername`, reply, or `/hoi|/ask|/id|/help|/reset` sets `isTriggered: false`; with `/hoi@bcvdt_kv7_bot tiến độ` sets `isTriggered: true` and `questionText: 'tiến độ'`.
- `Task 3: chunkChatMessage splits long Vietnamese replies cleanly at newlines within 1900 (Zalo) and 3900 (Telegram) chars`.
- `Task 3: handleWebhook handles Zalo verification ping (<50ms 200), rejects bad secret (403), deduplicates retries across RAM+Firestore, and enforces rate limit` — *(Review Focus #5)* — asserts:
  - Missing/wrong secret returns `{ status: 403 }`.
  - Empty body `{}` with valid Zalo secret returns `{ status: 200, body: { ok: true, message: 'Success' } }` without calling Gemini.
  - Sending the exact same `updateKey` twice calls mock Gemini & `sendMessage` only ONCE; second call returns `{ status: 200, body: { ok: true, dedup: true, message: 'Success' } }`.
  - Exceeding `rateLimitPerChatPerHour: 2` replies with a friendly rate-limit notice on the 3rd question without calling Gemini.
- `Task 3: handleWebhook runs Gemini Interactions API Function Calling loop, falls back to gemini-3.5-flash-lite on 429, and recovers from expired previous_interaction_id` — *(Review Focus #3)* — asserts:
  - Turn 1 returns `steps: [{ type: 'function_call', id: 'fc1', name: 'get_overview_kpi', arguments: { year: 2026 } }]`; controller executes tool, sends `input: [{ type: 'function_result', name: 'get_overview_kpi', call_id: 'fc1', result: [{ type: 'text', text: ... }] }]` with `previous_interaction_id`, `tools`, and `system_instruction` re-sent, then sends final `model_output` text to `chat.id` (NOT `from.id`).
  - On HTTP 429 from `gemini-helium`, retries with `gemini-3.5-flash-lite` and succeeds.
  - On HTTP 404 for stale `previous_interaction_id`, retries once without `previous_interaction_id` and updates `botSessions`.
- `Task 3: /id records pendingChats and unapproved group stays silent on non-/id text`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/chat-bot.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../lib/chat-bot.js`.

- [ ] **Step 3: Implement `lib/chat-bot.js`**

Implement all exported helpers and `createBotController(deps)`:
- Support env-var overrides (`process.env.GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `ZALO_BOT_TOKEN`) when Firestore value is empty.
- Build grounded Vietnamese `system_instruction` enforcing BCVDT accounting rules (never fabricate numbers; state unit `triệu đồng`/`tỷ đồng` and `asOfDate` for advances; show `—` when `KHV = 0`; distinguish CĐT vs 11 disbursement units; keep Zalo answers concise ideally ≤ 1,900 chars to save 3,000/month free quota; read-only).
- Implement 2-tier dedup: in-memory LRU `Map` (max 500 entries, 10m TTL) + `fsGet`/`fsSet` on `botDedup/{platform}_{safeKey}` (15m TTL, best-effort prune of up to 10 expired docs).
- Implement sliding-window per-chat hourly rate limiter in RAM (`Map<chatKey, number[]>`).
- Implement Gemini Interactions API v1 client (`POST https://generativelanguage.googleapis.com/v1/interactions`) with `AbortSignal.timeout` sharing a strict 18-second budget across up to 5 tool-calling rounds, automatic 429/503 fallback to `fallbackModel`, and automatic 1x retry without `previous_interaction_id` on stale session error (`400`/`404`).
- Implement Telegram (`https://api.telegram.org/bot${token}/${method}`) and Zalo (`https://bot-api.zaloplatforms.com/bot${token}/${method}`) REST helpers (`getMe`, `setWebhook`, `sendMessage`, `sendChatAction`).
- Implement `runAdminTestQuery({ email, year, question })` so Admin can test answers right inside the web UI without needing Telegram/Zalo set up first.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/chat-bot.test.mjs`
Expected: PASS (all Task 1–3 tests pass).

- [ ] **Step 5: Commit**

```bash
git add lib/chat-bot.js tests/chat-bot.test.mjs
git commit -m "feat(bot): implement Telegram/Zalo webhook engine, 2-tier dedup, and Gemini Interactions loop"
```

---

### Task 4: Wire Webhooks & Admin Bot API Routes into `server.js`

**Files:**
- Modify: `server.js:1-45`, `server.js:1440-1620`
- Test: `tests/chat-bot.test.mjs`

**Interfaces:**
- Consumes: `createBotController` from `lib/chat-bot.js`
- Produces HTTP endpoints on `createAppServer()`:
  - Public (secret-header authenticated, before Firebase JWT gate):
    - `POST /api/webhooks/telegram`
    - `POST /api/webhooks/zalo`
  - Admin-only (Firebase JWT + `user.isAdmin`):
    - `GET /api/admin/bot-config`
    - `PUT /api/admin/bot-config`
    - `POST /api/admin/bot-webhook/register` (`{ platform: 'telegram' | 'zalo', baseUrl?: string }`)
    - `POST /api/admin/bot-test` (`{ mode: 'gemini' | 'query', email?, year?, question? }`)
    - `POST /api/admin/bot-pending/approve` (`{ platform, chatId, boundEmail, defaultYear?, title?, action: 'approve' | 'dismiss' }`)
- Produces exported helper: `resolveScopedDatasetForBotUser(year, boundUser, deps)` (pure/injectable helper for closed-year fallback + `scopeDatasetForUser`)

- [ ] **Step 1: Append failing tests to `tests/chat-bot.test.mjs`**

Add tests:
- `Task 4: resolveScopedDatasetForBotUser blocks closed fiscal years for non-Admin and falls back to latest active year while Admin can access closed years` — *(Review Focus #4)* — asserts:
  - Non-Admin requesting closed year `2025` gets `year: 2026`, `fallbackFromClosedYear: 2025`, and dataset scoped via `scopeDatasetForUser`.
  - Admin requesting closed year `2025` gets `year: 2025` directly.
- `Task 4: createAppServer routes /api/webhooks/telegram and /api/webhooks/zalo without Firebase JWT and rejects bad secret with 403` — *(Review Focus #5)* — starts `createAppServer()` on an ephemeral port (`0`), sends `POST /api/webhooks/zalo` without Authorization header and with invalid secret -> asserts HTTP `403` (NOT `401` Firebase login prompt!); sends `GET /api/admin/bot-config` without Authorization -> asserts HTTP `401`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/chat-bot.test.mjs`
Expected: FAIL (`resolveScopedDatasetForBotUser` not exported / webhook route returns `401` instead of `403`).

- [ ] **Step 3: Wire `lib/chat-bot.js` into `server.js`**

Modify `server.js`:
- Import `createBotController` from `./lib/chat-bot.js`.
- Export `resolveScopedDatasetForBotUser(requestedYear, boundUser, { listYearsMeta, loadYearChunks, getAccessControl })` enforcing active-year filtering for non-Admin (matching `GET /api/years`) and calling `scopeDatasetForUser(mergeChunks(chunks), boundUser)`.
- Instantiate `botController` using `fsGet`, `fsSet`, `fsDelete`, `fsListCollection`, `getAccessControl`, `loadScopedDatasetForEmail`, and `logAudit`.
- Mount `POST /api/webhooks/telegram` and `POST /api/webhooks/zalo` right after `/api/public-config` (before `authenticateRequest(req)`), reading JSON body capped at 256 KB and delegating to `botController.handleWebhook(platform, req.headers, body)`.
- Mount the 5 Admin-only `/api/admin/bot-*` endpoints behind `if (!user.isAdmin) return sendJson(req, res, 403, ...)`. For `POST /api/admin/bot-webhook/register`, derive public HTTPS base URL from `body.baseUrl` or `https://${req.headers['x-forwarded-host'] || req.headers.host}` (rejecting `localhost`/HTTP unless explicitly allowed in test).

- [ ] **Step 4: Run ALL tests (new + all 32 existing tests)**

Run: `node --test tests/*.test.mjs`
Expected: PASS (all existing 32 tests + all new Task 1–4 tests pass, 0 failures).

- [ ] **Step 5: Commit**

```bash
git add server.js tests/chat-bot.test.mjs
git commit -m "feat(bot): mount Telegram/Zalo webhooks and Admin bot API routes in server.js"
```

---

### Task 5: Beginner-Friendly 4-Step Admin UI Tab 6 (`public/index.html` & `public/app.js`)

**Files:**
- Modify: `public/index.html:1545-1555`, `public/index.html:1670-1690`
- Modify: `public/app.js:4205-4260`, `public/app.js:5000-5100`

**Interfaces:**
- Consumes backend routes from Task 4:
  - `GET /api/admin/bot-config`
  - `PUT /api/admin/bot-config`
  - `POST /api/admin/bot-webhook/register`
  - `POST /api/admin/bot-test`
  - `POST /api/admin/bot-pending/approve`

- [ ] **Step 1: Add Tab 6 button & 4-step wizard markup in `public/index.html`**

In `#admin-modal`:
- Add `<button class="admin-tab-btn" data-admin-tab="bots" type="button">6. Trợ lý Bot Chat</button>` to `.admin-tabs`.
- Add `<div id="admin-panel-bots" class="section-stack hidden" style="gap:12px;">` containing:
  - **Top status bar + Emergency Kill Switch**: 3 status pills (`bot-status-gemini`, `bot-status-tg`, `bot-status-zalo`), prominent toggle button `btn-bot-kill-switch` ("Tạm dừng khẩn cấp" / "Bật lại Bot"), and concise KBNN Free-Tier safety notice banner.
  - **Bước 1 — Chọn dữ liệu & Tài khoản Gmail mặc định**: dropdown `bot-default-email` (populated from `state.accessControl.users`), `bot-default-year`, 4 plain-Vietnamese checkboxes (`bot-pol-legal`, `bot-pol-disb`, `bot-pol-adv`, `bot-pol-rec`), locked notice badge (`🔒 Sổ cái Tabmis (8 TK) & chứng từ chi tiết luôn bị CHẶN trên Bot`), rate-limit input (`bot-pol-rate`, default `30`), and save button `btn-bot-save-all`.
  - **Bước 2 — Kết nối AI Gemini**: link to `https://aistudio.google.com/apikey` + 3-line guide, password input `bot-gemini-key` + configured status badge `bot-gemini-masked`, button `btn-bot-test-gemini` ("Kiểm tra kết nối AI"), and `<details>` collapsible "Tùy chọn nâng cao (không cần chỉnh)" for `bot-gemini-model` (`gemini-helium`) and `bot-gemini-fallback` (`gemini-3.5-flash-lite`).
  - **Bước 3 — Kết nối Telegram & Zalo (2-column `.grid.grid-2`)**:
    - Telegram card: enable checkbox `bot-tg-enabled`, password input `bot-tg-token`, status badge `bot-tg-status`, 1-click button `btn-bot-connect-tg` ("Lưu & Tự động kết nối Telegram").
    - Zalo card: enable checkbox `bot-zalo-enabled`, password input `bot-zalo-token`, status badge `bot-zalo-status`, 1-click button `btn-bot-connect-zalo` ("Lưu & Tự động kết nối Zalo"), note on 3,000 msg/month & 3 Beta groups.
  - **Bước 4 — Duyệt nhóm chat & Hỏi thử ngay tại đây**:
    - Pending `/id` table (`bot-pending-tbody`) + `btn-bot-refresh` ("↻ Tải lại").
    - Approved chats table (`bot-approved-tbody`) allowing email reassignment, active toggle, and removal.
    - Built-in Test Chat box: dropdown `bot-test-email`, 3 one-click sample question chips (*"Tiến độ giải ngân năm 2026?"*, *"Hồ sơ tạm ứng theo NĐ 254 cần gì?"*, *"Tình hình dư tạm ứng quá hạn ≥ 9 tháng?"*), input `bot-test-question`, button `btn-bot-run-test`, and response box `bot-test-output`.

- [ ] **Step 2: Implement Admin Tab 6 controller in `public/app.js`**

Update `switchAdminTab(tab)` to include `'bots'` and call `loadAdminBotConfig()`. Add:
- `loadAdminBotConfig()` — fetches `GET /api/admin/bot-config`, renders status lights, kill switch state, policy checkboxes, masked secret labels (clearing password inputs so masked values are never re-submitted as raw keys), pending chats table, and approved chats table.
- `saveAdminBotConfig(extraPatch?)` — sends `PUT /api/admin/bot-config` (only sending non-empty password fields), shows clear Vietnamese toast feedback, reloads state.
- `connectBotPlatform(platform)` — saves token if typed, then calls `POST /api/admin/bot-webhook/register` and displays human-friendly Vietnamese success/error status (showing `@username` or Zalo bot `display_name`).
- `testGeminiConnection()` & `runBotTestQuery()` — calls `POST /api/admin/bot-test` and renders answer + tools used cleanly with `escapeHtml`.
- Delegated click handlers for pending approve/dismiss and approved chat toggle/email-change/delete.

- [ ] **Step 3: Syntax & smoke verification**

Run: `node --check public/app.js && node --check server.js && node --test tests/*.test.mjs`
Expected: 0 syntax errors, all tests PASS.

- [ ] **Step 4: Commit**

```bash
git add public/index.html public/app.js
git commit -m "feat(ui): add beginner-friendly 4-step Bot Telegram & Zalo wizard in Admin Tab 6"
```

---

### Task 6: User Coordination Guide (`docs/huong-dan-cau-hinh-bot.md`) & Final Verification

**Files:**
- Create: `docs/huong-dan-cau-hinh-bot.md`

**Interfaces:**
- Documents exact UI labels from Task 5 and exact external steps for Google AI Studio, Telegram `@BotFather`, and Zalo Bot Manager (`bot.zapps.me`).

- [ ] **Step 1: Write `docs/huong-dan-cau-hinh-bot.md`**

Write a super clear, jargon-free Vietnamese guide structured in 5 short sections:
1. **Checklist 3 thứ cần chuẩn bị (~10 phút)** & **Lưu ý an toàn thông tin cơ quan nhà nước** (không đưa số liệu mật, Tabmis đã khóa cứng).
2. **Phần 1: Lấy khóa Gemini miễn phí trên Google AI Studio** (đăng nhập bằng đúng tài khoản Gmail đã phân quyền trên BCVDT → `aistudio.google.com/apikey` → Create API key).
3. **Phần 2: Tạo Bot Telegram & bật chế độ riêng tư** (`@BotFather` → `/newbot` → lấy Token → `/setprivacy` chọn `Enable` → thêm vào nhóm).
4. **Phần 3: Tạo Bot Zalo miễn phí qua Zalo Bot Manager** (mở app Zalo → tìm OA `Zalo Bot Manager` → `Tạo bot` bắt đầu bằng `Bot ` → copy Token `{bot_id}:{access_token}` → cách mời vào nhóm qua link chia sẻ cho Trưởng/Phó nhóm xác nhận, lưu ý hạn mức 3.000 tin/tháng & 3 nhóm Beta).
5. **Phần 4: Dán vào BCVDT (Tab 6. Trợ lý Bot Chat) & Duyệt nhóm bằng lệnh `/id`** + bảng các lệnh người dùng trong nhóm (`/hoi`, `/id`, `/help`, `/reset`) & xử lý 4 lỗi thường gặp nhất.

- [ ] **Step 2: Run full test suite & verify git invariants**

Run: `node --test tests/*.test.mjs && git diff --stat 1fd8ca8 -- lib/processors.js lib/offline-builder.js`
Expected:
- All tests pass (0 failures).
- `git diff --stat` on `lib/processors.js` and `lib/offline-builder.js` is completely empty (confirming both immutability invariants!).

- [ ] **Step 3: Commit**

```bash
git add docs/huong-dan-cau-hinh-bot.md
git commit -m "docs(bot): add beginner-friendly Vietnamese setup guide for Gemini, Telegram, and Zalo"
```

---

## Self-Review Checklist (Completed)

1. **Spec coverage**: Every section of `docs/superpowers/specs/2027-01-02-chat-bot-gemini-design.md` maps cleanly to Tasks 1–6 (legal docs index → Task 1; 7 read-only tools + 3-layer securityPolicy + VND/baseline refDate advances → Task 2; webhook parsers, constant-time secret check, 2-tier dedup, 18s Gemini Interactions loop + fallback + stale session recovery, chunking → Task 3; server routes + closed-year fallback → Task 4; 4-step Admin Wizard + Kill Switch + Test Chat → Task 5; Vietnamese setup guide → Task 6).
2. **Type consistency**: `normalizeSecurityPolicy`, `DEFAULT_SECURITY_POLICY`, `getAvailableToolDeclarations`, `executeBotTool`, `createBotController`, `resolveScopedDatasetForBotUser` use identical names and shapes across all tasks.
3. **Review Focus**: All 5 high-risk failure modes are explicitly pinned with tests in Tasks 2, 3, and 4.
4. **Invariants**: `lib/processors.js` and `lib/offline-builder.js` are untouched; `package.json` stays zero-dependency; `firestore.rules` default-deny already protects `botConfig`, `botSessions`, `botDedup`.
