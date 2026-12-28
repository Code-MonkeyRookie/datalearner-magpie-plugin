// DataLearner 大模型榜单 —— Magpie 插件自带的回环本地服务（Bun 运行）。
// 只读抓取 DataLearnerAI 公开榜单页并解析其内嵌数据；不登录、不存 Cookie、
// 不写任何用户数据文件（只在内存里缓存最近一次榜单）。

import { readFileSync, existsSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseLeaderboardsHtml } from "./parser.mjs";

const SOURCE_URL = "https://www.datalearner.com/leaderboards";
const CACHE_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 20000;

const PANEL_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "panel");

// 用普通桌面浏览器 UA 访问公开页面
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

let cache = null; // { data, stats, at }
let inflight = null;

function summarize(data) {
  let boards = 0;
  let rows = 0;
  const models = new Set();
  let latestVersion = "";
  for (const cat of data.categories) {
    for (const b of cat.boards) {
      boards++;
      rows += b.rows.length;
      if (b.sourceVersion && /^\d{4}-\d{2}-\d{2}/.test(b.sourceVersion) && b.sourceVersion > latestVersion) {
        latestVersion = b.sourceVersion.slice(0, 10);
      }
      for (const r of b.rows) models.add(r.modelCode);
    }
  }
  if (!boards || !rows) throw new Error("榜单页中没有解析到榜单数据");
  return {
    categories: data.categories.length,
    boards,
    rows,
    models: models.size,
    latestVersion: latestVersion || null
  };
}

function decorate(cacheEntry, stale, notice) {
  const payload = {
    ...cacheEntry.data,
    stats: cacheEntry.stats,
    stale: Boolean(stale),
    cacheAgeSec: Math.max(0, Math.round((Date.now() - cacheEntry.at) / 1000))
  };
  if (notice) payload.notice = notice;
  return payload;
}

async function fetchUpstream() {
  const resp = await fetch(SOURCE_URL, {
    headers: {
      "Accept": "text/html,application/xhtml+xml",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "User-Agent": USER_AGENT
    },
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!resp.ok) throw new Error(`DataLearner 页面返回 HTTP ${resp.status}`);
  const html = await resp.text();
  const data = parseLeaderboardsHtml(html);
  const stats = summarize(data);
  return { data, stats };
}

async function getLeaderboards(force = false) {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return decorate(cache, false);
  }
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const { data, stats } = await fetchUpstream();
      cache = { data, stats, at: Date.now() };
      return decorate(cache, false);
    } catch (err) {
      if (cache) {
        const detail = String(err && err.message || err);
        console.error("[datalearner-board] 刷新失败，使用缓存:", detail);
        return decorate(cache, true, `刷新失败，当前显示上次缓存的榜单（${detail}）`);
      }
      throw err;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

// ---------- 本地静态面板 ----------

const PANEL_FILES = {
  "/": "index.html",
  "/index.html": "index.html",
  "/app.js": "app.js",
  "/style.css": "style.css"
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8"
};

function servePanel(pathname) {
  const name = PANEL_FILES[pathname];
  if (!name) return null;
  const fp = join(PANEL_DIR, basename(name));
  if (!existsSync(fp)) return null;
  const ext = "." + name.split(".").pop();
  return new Response(readFileSync(fp), {
    headers: {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-cache"
    }
  });
}

// ---------- 服务启动 ----------

async function probeExisting(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(800) });
    const j = await r.json();
    return r.ok && j && j.ok === true && j.name === "datalearner-leaderboard";
  } catch {
    return false;
  }
}

const VERSION = "0.1.0";

export async function startServer({ port = 3479, host = "127.0.0.1" } = {}) {
  // 端口固定：沙箱带路页只能盲跳声明端口，不能顺延。
  if (await probeExisting(port)) {
    console.log(`[datalearner-board] 复用已有实例 http://127.0.0.1:${port}`);
    return { port, stop: async () => {}, reuse: true };
  }

  const ownHosts = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`
  ]);

  const allowOrigin = (req) => {
    const o = req.headers.get("Origin");
    if (o == null || o === "null") return true; // 沙箱 frame 发出的不透明 Origin
    try {
      const u = new URL(o);
      return ownHosts.has(u.host) || u.hostname === "127.0.0.1" || u.hostname === "localhost";
    } catch {
      return false;
    }
  };

  const corsHeaders = (req) => {
    const o = req.headers.get("Origin");
    const h = {
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    if (o && allowOrigin(req)) h["Access-Control-Allow-Origin"] = o;
    return h;
  };

  const json = (status, obj, req) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...(req ? corsHeaders(req) : {})
      }
    });

  async function listen() {
    return Bun.serve({
      hostname: host,
      port,
      async fetch(req) {
        const url = new URL(req.url);
        const pathname = decodeURIComponent(url.pathname);

        try {
          if (req.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders(req) });
          }

          if (req.method === "GET") {
            const panel = servePanel(pathname);
            if (panel) return panel;
          }

          if (!allowOrigin(req)) {
            return json(403, { error: "origin_forbidden", message: "来源不被允许" }, req);
          }

          if (pathname === "/api/ping" && req.method === "GET") {
            return json(200, { ok: true, name: "datalearner-leaderboard", version: VERSION, port }, req);
          }

          if (pathname === "/api/leaderboards" && req.method === "GET") {
            const flag = (url.searchParams.get("refresh") || "").toLowerCase();
            const force = flag === "1" || flag === "true" || flag === "yes";
            try {
              const payload = await getLeaderboards(force);
              return json(200, { ok: true, ...payload }, req);
            } catch (err) {
              const detail = String(err && err.message || err);
              console.error("[datalearner-board] 获取榜单失败:", detail);
              return json(
                502,
                {
                  error: "upstream_unavailable",
                  message: "暂时无法获取 DataLearner 榜单，请稍后重试",
                  detail
                },
                req
              );
            }
          }

          return json(404, { error: "not_found", message: "接口不存在" }, req);
        } catch (e) {
          console.error("[datalearner-board]", e);
          return json(500, { error: "internal", message: String(e && e.message || e) }, req);
        }
      }
    });
  }

  let server = null;
  let lastErr = null;
  for (let i = 0; i < 12; i++) {
    try {
      server = await listen();
      break;
    } catch (e) {
      lastErr = e;
      if (e?.code !== "EADDRINUSE") throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!server) throw lastErr || new Error(`端口 ${port} 绑定失败`);

  console.log(`[datalearner-board] 榜单本地服务已监听 http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`);
  return server;
}
