# BCVDT v2.3 — Dư tạm ứng (3–6–9 mốc v6) & Tabmis 6 tài khoản Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Dư tạm ứng (3–6–9) around the immutable `v6` baseline (`PHAN_LOAI_DU` + `TH`, `07/12/2026`, `1.438.457.341.368` đ) with incremental `ĐTKB (9.6)` updates for `NV1`, and upgrade Tabmis processing & Tab 4 cross-checks for all 6 accounts (`1813/1713/8211`, `1466/1416/8956`), `CKC`, KBNN-to-unit mapping, and `GDN 9.5` / `3–6–9` reconciliation.

**Architecture:** Preserve `rebuildProjectsFromLedger` and `lib/offline-builder.js` untouched. Keep Firestore documents safely below 1 MiB by splitting auxiliary `v6` voucher history/dedup hashes into `fiscalDatasets/{year}_advances_aux` while keeping tracking groups, pending review items, and manual investor overrides in `fiscalDatasets/{year}_advances`. Track all `Tabmis` account/KBNN/cap/source/CKC breakdowns in `fiscalDatasets/{year}_compare` and compute cross-checks purely without mutating source numbers.

**Tech Stack:** Node.js 22 (ESM, built-in `node:test`), pure HTTP server (`server.js`), Firestore REST API (`bcvdt-db`), vanilla JS/HTML/CSS frontend (`public/`), OpenXML `.xlsx` (`lib/xlsx-lite.js`, `public/xlsx-client.js`).

**Spec:** User requirements confirmed across review messages on 2026-12-26/27 (Q1–Q8) + Drive reference files `1. Tong_hop_tam_ung_hoan_chinh-v6 - 7-12.xlsm` and `Tabmis/{1813,1713,8211,1466,1416,8956}.tsv`.

## Global Constraints

- **DO NOT modify** `rebuildProjectsFromLedger` (`lib/processors.js:1020-1269`).
- **DO NOT modify** `lib/offline-builder.js` (keep Mức 2 single-file AES-256-GCM HTML packaging intact).
- Never commit `data/seed_raw/`, downloaded Drive files, offline HTML backups, or secrets.
- Scope 3–6–9 auto-updates strictly to `nv1` for now, while keeping `unit` field on every group/lot so PGDs can be enabled once they provide baseline files.
- Keep `Nguồn vốn` column **hidden by default** in Tab 3 UI & Excel exports, toggled on via `"Hiện Nguồn vốn"`.
- Zero-balance (`= 0`) rows hidden by default with a checkbox toggle; 1-year purge eligibility applies at the **entire 7-digit `maDA`** level (`>= 365` days since latest settlement) and requires explicit Admin confirmation (creates backup + audit log).
- In Tabmis `.tsv`, `1813` and `1466` are already negative; ALWAYS normalize via `newAdv = adv1713 - Math.abs(carry1813)` and `newAdvOda = adv1416 - Math.abs(carry1466)` so `total = pay8211 + newAdv + pay8956 + newAdvOda`.
- `Cam kết chi` (`CKC`, col 2) is NOT yet posted to the general ledger; keep it separate from `totalTt` and display it as a variance explanation column.
- Exact KBNN mapping: `2261 → nv1` (track `cap` segment so `NV3/NV4` `cap=4` stays separable), `2267 → gd1`, `2266 → gd2`, `2264 → gd3`, `2271 → gd4`, `2272 → gd5`, `2275 → gd5`, `2273 → gd6`, `2274 → gd7`.
- Tab 3 shows exact 3–6–9 tracking numbers only; cross-check `Tabmis (1713 + 1416) ↔ 3–6–9` lives on Tab 4.
- Tab 4 variance handling follows the 5-category policy (A: CKC, B: cutoff, C: project code alias, D: cross-year/cap/KBNN, E: unexplained > tolerance `1.000` đ) without auto-overwriting `Tabmis`, `ĐTKB`, or `THBC`.

## Review Focus

