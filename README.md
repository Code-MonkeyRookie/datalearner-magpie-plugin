# DataLearner 大模型榜单 · Magpie 插件

把 [DataLearnerAI 大模型评测排行榜](https://www.datalearner.com/leaderboards) 做成 Magpie 里的本地看板：四大综合榜、六大能力方向、30 个评测榜单，一个页面横向对比。

- **只读公开页面**：不登录、不需要 Cookie / 账号，不写任何用户数据文件，只在内存缓存最近一次榜单。
- **六大能力方向**：综合能力 / 编程能力 / Agent 能力 / 推理能力 / 知识与数学 / 多模态，Tab 切换。
- **四宫格榜单卡片**：桌面端 2×2 网格展示榜单，综合能力分类按官方「综合排名」顺序排列（AA Intelligence Index → LMArena Agent Arena Index → Vals Index → Epoch Capabilities Index），并在综合榜标题下展示官网简介；每榜默认 Top 10（可切 Top 20 / Top 50），可展开到该榜预览的全部条数（最多前 100）；模型名左侧显示机构 logo（拉取失败自动降级为机构首字母色块），分数以「进度条 + 数值」展示。
- **搜索与筛选**：按模型名/机构搜索当前分类；支持「仅开源」「仅国产」筛选。
- **外链完整榜**：每个榜单右上角「完整排名 ›」和模型名都可跳转 DataLearner 对应页面。
- **失效兜底**：上游页面结构变化或网络异常时给出明确错误；已有缓存时回退展示上次缓存并提示。

> 非 DataLearner 官方插件，仅供个人查看；榜单数据与商标归 DataLearnerAI 所有。页面内嵌的是预览数据，**每榜最多前 100 条**，完整排名请点「完整榜」。

## 安装

把本仓库目录放进 Magpie 插件目录下的 `plugins/node_modules/datalearner-leaderboard`（Magpie 数据目录默认在程序目录的 `data/`），重启 Magpie 后侧栏会出现「DataLearner 榜单」。

也可以在 Magpie 插件页选择本地目录安装（`package.json` 已声明 `magpie.page` 与本地服务端口）。

## 工作原理

和 Cherry 看板插件同款双层结构：

1. `index.mjs`：Bun 宿主入口，模块加载即启动回环服务 `http://127.0.0.1:3479`。
2. `page/index.html` + `page/boot.js`：沙箱带路页（CSP `connect-src 'none'`），通过 Magpie bridge 或固定端口跳转到本地服务。
3. `panel/`：本地服务托管的深色看板（`index.html` / `style.css` / `app.js`）。
4. `lib/server.mjs`：抓取 `https://www.datalearner.com/leaderboards` 公开 HTML，解析内嵌的 Next.js RSC 数据负载；同时抓取 `https://www.datalearner.com/ai-organizations` 的机构 logo 目录补全模型 logo。榜单与机构映射内存缓存 10 分钟，`/api/leaderboards?refresh=1` 强制刷新；logo 由本地 `/api/logo` 代理并做 24 小时内存缓存。
5. `lib/parser.mjs`：从 `self.__next_f.push(...)` 数据流里提取 `previews` 对象、`modelLogos` 映射以及综合排名卡片的标题/简介，并收敛字段；模型行附带 `logoPath` / `logoUrl`（DataLearner 的 logo 为机构/厂商 logo）。

请求只发往榜单页、机构页与 `/resources/ai-org-logo/` 静态图片（`robots.txt` 允许 `/`，方案不请求其 `/api/`）。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/ping` | 服务探活：`{ ok, name, version, port }` |
| GET | `/api/leaderboards` | 榜单数据（命中 10 分钟内存缓存） |
| GET | `/api/leaderboards?refresh=1` | 强制重新抓取上游页面 |
| GET | `/api/logo?src=/resources/ai-org-logo/...` | 机构 logo 代理（仅允许 DataLearner logo 路径，内存缓存 24 小时） |
| GET | `/` `/app.js` `/style.css` | 面板静态文件 |

返回结构（节选）：

```json
{
  "ok": true,
  "source": "https://www.datalearner.com/leaderboards",
  "updatedAt": "2026-12-28T09:26:37Z",
  "fetchedAt": "2026-12-28T09:31:02Z",
  "stale": false,
  "cacheAgeSec": 0,
  "stats": { "categories": 6, "boards": 30, "rows": 1200, "models": 300, "latestVersion": "2026-12-27" },
  "categories": [
    {
      "id": "general",
      "label": "综合能力",
      "boards": [
        {
          "benchmarkCode": "aa-intelligence-index-v5-1-1",
          "benchmarkName": "AA Intelligence Index v5.1.1",
          "description": "最新版本，汇总编程、数学、科学、推理、智能体等标准化评测的综合分数。",
          "sourceVersion": "2026-12-23",
          "unit": null,
          "lowerIsBetter": false,
          "leaderboardPath": "/leaderboards/external/aa-quality-index",
          "totalModels": 43,
          "previewCount": 43,
          "rows": [
            { "rank": 1, "modelName": "Claude Opus 5.6", "modelCode": "claude-opus-5-6", "organization": "Anthropic", "score": 65, "openSource": false, "chinaOrg": false, "logoPath": "/resources/ai-org-logo/20b18263-07f8-44e6-b375-0fbb4530a9b3.png", "logoUrl": "/api/logo?src=%2Fresources%2Fai-org-logo%2F20b18263-07f8-44e6-b375-0fbb4530a9b3.png" }
          ]
        }
      ]
    }
  ]
}
```

## 自定义端口

默认 `3479`（避开 Cherry 看板的 `3478`）。可在 Magpie 插件选项里改 `port`，或设置环境变量 `DATALEARNER_BOARD_PORT` / `DATALEARNER_BOARD_HOST`。

## 已知限制

- 依赖解析 DataLearner 榜单页的 Next.js RSC 负载；若对方改版，解析器会抛出「页面数据结构已变化」并保留上次缓存，需要更新 `lib/parser.mjs`。
- 上游页面每榜仅内嵌最多 100 行预览；筛选/搜索只在预览范围内生效。
- 模型 logo 来自 DataLearner 的机构 logo 目录，并非每个模型独立 logo；少数未收录机构会显示首字母兜底色块。
- 分数与排名以上游页面为准，仅做格式化显示。

## 开发与验证

```powershell
# 使用 Magpie 自带 Bun 启动（示例，BUN 换成实际的 bun / magpie-bun 路径）
$env:DATALEARNER_BOARD_PORT = "3499"
& $BUN index.mjs

# 冒烟
Invoke-WebRequest http://127.0.0.1:3499/api/ping
Invoke-WebRequest http://127.0.0.1:3499/api/leaderboards
```

## License

MIT