const ORIGIN = "https://www.datalearner.com";

let payload = null;
let loadingData = false;
let activeCat = null;
let query = "";
let onlyOpen = false;
let onlyCn = false;
let limit = 10;
let expanded = new Set();
let toastTimer = null;

const $ = id => document.getElementById(id);

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtRefreshStamp(value) {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d)) return "—";
  const p = n => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  if (sameDay) return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtScore(score, unit) {
  if (score == null || !Number.isFinite(Number(score))) return "—";
  const n = Number(score);
  const s = String(Number(n.toFixed(2)));
  if (unit === "%") return `${s}%`;
  if (unit === "USD") return `$${s}`;
  if (unit) return `${s} ${unit}`;
  return s;
}

function errMessage(j) {
  if (!j) return "";
  const msg = typeof j.message === "string" ? j.message : "";
  const detail = typeof j.detail === "string" ? j.detail : "";
  if (msg && detail) return `${msg}（${detail}）`;
  if (msg) return msg;
  if (detail) return detail;
  const e = j.error;
  if (typeof e === "string") return e.replace(/_/g, " ");
  return "";
}

const detailOf = e => {
  const c = e && (e.cause?.code || e.cause?.message || e.cause);
  return (e && e.message || "未知错误") + (c ? ` (${c})` : "");
};

async function api(path) {
  let r;
  try {
    r = await fetch(path, { headers: { "Accept": "application/json" } });
  } catch (e) {
    throw new Error("无法连接本地服务：" + detailOf(e));
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = errMessage(j) || `请求失败（${r.status}）`;
    throw Object.assign(new Error(msg), { status: r.status, body: j });
  }
  return j;
}