- **Signed reversal vouchers (`HU`/`C302` or `DC` with negative amount)**: e.g., `C302_220518_7845363_005` (`-5.241.946.319` đ) and paired `DC` rows (`-1,86 tỷ / +1,86 tỷ`) must keep their exact sign and never run through `Math.abs()`.
- **Same-voucher multi-NDKT dedup collision**: `250225_7807224_2261006` appears twice with identical `soCT`, `maDA`, `hmTm`, `amt` (`600.000.000`) differing only in `NDKT` (`9401` vs `9402`); dedup key MUST include `maNDKT` and `nguon`.
- **Missing `Ngày hạch toán` on `HU/C302` rows**: `2.770/2.775` rows in `v6` `HU` lack `Ngày hạch toán`; incremental cutoff (`> 2026-12-04`) MUST use `Ngày chứng từ` (Col E).
- **Firestore 1 MiB document limit**: `v6` auxiliary `TU/HU/NT` rows (~4.883 rows) must live in a separate `fiscalDatasets/{year}_advances_aux` chunk (or compact dedup hashes + recent rows) verified `< 900 KB` per doc.
- **Unmapped or zero-row `gd3` (`KBNN 2264`) and dual-KBNN `gd5` (`2272`, `2275`)**: `ALL_UNIT_IDS` and `UNIT_LABELS` must include `gd3`, and `2272` + `2275` must aggregate together under `gd5` without losing per-KBNN detail.

---

### Task 1: Constants, KBNN Mapping, and 6-Account Tabmis Processor (`lib/processors.js`)

**Files:**
- Modify: `lib/processors.js` (lines 3–11 for `UNIT_LABELS`, lines 415–473 for `processTabmisFiles`; do NOT touch `rebuildProjectsFromLedger` at lines 1020–1269)
- Create: `tests/processors-tabmis.test.mjs`

**Interfaces:**
- Produces:
  - `UNIT_LABELS` (adds `gd3: 'PGD số 3'`)
  - `KBNN_UNIT_MAP` (`{ '2261': 'nv1', '2267': 'gd1', '2266': 'gd2', '2264': 'gd3', '2271': 'gd4', '2272': 'gd5', '2275': 'gd5', '2273': 'gd6', '2274': 'gd7' }`)
  - `mapKbnnToUnit(kbnnCode: string) -> string` (returns unit id or `'unknown'`)
  - `processTabmisFiles(files, opts?) -> { totalRows, nonZeroRows, projectCount, totalKhvMillion, totalTtMillion, byProject, byUnitProject, byKbnnSummary, odaByProject, ckcTotalMillion, xlsxBase64, filename }`
    - `byProject[maDA]` keeps backward-compatible `{ khv, tt, netAdv, bySource, byRawSource }` PLUS adds `{ accounts: { '1813': n, '1713': n, '8211': n, '1466': n, '1416': n, '8956': n }, newAdvDom, totalDom, newAdvOda, totalOda, ckc, byUnit, byCap }`.
    - `byUnitProject["${unit}|${maDA}"]` holds per-unit normalized metrics (all values in Triệu đồng, `round` to 6 decimals).
    - `odaByProject["${unit}|${maDA}|${nguon}"]` holds `{ unit, maDA, nguon, a1466, a1416, a8956, newAdvOda, totalOda, ckc }` for direct `GDN 9.5` comparison.

- [ ] **Step 1: Write failing tests in `tests/processors-tabmis.test.mjs`**
  - Test `mapKbnnToUnit` covers all 9 mapped KBNN codes (`2272` & `2275` → `'gd5'`, `2264` → `'gd3'`, unmapped → `'unknown'`).
  - Test `processTabmisFiles` with signed `1813` (`-41951209512`), `1713` (`25142387553`), `8211` (`32819821959`) asserts `newAdvDom === -16808.821959` and `totalDom === 16011` (NOT double-counted).
  - Test `processTabmisFiles` with `1466` (`-50822687024`), `1416` (`50822687024`), `8956` (`0`) asserts `totalOda === 0`, and with `7975392` (`1416: 100810036197`, `8956: 10417490834`) asserts `totalOda === 111227.527031`.
  - Test `CKC` col 2 (`6469938104` total) is stored in `ckc` and excluded from `tt`.
  - Test `cap=2` vs `cap=4` under `2261` stays separated in `byCap`.
