// 解析 DataLearner 榜单页（Next.js App Router）内嵌的 RSC 数据负载。
//
// 榜单页没有公开 JSON 接口（robots.txt 也禁止 /api/），但服务端渲染的 HTML 会把
// `previews` 对象完整写进 `self.__next_f.push([1, "..."])` 流式数据块，里面就是
// 6 个能力分类、30 个榜单和每榜最多前 100 名的结构化数据。这里只做只读提取与字段收敛。

const FLIGHT_PUSH_RE = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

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

function extractPreviews(html) {
  const flight = decodeFlight(html);
  if (!flight) throw new Error("页面中没有找到 RSC 数据负载");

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

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const round2 = (v) => Math.round(v * 100) / 100;

function normalizeRow(row) {
  if (!row || typeof row !== "object") return null;
  const modelCode = String(row.modelCode || "").trim();
  const modelName = String(row.modelName || "").trim();
  if (!modelCode || !modelName) return null;
  const score = Number(row.score);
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
    modelUrl: `/ai-models/pretrained-models/${encodeURIComponent(modelCode)}`
  };
}

function normalizeBoard(board) {
  if (!board || typeof board !== "object") return null;
  const code = String(board.benchmarkCode || "").trim();
  const name = String(board.benchmarkName || "").trim();
  if (!code || !name) return null;

  const rows = Array.isArray(board.rows)
    ? board.rows.map(normalizeRow).filter(Boolean).slice(0, 100)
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

function normalizeCategory(cat) {
  if (!cat || typeof cat !== "object") return null;
  const id = String(cat.id || "").trim();
  const label = String(cat.label || id).trim();
  if (!id) return null;
  const boards = Array.isArray(cat.boards) ? cat.boards.map(normalizeBoard).filter(Boolean) : [];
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
 */
export function parseLeaderboardsHtml(html, fetchedAt = new Date().toISOString()) {
  if (typeof html !== "string" || html.length < 1000) {
    throw new Error("榜单页内容为空");
  }
  const raw = extractPreviews(html);
  const categories = raw.categories.map(normalizeCategory).filter(Boolean);
  if (!categories.length) throw new Error("榜单页没有可用分类数据");

  return {
    source: "https://www.datalearner.com/leaderboards",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    fetchedAt,
    categories
  };
}
