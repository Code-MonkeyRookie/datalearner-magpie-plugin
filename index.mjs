// Magpie 插件宿主入口（Bun 进程）。
// 纯页面插件：不注册供应商、不提供模型钩子；模块加载时就启动回环本地服务，
// 看板面板由该服务托管，沙箱里的带路页再通过 bridge 给出的地址导航过去。

import { startServer } from "./lib/server.mjs";

const DEFAULT_PORT = 3479;
const DEFAULT_HOST = "127.0.0.1";

let server = null;
let current = { port: DEFAULT_PORT, host: DEFAULT_HOST };

async function boot(opts = {}) {
  const port = Number(opts.port) || Number(process.env.DATALEARNER_BOARD_PORT) || DEFAULT_PORT;
  const host = opts.host || process.env.DATALEARNER_BOARD_HOST || DEFAULT_HOST;
  server = await startServer({ port, host });
  current = { port: server?.port ?? port, host };
}

// 模块加载即起服务：纯页面插件宿主可能不调用钩子，只在钩子里启动会导致服务一直没起来。
const started = boot().catch((err) => {
  console.error("[datalearner-board] 本地服务启动失败:", err?.message || err);
  return null;
});

const dataLearnerBoardPlugin = {
  id: "datalearner-leaderboard",
  async server(input, options) {
    try { await started; } catch { /* 服务启动失败已在上面记录 */ }

    const port = options?.port ? Number(options.port) : current.port;
    const host = options?.host || current.host;
    if (port !== current.port || host !== current.host) {
      try { await server?.stop(); } catch { /* 旧服务已停 */ }
      try {
        server = await startServer({ port, host });
        current = { port: server?.port ?? port, host };
      } catch (err) {
        console.error("[datalearner-board] 按选项重启服务失败:", err?.message || err);
      }
    }

    // 不返回任何供应商 / 模型钩子：纯本地面板插件。
    return {};
  }
};

export default dataLearnerBoardPlugin;