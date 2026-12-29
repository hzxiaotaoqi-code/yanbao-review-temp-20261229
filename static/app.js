/* Shared small helpers for the workbench. */
(function () {
  "use strict";
  window.showToast = function (msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(window.__toastT);
    window.__toastT = setTimeout(() => el.classList.remove("show"), 2600);
  };
  // Give the upload form a small unsaved-file hint.
  const form = document.getElementById("upload-form");
  if (form) {
    form.addEventListener("submit", () => {
      const btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = "正在解析、匹配、取证…（预计 8–30 秒）"; }
    });
  }
  // Evaluation: custom test copy generator.
  const genForm = document.getElementById("gen-form");
  if (genForm) {
    genForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const out = document.getElementById("gen-result");
      const sample_key = document.getElementById("gen-sample").value;
      const scenario = document.getElementById("gen-scenario").value;
      if (out) out.innerHTML = '<span class="loading"><i></i> 正在生成测试副本并重读文件…</span>';
      try {
        const r = await fetch("/api/evaluation/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sample_key, scenario }) });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || "生成失败");
        const s = j.sample; const a = (s.annotations || [])[0] || {};
        if (out) out.innerHTML = `<div class="callout gold" style="margin-top:8px"><b>已生成：</b>${s.label} <span class="mono">${s.id}</span><br><span class="beforeafter"><span class="old">${a.before || ""}</span> → <span class="new">${a.after || ""}</span></span><br>预期：模型 ${a.expected ? a.expected.model : "—"} / 财报 ${a.expected ? a.expected.filing : "—"}；${a.reason || ""}<br><span class="muted">样本已写入 eval_index；“运行评分”后会进入评测。</span></div>`;
        window.showToast("测试副本已生成；点“运行/刷新评分”纳入结果");
      } catch (err) {
        if (out) out.innerHTML = `<div class="callout red" style="margin-top:8px">生成失败：${String(err.message || err)}</div>`;
      }
    });
  }

  // Task: manual filing-fact supplement / replacement.
  const mf = document.getElementById("manual-fact-form");
  if (mf) {
    mf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const out = document.getElementById("manual-result");
      const root = document.getElementById("task-root");
      const taskId = root ? root.dataset.taskId : "";
      const fd = new FormData(mf);
      const payload = Object.fromEntries(fd.entries());
      payload.value = Number(payload.value);
      if (out) out.textContent = "正在补录并重跑财报路线…";
      try {
        const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/manual-fact`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || "补录失败");
        if (out) out.textContent = "已补录，正在刷新结果…";
        window.location.reload();
      } catch (err) {
        if (out) out.textContent = "补录失败：" + String(err.message || err);
      }
    });
  }

  // Qwen second-review switch: persisted runtime setting, off by default.
  const qwenToggle = document.getElementById("qwen-toggle");
  if (qwenToggle) {
    const qwenState = document.getElementById("qwen-state");
    const syncQwen = () => {
      if (qwenState) qwenState.textContent = qwenToggle.checked ? "已开启" : "默认关";
    };
    syncQwen();
    qwenToggle.addEventListener("change", async () => {
      const want = qwenToggle.checked;
      qwenToggle.disabled = true;
      try {
        const r = await fetch("/api/settings/qwen-review", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: want }),
        });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || "设置失败");
        qwenToggle.checked = !!j.enabled;
        syncQwen();
        window.showToast(j.enabled ? "Qwen 二次校核已开启：本次任务的 claim 摘要与证据将发送给 Qwen" : "Qwen 二次校核已关闭（默认）");
      } catch (err) {
        qwenToggle.checked = !want;
        syncQwen();
        window.showToast("Qwen 设置失败：" + String(err.message || err));
      } finally {
        qwenToggle.disabled = false;
      }
    });
  }
})();
