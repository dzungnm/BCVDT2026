import {
  UNIT_LABELS,
  normalizeUnitCode,
  deriveAdvanceSummaryFromGroups,
  fmtDateISO,
} from './processors.js';
import {
  stripVietnameseTones,
  searchLegalDocs,
} from './legal-docs-index.js';

export const DEFAULT_SECURITY_POLICY = Object.freeze({
  allowLegalDocs: true,
  allowDisbursement: true,
  allowAdvances: true,
  allowReconcile: false,
  blockTabmisAlways: true,
  rateLimitPerChatPerHour: 30,
});

const CANONICAL_UNIT_ORDER = Object.freeze([
  'ALL', 'nv1', 'nv3', 'nv4', 'gd1', 'gd2', 'gd3', 'gd4', 'gd5', 'gd6', 'gd7', 'gd8',
]);

const TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    name: 'get_overview_kpi',
    description: 'Lấy tổng quan tiến độ giải ngân vốn đầu tư công (KHV năm, KHVKD, đã giải ngân, tồn vốn, tỷ lệ %, nhận xét kỳ mới nhất) theo niên độ và đơn vị giải ngân.',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Niên độ ngân sách (vd: 2026). Bỏ trống để dùng niên độ mặc định.' },
        unit: { type: 'string', description: 'Mã đơn vị giải ngân: ALL (Thái Nguyên), nv1, nv3, nv4, gd1..gd8. Bỏ trống để lấy toàn phạm vi được phân quyền.' },
      },
    },
  },
  {
    type: 'function',
    name: 'search_projects',
    description: 'Tìm kiếm và lọc danh sách dự án theo tên, mã DA, chủ đầu tư, đơn vị giải ngân hoặc bộ lọc chậm giải ngân / tồn vốn lớn / KHV = 0 / có KHVKD.',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Niên độ ngân sách (mặc định niên độ hiện hành).' },
        query: { type: 'string', description: 'Từ khóa tìm theo mã DA, tên dự án hoặc chủ đầu tư (không phân biệt dấu).' },
        unit: { type: 'string', description: 'Lọc theo đơn vị giải ngân (nv1, nv3, nv4, gd1..gd8, hoặc ALL).' },
        investor: { type: 'string', description: 'Lọc theo tên Chủ đầu tư.' },
        filter: {
          type: 'string',
          enum: ['all', 'slow', 'zero_khv', 'has_khvkd', 'top_remaining'],
          description: 'all: tất cả; slow: giải ngân < 50% và có KHV > 0; zero_khv: KHV = 0 nhưng có giải ngân; has_khvkd: có KHV kéo dài; top_remaining: còn tồn vốn > 0.',
        },
        sortBy: {
          type: 'string',
          enum: ['khv_desc', 'remaining_desc', 'rate_asc', 'rate_desc', 'code_asc'],
          description: 'Thứ tự sắp xếp kết quả.',
        },
        limit: { type: 'integer', description: 'Số lượng dự án tối đa trả về (mặc định 10, tối đa 20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_investor_summary',
    description: 'Tổng hợp kế hoạch vốn, giải ngân, tồn vốn và tỷ lệ % theo Chủ đầu tư (tách biệt với đơn vị giải ngân KBNN).',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Niên độ ngân sách.' },
        investor: { type: 'string', description: 'Tên Chủ đầu tư cần xem chi tiết (bỏ trống để lấy danh sách top Chủ đầu tư).' },
        unit: { type: 'string', description: 'Lọc theo đơn vị giải ngân (nv1, nv3, nv4, gd1..gd8, ALL).' },
        limit: { type: 'integer', description: 'Số Chủ đầu tư tối đa trả về (mặc định 12, tối đa 25).' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_unit_comparison',
    description: 'So sánh tiến độ giải ngân giữa các đơn vị thực hiện giải ngân KBNN (Thái Nguyên ALL, NV 1, NV 3, NV 4, PGD 1–8) trong phạm vi phân quyền.',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Niên độ ngân sách.' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_advances_report',
    description: 'Tra cứu báo cáo Dư tạm ứng (3–6–9 tháng) theo ngày chốt, tuổi nợ, Chủ đầu tư, dự án hoặc NDKT 9251 (ẩn nhóm dư = 0).',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Niên độ ngân sách.' },
        asOfDate: { type: 'string', description: 'Ngày chốt tính tuổi nợ (YYYY-MM-DD hoặc DD/MM/YYYY). Chỉ truyền khi người dùng hỏi ngày cụ thể hoặc "hôm nay"; bỏ trống để khớp ngày mốc Tab 3.' },
        query: { type: 'string', description: 'Tìm theo mã DA, tên DA, Chủ đầu tư hoặc mã HM-TM.' },
        ageBucket: { type: 'string', enum: ['all', 'u3', '3_6', '6_9', 'o9'], description: 'Lọc nhóm tuổi nợ: u3 (<3T), 3_6 (3-<6T), 6_9 (6-<9T), o9 (>=9T).' },
        ndkt9251Only: { type: 'boolean', description: 'Chỉ lấy các khoản có NDKT 9251.' },
        limit: { type: 'integer', description: 'Số dòng chi tiết tối đa trả về (mặc định 10, tối đa 20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'get_reconcile_summary',
    description: 'Tổng hợp đối chiếu số liệu giải ngân giữa ĐTKB và THBC theo phạm vi đơn vị (không bao gồm sổ cái Tabmis khi bị khóa).',
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'Niên độ ngân sách.' },
        query: { type: 'string', description: 'Tìm theo mã dự án hoặc tên dự án.' },
        limit: { type: 'integer', description: 'Số dòng chênh lệch tối đa trả về (mặc định 10, tối đa 20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'search_legal_docs',
    description: 'Tra cứu trích đoạn điều khoản trong 3 văn bản chế độ tích hợp sẵn: NĐ 254/2025/NĐ-CP (hồ sơ, tạm ứng, thanh toán vốn ĐTC), NĐ 347/2025/NĐ-CP (TTHC KBNN), CV 3545 & 2888/KBNN-KTNN (hạch toán kế toán KBNN).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Từ khóa hoặc nội dung nghiệp vụ cần tra cứu quy định.' },
        doc: { type: 'string', enum: ['all', 'nd254', 'nd347', 'cv3545'], description: 'Giới hạn văn bản cần tìm (mặc định all).' },
      },
      required: ['query'],
    },
  },
]);

