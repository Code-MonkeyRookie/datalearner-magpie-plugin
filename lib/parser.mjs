// 解析 DataLearner 榜单页（Next.js App Router）内嵌的 RSC 数据负载。
//
// 榜单页没有公开 JSON 接口（robots.txt 也禁止 /api/），但服务端渲染的 HTML 会把
// `previews` 对象完整写进 `self.__next_f.push([1, "..."])` 流式数据块，里面就是
// 6 个能力分类、30 个榜单和每榜最多前 100 名的结构化数据。这里只做只读提取与字段收敛。
//
// 模型 logo 来自同一份榜单页里的 `modelLogos` 映射（按模型 code/slug 或机构名），
// 另外可用 /ai-organizations 公开页的 `orgName → orgLogo` 机构目录做补全。
// DataLearner 的 logo 实际是机构/厂商 logo（/resources/ai-org-logo/*）。

const FLIGHT_PUSH_RE = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
const LOGO_PATH_RE = /^\/resources\/ai-org-logo\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|svg|gif)$/i;
const ORG_OBJECT_RE = /\{"orgId":"(?:[^"\\]|\\.)*","orgCode":"(?:[^"\\]|\\.)*","orgName":"((?:[^"\\]|\\.)*)","orgLogo":"((?:[^"\\]|\\.)*)"/g;

// 榜单页里的机构显示名与机构目录里的规范名偶尔不一致，用别名补齐
const ORG_ALIASES = {
  "DeepSeek": "DeepSeek-AI",
  "Cohere": "CohereAI",
  "Amazon": "亚马逊",
  "Meta": "Facebook AI研究实验室"
};

function decodeFlight(html) {
  let flight = "";
  FLIGHT_PUSH_RE.lastIndex = 0;
  for (const m of html.matchAll(FLIGHT_PUSH_RE)) {
    try {
      flight += JSON.parse(m[1]);
    } catch {
      // 单个 chunk 解码失败不影响其它 chunk
    }
  }
  return flight;
}

// 从 start 的 `{` 开始做字符串感知的括号匹配，返回对象结束后的下标
function matchBrace(text, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function normalizeLogoSrc(value) {
  if (typeof value !== "string") return "";
  let s = value.trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.hostname !== "www.datalearner.com" && u.hostname !== "datalearner.com") return "";
      s = u.pathname;
    } catch {
      return "";
    }
  }
  s = s.replace(/\\/g, "/");
  if (!s.startsWith("/")) s = "/" + s;
  s = s.replace(/\/{2,}/g, "/");
  if (!LOGO_PATH_RE.test(s) || s.includes("..")) return "";
  return s;
}

function extractPreviews(flight) {
  const idx = flight.indexOf('"previews":');
  if (idx < 0) throw new Error("页面数据结构已变化（未找到 previews 字段）");
  const start = flight.indexOf("{", idx);
  if (start < 0) throw new Error("页面数据结构已变化（previews 格式异常）");
  const end = matchBrace(flight, start);
  if (end < 0) throw new Error("页面数据结构已变化（previews 不完整）");

  const previews = JSON.parse(flight.slice(start, end));
  if (!previews || !Array.isArray(previews.categories)) {
    throw new Error("页面数据结构已变化（previews.categories 缺失）");
  }
  return previews;
}

function extractModelLogos(flight) {
  const empty = { byCode: new Map(), byOrg: new Map() };
  const idx = flight.indexOf('"modelLogos":');
  if (idx < 0) return empty;
  const start = flight.indexOf("{", idx);
  if (start < 0) return empty;
  const end = matchBrace(flight, start);
  if (end < 0) return empty;
  try {
    const raw = JSON.parse(flight.slice(start, end));
    if (!raw || typeof raw !== "object") return empty;
    const byCode = new Map();
    const byOrg = new Map();
    for (const [code, item] of Object.entries(raw)) {
      if (!item || typeof item !== "object") continue;
      const logo = normalizeLogoSrc(item.logoSrc);
      if (!logo) continue;
      if (code) byCode.set(String(code), logo);
      const org = String(item.orgName || "").trim();
      if (org && !byOrg.has(org)) byOrg.set(org, logo);
    }
    return { byCode, byOrg };
  } catch {
    return empty;
  }
}

function makeLogoResolver(modelLogos, orgLogos) {
  const byCode = modelLogos.byCode || new Map();
  const byOrg = new Map(modelLogos.byOrg || []);
  for (const [org, logo] of Object.entries(orgLogos || {})) {
    const normalized = normalizeLogoSrc(logo);
    if (org && normalized) byOrg.set(org, normalized);
  }
  return (row) => {
    const code = String(row.modelCode || "").trim();
    if (code) {
      const direct = byCode.get(code) || byCode.get(code.toLowerCase());
      if (direct) return direct;
    }
    const org = String(row.organization || "").trim();
    if (!org) return "";
    if (byOrg.has(org)) return byOrg.get(org);
    const alias = ORG_ALIASES[org];
    return alias ? (byOrg.get(alias) || "") : "";
  };
}

/**
 * 解析 /ai-organizations 公开页，返回 `机构名 → 机构 logo 路径` 映射。
 * 解析失败不抛错，返回空对象（logo 只是展示增强，不应阻塞榜单加载）。
 * @param {string} html
 */
export function parseOrgLogosHtml(html) {
  if (typeof html !== "string" || html.length < 1000) return {};
  const flight = decodeFlight(html);
  if (!flight) return {};
  const map = {};
  ORG_OBJECT_RE.lastIndex = 0;
  for (const m of flight.matchAll(ORG_OBJECT_RE)) {
    try {
      const name = JSON.parse(`"${m[1]}"`).trim();
      const logo = normalizeLogoSrc(JSON.parse(`"${m[2]}"`));
      if (name && logo) map[name] = logo;
    } catch {
      // 单个机构字段异常不影响其它机构
    }
  }
  return map;
}

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const round2 = (v) => Math.round(v * 100) / 100;

function normalizeRow(row, resolveLogo) {
  if (!row || typeof row !== "object") return null;
  const modelCode = String(row.modelCode || "").trim();
  const modelName = String(row.modelName || "").trim();
  if (!modelCode || !modelName) return null;
  const score = Number(row.score);
  const logoPath = resolveLogo ? resolveLogo(row) : "";
  return {
    rank: Math.max(0, Math.trunc(num(row.rank))),
    modelName,
    modelCode,
    organization: String(row.organization || "").trim(),
    score: Number.isFinite(score) ? round2(score) : null,
    tied: row.tied === true,
    modelConfig: row.modelConfig == null ? null : String(row.modelConfig),
    openSource: row.openSource === true,
    chinaOrg: row.chinaOrg === true,
    logoPath: logoPath || null,
    logoUrl: logoPath ? `/api/logo?src=${encodeURIComponent(logoPath)}` : null,
    modelUrl: `/ai-models/pretrained-models/${encodeURIComponent(modelCode)}`
  };
}

function normalizeBoard(board, resolveLogo) {
  if (!board || typeof board !== "object") return null;
  const code = String(board.benchmarkCode || "").trim();
  const name = String(board.benchmarkName || "").trim();
  if (!code || !name) return null;

  const rows = Array.isArray(board.rows)
    ? board.rows.map((r) => normalizeRow(r, resolveLogo)).filter(Boolean).slice(0, 100)
    : [];
  const leaderboardPath =
    typeof board.leaderboardPath === "string" && board.leaderboardPath.startsWith("/")
      ? board.leaderboardPath
      : "/leaderboards";

  return {
    benchmarkId: num(board.benchmarkId),
    benchmarkCode: code,
    benchmarkName: name,
    unit: board.unit == null ? null : String(board.unit),
    lowerIsBetter: board.lowerIsBetter === true,
    leaderboardPath,
    sourceType: board.sourceType == null ? null : String(board.sourceType),
    sourceVersion: board.sourceVersion == null ? null : String(board.sourceVersion),
    totalModels: Math.max(rows.length, Math.trunc(num(board.totalModels, rows.length))),
    previewCount: rows.length,
    rows
  };
}

function normalizeCategory(cat, resolveLogo) {
  if (!cat || typeof cat !== "object") return null;
  const id = String(cat.id || "").trim();
  const label = String(cat.label || id).trim();
  if (!id) return null;
  const boards = Array.isArray(cat.boards)
    ? cat.boards.map((b) => normalizeBoard(b, resolveLogo)).filter(Boolean)
    : [];
  return {
    id,
    label,
    labelEn: cat.labelEn == null ? null : String(cat.labelEn),
    boards
  };
}

/**
 * 把榜单页 HTML 解析成插件自己的结构。
 * @param {string} html 页面原始 HTML
 * @param {string} [fetchedAt] ISO 时间戳
 * @param {Record<string, string>} [orgLogos] 可选的机构名 → logo 路径映射（来自机构目录页）
 */
export function parseLeaderboardsHtml(html, fetchedAt = new Date().toISOString(), orgLogos = {}) {
  if (typeof html !== "string" || html.length < 1000) {
    throw new Error("榜单页内容为空");
  }
  const flight = decodeFlight(html);
  if (!flight) throw new Error("页面中没有找到 RSC 数据负载");
  const raw = extractPreviews(flight);
  const modelLogos = extractModelLogos(flight);
  const resolveLogo = makeLogoResolver(modelLogos, orgLogos);
  const categories = raw.categories.map((c) => normalizeCategory(c, resolveLogo)).filter(Boolean);
  if (!categories.length) throw new Error("榜单页没有可用分类数据");

  return {
    source: "https://www.datalearner.com/leaderboards",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    fetchedAt,
    categories
  };
}