- [ ] **Step 2: Run `node --test tests/processors-tabmis.test.mjs` — verify FAIL**
- [ ] **Step 3: Implement `gd3`, `KBNN_UNIT_MAP`, `mapKbnnToUnit`, and upgraded `processTabmisFiles` in `lib/processors.js`**
- [ ] **Step 4: Run `node --test tests/processors-tabmis.test.mjs` — verify PASS**
- [ ] **Step 5: Verify against real Drive `.tsv` files in scratch (`91/128` NV1 exact match, `7975392` `GDN 9.5` diff `0` đ)**

---

### Task 2: `v6` Advance Baseline Parser & Incremental ĐTKB Reconciliation Engine (`lib/processors.js`)

**Files:**
- Modify: `lib/processors.js` (add `parseAdvancesV6Workbook`, `reconstructLotsFromTH`, `buildAdvanceDedupKey`, `applyDtkbToAdvances`, `deriveAdvanceSummaryFromGroups`, `computePurgeEligibility`)
- Create: `tests/processors-advances-v6.test.mjs`

**Interfaces:**
- Produces:
  - `buildAdvanceDedupKey({ soCT, maDA, hmTm, maNDKT, nguon, amt }) -> string` (includes `maNDKT` and `nguon`!)
  - `parseAdvancesV6Workbook(file, opts?: { fiscalYear, codeToInvestor, investorOverrides }) -> { baseline, groups, aux, advanceSummary }`
    - Reads `TH` (`146` groups: `124` open + `22` zero), `PHAN_LOAI_DU` (cross-check total === `1.438.457.341.368` đ), `TU`/`HU`/`NT` (filtering empty rows like `NT`'s 68 blank rows), and `1713-2` (for baseline ref).
    - Reconstructs open lots per `(hmTm, maNDKT, namKHV, date)` using exact VBA `v6` same-year matching so `sum(group.lots) === group.baselineDu` to `0` đ.
    - Populates `group.sources` map (by `nguon` code) from `TU`/`HU`/`NT` while keeping default output source-agnostic.
    - Stores `aux: { dedupKeys, tuCount, huCount, ntCount, c1713RefTotal }` kept lean for `advances_aux`.
  - `applyDtkbToAdvances(advancesState, dtkbVouchers, opts?: { fiscalYear, cutoffDate, codeToInvestor, manualHmMap, dcDecisions, crossYearChoices, auxDedupKeys }) -> { nextState, preview: { appliedTu, appliedHu, appliedNt, missingHmTm, unmatchedYear, dcPending, skippedDuplicates }, nextDedupKeys }`
    - Preserves exact signed amounts (NO `Math.abs`!).
    - Filters `unit === 'nv1'` and `ngayCT > cutoffDate` (Col E — NOT Col F!).
    - Includes `C301` (`loai` includes `'tạm ứng'`), `C302` (all), `C205a` (`loai` includes `'tạm ứng'` or `tk ∈ {1713, 1416}`), and routes `DC` (`tạm ứng` / `thu hồi tạm ứng` / `thu hồi khv ứng`) to `dcPending` unless user supplies `dcDecisions`.
    - Suggests candidate `hmTm` codes from existing groups of the same `maDA` (prioritizing matching `maNDKT`) when Col I is blank.
    - Holds `HU/NT` with insufficient same-year `TU` in `unmatchedYear` (Q2 = A).
    - Sets `settledAt` when a group transitions from `> 0` to `0`; clears it if reopened.
  - `computePurgeEligibility(groups, refDate) -> Array<{ maDA, tenDA, settledAt, daysZero, eligible }>` (eligible when ALL groups of 7-digit `maDA` have `du === 0` AND `daysSince(maxSettledAt) >= 365`).
  - `deriveAdvanceSummaryFromGroups(groups, refDate, fiscalYear) -> Array<...>` (backward-compatible format for Deck Slide 4 & `offline-builder.js`).

- [ ] **Step 1: Write failing tests in `tests/processors-advances-v6.test.mjs`**
  - Test `buildAdvanceDedupKey` distinguishes `250225_7807224_2261006` `9401` vs `9402`.
  - Test `applyDtkbToAdvances` ignores non-`nv1` units, ignores `ngayCT <= cutoffDate`, skips duplicates present in `auxDedupKeys`, ignores `C205a` `"Thực chi"`, preserves negative `C302` reversal signs, routes empty `HM-TM` to `missingHmTm` with suggestions, routes cross-year `HU/NT` to `unmatchedYear`, routes `DC` to `dcPending`.
  - Test `computePurgeEligibility` only flags `maDA` when **every** contract/NDKT under that `maDA` is `0` for `>= 365` days.
  - Test `parseAdvancesV6Workbook` against real `tong_hop_du_tam_ung_v6.xlsm` (if present in scratch env): asserts `146` groups (`124` open, `22` zero), total `1438457341368` đ (`diff === 0`), `NT` blank rows filtered (`58` kept).
- [ ] **Step 2: Run `node --test tests/processors-advances-v6.test.mjs` — verify FAIL**
- [ ] **Step 3: Implement the new advance functions in `lib/processors.js`** (keep `processAdvancesWorkbook` exported for backward compatibility if called directly)
- [ ] **Step 4: Run `node --test tests/processors-advances-v6.test.mjs` — verify PASS**

---

### Task 3: Persist `C302` + `NgayCT` in `processDTKBFiles` & Wire Backend Routes (`lib/processors.js`, `server.js`)

**Files:**
- Modify: `lib/processors.js:225-345` (`processDTKBFiles` adds `advanceVouchers` array keeping `u, soCT, ngayCT, maDA, tenDA, hmTm, maNDKT, tk, nguon, namKHV, loai, amtVnd, sheet` and `c302Count`)
- Modify: `server.js` (`ALL_UNIT_IDS` adds `gd3`, `CHUNK_TYPES` adds `advances_aux` with safe fallback when missing, `POST /api/process/dtkb` generates advance preview + review lists, `POST /api/publish` updates `advances` + `advances_aux` + `vouchers.c302_rows` on `dtkb` publish, `POST /api/process/advances` detects `v6` `.xlsm`/`.xlsx` baseline vs legacy workbook, `POST /api/process/tabmis` stores `byUnitProject` + `odaByProject` + `byKbnnSummary` + `ckcTotalMillion`)
- Add endpoints in `server.js`:
  - `PUT /api/advances/investor` (Admin & Aggregator with `advances`) — save manual `CĐT` override on `maDA`
  - `POST /api/advances/resolve` (Admin & Aggregator with `advances`) — resolve `missingHmTm`, `unmatchedYear`, or `dcPending` items (with backup + audit log)
  - `POST /api/advances/purge` (Admin only) — delete `maDA` groups confirmed eligible (`>= 365` days `= 0`), creates backup + audit log
  - `PUT /api/compare/variance-meta` (or extend `PUT /api/compare/note` with `category`: `'A'|'B'|'C'|'D'|'E'|''`) — store Tab 4 variance classification alongside note
- Modify: `server.js` `POST /api/years` — carry forward `investorOverrides`, open `groups` (re-aged), and `baseline` into the new year.
- Create: `tests/server-advances-tabmis.test.mjs`

- [ ] **Step 1: Write failing tests covering `processDTKBFiles` `advanceVouchers` extraction (with `ngayCT`, `loai`, `tk`, signed `amtVnd`), `scopeDatasetForUser` for `gd3`, and `PUT /api/compare/note` category persistence**
- [ ] **Step 2: Run tests — verify FAIL**
- [ ] **Step 3: Implement backend updates in `lib/processors.js` and `server.js`**
- [ ] **Step 4: Run `node --test tests/*.test.mjs` — verify ALL PASS**

---

### Task 4: Frontend — Tab 3 (`3–6–9` Exact Baseline Tracking & Manual Controls) (`public/index.html`, `public/app.js`, `public/styles.css`)

**Files:**
- Modify: `public/index.html` (Tab 3 controls: `"Hiện các mục đã hết dư (= 0)"`, `"Hiện Nguồn vốn"`, `"Rà soát chờ xử lý"` panel for `missingHmTm` / `unmatchedYear` / `dcPending`, Admin `"Dọn dẹp dự án = 0 (≥ 1 năm)"` button, Tab 5 ĐTKB preview review table for missing `HM-TM` & `DC` sign selector, Tab 5 #5 copy reflecting `v6` baseline)
- Modify: `public/app.js` (Tab 3 renders exact baseline + movements columns `Dư mốc gốc`, `TU mới (+)`, `HU (−)`, `NT (−)`, `ĐC (±)`, `Dư hiện tại`, aging columns, inline `CĐT` editor for `admin`/`aggregator(advances)`, source column toggle, zero-balance toggle, Excel 2-sheet export honoring toggles; fix `proc-adv-refdate` sync)
- Modify: `public/styles.css` (minor styles for review queue, inline CĐT input, purge badge)

- [ ] **Step 1: Update `public/index.html`, `public/styles.css`, and `public/app.js` for Tab 3 & Tab 5 review UX**
- [ ] **Step 2: Verify JS syntax (`node --check public/app.js server.js lib/processors.js`), verify `lib/offline-builder.js` still builds cleanly via `node -e` into scratch (zero repo artifacts)**

---

### Task 5: Frontend — Tab 4 (Tabmis 6 Accounts, `GDN 9.5`, `3–6–9` Cross-Check & Variance Categories) (`public/index.html`, `public/app.js`, `public/styles.css`)

**Files:**
- Modify: `public/index.html` (Tab 4 adds: 6-account Tabmis columns + `CKC` column + variance category dropdown `A–E` + Tabmis variance summary badge; new card `"Đối chiếu Nguồn 53/54: Tabmis (1466/1416/8956) ↔ GDN 9.5"`; new card `"Đối chiếu chéo Dư tạm ứng: Tabmis (1713 + 1416) ↔ Sổ 3–6–9 (NV1 / 2261)"`)
- Modify: `public/app.js` (render all 3 reconciliation tables honoring `activeUnit` + `gd3` + `outputUnit`, auto-classify `A` when `|diff| ≈ ckc`, `B` cutoff hint, `E` unexplained highlight for `|diff| > 1.000 đ`, Excel export sheet `Doi_chieu_Tabmis`, cross-check note saving)

- [ ] **Step 1: Implement Tab 4 upgrades in `public/index.html` and `public/app.js`**
- [ ] **Step 2: Run full syntax, lint, unit tests, and offline Mức 2 smoke build**

---

### Task 6: Reseed `2026_advances`, `2026_advances_aux`, `2026_compare` & End-to-End Verification

**Files:**
- Create: `scripts/seed-v6-and-tabmis.mjs` (reads Drive-downloaded files from CLI arg dir, never commits raw data, creates Firestore backup before writing!)

- [ ] **Step 1: Dry-run `scripts/seed-v6-and-tabmis.mjs --dry-run` — assert chunk sizes `< 900 KB`, `v6` total === `1.438.457.341.368` đ, `Tabmis` `2261` `1713` === `1.535.993.776.573` đ, `GDN 9.5` `7975392` diff === `0` đ**
- [ ] **Step 2: Backup existing `2026` chunks and write `2026_advances`, `2026_advances_aux`, `2026_compare`, `2026_meta` (metadata fields only, preserving `2026_projects` & `khv_ledger`)**
- [ ] **Step 3: Verify `git diff lib/offline-builder.js` is empty and `rebuildProjectsFromLedger` is untouched; run `npm test` / `node --test tests/*.test.mjs`; verify Cloud Run deploy (once user confirms deployment)**
