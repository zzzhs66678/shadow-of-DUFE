import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createOpaqueToken, isOpaqueToken, tokenDigest } from "./tokens.mjs";
import { parseCookies, serializeSecureCookie, clearSecureCookie } from "./cookies.mjs";

const COOKIE = "__Host-dufesh_webview";
const TTL_SECONDS = 120;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const connectScript = readFileSync(new URL("./webview-connect.js", import.meta.url), "utf8");
export const bridgeDigest = (purpose, value, pepper) => tokenDigest(`miniprogram-webview:${purpose}:v1:${value}`, pepper);
function exact(body, fields) {
  return body && typeof body === "object" && !Array.isArray(body) &&
    Object.keys(body).length === fields.length && fields.every(field => Object.hasOwn(body, field));
}
function oneFlow(url) {
  return url.searchParams.size === 1 && isOpaqueToken(url.searchParams.get("flow")) ? url.searchParams.get("flow") : null;
}
function nativeBearer(request) {
  const value = request.headers.authorization;
  return typeof value === "string" && value.startsWith("Bearer ") && isOpaqueToken(value.slice(7)) ? value.slice(7) : null;
}
function connectHtml(flow, nonce) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>微信登录 · 冬菜之影</title>
<style nonce="${nonce}">[hidden]{display:none!important}body{margin:0;background:#f4f4ef;color:#282925;font:16px/1.6 system-ui,sans-serif}main{max-width:420px;margin:12vh auto;padding:24px}h1{font-size:25px}button,a{display:block;box-sizing:border-box;min-height:48px;width:100%;padding:12px;margin:16px 0;text-align:center;font:inherit}button{background:#a13c32;color:white;border:0}button:disabled{opacity:.5}a{color:#41443b}p{overflow-wrap:anywhere}</style></head>
<body><main><h1>登录冬菜之影</h1><p id="status" role="status">正在连接账号…</p><button id="login" hidden>微信登录</button><button id="confirm" hidden>确认登录</button><button id="retry" hidden>重新连接</button><a href="/">先打开网站</a></main>
<script nonce="${nonce}" src="https://res.wx.qq.com/open/js/jweixin-1.3.2.js"></script>
<script nonce="${nonce}">const bridgeFlow=${JSON.stringify(flow)};\n${connectScript}</script></body></html>`;
}

export function createWebviewBridgeRequestHandler({ store, config, authLimit, readJsonBody, sendJson, methodNotAllowed,
  resolveSession, resolveDevice, miniSessionDigest }) {
  const digest = (purpose, value) => bridgeDigest(purpose, value, config.tokenPepper);
  async function ready() {
    return config.miniProgramWebviewEnabled === true && config.miniProgramEnabled === true &&
      config.miniProgramWechatEnabled === true && /^wx[0-9a-f]{16}$/u.test(config.miniProgramWechatAppId ?? "") &&
      typeof store.webviewBridgeReady === "function" && await store.webviewBridgeReady();
  }
  async function body(request, response, fields) {
    try {
      const value = await readJsonBody(request, 4096);
      if (!exact(value, fields)) { sendJson(response, 400, { error: "invalid_bridge_request" }); return null; }
      return value;
    } catch (error) {
      if (!["JSON_CONTENT_TYPE_REQUIRED", "JSON_BODY_INVALID", "REQUEST_BODY_TOO_LARGE"].includes(error.code)) throw error;
      sendJson(response, error.code === "REQUEST_BODY_TOO_LARGE" ? 413 : 400, { error: "invalid_bridge_request" });
      return null;
    }
  }
  function rejected(response, error) {
    const failures = {
      BRIDGE_EXPIRED: [410, "bridge_flow_expired"], BRIDGE_BROWSER_MISMATCH: [403, "bridge_browser_mismatch"],
      BRIDGE_ACCOUNT_CHANGED: [409, "bridge_account_changed"], BRIDGE_CONSUMED: [409, "bridge_flow_consumed"],
      BRIDGE_CONFLICT: [409, "bridge_flow_conflict"], BRIDGE_AUTHENTICATION_REQUIRED: [401, "authentication_required"],
      AUTH_ANONYMOUS_DEVICE_INVALID: [409, "bridge_browser_mismatch"],
    };
    const failure = failures[error.code];
    if (!failure) throw error;
    sendJson(response, failure[0], { error: failure[1] });
  }
  async function limited(request, response, owner = null) {
    if (await authLimit(request, owner, "credential", owner ? "all" : "network")) return true;
    response.setHeader("Retry-After", "60"); sendJson(response, 429, { error: "bridge_rate_limit_exceeded" }); return false;
  }
  async function browserContext(request, flowToken, requireBinding) {
    const cookies = parseCookies(request.headers.cookie);
    const browserToken = cookies.get(COOKIE);
    if (requireBinding && !isOpaqueToken(browserToken)) throw Object.assign(new Error("Browser binding is absent"), { code: "BRIDGE_BROWSER_MISMATCH" });
    const session = await resolveSession(request, store, config);
    const sessionToken = cookies.get(config.sessionCookie);
    return { flowHash: digest("flow", flowToken), appId: config.miniProgramWechatAppId,
      browserToken: isOpaqueToken(browserToken) ? browserToken : createOpaqueToken(),
      browserSessionHash: session && isOpaqueToken(sessionToken) ? tokenDigest(sessionToken, config.tokenPepper) : null,
      session };
  }
  function storeBrowser(context) {
    return { flowHash: context.flowHash, appId: context.appId, browserHash: digest("browser", context.browserToken), browserSessionHash: context.browserSessionHash };
  }
  return {
    async handleNative(request, response, url) {
      if (!url.pathname.startsWith("/api/auth/miniprogram/webview/")) return false;
      if (!(await ready())) { sendJson(response, 503, { error: "webview_login_unavailable" }); return true; }
      if (Object.hasOwn(request.headers, "origin")) { sendJson(response, 403, { error: "native_client_required" }); return true; }
      if (url.search) { sendJson(response, 400, { error: "invalid_native_query" }); return true; }
      if (!["/api/auth/miniprogram/webview/flow", "/api/auth/miniprogram/webview/approve"].includes(url.pathname)) {
        sendJson(response, 404, { error: "not_found" }); return true;
      }
      if (request.method !== "POST") { methodNotAllowed(response, "POST"); return true; }
      if (url.pathname.endsWith("/flow")) {
        if (!(await limited(request, response))) return true;
        if (!(await body(request, response, []))) return true;
        const flowToken = createOpaqueToken(), approvalSecret = createOpaqueToken();
        const expiresAt = new Date(Date.now() + TTL_SECONDS * 1000).toISOString();
        await store.createWebviewFlow({ flowHash: digest("flow", flowToken), approvalHash: digest("approval", approvalSecret), appId: config.miniProgramWechatAppId, expiresAt });
        sendJson(response, 201, { flowToken, approvalSecret, expiresAt, connectUrl: `/api/auth/webview/connect?flow=${flowToken}` });
        return true;
      }
      const token = nativeBearer(request);
      const session = token ? await store.getActiveSession(miniSessionDigest(token, config.tokenPepper)) : null;
      if (!session) { sendJson(response, 401, { error: "authentication_required" }); return true; }
      if (typeof store.hasMiniProgramWechatIdentity !== "function" ||
          !(await store.hasMiniProgramWechatIdentity({ appId: config.miniProgramWechatAppId, userId: session.userId }))) {
        sendJson(response, 403, { error: "wechat_binding_required" }); return true;
      }
      if (!(await limited(request, response, session.userId))) return true;
      const value = await body(request, response, ["flowToken", "approvalSecret", "challengeToken", "expectedOwner"]);
      if (!value) return true;
      if (![value.flowToken, value.approvalSecret, value.challengeToken].every(isOpaqueToken) || !UUID.test(value.expectedOwner ?? "")) {
        sendJson(response, 400, { error: "invalid_bridge_request" }); return true;
      }
      if (value.expectedOwner !== session.userId) { sendJson(response, 409, { error: "bridge_account_changed" }); return true; }
      try {
        sendJson(response, 200, await store.approveWebviewFlow({ flowHash: digest("flow", value.flowToken), approvalHash: digest("approval", value.approvalSecret),
          challengeHash: digest("challenge", value.challengeToken), appId: config.miniProgramWechatAppId,
          userId: session.userId, sessionId: session.id, sessionTokenHash: miniSessionDigest(token, config.tokenPepper) }));
      } catch (error) { rejected(response, error); }
      return true;
    },
    async handleBrowser(request, response, url) {
      if (!url.pathname.startsWith("/api/auth/webview/")) return false;
      if (!(await ready())) { sendJson(response, 503, { error: "webview_login_unavailable" }); return true; }
      if (Object.hasOwn(request.headers, "authorization")) { sendJson(response, 403, { error: "browser_client_required" }); return true; }
      const action = url.pathname.slice("/api/auth/webview/".length);
      if (!["connect", "begin", "status", "consume"].includes(action)) { sendJson(response, 404, { error: "not_found" }); return true; }
      const method = ["connect", "status"].includes(action) ? "GET" : "POST";
      if (request.method !== method) { methodNotAllowed(response, method); return true; }
      if (method === "POST" && (request.headers.origin !== config.publicOrigin || !config.allowedOrigins.has(request.headers.origin))) {
        sendJson(response, 403, { error: "untrusted_origin" }); return true;
      }
      if (action === "connect") {
        const flowToken = oneFlow(url);
        if (!flowToken) { sendJson(response, 400, { error: "invalid_bridge_request" }); return true; }
        const nonce = randomBytes(18).toString("base64");
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.setHeader("Cache-Control", "no-store, private");
        response.setHeader("Pragma", "no-cache");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("X-Frame-Options", "SAMEORIGIN");
        response.setHeader("X-Robots-Tag", "noindex, nofollow");
        response.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}' https://res.wx.qq.com/open/js/jweixin-1.3.2.js; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; form-action 'none'`);
        response.end(connectHtml(flowToken, nonce));
        return true;
      }
      if (action !== "status" && url.search) { sendJson(response, 400, { error: "invalid_bridge_request" }); return true; }
      let value;
      if (action === "status") {
        const flowToken = oneFlow(url);
        if (!flowToken) { sendJson(response, 400, { error: "invalid_bridge_request" }); return true; }
        value = { flowToken };
      } else {
        value = await body(request, response, action === "begin" ? ["flowToken"] : ["flowToken", "expectedOwner"]);
        if (!value) return true;
        if (!isOpaqueToken(value.flowToken) || (action === "consume" && !UUID.test(value.expectedOwner ?? ""))) {
          sendJson(response, 400, { error: "invalid_bridge_request" }); return true;
        }
      }
      try {
        const context = await browserContext(request, value.flowToken, action !== "begin");
        if (action === "status") {
          sendJson(response, 200, await store.getWebviewFlowStatus(storeBrowser(context)));
        } else if (action === "begin") {
          if (!(await limited(request, response))) return true;
          // Reconstruct the same proof on a same-browser retry without storing
          // its plaintext. It cannot be derived from the public locator alone.
          const challengeToken = createHmac("sha256", config.tokenPepper)
            .update(`miniprogram-webview:browser-challenge:v1:${value.flowToken}:${context.browserToken}`)
            .digest("base64url");
          const result = await store.beginWebviewFlow({ ...storeBrowser(context), challengeHash: digest("challenge", challengeToken) });
          sendJson(response, 200, { ...result, ...(result.state === "pending_native" ? { challengeToken } : {}) },
            [serializeSecureCookie(COOKIE, context.browserToken, TTL_SECONDS)]);
        } else {
          if (!(await limited(request, response, context.session?.userId))) return true;
          if (context.session && context.session.userId !== value.expectedOwner) {
            sendJson(response, 409, { error: "bridge_account_changed" }); return true;
          }
          const device = await resolveDevice(request, store, config);
          const sessionToken = createOpaqueToken();
          const result = await store.consumeWebviewFlow({ ...storeBrowser(context), expectedOwner: value.expectedOwner, anonymousDeviceId: device.id,
            sessionTokenHash: tokenDigest(sessionToken, config.tokenPepper), sessionExpiresAt: new Date(Date.now() + config.sessionMaxAgeSeconds * 1000) });
          const age = Math.max(0, Math.floor((Date.parse(result.expiresAt) - Date.now()) / 1000));
          sendJson(response, 200, { authenticated: true, user: result.user, returnTo: "/" },
            [serializeSecureCookie(config.sessionCookie, sessionToken, age), clearSecureCookie(COOKIE), ...(device.setCookie ? [device.setCookie] : [])]);
        }
      } catch (error) { rejected(response, error); }
      return true;
    },
  };
}
