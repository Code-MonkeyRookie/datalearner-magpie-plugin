// 带路页：把它自己（magpie 页面那个框架）导航到插件的本地服务。
//
// 页面 CSP 是 connect-src 'none'，fetch/XHR/WebSocket 全被禁止，不能先探测服务在不在；
// 唯一允许的联网动作就是把自己导航到别处。

(async () => {
  const DEFAULT_PORT = 3479;
  let port = DEFAULT_PORT;
  let service = "";

  // 先等 bridge 完成握手：10 秒内没和 magpie 说过话，页面会被标记为没有回应。
  try { await window.magpie?.ready; } catch { /* 旧版 magpie 没有 ready */ }

  try {
    const s = window.magpie?.service;
    if (typeof s === "string" && s.trim()) {
      // bridge 会给绝对地址；兼容相对地址写法，统一解析成可导航 URL。
      service = new URL(s, location.href).href;
    }
  } catch { /* 旧版 magpie 没有 service */ }

  try {
    const o = await window.magpie?.options?.get?.();
    if (o && Number.isFinite(Number(o.port)) && Number(o.port) > 0) port = Number(o.port);
  } catch { /* 没有 options 就用默认端口 */ }

  const said = document.getElementById("said");

  function armTimeout(p) {
    setTimeout(() => {
      if (!said) return;
      if (document.getElementById("boot-retry")) return;
      said.textContent = `本地榜单服务没有在运行（127.0.0.1:${p}）`;
      const btn = document.createElement("button");
      btn.id = "boot-retry";
      btn.type = "button";
      btn.textContent = "重试";
      btn.addEventListener("click", () => location.reload());
      said.parentNode.appendChild(btn);
    }, 5000);
  }

  function isLoopback(host) {
    const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
    return h === "" || h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\./.test(h);
  }

  // magpie 给了转发地址就走它：远程也能用。
  if (service) {
    armTimeout(port);
    location.replace(service);
    return;
  }

  const target = `http://127.0.0.1:${port}/`;

  if (!isLoopback(location.hostname)) {
    showRemote(port, target);
    return;
  }

  armTimeout(port);
  location.replace(target);

  function showRemote(p, t) {
    const host = location.hostname.replace(/^\[|\]$/g, "");
    said.textContent = "";
    const para = (text) => {
      const el = document.createElement("p");
      el.textContent = text;
      said.appendChild(el);
      return el;
    };
    para(`榜单服务只在运行 magpie 的那台机器上监听 127.0.0.1:${p}，从这台电脑的浏览器连不到它。`);
    para("在这台电脑上开一个 SSH 端口转发，然后点「继续」：");
    const code = para(`ssh -N -L ${p}:127.0.0.1:${p} <用户名>@${host}`);
    code.classList.add("code");
    const go = document.createElement("button");
    go.type = "button";
    go.textContent = "继续";
    go.addEventListener("click", () => location.replace(t));
    said.appendChild(go);
  }
})();