function round2(n) {
  const v = Number(n) || 0;
  return Math.round(v * 100) / 100;
}

function calcPct(tt, khv) {
  if (!khv || khv <= 0) return null;
  return round2((tt / khv) * 100);
}

function todayVietnamIso() {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

function unitLabel(u) {
  if (!u || u === 'ALL') return 'Thái Nguyên (ALL)';
  return UNIT_LABELS[u] || u.toUpperCase();
}

function normalizeUnitArg(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'ALL';
  if (s.toUpperCase() === 'ALL') return 'ALL';
  const low = stripVietnameseTones(s);
  if (low === 'thai nguyen' || low === 'toan tinh' || low === 'tat ca') return 'ALL';
  const mapped = normalizeUnitCode(s);
  return mapped || 'ALL';
}

export function normalizeSecurityPolicy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rateRaw = Number(src.rateLimitPerChatPerHour);
  const rateLimitPerChatPerHour = Number.isFinite(rateRaw)
    ? Math.max(1, Math.min(500, Math.round(rateRaw)))
    : DEFAULT_SECURITY_POLICY.rateLimitPerChatPerHour;

  return {
    allowLegalDocs: typeof src.allowLegalDocs === 'boolean' ? src.allowLegalDocs : DEFAULT_SECURITY_POLICY.allowLegalDocs,
    allowDisbursement: typeof src.allowDisbursement === 'boolean' ? src.allowDisbursement : DEFAULT_SECURITY_POLICY.allowDisbursement,
    allowAdvances: typeof src.allowAdvances === 'boolean' ? src.allowAdvances : DEFAULT_SECURITY_POLICY.allowAdvances,
    allowReconcile: typeof src.allowReconcile === 'boolean' ? src.allowReconcile : DEFAULT_SECURITY_POLICY.allowReconcile,
    blockTabmisAlways: typeof src.blockTabmisAlways === 'boolean' ? src.blockTabmisAlways : DEFAULT_SECURITY_POLICY.blockTabmisAlways,
    rateLimitPerChatPerHour,
  };
}