function toast(text, kind = "") {
  const el = $("toast");
  el.textContent = text;
  el.className = "toast" + (kind ? " " + kind : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

function setConn(ok, text) {
  const el = $("conn-state");
  el.className = "conn" + (ok === true ? " ok" : ok === false ? " bad" : "");
  el.innerHTML = `<i></i>${esc(text)}`;
}

// ---------- 概览 / Tabs / 页脚 ----------

function renderOverview() {
  const stats = payload.stats || {};
  const cats = payload.categories || [];
  $("stat-updated").textContent = stats.latestVersion || "—";
  $("stat-updated-sub").textContent = fmtDate(payload.updatedAt);
  $("stat-cats").textContent = stats.categories ?? cats.length;
  $("stat-boards").textContent = stats.boards ?? 0;
  $("stat-boards-sub").textContent = `${stats.models ?? 0} 个模型`;
  $("stat-rows").textContent = Number(stats.rows || 0).toLocaleString("zh-CN");
}

function renderTabs() {
  const cats = payload.categories || [];
  $("tabs").innerHTML = cats.map(c => `
    <button class="tab${c.id === activeCat ? " active" : ""}" type="button" role="tab"
      aria-selected="${c.id === activeCat}" data-cat="${esc(c.id)}">
      ${esc(c.label)}<span class="n">${c.boards.length}</span>
    </button>`).join("");
  const cur = $("tabs").querySelector(".tab.active");
  if (cur) cur.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function renderFooter() {
  $("footer-fetched").textContent =
    `本次获取 ${fmtDate(payload.fetchedAt)}${payload.stale ? "（缓存）" : ""} · 数据缓存 10 分钟`;
}


// ---------- 榜单渲染 ----------

function scoreScale(rows) {
  const vals = rows.map(r => r.score).filter(v => typeof v === "number" && Number.isFinite(v));
  if (!vals.length) return { min: 0, max: 0 };
  return { min: Math.min(...vals), max: Math.max(...vals) };
}

function barPct(score, scale, lowerIsBetter) {
  if (typeof score !== "number" || !Number.isFinite(score)) return 0;
  if (scale.max === scale.min) return 100;
  const ratio = lowerIsBetter
    ? (scale.max - score) / (scale.max - scale.min)
    : (score - scale.min) / (scale.max - scale.min);
  return Math.round(12 + Math.max(0, Math.min(1, ratio)) * 88);
}

function modelInitial(r) {
  const s = String(r.organization || r.modelName || "?").trim();
  const m = s.match(/[A-Za-z0-9\u4e00-\u9fff]/);
  return (m ? m[0] : "?").toUpperCase();
}

function hueOf(s) {
  let h = 0;
  for (const ch of String(s || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}

function logoHtml(r) {
  const initial = esc(modelInitial(r));
  const hue = hueOf(r.organization || r.modelCode || r.modelName);
  const org = esc(r.organization || r.modelName || "");
  if (r.logoUrl) {
    return `<img class="model-logo" src="${esc(r.logoUrl)}" alt="" width="22" height="22"
      loading="lazy" decoding="async" referrerpolicy="no-referrer"
      data-initial="${initial}" data-hue="${hue}" title="${org}">`;
  }
  return `<span class="model-logo fallback" style="--h:${hue}" aria-hidden="true" title="${org}">${initial}</span>`;
}

function renderRow(r, board, scale) {
  const rankClass = r.rank === 1 ? " r1" : r.rank === 2 ? " r2" : r.rank === 3 ? " r3" : "";
  const tags = [
    r.openSource ? `<span class="tag open">开源</span>` : "",
    r.chinaOrg ? `<span class="tag cn">国产</span>` : "",
    r.modelConfig ? `<span class="tag cfg" title="${esc(r.modelConfig)}">${esc(r.modelConfig)}</span>` : ""
  ].join("");
  const href = ORIGIN + (r.modelUrl || `/ai-models/pretrained-models/${encodeURIComponent(r.modelCode)}`);
  const scoreText = fmtScore(r.score, board.unit);
  const pct = barPct(r.score, scale, board.lowerIsBetter);
  return `
    <li class="row${rankClass}">
      <span class="rank${rankClass}"${r.tied ? ' title="并列名次"' : ""}>${r.rank || "—"}</span>
      <div class="model" title="${esc((r.organization ? r.organization + " · " : "") + r.modelName)}">
        <div class="model-main">
          ${logoHtml(r)}
          <a class="model-name" href="${esc(href)}" target="_blank" rel="noreferrer"
            title="${esc(r.modelName + (r.tied ? "（并列）" : ""))}">${esc(r.modelName)}</a>
          ${tags}
        </div>
      </div>
      <div class="score" title="${esc(scoreText)}">
        <div class="score-bar"><i style="width:${pct}%"></i></div>
        <strong>${esc(scoreText)}</strong>
      </div>
    </li>`;
}

function boardTitle(board) {
  const code = String(board.benchmarkCode || "").toLowerCase();
  if (/^aa-(?:intelligence|quality)-index/.test(code)) return "AA Intelligence Index";
  if (/^agent-arena/.test(code)) return "LMArena Agent Arena Index";
  if (/^vals-index/.test(code)) return "Vals Index";
  if (/^epoch-capabilities-index$/.test(code)) return "Epoch Capabilities Index";
  return board.benchmarkName;
}

function boardVersion(board) {
  const m = String(board.benchmarkName || "").trim().match(/\bv\d+(?:\.\d+)*$/i);
  return m ? m[0] : "";
}

function renderBoardCard({ board, matched }) {
  const key = `${activeCat}|${board.benchmarkCode}`;
  const isExpanded = expanded.has(key);
  const rows = isExpanded ? matched : matched.slice(0, limit);
  const hasMore = matched.length > limit;
  const filtered = Boolean(query.trim() || onlyOpen || onlyCn);

  const scale = scoreScale(board.rows || []);
  const preview = board.previewCount ?? (board.rows || []).length;
  const total = board.totalModels ?? preview;
  const versionBase = board.sourceVersion ? `更新于 ${board.sourceVersion}` : "更新时间未知";
  const ver = boardVersion(board);
  const version = ver ? `${versionBase} · ${ver}` : versionBase;
  const lowerText = board.lowerIsBetter ? " · 越低越好" : "";
  const href = ORIGIN + (board.leaderboardPath || "/leaderboards");

  const footNote = filtered
    ? `匹配 ${matched.length} 条 / 预览 ${preview} 条${total > preview ? ` · 官网共 ${total} 个模型` : ""}`
    : `显示 ${rows.length} / ${preview} 条${total > preview ? ` · 官网共 ${total} 个模型` : ""}`;

  const moreBtn = hasMore
    ? `<button class="more-btn" type="button" data-expand="${esc(key)}">${isExpanded ? "收起" : `展开全部 ${matched.length} 条`}</button>`
    : "";

  return `
  <article class="board-card" data-board="${esc(board.benchmarkCode)}">
    <header class="board-head">
      <div class="board-title-wrap">
        <h2 class="board-title">${esc(boardTitle(board))}</h2>
        ${board.description ? `<p class="board-desc">${esc(board.description)}</p>` : ""}
        <p class="board-sub"><i class="meta-dot" aria-hidden="true"></i>${esc(version)}${esc(lowerText)}</p>
      </div>
      <a class="full-link" href="${esc(href)}" target="_blank" rel="noreferrer">完整排名 ›</a>
    </header>
    <div class="cols"><span>#</span><span>模型</span><span>分数</span></div>
    <ol class="rows">${rows.map(r => renderRow(r, board, scale)).join("")}</ol>
    <footer class="board-foot">
      <span class="foot-note" title="${esc(footNote)}">${esc(footNote)}</span>
      ${moreBtn}
    </footer>
  </article>`;
}

function renderBoards() {
  const cat = (payload.categories || []).find(c => c.id === activeCat) || payload.categories?.[0];
  if (!cat) return;

  const q = query.trim().toLowerCase();
  const active = Boolean(q || onlyOpen || onlyCn);
  const items = [];

  for (const board of cat.boards || []) {
    const matched = (board.rows || []).filter(r => {
      if (onlyOpen && !r.openSource) return false;
      if (onlyCn && !r.chinaOrg) return false;
      if (q) {
        const hay = `${r.modelName} ${r.organization} ${r.modelCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (active && matched.length === 0) continue;
    items.push({ board, matched });
  }

  if (!items.length) {
    $("boards").innerHTML = `
      <section class="empty board-empty">
        <div class="empty-icon" aria-hidden="true">
          <svg viewBox="0 0 48 48" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <circle cx="21" cy="21" r="11"/><path d="M29.5 29.5L39 39"/>
          </svg>
        </div>
        <h2>没有匹配的结果</h2>
        <p>当前分类下没有符合搜索或筛选条件的模型，换个关键词或清空筛选试试</p>
        <button class="btn" type="button" data-clear>清空搜索与筛选</button>
      </section>`;
    return;
  }

  $("boards").innerHTML = items.map(renderBoardCard).join("");
}

// ---------- 筛选交互 ----------

function syncFilterUI() {
  $("search").value = query;
  $("filter-open").setAttribute("aria-pressed", String(onlyOpen));
  $("filter-cn").setAttribute("aria-pressed", String(onlyCn));
  $("top-limit").value = String(limit);
}

function resetFilters() {
  query = "";
  onlyOpen = false;
  onlyCn = false;
  expanded.clear();
  syncFilterUI();
  renderBoards();
}

$("tabs").addEventListener("click", e => {
  const btn = e.target.closest("[data-cat]");
  if (!btn || btn.dataset.cat === activeCat) return;
  activeCat = btn.dataset.cat;
  expanded.clear();
  renderTabs();
  renderBoards();
});

$("search").addEventListener("input", e => {
  query = e.target.value;
  expanded.clear();
  renderBoards();
});

$("filter-open").addEventListener("click", () => {
  onlyOpen = !onlyOpen;
  expanded.clear();
  syncFilterUI();
  renderBoards();
});

$("filter-cn").addEventListener("click", () => {
  onlyCn = !onlyCn;
  expanded.clear();
  syncFilterUI();
  renderBoards();
});

$("top-limit").addEventListener("change", e => {
  const n = Number(e.target.value);
  limit = Number.isFinite(n) && n > 0 ? n : 10;
  expanded.clear();
  renderBoards();
});

$("boards").addEventListener("click", e => {
  const expandBtn = e.target.closest("[data-expand]");
  if (expandBtn) {
    const key = expandBtn.dataset.expand;
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
    renderBoards();
    return;
  }
  if (e.target.closest("[data-clear]")) resetFilters();
});

// 图片加载失败时降级为带机构首字母的色块
$("boards").addEventListener("error", e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("model-logo")) return;
  const fallback = document.createElement("span");
  fallback.className = "model-logo fallback";
  fallback.style.setProperty("--h", img.dataset.hue || "210");
  fallback.setAttribute("aria-hidden", "true");
  fallback.textContent = img.dataset.initial || "?";
  img.replaceWith(fallback);
}, true);

// ---------- 加载 ----------

async function loadData(force = false, { silent = false } = {}) {
  if (loadingData) return;
  loadingData = true;
  const isFirst = !payload;
  $("refresh-btn").disabled = true;
  $("refresh-btn").classList.add("spin");

  if (isFirst) {
    $("loading").hidden = false;
    $("empty").hidden = true;
    $("overview").hidden = true;
    $("controls").hidden = true;
    $("footer").hidden = true;
    $("notice").hidden = true;
    setConn(null, "连接本地服务…");
  }

  try {
    // 相对路径：桌面直连本地服务时在根目录解析，Magpie Web 通过
    // /_magpie/plugin/<token>/_magpie/service/ 反代时也在服务根目录解析。
    const res = await api(`api/leaderboards${force ? "?refresh=1" : ""}`);
    payload = res;
    renderLastRefresh();

    $("loading").hidden = true;
    $("empty").hidden = true;
    $("overview").hidden = false;
    $("controls").hidden = false;
    $("footer").hidden = false;

    if (res.notice) {
      $("notice").textContent = res.notice;
      $("notice").hidden = false;
    } else {
      $("notice").hidden = true;
    }

    const cats = res.categories || [];
    if (!activeCat || !cats.some(c => c.id === activeCat)) activeCat = cats[0]?.id || null;
    if (!silent) expanded.clear();

    renderOverview();
    renderTabs();
    renderBoards();
    renderFooter();
    setConn(true, "本地服务已连接");

    if (force && !silent) {
      if (res.stale) toast("刷新失败，当前显示上次缓存", "warn");
      else toast("榜单已刷新", "ok");
    }
  } catch (e) {
    $("loading").hidden = true;
    const localOk = Boolean(e && e.status);
    setConn(localOk, localOk ? "本地服务已连接" : "本地服务未连接");

    if (!payload) {
      $("overview").hidden = true;
      $("controls").hidden = true;
      $("footer").hidden = true;
      $("notice").hidden = true;
      $("empty").hidden = false;
      $("empty-title").textContent = "加载失败";
      $("empty-desc").textContent = e.message || "未知错误";
    } else if (force && !silent) {
      toast("刷新失败：" + (e.message || "未知错误"), "err");
    } else if (!silent) {
      toast("加载失败：" + (e.message || "未知错误"), "err");
    }
  } finally {
    loadingData = false;
    $("refresh-btn").disabled = false;
    $("refresh-btn").classList.remove("spin");
  }
}

$("refresh-btn").addEventListener("click", () => loadData(true));
$("empty-retry").addEventListener("click", () => loadData(false));

syncFilterUI();
loadData(false);

// 每 10 分钟静默强制刷新一次，不打断当前浏览位置与展开状态。
const AUTO_REFRESH_MS = 10 * 60 * 1000;
function renderLastRefresh() {
  $("last-refresh").textContent = `上次刷新 ${fmtRefreshStamp(payload && payload.fetchedAt)}`;
}
renderLastRefresh();
setInterval(() => {
  loadData(true, { silent: true });
}, AUTO_REFRESH_MS);
