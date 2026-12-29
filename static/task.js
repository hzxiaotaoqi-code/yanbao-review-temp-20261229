/* Task page: summary, original-document highlighting, evidence annotation, human review. */
(function () {
  "use strict";
  const raw = document.getElementById("task-data");
  if (!raw) return;
  const task = JSON.parse(raw.textContent);
  const NO_SCROLL = new URLSearchParams(location.search).has("noscroll");
  const claims = task.claims || [];
  const byId = Object.fromEntries(claims.map(c => [c.id, c]));
  const narratives = task.narrative_numbers || [];
  const tableNums = task.table_numbers || [];
  const narrById = Object.fromEntries(narratives.concat(tableNums).map(n => [n.id, n]));
  const statusClass = { "一致": "ok", "不一致": "bad", "待确认": "warn", "未核验": "unk", "不适用": "na" };
  const overallLabel = { problem: "差异", pending: "待确认", unverified: "未核验", ok: "一致" };
  const issueLabel = { both_mismatch: "两路不一致", model_mismatch: "模型不一致", filing_mismatch: "年报不一致", pending: "待确认", unverified: "未核验", ok: "一致" };
  const impLabel = { high: "高", medium: "中", low: "低" };
  const humanLabel = { null: "待处理", "": "待处理", confirmed: "已确认问题", false_positive: "已标记误报", deferred: "已暂缓" };
  let selectedId = null;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }
  function highlightNumber(text, token) {
    const safe = esc(text || "");
    const t = esc(token || "");
    if (!t) return safe;
    try {
      const re = new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
      return safe.replace(re, m => '<mark class="num-hit">' + m + '</mark>');
    } catch (e) {
      return safe;
    }
  }
  function badge(status) { return `<span class="badge ${statusClass[status] || "na"}">${esc(status)}</span>`; }
  const naLabels = { forecast: "预测·无对应财报", valuation: "目标价·分析师预测", missing_data: "财报缺数据" };
  function naBadge(r) {
    if (!r || !r.na_type) return "";
    return ` <span class="badge na-tag ${esc(r.na_type)}">${esc(naLabels[r.na_type] || r.na_type)}</span>`;
  }
  function firstOcc(c, kind) { return (c.occurrences || []).find(o => !kind || o.kind === kind) || (c.occurrences || [])[0] || {}; }
  function locatorText(c) {
    const o = firstOcc(c);
    if (o.kind === "table_cell") return `表格 T${o.table_index == null ? "?" : o.table_index} · R${(o.row || 0) + 1}C${(o.col || 0) + 1}`;
    return `原文 ${o.block_id || "—"}`;
  }
  function fmtValue(v, unitType, currency, signed) {
    if (v == null || Number.isNaN(Number(v))) return "—";
    const n = Number(v);
    const sign = signed && n > 0 ? "+" : (n < 0 ? "−" : "");
    const a = Math.abs(n);
    if (unitType === "percent") return `${sign}${a.toFixed(2)}pct`;
    if (unitType === "per_share") return `${sign}${a.toFixed(4)}`;
    if (unitType === "multiple") return `${sign}${a.toFixed(2)}x`;
    if (unitType === "money") {
      const u = currency === "USD" ? ["亿美元", "百万美元", "美元"] : currency === "HKD" ? ["亿港元", "百万港元", "港元"] : ["亿元", "百万元", "元"];
      if (a >= 1e8) return `${sign}${(a / 1e8).toFixed(4)}${u[0]}`;
      if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(3)}${u[1]}`;
      return `${sign}${a.toFixed(2)}${u[2]}`;
    }
    return `${sign}${a}`;
  }
  function diffText(r) {
    if (!r || r.diff == null) return "—";
    const c = byId[currentIdOfDiff] || null;
    return `${c ? "" : ""}${fmtValue(r.diff, "money", null, true)}`;
  }
  let currentIdOfDiff = null;
  function diffCell(c) {
    currentIdOfDiff = c.id;
    const parts = [];
    for (const [key, label] of [["model", "模型"], ["filing", "年报"]]) {
      const r = c[key];
      if (r && r.diff != null) {
        const pct = r.diff_pct == null ? "" : `（${(r.diff_pct * 100).toFixed(2)}%）`;
        parts.push(`<span class="${r.status === "不一致" ? "m" : "ok"}">${label} ${fmtValue(r.diff, c.unit_type, c.currency, true)}${pct}</span>`);
      }
    }
    return parts.length ? parts.join("<br>") : "—";
  }
  function statusKey(c) {
    if (c.overall === "problem") return c.baseline_doubt ? "problem_baseline" : "problem_new";
    return c.overall;
  }
  function claimOutcome(ids) {
    const rank = { problem: 0, pending: 1, unverified: 2, ok: 3 };
    let st = "ok";
    for (const id of ids) {
      const o = (byId[id] || {}).overall || "unverified";
      if ((rank[o] == null ? 9 : rank[o]) < (rank[st] == null ? 9 : rank[st])) st = o;
    }
    return st === "ok" ? "consistent" : st;
  }
  function claimSearch(c) {
    return [c.id, c.company_name, c.metric_label, c.period_label, c.display, c.context, c.model && c.model.status, c.filing && c.filing.status].join(" ").toLowerCase();
  }

  /* ---------- build document ---------- */
  function buildIntervals(blockId) {
    const raw = [];
    for (const c of claims) {
      for (const o of (c.occurrences || [])) {
        if (o.kind === "paragraph" && o.block_id === blockId && o.start != null && o.end != null) {
          raw.push({ start: o.start, end: o.end, id: c.id });
        }
      }
    }
    raw.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const it of raw) {
      const last = merged[merged.length - 1];
      if (last && it.start <= last.end) {
        last.end = Math.max(last.end, it.end);
        if (!last.ids.includes(it.id)) last.ids.push(it.id);
      } else merged.push({ start: it.start, end: it.end, ids: [it.id], type: "claim" });
    }
    for (const n of narratives) {
      for (const o of (n.occurrences || [])) {
        if (o.kind !== "paragraph" || o.block_id !== blockId || o.start == null || o.end == null) continue;
        if (merged.some(m => o.start < m.end && o.end > m.start)) continue;
        merged.push({ start: o.start, end: o.end, ids: [n.id], type: "narr" });
      }
    }
    merged.sort((a, b) => a.start - b.start || a.end - b.end);
    return merged;
  }
  function renderDocument() {
    const host = document.getElementById("document-view");
    host.innerHTML = "";
    const blocks = task.report.blocks || [];
    if (!blocks.length) {
      host.innerHTML = '<div class="empty">未能从这份 DOCX 中提取可显示的正文/表格。若这是图片或扫描件，请在“范围、边界与未覆盖”查看 OCR 限制。</div>';
      return;
    }
    for (const b of blocks) {
      if (b.type === "paragraph") {
        const p = document.createElement("p");
        p.className = "doc-p"; p.dataset.blockId = b.id;
        const text = b.text || "";
        const ints = buildIntervals(b.id);
        if (!ints.length) { p.textContent = text; host.appendChild(p); continue; }
        let last = 0;
        for (const it of ints) {
          if (it.start > last) p.appendChild(document.createTextNode(text.slice(last, it.start)));
          const mark = document.createElement("mark");
          if (it.type === "narr") {
            const n = narrById[it.ids[0]] || {};
            mark.className = `narr-mark ${n.status || ""}`;
            mark.dataset.narrIds = it.ids.join(" ");
            mark.title = `${n.id || it.ids[0]} ${n.token || ""} · ${n.status_label || ""}`;
          } else {
            mark.className = "claim-mark " + claimOutcome(it.ids);
            mark.dataset.claimIds = it.ids.join(" ");
            mark.title = it.ids.map(id => `${id} ${byId[id] ? byId[id].metric_label : ""}`).join("\n");
          }
          mark.textContent = text.slice(it.start, it.end);
          p.appendChild(mark);
          last = it.end;
        }
        if (last < text.length) p.appendChild(document.createTextNode(text.slice(last)));
        host.appendChild(p);
      } else if (b.type === "table") {
        const tbl = document.createElement("table"); tbl.className = "doc-table"; tbl.dataset.blockId = b.id;
        const rows = b.rows || [];
        for (let ri = 0; ri < rows.length; ri++) {
          const tr = document.createElement("tr");
          for (let ci = 0; ci < rows[ri].length; ci++) {
            const cell = rows[ri][ci];
            const td = document.createElement("td");
            td.textContent = cell.text || "";
            const ids = [];
            for (const c of claims) {
              for (const o of (c.occurrences || [])) {
                if (o.kind === "table_cell" && o.block_id === b.id && o.row === ri && o.col === ci) ids.push(c.id);
              }
            }
            const nids = [];
            for (const n of tableNums) {
              for (const o of (n.occurrences || [])) {
                if (o.kind === "table_cell" && o.block_id === b.id && o.row === ri && o.col === ci) nids.push(n.id);
              }
            }
            if (ids.length) { td.classList.add("claim-cell", claimOutcome(ids)); td.dataset.claimIds = [...new Set(ids)].join(" "); }
            if (nids.length) {
              const uniq = [...new Set(nids)];
              const first = narrById[uniq[0]] || {};
              td.classList.add("narr-cell", first.status || "");
              td.dataset.narrIds = uniq.join(" ");
              td.title = uniq.map(id => `${id} ${narrById[id] ? narrById[id].status_label : ""}`).join("\n");
            }
            tr.appendChild(td);
          }
          tbl.appendChild(tr);
        }
        host.appendChild(tbl);
      }
    }
  }

  /* ---------- summary ---------- */
  const sev = c => ({ problem_new: 0, problem_baseline: 1, pending: 2, unverified: 3, ok: 4 }[statusKey(c)] ?? 9);
  const impOrder = { high: 0, medium: 1, low: 2 };
  const impRank = { high: 3, medium: 2, low: 1 };
  let sortState = { key: null, dir: 0 };
  (function initSort() {
    const raw = new URLSearchParams(location.search).get("sort");
    if (!raw) return;
    const m = raw.match(/^(id|importance)_(asc|desc)$/);
    if (m) sortState = { key: m[1], dir: m[2] === "asc" ? 1 : -1 };
  })();
  function sortedClaimsList() {
    const base = [...claims].sort((a, b) => sev(a) - sev(b) || (impOrder[a.importance] ?? 9) - (impOrder[b.importance] ?? 9) || a.id.localeCompare(b.id));
    if (!sortState.key) return base;
    const d = sortState.dir;
    if (sortState.key === "id") {
      return [...claims].sort((a, b) => {
        const ai = parseInt(a.id.replace(/\D/g, ""), 10) || 0, bi = parseInt(b.id.replace(/\D/g, ""), 10) || 0;
        return d * ((ai - bi) || a.id.localeCompare(b.id));
      });
    }
    return [...claims].sort((a, b) => {
      const r = d * ((impRank[a.importance] ?? 0) - (impRank[b.importance] ?? 0));
      return r || sev(a) - sev(b) || a.id.localeCompare(b.id);
    });
  }
  function renderSortUI() {
    document.querySelectorAll(".sort-btn").forEach(b => {
      const active = sortState.key === b.dataset.sort;
      b.classList.toggle("active", active);
      const arrow = b.querySelector(".sort-arrow");
      if (arrow) arrow.textContent = active ? (sortState.dir > 0 ? "▲" : "▼") : "↕";
      b.setAttribute("aria-sort", active ? (sortState.dir > 0 ? "ascending" : "descending") : "none");
    });
  }
  function cycleSort(key) {
    const firstDir = key === "importance" ? -1 : 1;
    if (sortState.key !== key) sortState = { key, dir: firstDir };
    else if (sortState.dir === firstDir) sortState = { key, dir: -firstDir };
    else sortState = { key: null, dir: 0 };
    renderSummary();
    renderSortUI();
  }
  function rowHtml(c) {
    const h = c.human || {};
    const human = h.decision || "open";
    const baseTag = c.baseline_doubt ? '<span class="badge baseline">原件疑点</span>' : "";
    const overall = `<span class="badge ${c.overall === "problem" ? "bad" : c.overall === "pending" ? "warn" : c.overall === "unverified" ? "unk" : "ok"}">${overallLabel[c.overall] || c.overall}</span>`;
    return `<td class="num">${esc(c.id)}</td>
      <td><span class="company">${esc(c.company_name)}</span><span class="sub">${esc(c.company_code)}</span></td>
      <td><span class="metric">${esc(c.metric_label)}</span>${c.attribute === "forecast" ? '<span class="tar">预测</span>' : ""}${c.attribute === "current" ? '<span class="tar">当前</span>' : ""}</td>
      <td>${esc(c.period_label)}</td>
      <td class="val">${esc(c.display)}</td>
      <td class="val"><span>${esc(c.model && c.model.value_display || "—")}</span><br>${badge(c.model && c.model.status || "未核验")}</td>
      <td class="val"><span>${esc(c.filing && c.filing.value_display || "—")}</span><br>${badge(c.filing && c.filing.status || "未核验")}${naBadge(c.filing)}${c.filing && c.filing.derived ? ` <span class="badge calc">${(c.filing.derivation || {}).kind === "market" ? "市场数据" : "计算"}</span>` : ""}</td>
      <td class="diff">${diffCell(c)}</td>
      <td>${badge(c.model && c.model.status || "未核验")}</td>
      <td>${badge(c.filing && c.filing.status || "未核验")}</td>
      <td>${impLabel[c.importance] || "—"} ${baseTag}</td>
      <td class="human-mini">${esc(humanLabel[human] || "待处理")}${h.note ? '<br><span class="muted">有备注</span>' : ""}</td>
      <td><button type="button" class="btn small locate-btn" data-locate="${esc(c.id)}">定位 ↗</button><span class="loc">${esc(locatorText(c))}</span></td>`;
  }
  function renderSummary() {
    const body = document.getElementById("summary-body");
    body.innerHTML = sortedClaimsList().map(c => {
      const h = c.human || {};
      return `<tr data-claim-id="${esc(c.id)}" data-company="${esc(c.company_code)}" data-status="${esc(statusKey(c))}" data-issue="${esc(c.issue_type)}" data-importance="${esc(c.importance)}" data-human="${esc(h.decision || "open")}" data-na="${esc((c.filing && c.filing.na_type) || "")}" data-search="${esc(claimSearch(c))}">${rowHtml(c)}</tr>`;
    }).join("");
    if (!body.dataset.bound) {
      body.dataset.bound = "1";
      body.addEventListener("click", function (e) {
        const loc = e.target.closest("[data-locate]");
        if (loc) { e.stopPropagation(); selectClaim(loc.dataset.locate, { scrollDoc: true }); return; }
        const tr = e.target.closest("tr[data-claim-id]");
        if (tr) selectClaim(tr.dataset.claimId, { scrollDoc: true });
      });
    }
    if (selectedId) ensureRowActive(selectedId);
    applyFilters();
    renderSortUI();
  }
  function applyFilters() {
    const f = id => (document.getElementById(id) || {}).value || "all";
    const company = f("f-company"), status = f("f-status"), na = f("f-na"), issue = f("f-issue"), imp = f("f-importance"), human = f("f-human");
    const q = (document.getElementById("f-search") || {}).value || "";
    let visible = 0;
    document.querySelectorAll("#summary-body tr").forEach(tr => {
      const ok = (company === "all" || tr.dataset.company === company) &&
        (status === "all" || tr.dataset.status === status) &&
        (na === "all" || tr.dataset.na === na) &&
        (issue === "all" || tr.dataset.issue === issue) &&
        (imp === "all" || tr.dataset.importance === imp) &&
        (human === "all" || tr.dataset.human === human) &&
        (!q || tr.dataset.search.includes(q.toLowerCase()));
      tr.classList.toggle("hidden", !ok);
      if (ok) visible++;
    });
    const count = document.getElementById("summary-count");
    if (count) count.textContent = `显示 ${visible} / ${claims.length} 条`;
    updateDock();
  }
  function updateRow(c) {
    const tr = document.querySelector(`#summary-body tr[data-claim-id="${c.id}"]`);
    if (!tr) return;
    tr.outerHTML = `<tr data-claim-id="${esc(c.id)}" data-company="${esc(c.company_code)}" data-status="${esc(statusKey(c))}" data-issue="${esc(c.issue_type)}" data-importance="${esc(c.importance)}" data-human="${esc((c.human || {}).decision || "open")}" data-na="${esc((c.filing && c.filing.na_type) || "")}" data-search="${esc(claimSearch(c))}">${rowHtml(c)}</tr>`;
    applyFilters();
    if (selectedId === c.id) {
      const nr = document.querySelector(`#summary-body tr[data-claim-id="${c.id}"]`);
      if (nr) nr.classList.add("active");
    }
  }
  function ensureRowActive(id) {
    document.querySelectorAll("#summary-body tr.active").forEach(tr => tr.classList.remove("active"));
    const tr = document.querySelector(`#summary-body tr[data-claim-id="${id}"]`);
    if (tr) tr.classList.add("active");
  }

  /* ---------- annotation ---------- */
  function evHighlight(text, needles) {
    if (!text) return "";
    for (const raw of (needles || [])) {
      const n = String(raw == null ? "" : raw).trim();
      if (!n) continue;
      const idx = text.indexOf(n);
      if (idx < 0) continue;
      return esc(text.slice(0, idx)) + `<mark class="ev-hl">${esc(text.slice(idx, idx + n.length))}</mark>` + esc(text.slice(idx + n.length));
    }
    return esc(text);
  }
  function evidenceModel(r, c) {
    const e = r && r.evidence;
    if (!e) return "";
    const formula = e.formula ? `<br>公式 <span class="mono">${esc(e.formula)}</span>` : "";
    const cache = e.value == null ? "—" : `<mark class="ev-hl mono">${esc(e.value)}</mark>`;
    return `<div class="evidence"><b>模型证据</b>　${esc(e.file || "")} → <span class="mono">${esc(e.sheet || "")}!${esc(e.cell || "")}</span><br>缓存值 ${cache}${formula}<br><span class="muted">${esc(e.row_label || "")}</span></div>`;
  }
  function evidenceFiling(r, c) {
    const e = r && r.evidence;
    if (!e) return "";
    const test = e.is_test_copy ? `<span class="pill red">测试副本 · 非正式披露</span>` : "";
    const anchors = [e.anchor, e.search_term, r.fact && r.fact.anchor, r.fact && r.fact.search_term];
    const quote = e.quote ? `<div class="q">“${evHighlight(e.quote, anchors)}”</div>` : "";
    const link = e.is_test_copy ? "" : (e.official_url ? `<a href="${esc(e.official_url)}" target="_blank" rel="noopener">打开官方公告 ↗</a>　` : "");
    const local = e.source_key ? `<a href="/data-check/task/${encodeURIComponent(task.id)}/filing/${encodeURIComponent(e.source_key)}?q=${encodeURIComponent(e.search_term || e.anchor || "")}" target="_blank" rel="noopener">在当前任务的财报原文中查关键词 ↗</a>` : "";
    return `<div class="evidence"><b>财报证据</b> ${test}<br>${esc(e.title || "")}<br><span class="muted">${esc(e.date || "")} · ${esc(e.media || "")}${e.section ? " · " + esc(e.section) : ""}</span>${quote}${local} ${link}${e.search_term ? `<br><span class="muted">可搜索定位词：<span class="mono">${esc(e.search_term)}</span></span>` : ""}</div>`;
  }
  function humanBox(c) {
    const h = c.human || {};
    const d = h.decision || "";
    return `<div class="human-box">
      <h4>人工处理 <span class="muted" style="font-weight:400;text-transform:none;letter-spacing:0">· 与系统原判分开保存</span></h4>
      <div class="human-btns">
        <button type="button" data-decision="confirmed" class="${d === "confirmed" ? "active" : ""}">确认问题</button>
        <button type="button" data-decision="false_positive" class="${d === "false_positive" ? "active" : ""}">标记误报</button>
        <button type="button" data-decision="deferred" class="${d === "deferred" ? "active" : ""}">暂缓</button>
        <button type="button" data-decision="open" class="${d === "open" || !d ? "active" : ""}">恢复待处理</button>
      </div>
      <textarea class="human-note" id="human-note" placeholder="写备注：为什么确认/误报？需要向谁确认？建议怎么改？">${esc(h.note || "")}</textarea>
      <div class="human-foot"><span>${h.updated_at ? "上次保存 " + esc(h.updated_at) : "尚未人工处理"}</span><button class="btn small" type="button" id="save-note">保存人工处理</button></div>
    </div>`;
  }
  function recommendations(c) {
    const out = [];
    const m = c.model || {}, f = c.filing || {};
    if (c.overall === "problem") {
      if (m.status === "不一致") {
        const e = m.evidence || {};
        out.push(`回查模型 <b>${esc(e.file || "模型")} → ${esc(e.sheet || "")}!${esc(e.cell || "")}</b>：核对取数、公式、单位（百万元↔亿元）与预测版本，确认是模型错还是研报引用错。`);
      }
      if (f.status === "不一致") {
        const e = f.evidence || {};
        out.push(`回查财报原文：<b>${esc(e.title || "正式公告")}</b> 的原文摘录；确认期间、单位、是否同一口径后，再决定改研报数字还是改模型取数。`);
      }
      if (m.status === "不一致" && f.status === "不一致") out.push("两路都偏，优先检查共同上游：模型原始数据/取数是否被研报沿用了同一个错误；不要直接改稿，保留系统原判。");
      out.push("如确认是误报：请点“标记误报”并写清理由（例如口径不同、原文精度不同）；这会进入复评/评测改进记录。");
    } else if (c.overall === "pending") {
      out.push("先看是口径/单位/币种问题还是缺证据：能在模型或财报找到同口径值就补；不能确认就保留“待确认”，不要当作通过。");
      if (m.status === "待确认" || f.status === "待确认") out.push("两个模型/财报若对同一事实给出不同结论，保留双方理由并交人工终审。");
    } else if (c.overall === "unverified") {
      out.push("没有找到同口径证据：补传对应财报、确认指标映射，或人工核对原文；未核验不能计为通过。");
    } else {
      out.push("系统已找到一致证据并计算了差值/容差；建议抽检原始证据，确认不是两边一起沿用同一错误。");
    }
    return `<ul class="actions-list">${out.map(x => `<li>${x}</li>`).join("")}</ul>`;
  }
  function routeBox(c, key) {
    const r = c[key] || {};
    const label = key === "model" ? "模型一路（Excel）" : "财报一路（正式披露）";
    const cls = r.status === "不一致" ? "bad" : r.status === "一致" ? "ok" : "";
    const derivation = r && r.derivation ? `<div class="derived-box"><div class="derived-head"><span class="badge calc">${r.derivation.kind === "market" ? "市场数据复算" : "公式计算"}</span> <span class="derived-expr">${esc(r.derivation.expression || "")}</span></div><div class="derived-inputs">${(r.derivation.inputs || []).map(x => `<span>${esc(x.name || "")}${x.period ? `（${esc(x.period)}）` : ""}：${esc(x.display || String(x.value ?? ""))}</span>`).join("")}</div><div class="derived-note">${esc(r.derivation.note || "")}</div></div>` : "";
    const marketHint = (r.derivation && r.derivation.kind === "market") ? `<div class="derived-note" style="color:#8a5a1f"><b>现价口径：</b>用报告日 ${esc(r.derivation.price_date || "")} 收盘价除以 ${esc(c.period_label || c.period)} 的每股/收入指标；这是“报告日现价对应 ${esc(c.period_label || c.period)}”的 PE/PB/PS，<b>不是 ${esc(c.period_label || c.period)} 当时的历史 PE/PB/PS</b>。</div>` : "";
    return `<div class="route-box ${cls}">
      <div class="route-top"><b>${label}</b>${badge(r.status || "未核验")}${naBadge(r)}${r.derived ? `<span class="badge calc">${(r.derivation || {}).kind === "market" ? "市场数据复算" : "计算值"}</span>` : ""}</div>
      <div class="route-val">${esc(r.value_display || "—")} ${r.diff != null ? `<span class="muted">· 差 ${esc(fmtValue(r.diff, c.unit_type, c.currency, true))}${r.diff_pct != null ? `（${(r.diff_pct * 100).toFixed(2)}%）` : ""} · 容差 ±${esc(fmtValue(r.tolerance, c.unit_type, c.currency, false))}` : ""}</div>
      <div class="route-reason">${esc(r.reason || "")}</div>
      ${derivation}${marketHint}
      ${key === "model" ? evidenceModel(r, c) : evidenceFiling(r, c)}
    </div>`;
  }
  function qwenBox(c) {
    const q = c.qwen_review;
    if (!q) return "";
    const label = { agree: "同意", disagree: "有分歧", uncertain: "不确定" }[q.verdict] || q.verdict;
    const cls = q.verdict === "disagree" ? "bad" : q.verdict === "uncertain" ? "warn" : "ok";
    return `<div class="route-box qwen-route">
      <div class="route-top"><b>Qwen 二次校核</b><span class="badge ${cls}">${esc(label)}</span></div>
      <div class="route-reason">${esc(q.reason || "Qwen 未给出理由")}</div>
      <div class="muted" style="font-size:9.5px;margin-top:3px">独立复核意见，不改系统原判</div>
    </div>`;
  }
  function renderAnnotation(id) {
    const c = byId[id];
    const panel = document.getElementById("annotation-panel");
    if (!c) { panel.innerHTML = '<div class="anno-empty">没有找到这条记录。</div>'; return; }
    const h = c.human || {};
    const overallCls = c.overall === "problem" ? "bad" : c.overall === "pending" ? "warn" : c.overall === "unverified" ? "unk" : "ok";
    const occ = firstOcc(c);
    const locQuote = occ.sentence || c.context || "";
    const evidenceLoc = `<div class="evidence"><b>Word 原文位置</b>　${esc(locatorText(c))}${locQuote ? `<div class="q">“${highlightNumber(locQuote, c.raw_number || c.display)}”</div>` : ""}</div>`;
    panel.innerHTML = `
      <div class="anno-head">
        <div class="id">${esc(c.id)} · ${esc(c.company_name)} ${esc(c.company_code)}</div>
        <h3>${esc(c.metric_label)} <span style="font-family:var(--sans);font-size:13px;font-weight:400;color:var(--muted)">/ ${esc(c.period_label)}${c.attribute === "forecast" ? " · 预测" : c.attribute === "current" ? " · 当前" : ""}</span></h3>
        <div class="meta">研报原值 <b class="claim-selected-value">${esc(c.display)}</b> · ${esc(c.issue_type || "")}</div>
      </div>
      <div class="anno-badges">
        <span class="badge ${overallCls}">${overallLabel[c.overall] || c.overall}</span>
        <span class="badge ${c.importance === "high" ? "bad" : c.importance === "medium" ? "warn" : "unk"}">重要性 ${impLabel[c.importance] || "—"}</span>
        ${c.baseline_doubt ? '<span class="badge baseline">原件自带疑点</span>' : ""}
        <span class="badge ${statusClass[c.model && c.model.status] || "na"}">模型 ${esc(c.model && c.model.status)}</span>
        <span class="badge ${statusClass[c.filing && c.filing.status] || "na"}">财报 ${esc(c.filing && c.filing.status)}</span>${naBadge(c.filing)}
      </div>
      ${c.baseline_doubt ? '<div class="callout gold" style="font-size:10.5px;margin-bottom:7px">这是<strong>原件自带疑点</strong>，不是评测预置错误，也不是标准答案。</div>' : ""}
   <div class="anno-block"><h4>系统两路原判</h4>${routeBox(c, "model")}${routeBox(c, "filing")}${c.qwen_review ? qwenBox(c) : ""}</div>
      <div class="anno-block"><h4>原文定位</h4>${evidenceLoc}</div>
      <div class="anno-block"><h4>建议核查动作</h4>${recommendations(c)}</div>
      ${humanBox(c)}
   <div class="note" style="font-size:10px;margin-top:9px">AI 辅助状态：系统结论由本地规则、单位换算与程序计算产生；Qwen 二次校核若开启，只作为独立复核意见，不改系统原判。保密样本不调用云端模型；证据 ID 与数值均可回查，系统不会擅自改稿。</div>`;
    panel.querySelectorAll(".human-btns button").forEach(b => b.addEventListener("click", () => saveHuman(c.id, b.dataset.decision, document.getElementById("human-note").value)));
    const save = document.getElementById("save-note");
    if (save) save.addEventListener("click", () => saveHuman(c.id, h.decision || null, document.getElementById("human-note").value));
  }
  function highlightSelected(id) {
    document.querySelectorAll(".claim-mark.selected,.claim-cell.selected,.narr-mark.selected,.narr-cell.selected").forEach(el => el.classList.remove("selected"));
    const els = [...document.querySelectorAll(".claim-mark,.claim-cell")].filter(el => (el.dataset.claimIds || "").split(/\s+/).includes(id));
    els.forEach(el => el.classList.add("selected"));
  }
  function scrollDocToSelected(id) {
    const docView = document.getElementById("document-view");
    if (!docView) return;
    const el = [...docView.querySelectorAll(".claim-mark,.claim-cell")].find(e => (e.dataset.claimIds || "").split(/\s+/).includes(id));
    if (!el) return;
    const vr = docView.getBoundingClientRect(), er = el.getBoundingClientRect();
    const delta = er.top - vr.top - docView.clientHeight / 2 + er.height / 2;
    docView.scrollTo({ top: Math.max(0, docView.scrollTop + delta), behavior: "smooth" });
  }
  function scrollReaderToTop() {
    const reader = document.getElementById("reader");
    if (!reader) return;
    const top = reader.getBoundingClientRect().top + window.scrollY - (window.innerWidth > 900 ? 72 : 8);
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }
  let readerInView = false;
  function visibleClaimIds() {
    return [...document.querySelectorAll("#summary-body tr[data-claim-id]:not(.hidden)")].map(tr => tr.dataset.claimId);
  }
  function updateDock() {
    const dock = document.getElementById("review-dock");
    if (!dock) return;
    const c = byId[selectedId];
    const show = !!c && readerInView;
    dock.hidden = !show;
    if (!show) return;
    const ids = visibleClaimIds(), i = ids.indexOf(selectedId);
    document.getElementById("rd-id").textContent = c.id;
    document.getElementById("rd-meta").textContent = `${c.metric_label} · ${c.period_label} · ${c.display}`;
    document.getElementById("rd-prev").disabled = i <= 0;
    document.getElementById("rd-next").disabled = i < 0 || i >= ids.length - 1;
  }
  function revealRowInSummary(id, center) {
    const wrap = document.querySelector(".summary-wrap");
    const tr = document.querySelector(`#summary-body tr[data-claim-id="${id}"]`);
    if (!wrap || !tr || tr.classList.contains("hidden")) return;
    const wr = wrap.getBoundingClientRect(), rr = tr.getBoundingClientRect();
    const visible = rr.top >= wr.top + 2 && rr.bottom <= wr.bottom - 2;
    if (visible && !center) return;
    const delta = rr.top - wr.top - (center ? (wrap.clientHeight - tr.offsetHeight) / 2 : 20);
    wrap.scrollTo({ top: Math.max(0, wrap.scrollTop + delta), behavior: "smooth" });
  }
  function backToSummary() {
    const tr = document.querySelector(`#summary-body tr[data-claim-id="${selectedId}"]`);
    if (!tr || tr.classList.contains("hidden")) {
      const t = document.getElementById("summary-table");
      if (t) window.scrollTo({ top: Math.max(0, t.getBoundingClientRect().top + window.scrollY - 90), behavior: "smooth" });
      return;
    }
    revealRowInSummary(selectedId, true);
    const t = document.getElementById("summary-table");
    window.scrollTo({ top: Math.max(0, t.getBoundingClientRect().top + window.scrollY - 96), behavior: "smooth" });
    tr.classList.add("row-flash");
    setTimeout(() => tr.classList.remove("row-flash"), 1600);
  }
  function stepClaim(delta) {
    const ids = visibleClaimIds();
    if (!ids.length) return;
    const i = ids.indexOf(selectedId);
    const j = i < 0 ? (delta > 0 ? 0 : ids.length - 1) : i + delta;
    if (j < 0 || j >= ids.length) return;
    selectClaim(ids[j], { scrollDoc: true, keepReader: true });
    revealRowInSummary(ids[j], false);
  }
  function selectClaim(id, opts) {
    if (!byId[id]) return;
    selectedId = id;
    ensureRowActive(id);
    highlightSelected(id);
    renderAnnotation(id);
    if (opts && opts.scrollDoc) {
      scrollDocToSelected(id);
      if (!(opts && opts.keepReader)) scrollReaderToTop();
    }
    updateDock();
  }
  function narrBadge(n) {
    const cls = n.status === "consistent" ? "ok" : n.status === "pending" ? "warn" : n.status === "not_found" ? "na" : "blue";
    return `<span class="badge ${cls}">${esc(n.status_label || n.status)}</span>`;
  }
  function renderNarrativeAnnotation(id) {
    const n = narrById[id];
    const panel = document.getElementById("annotation-panel");
    if (!n) { panel.innerHTML = '<div class="anno-empty">没有找到这条补充核验记录。</div>'; return; }
    const occ = (n.occurrences || [])[0] || {};
    const isTable = n.source_kind === "table" || occ.kind === "table_cell";
    const locText = isTable ? `表格 ${n.block_id} · R${(occ.row || 0) + 1}C${(occ.col || 0) + 1}` : `Word 原文 ${n.block_id || "—"}`;
    const ev = n.evidence || null;
    const evLabel = ev ? ({ external: "外部公开来源", table_calc: "表内 / 跨表公式复算", cross_ref: "同报告跨表引用", claim_ref: "已核验 claim 交叉引用", filing_calc: "年报精确金额复算", deepseek: "DeepSeek V4.1 Flash 复核" }[ev.source] || "公司财报") : "";
    const drv = ((task.deepseek_review || {}).items || {})[id] || null;
    const dsLabel = drv ? ({ correct: "认为正确", incorrect: "认为有误", uncertain: "不确定" }[drv.verdict] || drv.verdict) : "";
    const dsCls = drv ? ({ correct: "ok", incorrect: "bad", uncertain: "warn" }[drv.verdict] || "na") : "na";
    const dsHtml = drv ? `<div class="route-box ds-box"><div class="route-top"><b>DeepSeek 第二轮复核</b><span class="badge ${dsCls}">${esc(dsLabel)}</span>${drv.confidence != null ? `<span class="muted">置信度 ${esc(String(drv.confidence))}</span>` : ""}</div><div class="route-reason">${esc(drv.reason || "未给出理由")}</div><div class="muted" style="font-size:9.5px;margin-top:3px">AI 复核意见，仅作线索，不替代官方来源，不改系统原判。</div></div>` : "";
    panel.innerHTML = `
      <div class="anno-head">
        <div class="id">${esc(n.id)} · ${esc(n.company_name || "")} ${esc(n.company_code || "")}</div>
        <h3><span class="narr-anno-token">${esc(n.token)}</span> ${narrBadge(n)} ${ev && ev.source === "external" ? '<span class="badge blue">外部来源</span>' : ""}</h3>
        <div class="meta">${isTable ? "全文表格数字补核" : "正文数字补充核验"} · ${esc(n.status_label || n.status)}</div>
      </div>
      <div class="evidence"><b>${isTable ? "表格位置" : "Word 原文位置"}</b>　${esc(locText)}${n.sentence ? `<div class="q">“${highlightNumber(n.sentence, n.token)}”</div>` : ""}</div>
      ${ev ? `<div class="evidence"><b>核验证据</b>　${esc(evLabel)}<div class="q">${highlightNumber(ev.quote || "", n.token)}</div><div class="muted" style="font-size:9.5px;line-height:1.5">${esc(ev.title || "")}${ev.date ? " · " + esc(ev.date) : ""}${ev.official_url ? ` · <a href="${esc(ev.official_url)}" target="_blank" rel="noopener">查看来源 ↗</a>` : ""}</div></div>` : ""}
      <div class="route-box"><div class="route-top"><b>核验结论</b>${narrBadge(n)}${n.status === "forecast" || n.status === "market" ? '<span class="badge calc">归模型 / 估值路线</span>' : (n.status === "industry" ? '<span class="badge calc">行业 / 第三方口径</span>' : "")}</div><div class="route-reason">${esc(n.note || "")}</div></div>
      ${dsHtml}
      <div class="note" style="margin-top:8px">这条数字不在原财务 claim 表里，属于全文补充核验；原文中所有浅色下划线数字都可点击查看。</div>`;
  }
  function selectNarrative(id) {
    if (!narrById[id]) return;
    selectedId = null;
    ensureRowActive("");
    document.querySelectorAll(".claim-mark.selected,.claim-cell.selected,.narr-mark.selected,.narr-cell.selected").forEach(el => el.classList.remove("selected"));
    document.querySelectorAll(".narr-mark,.narr-cell").forEach(el => {
      if ((el.dataset.narrIds || "").split(/\s+/).includes(id)) el.classList.add("selected");
    });
    renderNarrativeAnnotation(id);
    updateDock();
  }
  async function saveHuman(id, decision, note) {
    try {
      const r = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/human`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ claim_id: id, decision: decision, note: note }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "保存失败");
      const c = byId[id];
      c.human = j.claim.human;
      Object.assign(task.summary, j.summary);
      updateRow(c);
      if (selectedId === id) renderAnnotation(id);
      toast("已保存人工处理；系统原判保持不变");
    } catch (e) { toast("保存失败：" + e.message); }
  }
  var toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  /* ---------- event wiring ---------- */
  document.getElementById("document-view").addEventListener("click", function (e) {
    const el = e.target.closest(".claim-mark,.claim-cell");
    if (el) {
      const ids = (el.dataset.claimIds || "").split(/\s+/).filter(Boolean);
      if (!ids.length) return;
      let pick = ids[0];
      if (selectedId && ids.includes(selectedId) && ids.length > 1) pick = ids[(ids.indexOf(selectedId) + 1) % ids.length];
      selectClaim(pick, { scrollDoc: false });
      return;
    }
    const ne = e.target.closest(".narr-mark,.narr-cell");
    if (!ne) return;
    const nids = (ne.dataset.narrIds || "").split(/\s+/).filter(Boolean);
    if (nids.length) selectNarrative(nids[0]);
  });
  const narrChecks = document.getElementById("narrative-checks");
  if (narrChecks) narrChecks.addEventListener("click", function (e) {
    if (e.target.closest("a")) return;
    const card = e.target.closest(".narr-card[data-narr-id]");
    if (card) selectNarrative(card.dataset.narrId);
  });
  ["f-company", "f-status", "f-na", "f-issue", "f-importance", "f-human", "f-search"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("input", applyFilters), el.addEventListener("change", applyFilters);
  });
  document.querySelectorAll(".sort-btn").forEach(b => b.addEventListener("click", () => cycleSort(b.dataset.sort)));
  const readerEl = document.getElementById("reader");
  const readerBack = document.getElementById("reader-back");
  if (readerBack) readerBack.addEventListener("click", backToSummary);
  const ruleWrap = document.getElementById("rule-wrap");
  const ruleBtn = document.getElementById("rule-btn");
  if (ruleWrap && ruleBtn) {
    const showRules = () => { ruleWrap.classList.add("open"); ruleBtn.setAttribute("aria-expanded", "true"); };
    const hideRules = () => { ruleWrap.classList.remove("open"); ruleBtn.setAttribute("aria-expanded", "false"); };
    ruleWrap.addEventListener("mouseenter", showRules);
    ruleWrap.addEventListener("mouseleave", hideRules);
    ruleBtn.addEventListener("focus", showRules);
    ruleBtn.addEventListener("blur", hideRules);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideRules(); });
  }
  const summaryWrap = document.querySelector(".summary-wrap");
  const summaryResizer = document.getElementById("summary-resizer");
  if (summaryWrap && summaryResizer) {
    const KEY = "dsh_summary_height";
    const MIN_H = 180;
    const hint = summaryResizer.querySelector(".sr-hint");
    const baseHint = hint ? hint.textContent : "";
    const maxH = () => Math.max(240, summaryWrap.scrollHeight + 6);
    const setHint = (h) => { if (hint) hint.textContent = h ? `高度 ${Math.round(h)}px · 双击复原` : baseHint; };
    const applyH = (h) => {
      const val = Math.round(Math.max(MIN_H, h));
      summaryWrap.style.height = val + "px";
      summaryWrap.style.maxHeight = "none";
      summaryResizer.setAttribute("aria-valuenow", String(val));
      setHint(val);
    };
    try {
      const saved = Number(localStorage.getItem(KEY));
      if (saved >= MIN_H) applyH(saved);
    } catch (e) {}
    let dragging = false, startY = 0, startH = 0;
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      summaryResizer.classList.remove("dragging");
      document.body.classList.remove("summary-resizing");
      try { summaryResizer.releasePointerCapture(e.pointerId); } catch (err) {}
      try { localStorage.setItem(KEY, String(Math.round(summaryWrap.getBoundingClientRect().height))); } catch (err) {}
    };
    summaryResizer.addEventListener("pointerdown", (e) => {
      dragging = true; startY = e.clientY; startH = summaryWrap.getBoundingClientRect().height;
      summaryWrap.style.height = startH + "px"; summaryWrap.style.maxHeight = "none";
      summaryResizer.classList.add("dragging"); document.body.classList.add("summary-resizing");
      try { summaryResizer.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    summaryResizer.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const h = Math.min(maxH(), Math.max(MIN_H, startH + (e.clientY - startY)));
      applyH(h);
    });
    summaryResizer.addEventListener("pointerup", endDrag);
    summaryResizer.addEventListener("pointercancel", endDrag);
    summaryResizer.addEventListener("dblclick", () => {
      summaryWrap.style.height = ""; summaryWrap.style.maxHeight = "";
      summaryResizer.setAttribute("aria-valuenow", "");
      setHint(0);
      try { localStorage.removeItem(KEY); } catch (err) {}
    });
    summaryResizer.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const cur = summaryWrap.getBoundingClientRect().height;
      const nxt = Math.min(maxH(), Math.max(MIN_H, cur + (e.key === "ArrowDown" ? 80 : -80)));
      applyH(nxt);
      try { localStorage.setItem(KEY, String(Math.round(nxt))); } catch (err) {}
    });
  }
  if (document.getElementById("review-dock")) {
    document.getElementById("rd-back").addEventListener("click", backToSummary);
    document.getElementById("rd-prev").addEventListener("click", () => stepClaim(-1));
    document.getElementById("rd-next").addEventListener("click", () => stepClaim(1));
  }
  if ("IntersectionObserver" in window && readerEl) {
    new IntersectionObserver(entries => { readerInView = entries[0].isIntersecting; updateDock(); }, { threshold: 0.12 }).observe(readerEl);
  } else readerInView = true;
  renderDocument();
  renderSummary();
  if (!claims.length) {
    document.getElementById("annotation-panel").innerHTML = '<div class="anno-empty">本任务未识别到可核对的数字。<br>请查看“范围、边界与未覆盖”：可能是图片/扫描页或正文缺少明确指标、单位与期间。</div>';
  } else {
    const ordered = sortedClaimsList();
    const first = ordered.find(c => c.overall === "problem" && !c.baseline_doubt) || ordered.find(c => c.baseline_doubt) || ordered.find(c => c.overall === "pending") || ordered.find(c => c.overall === "unverified") || ordered[0];
    setTimeout(() => { selectClaim(first.id, { scrollDoc: false }); }, 80);
  }
  const narrGrid = document.getElementById("narr-grid");
  if (narrGrid) {
    const narrCards = [...narrGrid.querySelectorAll(".narr-card")];
    const narrBtns = [...document.querySelectorAll(".narr-filter")];
    const applyNarr = (f) => {
      narrBtns.forEach(b => b.classList.toggle("sel", b.dataset.narr === f));
      narrCards.forEach(c => {
        const show = f === "all" || (f === "external" ? c.dataset.narrExternal === "1" : c.dataset.narrStatus === f);
        c.hidden = !show;
      });
    };
    narrBtns.forEach(b => b.addEventListener("click", () => applyNarr(b.dataset.narr)));
  }
})();