function hasTabAccess(boundUser, tabKey) {
  if (!boundUser) return false;
  if (boundUser.isAdmin) return true;
  if (Array.isArray(boundUser.allowedTabs)) return boundUser.allowedTabs.includes(tabKey);
  return false;
}

function canUseTool(name, boundUser, securityPolicy) {
  const policy = normalizeSecurityPolicy(securityPolicy);
  if (name === 'search_legal_docs') {
    return policy.allowLegalDocs && hasTabAccess(boundUser, 'docs');
  }
  if (['get_overview_kpi', 'search_projects', 'get_investor_summary', 'get_unit_comparison'].includes(name)) {
    return policy.allowDisbursement && (hasTabAccess(boundUser, 'dashboard') || hasTabAccess(boundUser, 'reports'));
  }
  if (name === 'get_advances_report') {
    return policy.allowAdvances && hasTabAccess(boundUser, 'advances');
  }
  if (name === 'get_reconcile_summary') {
    return policy.allowReconcile && hasTabAccess(boundUser, 'reconcile');
  }
  return false;
}

export function getAvailableToolDeclarations(boundUser, securityPolicy) {
  const policy = normalizeSecurityPolicy(securityPolicy);
  return TOOL_SCHEMAS.filter((t) => canUseTool(t.name, boundUser, policy));
}

function getLatestPeriodNote(meta) {
  const notes = meta?.period_notes;
  if (!notes || typeof notes !== 'object') return null;
  const keys = Object.keys(notes).sort();
  if (!keys.length) return null;
  const lastKey = keys[keys.length - 1];
  const entry = notes[lastKey];
  if (!entry || (!entry.commentary && !entry.recommendations)) return null;
  return {
    reportDate: lastKey,
    commentary: String(entry.commentary || '').slice(0, 600),
    recommendations: String(entry.recommendations || '').slice(0, 600),
  };
}

function filterProjectsByUnit(projects, requestedUnit) {
  const list = Array.isArray(projects) ? projects : [];
  if (!requestedUnit || requestedUnit === 'ALL') return list;
  return list.filter((p) => (p.unit || 'nv1') === requestedUnit || (requestedUnit === 'nv1' && Boolean(p.linkedFromKhvLedger)));
}

function summarizeProjectRow(p) {
  const khv26 = round2(p.khv26);
  const tt26 = round2(p.tt26);
  const khv25 = round2(p.khv25);
  const tt25 = round2(p.tt25);
  const khv = round2(khv26 + khv25);
  const tt = round2(tt26 + tt25);
  const remaining = round2(khv - tt);
  return {
    code: String(p.code || ''),
    name: String(p.name || ''),
    investor: String(p.investor || 'Chưa xác định CĐT'),
    unit: p.unit || 'nv1',
    unitLabel: unitLabel(p.unit || 'nv1'),
    khv26Million: khv26,
    tt26Million: tt26,
    khv25Million: khv25,
    tt25Million: tt25,
    totalKhvMillion: khv,
    totalDisbursedMillion: tt,
    remainingMillion: remaining,
    pct: calcPct(tt, khv),
    outsideKhv: Boolean(p.outsideKhv),
    manualDisb: Boolean(p.manualDisb),
  };
}

