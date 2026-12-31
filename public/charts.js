// Self-contained high-DPI Canvas chart engine for BCVDT v2 (zero CDN dependency)
export const BCVDTCharts = {
  _tooltipEl: null,

  _getTooltip() {
    if (this._tooltipEl && document.body.contains(this._tooltipEl)) return this._tooltipEl;
    const el = document.createElement('div');
    el.id = 'bcvdt-chart-tooltip';
    el.style.cssText = 'position:fixed;display:none;pointer-events:none;z-index:9999;background:rgba(15,23,42,.95);color:#f8fafc;padding:8px 11px;border-radius:8px;font-size:12px;line-height:1.45;box-shadow:0 10px 25px rgba(15,23,42,.28);max-width:300px;border:1px solid rgba(148,163,184,.25);backdrop-filter:blur(4px);';
    document.body.appendChild(el);
    this._tooltipEl = el;
    return el;
  },

  _showTooltip(clientX, clientY, html) {
    const el = this._getTooltip();
    el.innerHTML = html;
    el.style.display = 'block';
    const rect = el.getBoundingClientRect();
    let left = clientX + 14;
    let top = clientY + 14;
    if (left + rect.width > window.innerWidth - 10) left = Math.max(8, clientX - rect.width - 14);
    if (top + rect.height > window.innerHeight - 10) top = Math.max(8, clientY - rect.height - 14);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  },

  _hideTooltip() {
    if (this._tooltipEl) this._tooltipEl.style.display = 'none';
  },

  _findHit(canvas, x, y) {
    const regs = canvas.__hitRegions || [];
    for (let i = regs.length - 1; i >= 0; i--) {
      const rg = regs[i];
      if (rg.type === 'rect') {
        if (x >= rg.x && x <= rg.x + rg.w && y >= rg.y && y <= rg.y + rg.h) return rg;
      } else if (rg.type === 'arc') {
        const dx = x - rg.cx, dy = y - rg.cy;
        const dist = Math.hypot(dx, dy);
        if (dist >= rg.rInner && dist <= rg.rOuter + 6) {
          let ang = Math.atan2(dy, dx);
          if (ang < -Math.PI / 2) ang += Math.PI * 2;
          if (ang >= rg.start && ang <= rg.end) return rg;
        }
      }
    }
    return null;
  },

  _bindInteractions(canvas) {
    if (canvas.__bcvdtBound) return;
    canvas.__bcvdtBound = true;
    const handleMove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = this._findHit(canvas, x, y);
      if (hit && hit.html) {
        canvas.style.cursor = 'pointer';
        this._showTooltip(e.clientX, e.clientY, hit.html);
      } else {
        canvas.style.cursor = 'default';
        this._hideTooltip();
      }
    };
    canvas.addEventListener('mousemove', handleMove);
    canvas.addEventListener('mouseleave', () => this._hideTooltip());
    canvas.addEventListener('click', (e) => {
      const rect = canvas.getBoundingClientRect();
      const hit = this._findHit(canvas, e.clientX - rect.left, e.clientY - rect.top);
      if (hit) {
        if (hit.html) this._showTooltip(e.clientX, e.clientY, hit.html);
        if (typeof hit.onClick === 'function') hit.onClick(hit);
      } else {
        this._hideTooltip();
      }
    });
  },

  _wrapText(ctx, text, maxWidth, maxLines = 3) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${cur} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        cur = test;
      } else {
        lines.push(cur);
        cur = words[i];
        if (lines.length === maxLines - 1) {
          const rest = [cur, ...words.slice(i + 1)].join(' ');
          let trimmed = rest;
          while (trimmed.length > 3 && ctx.measureText(trimmed + '…').width > maxWidth) {
            trimmed = trimmed.slice(0, -1).trim();
          }
          lines.push(trimmed === rest ? rest : `${trimmed}…`);
          return lines;
        }
      }
    }
    lines.push(cur);
    return lines.slice(0, maxLines);
  },

  _fmtMoney(val, unitLabel = '') {
    const n = Number(val) || 0;
    const s = n.toLocaleString('vi-VN', { maximumFractionDigits: n >= 1000 ? 1 : 2 });
    return unitLabel ? `${s} ${unitLabel}` : s;
  },

  _prep(canvas) {
    if (!canvas) return null;
    this._bindInteractions(canvas);
    canvas.__hitRegions = [];
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(280, Math.floor((rect && rect.width) || canvas.clientWidth || 500));
    const h = Math.max(180, Math.floor((rect && rect.height) || canvas.clientHeight || 280));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    return { ctx, w, h };
  },

  _empty(ctx, w, h, msg = 'Chưa có dữ liệu hiển thị') {
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    ctx.fillText(msg, w / 2, h / 2);
  },

  drawStackedBar(canvas, labels, paidVals, remVals, unitLabel = '') {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    if (!labels.length) return this._empty(ctx, w, h);

    const pad = { top: 44, right: 16, bottom: 96, left: 68 };
    const cw = w - pad.left - pad.right;
    const ch = Math.max(100, h - pad.top - pad.bottom);
    const maxVal = Math.max(1, ...labels.map((_, i) => (paidVals[i] || 0) + (remVals[i] || 0))) * 1.16;

    // Legend
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#0f766e'; ctx.fillRect(pad.left, 8, 12, 10);
    ctx.fillStyle = '#334155'; ctx.fillText('Đã giải ngân', pad.left + 16, 13);
    ctx.fillStyle = '#cbd5e1'; ctx.fillRect(pad.left + 108, 8, 12, 10);
    ctx.fillStyle = '#334155'; ctx.fillText('Còn lại', pad.left + 124, 13);
    ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
    ctx.fillText(unitLabel ? `ĐVT: ${unitLabel} (Di chuột/bấm vào cột xem chi tiết)` : 'Di chuột/bấm vào cột xem chi tiết', w - pad.right, 13);

    const steps = 4;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'right';
    for (let i = 0; i <= steps; i++) {
      const val = (maxVal / steps) * i;
      const y = pad.top + ch - (ch * i) / steps;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(w - pad.right, y); ctx.stroke();
      ctx.fillText(Math.round(val).toLocaleString('vi-VN'), pad.left - 8, y);
    }

    const slot = cw / labels.length;
    const bw = Math.min(48, Math.max(18, slot * 0.56));
    const maxLabelW = Math.max(46, slot - 6);
    const labelFont = slot < 82 ? '9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' : '10.2px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    const lineH = slot < 82 ? 11.5 : 13;

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    labels.forEach((lbl, i) => {
      const paid = Math.max(0, paidVals[i] || 0);
      const rem = Math.max(0, remVals[i] || 0);
      const tot = paid + rem;
      const pct = tot > 0 ? (paid / tot) * 100 : 0;
      const x = pad.left + slot * i + (slot - bw) / 2;
      const hPaid = (paid / maxVal) * ch;
      const hRem = (rem / maxVal) * ch;
      const yPaid = pad.top + ch - hPaid;
      const yRem = yPaid - hRem;

      ctx.fillStyle = '#0f766e';
      ctx.fillRect(x, yPaid, bw, hPaid);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(x, yRem, bw, hRem);

      // Top labels: KHV total + % rate above stacked bar
      const topY = Math.max(pad.top + 6, yRem - 3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#0f766e';
      ctx.font = '700 9.8px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
      ctx.fillText(`${pct.toFixed(1)}%`, x + bw / 2, topY);
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.2px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
      const compactKhv = tot >= 1000 ? `${tot.toLocaleString('vi-VN', { maximumFractionDigits: 0 })}` : `${tot.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}`;
      ctx.fillText(compactKhv, x + bw / 2, Math.max(pad.top - 4, topY - 11));

      // Wrap full CĐT name onto 2–4 clean lines below axis
      ctx.fillStyle = '#334155';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = labelFont;
      const lines = this._wrapText(ctx, lbl, maxLabelW, 5);
      lines.forEach((ln, li) => {
        ctx.fillText(ln, x + bw / 2, pad.top + ch + 7 + li * lineH);
      });

      const tipHtml = `<div style="font-weight:700;margin-bottom:4px;color:#5eead4;">${esc(lbl)}</div>
        <div>Tổng KHV: <b>${this._fmtMoney(tot, unitLabel)}</b></div>
        <div>Đã giải ngân: <b style="color:#5eead4;">${this._fmtMoney(paid, unitLabel)}</b> (${pct.toFixed(2)}%)</div>
        <div>Còn lại: <b style="color:#cbd5e1;">${this._fmtMoney(rem, unitLabel)}</b></div>`;
      // Hit region covering entire bar + label slot for effortless hover/click
      canvas.__hitRegions.push({
        type: 'rect',
        x: pad.left + slot * i + 1,
        y: Math.min(yRem - 22, pad.top + ch - 24),
        w: slot - 2,
        h: Math.max(30, pad.top + ch - Math.min(yRem - 22, pad.top + ch - 24) + pad.bottom - 10),
        html: tipHtml,
      });
    });
  },

  drawDonut(canvas, items, centerLabel = '', unitLabel = '', onSliceClick = null, highlightKey = '', centerSubText = '') {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    const positive = items.filter((x) => Math.max(0, x.val || 0) > 0);
    const total = positive.reduce((a, x) => a + x.val, 0);
    if (total <= 0) return this._empty(ctx, w, h);

    const cx = w / 2, cy = h / 2;
    const rOuter = Math.min(w, h) * 0.41;
    const rInner = rOuter * 0.56;
    let angle = -Math.PI / 2;
    const hasHighlight = Boolean(highlightKey && highlightKey !== 'ALL' && positive.some((x) => x.key === highlightKey));
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    positive.forEach((it) => {
      const sweep = (it.val / total) * Math.PI * 2;
      const isActive = hasHighlight && it.key === highlightKey;
      const midAngle = angle + sweep / 2;
      const ox = isActive ? Math.cos(midAngle) * 6 : 0;
      const oy = isActive ? Math.sin(midAngle) * 6 : 0;

      ctx.save();
      ctx.globalAlpha = hasHighlight && !isActive ? 0.28 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + ox, cy + oy);
      ctx.arc(cx + ox, cy + oy, isActive ? rOuter + 4 : rOuter, angle, angle + sweep);
      ctx.closePath();
      ctx.fillStyle = it.color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      const pct = (it.val / total) * 100;
      const tipHtml = `<div style="font-weight:700;margin-bottom:3px;color:#fff;">${esc(it.label)}</div>
        <div>Giá trị: <b>${this._fmtMoney(it.val, unitLabel)}</b></div>
        <div>Tỷ trọng: <b style="color:#5eead4;">${pct.toFixed(2)}%</b></div>`;
      canvas.__hitRegions.push({
        type: 'arc',
        cx: cx + ox, cy: cy + oy, rInner, rOuter: isActive ? rOuter + 4 : rOuter,
        start: angle, end: angle + sweep,
        html: tipHtml,
        onClick: onSliceClick ? () => onSliceClick(it.key || '') : null,
      });

      angle += sweep;
    });

    ctx.beginPath();
    ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    const activeItem = hasHighlight ? positive.find((x) => x.key === highlightKey) : null;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    ctx.fillText(centerLabel || `${positive.length} nguồn`, cx, cy - 8);
    ctx.fillStyle = centerSubText ? '#0f766e' : (activeItem ? activeItem.color : '#64748b');
    ctx.font = (centerSubText || activeItem) ? '700 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' : '10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    const subTxt = centerSubText || (activeItem ? `${((activeItem.val / total) * 100).toFixed(1)}%` : '100%');
    ctx.fillText(subTxt, cx, cy + 9);
  },

  drawLine(canvas, labels, pcts, targetPct = 95) {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    if (!labels.length) return this._empty(ctx, w, h, 'Chưa có mốc snapshot');

    const pad = { top: 26, right: 24, bottom: 32, left: 46 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = '#0f766e'; ctx.fillRect(pad.left, 8, 16, 3);
    ctx.fillStyle = '#334155'; ctx.fillText('Thực tế (%)', pad.left + 22, 10);
    ctx.fillStyle = '#e11d48'; ctx.fillRect(pad.left + 110, 8, 16, 3);
    ctx.fillStyle = '#334155'; ctx.fillText(`Mục tiêu (${targetPct}%)`, pad.left + 132, 10);

    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
    [0, 25, 50, 75, 100].forEach((v) => {
      const y = pad.top + ch - (v / 105) * ch;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(w - pad.right, y); ctx.stroke();
      ctx.fillText(`${v}%`, pad.left - 8, y);
    });

    const yT = pad.top + ch - (targetPct / 105) * ch;
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#e11d48'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(pad.left, yT); ctx.lineTo(w - pad.right, yT); ctx.stroke();
    ctx.restore();

    const pts = labels.map((lbl, i) => {
      const x = labels.length === 1 ? pad.left + cw / 2 : pad.left + (cw * i) / (labels.length - 1);
      const y = pad.top + ch - (Math.min(105, Math.max(0, pcts[i] || 0)) / 105) * ch;
      return { x, y, lbl, val: pcts[i] || 0 };
    });

    if (pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pad.top + ch);
      pts.forEach((pt) => ctx.lineTo(pt.x, pt.y));
      ctx.lineTo(pts[pts.length - 1].x, pad.top + ch);
      ctx.closePath();
      ctx.fillStyle = 'rgba(15, 118, 110, 0.11)';
      ctx.fill();

      ctx.beginPath();
      pts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.strokeStyle = '#0f766e'; ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    pts.forEach((pt) => {
      ctx.beginPath(); ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0f766e'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();

      ctx.fillStyle = '#0f172a'; ctx.textAlign = 'center'; ctx.font = '700 10.5px sans-serif';
      ctx.fillText(`${pt.val.toFixed(1)}%`, pt.x, pt.y - 12);
      ctx.fillStyle = '#475569'; ctx.font = '10.5px sans-serif';
      ctx.fillText(pt.lbl, pt.x, pad.top + ch + 14);
    });
  },

  drawHorizontalPct(canvas, labels, pcts) {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    if (!labels.length) return this._empty(ctx, w, h);

    const pad = { top: 10, right: 54, bottom: 22, left: 175 };
    const cw = Math.max(80, w - pad.left - pad.right);
    const ch = h - pad.top - pad.bottom;
    const rowH = ch / labels.length;
    const bh = Math.min(18, Math.max(9, rowH * 0.62));

    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    [0, 25, 50, 75, 100].forEach((v) => {
      const x = pad.left + (v / 105) * cw;
      ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + ch); ctx.stroke();
      ctx.fillText(`${v}%`, x, pad.top + ch + 6);
    });

    labels.forEach((lbl, i) => {
      const val = Math.max(0, pcts[i] || 0);
      const y = pad.top + i * rowH + (rowH - bh) / 2;
      const bw = (Math.min(105, val) / 105) * cw;
      ctx.fillStyle = val >= 80 ? '#059669' : val >= 50 ? '#0d9488' : '#d97706';
      ctx.fillRect(pad.left, y, bw, bh);

      ctx.fillStyle = '#334155'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const short = lbl.length > 26 ? lbl.slice(0, 25) + '…' : lbl;
      ctx.fillText(short, pad.left - 8, y + bh / 2);

      ctx.fillStyle = '#0f172a'; ctx.textAlign = 'left'; ctx.font = '700 10.5px sans-serif';
      ctx.fillText(`${val.toFixed(1)}%`, pad.left + bw + 6, y + bh / 2);
      ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    });
  },

  drawUnitComparison(canvas, items, unitLabel = '') {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    if (!items.length) return this._empty(ctx, w, h);

    const pad = { top: 28, right: 20, bottom: 42, left: 68 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;
    const maxVal = Math.max(1, ...items.map((x) => Math.max(x.khv, x.tt))) * 1.15;

    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8'; ctx.fillRect(pad.left, 8, 12, 10);
    ctx.fillStyle = '#334155'; ctx.fillText(`KHV (${unitLabel})`, pad.left + 16, 13);
    ctx.fillStyle = '#0f766e'; ctx.fillRect(pad.left + 135, 8, 12, 10);
    ctx.fillStyle = '#334155'; ctx.fillText(`Đã giải ngân (${unitLabel})`, pad.left + 151, 13);

    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const y = pad.top + ch - (ch * i) / 4;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(w - pad.right, y); ctx.stroke();
      ctx.fillText(Math.round(val).toLocaleString('vi-VN'), pad.left - 8, y);
    }

    const slot = cw / items.length;
    const bw = Math.min(24, Math.max(8, slot * 0.34));
    items.forEach((it, i) => {
      const cx = pad.left + slot * i + slot / 2;
      const hK = (Math.max(0, it.khv) / maxVal) * ch;
      const hT = (Math.max(0, it.tt) / maxVal) * ch;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(cx - bw - 1, pad.top + ch - hK, bw, hK);
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(cx + 1, pad.top + ch - hT, bw, hT);

      const topY = pad.top + ch - Math.max(hK, hT) - 6;
      ctx.fillStyle = it.khv > 0 ? '#0f766e' : '#6366f1';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.font = '700 10px sans-serif';
      const tag = it.khv > 0 ? `${((it.tt / it.khv) * 100).toFixed(1)}%` : (it.tt > 0 ? 'Ngoài KHV' : '—');
      ctx.fillText(tag, cx, Math.max(pad.top + 8, topY));

      ctx.fillStyle = '#334155'; ctx.textBaseline = 'top'; ctx.font = '600 10.5px sans-serif';
      ctx.fillText(it.label, cx, pad.top + ch + 8);
    });
  },

  drawAdvanceAging(canvas, buckets, unitLabel = '') {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    const total = buckets.reduce((a, b) => a + (b.cur || 0) + (b.prior || 0), 0);
    if (total <= 0) return this._empty(ctx, w, h);

    const pad = { top: 30, right: 16, bottom: 42, left: 68 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;
    const maxVal = Math.max(1, ...buckets.map((b) => (b.cur || 0) + (b.prior || 0))) * 1.15;

    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = '#0284c7'; ctx.fillRect(pad.left, 8, 12, 10);
    ctx.fillStyle = '#334155'; ctx.fillText('KHV năm nay', pad.left + 16, 13);
    ctx.fillStyle = '#be123c'; ctx.fillRect(pad.left + 115, 8, 12, 10);
    ctx.fillStyle = '#334155'; ctx.fillText('KHV các năm trước', pad.left + 131, 13);
    ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
    ctx.fillText(`ĐVT: ${unitLabel}`, w - pad.right, 13);

    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const y = pad.top + ch - (ch * i) / 4;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(w - pad.right, y); ctx.stroke();
      ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
      ctx.fillText(Math.round(val).toLocaleString('vi-VN'), pad.left - 8, y);
    }

    const slot = cw / buckets.length;
    const bw = Math.min(62, Math.max(24, slot * 0.56));
    buckets.forEach((b, i) => {
      const cur = Math.max(0, b.cur || 0);
      const prior = Math.max(0, b.prior || 0);
      const x = pad.left + slot * i + (slot - bw) / 2;
      const hCur = (cur / maxVal) * ch;
      const hPr = (prior / maxVal) * ch;
      const yCur = pad.top + ch - hCur;
      const yPr = yCur - hPr;

      ctx.fillStyle = b.colorCur || '#0284c7';
      ctx.fillRect(x, yCur, bw, hCur);
      ctx.fillStyle = b.colorPrior || '#be123c';
      ctx.fillRect(x, yPr, bw, hPr);

      const tot = cur + prior;
      ctx.fillStyle = '#0f172a'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.font = '700 10.5px sans-serif';
      ctx.fillText(tot.toLocaleString('vi-VN', { maximumFractionDigits: 1 }), x + bw / 2, Math.max(pad.top + 8, yPr - 4));

      ctx.fillStyle = '#334155'; ctx.textBaseline = 'top'; ctx.font = '600 11px sans-serif';
      ctx.fillText(b.label, x + bw / 2, pad.top + ch + 8);
    });
  },

  drawHorizontalMoney(canvas, labels, vals, unitLabel = '', color = '#be123c') {
    const p = this._prep(canvas);
    if (!p) return;
    const { ctx, w, h } = p;
    if (!labels.length) return this._empty(ctx, w, h);

    const pad = { top: 10, right: 78, bottom: 24, left: 175 };
    const cw = Math.max(80, w - pad.left - pad.right);
    const ch = h - pad.top - pad.bottom;
    const maxVal = Math.max(1, ...vals) * 1.1;
    const rowH = ch / labels.length;
    const bh = Math.min(18, Math.max(9, rowH * 0.62));

    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const x = pad.left + (cw * i) / 4;
      ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + ch); ctx.stroke();
      ctx.fillText(Math.round(val).toLocaleString('vi-VN'), x, pad.top + ch + 6);
    }

    labels.forEach((lbl, i) => {
      const v = Math.max(0, vals[i] || 0);
      const y = pad.top + i * rowH + (rowH - bh) / 2;
      const bw = (v / maxVal) * cw;
      ctx.fillStyle = color;
      ctx.fillRect(pad.left, y, bw, bh);

      ctx.fillStyle = '#334155'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const short = lbl.length > 26 ? lbl.slice(0, 25) + '…' : lbl;
      ctx.fillText(short, pad.left - 8, y + bh / 2);

      ctx.fillStyle = '#0f172a'; ctx.textAlign = 'left'; ctx.font = '700 10px sans-serif';
      ctx.fillText(`${v.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}`, pad.left + bw + 6, y + bh / 2);
      ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    });
    if (unitLabel) {
      ctx.fillStyle = '#64748b'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.font = '10px sans-serif';
      ctx.fillText(`ĐVT: ${unitLabel}`, w - 6, h - 2);
    }
  },
};