export async function executeBotTool(name, args = {}, ctx = {}) {
  const policy = normalizeSecurityPolicy(ctx.securityPolicy);
  const boundUser = ctx.boundUser;
  const safeArgs = args && typeof args === 'object' ? args : {};

  if (!canUseTool(name, boundUser, policy)) {
    return {
      blocked: true,
      tool: name,
      reason: 'Nhóm dữ liệu này đang bị tắt trong chính sách bảo mật Bot hoặc tài khoản Gmail gắn với nhóm không có quyền truy cập.',
    };
  }

  if (name === 'search_legal_docs') {
    const res = searchLegalDocs(safeArgs.query || '', {
      doc: safeArgs.doc || 'all',
      limit: 4,
      maxChars: 1800,
      docsDir: ctx.docsDir,
    });
    return { blocked: false, ...res };
  }

  const requestedYear = Number(safeArgs.year) || Number(ctx.defaultYear) || 2026;
  const loaded = await ctx.loadDatasetForYear(requestedYear);
  if (!loaded || !loaded.dataset) {
    return {
      blocked: false,
      error: `Không tìm thấy dữ liệu cho niên độ ${requestedYear}.`,
      availableYears: loaded?.availableYears || [],
    };
  }

  const { year, dataset, availableYears, fallbackFromClosedYear } = loaded;
  const baseInfo = {
    fiscalYear: year,
    unitOfMeasure: 'Triệu đồng',
    reportDate: dataset.meta?.report_date || '',
    availableYears: availableYears || [year],
    ...(fallbackFromClosedYear ? { fallbackFromClosedYear } : {}),
  };

  if (name === 'get_overview_kpi') {
    const unit = normalizeUnitArg(safeArgs.unit);
    const rows = filterProjectsByUnit(dataset.projects, unit);
    let khv26 = 0, tt26 = 0, khv25 = 0, tt25 = 0;
    for (const p of rows) {
      khv26 += Number(p.khv26) || 0;
      tt26 += Number(p.tt26) || 0;
      khv25 += Number(p.khv25) || 0;
      tt25 += Number(p.tt25) || 0;
    }
    const totalKhv = round2(khv26 + khv25);
    const totalTt = round2(tt26 + tt25);
    const remaining = round2(totalKhv - totalTt);
    const visibleUnits = (dataset.meta?.units || []).map((u) => ({ id: u.id, label: u.label }));

    return {
      blocked: false,
      ...baseInfo,
      unit,
      unitLabel: unitLabel(unit),
      projectCount: rows.length,
      khv26Million: round2(khv26),
      tt26Million: round2(tt26),
      pct26: calcPct(tt26, khv26),
      khv25Million: round2(khv25),
      tt25Million: round2(tt25),
      pct25: calcPct(tt25, khv25),
      totalKhvMillion: totalKhv,
      totalDisbursedMillion: totalTt,
      remainingMillion: remaining,
      disbursementRatePct: calcPct(totalTt, totalKhv),
      latestPeriodNote: getLatestPeriodNote(dataset.meta),
      allowedUnits: visibleUnits,
    };
  }

  if (name === 'search_projects') {
    const unit = normalizeUnitArg(safeArgs.unit);
    const queryNorm = stripVietnameseTones(safeArgs.query || '');
    const invNorm = stripVietnameseTones(safeArgs.investor || '');
    const filter = ['all', 'slow', 'zero_khv', 'has_khvkd', 'top_remaining'].includes(safeArgs.filter)
      ? safeArgs.filter
      : 'all';
    const sortBy = ['khv_desc', 'remaining_desc', 'rate_asc', 'rate_desc', 'code_asc'].includes(safeArgs.sortBy)
      ? safeArgs.sortBy
      : (filter === 'top_remaining' ? 'remaining_desc' : (filter === 'slow' ? 'rate_asc' : 'khv_desc'));
    const limit = Math.max(1, Math.min(20, Number(safeArgs.limit) || 10));

    let items = filterProjectsByUnit(dataset.projects, unit).map(summarizeProjectRow);

    if (queryNorm) {
      items = items.filter((p) => {
        const hay = stripVietnameseTones(`${p.code} ${p.name} ${p.investor}`);
        return hay.includes(queryNorm);
      });
    }
    if (invNorm) {
      items = items.filter((p) => stripVietnameseTones(p.investor).includes(invNorm));
    }

    if (filter === 'slow') {
      items = items.filter((p) => p.totalKhvMillion > 0 && (p.pct ?? 0) < 50);
    } else if (filter === 'zero_khv') {
      items = items.filter((p) => p.totalKhvMillion <= 0 && p.totalDisbursedMillion !== 0);
    } else if (filter === 'has_khvkd') {
      items = items.filter((p) => p.khv25Million > 0 || p.tt25Million > 0);
    } else if (filter === 'top_remaining') {
      items = items.filter((p) => p.remainingMillion > 0);
    }

    if (sortBy === 'remaining_desc') items.sort((a, b) => b.remainingMillion - a.remainingMillion);
    else if (sortBy === 'rate_asc') items.sort((a, b) => (a.pct ?? 999) - (b.pct ?? 999) || b.totalKhvMillion - a.totalKhvMillion);
    else if (sortBy === 'rate_desc') items.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.totalKhvMillion - a.totalKhvMillion);
    else if (sortBy === 'code_asc') items.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
    else items.sort((a, b) => b.totalKhvMillion - a.totalKhvMillion);

    return {
      blocked: false,
      ...baseInfo,
      unit,
      filter,
      sortBy,
      appliedLimit: limit,
      totalMatched: items.length,
      projects: items.slice(0, limit),
    };
  }

  if (name === 'get_investor_summary') {
    const unit = normalizeUnitArg(safeArgs.unit);
    const invNorm = stripVietnameseTones(safeArgs.investor || '');
    const limit = Math.max(1, Math.min(25, Number(safeArgs.limit) || 12));
    const rows = filterProjectsByUnit(dataset.projects, unit).map(summarizeProjectRow);

    const byInv = new Map();
    for (const p of rows) {
      const key = p.investor || 'Chưa xác định CĐT';
      if (invNorm && !stripVietnameseTones(key).includes(invNorm)) continue;
      if (!byInv.has(key)) {
        byInv.set(key, {
          investor: key,
          projectCount: 0,
          khv26Million: 0,
          tt26Million: 0,
          khv25Million: 0,
          tt25Million: 0,
          totalKhvMillion: 0,
          totalDisbursedMillion: 0,
          projects: [],
        });
      }
      const g = byInv.get(key);
      g.projectCount++;
      g.khv26Million += p.khv26Million;
      g.tt26Million += p.tt26Million;
      g.khv25Million += p.khv25Million;
      g.tt25Million += p.tt25Million;
      g.totalKhvMillion += p.totalKhvMillion;
      g.totalDisbursedMillion += p.totalDisbursedMillion;
      g.projects.push(p);
    }

    const investors = Array.from(byInv.values())
      .map((g) => {
        const totalKhv = round2(g.totalKhvMillion);
        const totalTt = round2(g.totalDisbursedMillion);
        const remaining = round2(totalKhv - totalTt);
        const base = {
          investor: g.investor,
          projectCount: g.projectCount,
          khv26Million: round2(g.khv26Million),
          tt26Million: round2(g.tt26Million),
          khv25Million: round2(g.khv25Million),
          tt25Million: round2(g.tt25Million),
          totalKhvMillion: totalKhv,
          totalDisbursedMillion: totalTt,
          remainingMillion: remaining,
          pct: calcPct(totalTt, totalKhv),
        };
        if (invNorm) {
          base.topRemainingProjects = g.projects
            .sort((a, b) => b.remainingMillion - a.remainingMillion)
            .slice(0, 5)
            .map((x) => ({
              code: x.code,
              name: x.name,
              unit: x.unit,
              totalKhvMillion: x.totalKhvMillion,
              totalDisbursedMillion: x.totalDisbursedMillion,
              remainingMillion: x.remainingMillion,
              pct: x.pct,
            }));
        }
        return base;
      })
      .sort((a, b) => b.totalKhvMillion - a.totalKhvMillion);

    return {
      blocked: false,
      ...baseInfo,
      unit,
      totalInvestors: investors.length,
      investors: investors.slice(0, limit),
    };
  }

  if (name === 'get_unit_comparison') {
    const rows = Array.isArray(dataset.projects) ? dataset.projects : [];
    const byUnit = new Map();
    const ensure = (u) => {
      if (!byUnit.has(u)) {
        byUnit.set(u, { unitId: u, unitLabel: unitLabel(u), projectCount: 0, khv: 0, tt: 0 });
      }
      return byUnit.get(u);
    };

    // v2.8 shared-KHV rule (mirrors public/app.js computeUnitComparison): payment at a PGD carries that project's KHV to the paying unit without double-counting
    const pgdPayByCode = new Map();
    for (const p of rows) {
      const u = p.unit || 'nv1';
      if (u === 'nv1' || !p.code) continue;
      const tt = (Number(p.tt25) || 0) + (Number(p.tt26) || 0);
      if (Math.abs(tt) > 1e-9) {
        if (!pgdPayByCode.has(p.code)) pgdPayByCode.set(p.code, []);
        pgdPayByCode.get(p.code).push({ unit: u, absTt: Math.abs(tt) });
      }
    }

    for (const p of rows) {
      const u = p.unit || 'nv1';
      const khv = (Number(p.khv25) || 0) + (Number(p.khv26) || 0);
      const tt = (Number(p.tt25) || 0) + (Number(p.tt26) || 0);
      if (u === 'nv1' && p.code && pgdPayByCode.has(p.code)) {
        const payers = pgdPayByCode.get(p.code);
        const totAbs = payers.reduce((s, x) => s + x.absTt, 0);
        if (totAbs > 0) {
          for (const payer of payers) ensure(payer.unit).khv += khv * (payer.absTt / totAbs);
        } else {
          ensure(payers[0].unit).khv += khv;
        }
        continue;
      }
      const b = ensure(u);
      b.projectCount++;
      b.khv += khv;
      b.tt += tt;
    }

    const ordered = [];
    const unitIds = CANONICAL_UNIT_ORDER.filter((u) => u !== 'ALL' && byUnit.has(u));
    if (unitIds.length > 1) {
      let totCount = 0, totKhv = 0, totTt = 0;
      for (const u of unitIds) {
        const b = byUnit.get(u);
        totCount += b.projectCount;
        totKhv += b.khv;
        totTt += b.tt;
      }
      const totalKhv = round2(totKhv);
      const totalTt = round2(totTt);
      ordered.push({
        unitId: 'ALL',
        unitLabel: 'Thái Nguyên (ALL)',
        projectCount: totCount,
        totalKhvMillion: totalKhv,
        totalDisbursedMillion: totalTt,
        remainingMillion: round2(totalKhv - totalTt),
        pct: calcPct(totalTt, totalKhv),
      });
    }

    for (const u of unitIds) {
      const b = byUnit.get(u);
      const totalKhv = round2(b.khv);
      const totalTt = round2(b.tt);
      ordered.push({
        unitId: b.unitId,
        unitLabel: b.unitLabel,
        projectCount: b.projectCount,
        totalKhvMillion: totalKhv,
        totalDisbursedMillion: totalTt,
        remainingMillion: round2(totalKhv - totalTt),
        pct: calcPct(totalTt, totalKhv),
      });
    }

    return {
      blocked: false,
      ...baseInfo,
      units: ordered,
    };
  }

  if (name === 'get_advances_report') {
    const asOfRaw = String(safeArgs.asOfDate || '').trim();
    const asOfDate = asOfRaw || dataset.meta?.advance_ref_date || dataset.advance_baseline?.refDate || todayVietnamIso();
    const limit = Math.max(1, Math.min(20, Number(safeArgs.limit) || 10));
    const queryNorm = stripVietnameseTones(safeArgs.query || '');
    const ageBucket = ['all', 'u3', '3_6', '6_9', 'o9'].includes(safeArgs.ageBucket) ? safeArgs.ageBucket : 'all';
    const ndkt9251Only = Boolean(safeArgs.ndkt9251Only);

    const groups = Array.isArray(dataset.advance_groups) ? dataset.advance_groups : [];
    const derived = groups.length
      ? deriveAdvanceSummaryFromGroups(groups, asOfDate, year)
      : (Array.isArray(dataset.advance_summary) ? dataset.advance_summary.filter((r) => (Number(r.du) || 0) > 0) : []);

    let filtered = derived.filter((r) => (Number(r.du) || 0) > 0);
    if (queryNorm) {
      filtered = filtered.filter((r) =>
        stripVietnameseTones(`${r.maDA || ''} ${r.tenDA || ''} ${r.investor || ''} ${r.hmTm || ''}`).includes(queryNorm)
      );
    }
    if (ndkt9251Only) {
      filtered = filtered.filter((r) => String(r.maNDKT || '') === '9251' || r.is9251);
    }
    if (ageBucket === 'u3') filtered = filtered.filter((r) => (Number(r.u3) || 0) > 0);
    else if (ageBucket === '3_6') filtered = filtered.filter((r) => ((Number(r.m36c) || 0) + (Number(r.m36p) || 0)) > 0);
    else if (ageBucket === '6_9') filtered = filtered.filter((r) => ((Number(r.m69c) || 0) + (Number(r.m69p) || 0)) > 0);
    else if (ageBucket === 'o9') filtered = filtered.filter((r) => ((Number(r.o9c) || 0) + (Number(r.o9p) || 0)) > 0);

    let totalDu = 0, u3 = 0, m36c = 0, m36p = 0, m69c = 0, m69p = 0, o9c = 0, o9p = 0;
    for (const r of filtered) {
      totalDu += Number(r.du) || 0;
      u3 += Number(r.u3) || 0;
      m36c += Number(r.m36c) || 0;
      m36p += Number(r.m36p) || 0;
      m69c += Number(r.m69c) || 0;
      m69p += Number(r.m69p) || 0;
      o9c += Number(r.o9c) || 0;
      o9p += Number(r.o9p) || 0;
    }

    const toMil = (vnd) => round2((Number(vnd) || 0) / 1e6);
    const items = filtered.slice(0, limit).map((r) => ({
      unit: r.unit || 'nv1',
      maDA: r.maDA || '',
      tenDA: r.tenDA || '',
      hmTm: r.hmTm || '',
      investor: r.investor || 'Chưa xác định CĐT',
      maNDKT: r.maNDKT || '',
      ngayBD: r.ngayBD || '',
      months: Number(r.months) || 0,
      duMillion: toMil(r.du),
      duVnd: Math.round(Number(r.du) || 0),
      o9Million: toMil((Number(r.o9c) || 0) + (Number(r.o9p) || 0)),
    }));

    return {
      blocked: false,
      ...baseInfo,
      asOfDate: typeof asOfDate === 'string' ? asOfDate : fmtDateISO(asOfDate),
      ageBucket,
      ndkt9251Only,
      openGroupCount: filtered.length,
      totalOpenVnd: Math.round(totalDu),
      totalOpenMillion: toMil(totalDu),
      bucketsMillion: {
        u3: toMil(u3),
        m36: toMil(m36c + m36p),
        m36CurrentYear: toMil(m36c),
        m36PriorYears: toMil(m36p),
        m69: toMil(m69c + m69p),
        m69CurrentYear: toMil(m69c),
        m69PriorYears: toMil(m69p),
        o9: toMil(o9c + o9p),
        o9CurrentYear: toMil(o9c),
        o9PriorYears: toMil(o9p),
      },
      items,
    };
  }

  if (name === 'get_reconcile_summary') {
    const queryNorm = stripVietnameseTones(safeArgs.query || '');
    const limit = Math.max(1, Math.min(20, Number(safeArgs.limit) || 10));
    const thbcMap = dataset.thbc && typeof dataset.thbc === 'object' ? dataset.thbc : {};
    const projects = Array.isArray(dataset.projects) ? dataset.projects : [];

    // Aggregate ĐTKB by project code first to avoid double-counting THBC when a code spans multiple unit rows
    const byCode = new Map();
    for (const p of projects) {
      const code = String(p.code || '').trim();
      if (!code) continue;
      if (queryNorm && !stripVietnameseTones(`${code} ${p.name || ''} ${p.investor || ''}`).includes(queryNorm)) continue;
      if (!byCode.has(code)) {
        byCode.set(code, { code, name: p.name || '', units: new Set(), dtkbTt: 0 });
      }
      const agg = byCode.get(code);
      if (!agg.name && p.name) agg.name = p.name;
      agg.units.add(p.unit || 'nv1');
      agg.dtkbTt += (Number(p.tt26) || 0) + (Number(p.tt25) || 0);
    }

    let totalDtkbAll = 0;
    let totalDtkbMatched = 0;
    let totalThbcMatched = 0;
    let matchedProjectCount = 0;
    const discrepancies = [];

    for (const agg of byCode.values()) {
      const dtkbTt = round2(agg.dtkbTt);
      totalDtkbAll += dtkbTt;
      const thbcRec = thbcMap[agg.code];
      if (!thbcRec) continue;
      const thbcTt = round2(Number(thbcRec.tt ?? thbcRec.gn ?? 0));
      matchedProjectCount++;
      totalDtkbMatched += dtkbTt;
      totalThbcMatched += thbcTt;
      const diff = round2(dtkbTt - thbcTt);
      if (Math.abs(diff) > 0.001) {
        discrepancies.push({
          code: agg.code,
          name: agg.name,
          unit: Array.from(agg.units).join(','),
          dtkbMillion: dtkbTt,
          thbcMillion: thbcTt,
          diffDtkbMinusThbcMillion: diff,
        });
      }
    }

    discrepancies.sort((a, b) => Math.abs(b.diffDtkbMinusThbcMillion) - Math.abs(a.diffDtkbMinusThbcMillion));

    // Security guardrail: Tabmis is ALWAYS blocked when policy.blockTabmisAlways is true OR user is non-Admin
    const tabmisBlocked = policy.blockTabmisAlways !== false || !boundUser?.isAdmin;
    return {
      blocked: false,
      ...baseInfo,
      tabmisBlocked,
      tabmisNotice: tabmisBlocked
        ? 'Số liệu sổ cái 8 tài khoản Tabmis bị khóa cứng trên Bot theo quy định bảo mật KBNN.'
        : 'Chế độ Admin mở rộng.',
      thbcProjectCount: Object.keys(thbcMap).length,
      matchedProjectCount,
      totalDtkbAllMillion: round2(totalDtkbAll),
      totalDtkbMillion: round2(totalDtkbMatched),
      totalThbcMillion: round2(totalThbcMatched),
      totalDiffDtkbMinusThbcMillion: round2(totalDtkbMatched - totalThbcMatched),
      discrepancyCount: discrepancies.length,
      discrepancies: discrepancies.slice(0, limit),
    };
  }

  return { blocked: true, error: `Công cụ không tồn tại: ${name}` };
}
