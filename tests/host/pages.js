import { posix } from "node:path";

const HEAD_TAG = /<head[^>]*>/i;
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const UNKNOWN_CONTENT_TYPE = "application/octet-stream";
const ANY_ORIGIN = { "Access-Control-Allow-Origin": "*" };
const ASSET_POLICY = "sandbox; default-src 'none'";

export const contentTypeOf = (path) => CONTENT_TYPES[posix.extname(path).toLowerCase()] ?? UNKNOWN_CONTENT_TYPE;

const pagePolicy = (source) =>
  [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src ${source} 'unsafe-inline' 'wasm-unsafe-eval'`,
    `style-src ${source} 'unsafe-inline'`,
    `img-src ${source} data: blob:`,
    `font-src ${source} data:`,
    `media-src ${source} data: blob:`,
    `connect-src ${source} data: blob:`,
    "form-action 'none'",
  ].join("; ");

const scriptPolicy = (source) =>
  `default-src 'none'; script-src ${source} 'wasm-unsafe-eval'; connect-src ${source} data: blob:`;

const hostOf = ({ port }) => `127.0.0.1:${port}`;
const sourceOf = (site) => `http://${hostOf(site)}/${site.token}/`;
const overlaysOf = ({ plugin }) => plugin.manifest.contributes.overlays;

export function pageAddress(site, view) {
  const overlay = overlaysOf(site).find(({ id }) => id === view);
  if (!overlay) throw new Error(`The plugin has no web view ${view}`);
  return `${sourceOf(site)}${site.plugin.manifest.id}/${site.revision}/${overlay.web}`;
}

function withBridge(html, bridge) {
  const script = `<script>(${bridge.trim().replace(/;+$/, "")})(null);</script>`;
  return html.replace(HEAD_TAG, (head) => head + script);
}

function decoded(path) {
  try {
    return decodeURIComponent(path);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

function packagePath(site, target) {
  const root = `/${site.token}/${site.plugin.manifest.id}/${site.revision}/`;
  const path = decoded(target.split("?")[0]);
  return path?.startsWith(root) ? path.slice(root.length) : null;
}

const isInPageFolder = (site, path) => overlaysOf(site).some(({ web }) => path.startsWith(`${posix.dirname(web)}/`));

const refusal = (status) => ({ status, headers: ANY_ORIGIN, body: "" });

function fileAnswer(site, path, content) {
  const extension = posix.extname(path).toLowerCase();
  const source = sourceOf(site);
  const isPage = extension === ".html";
  const scriptOrAssetPolicy = extension === ".js" ? scriptPolicy(source) : ASSET_POLICY;
  return {
    status: 200,
    headers: {
      "Content-Type": contentTypeOf(path),
      ...ANY_ORIGIN,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": isPage ? pagePolicy(source) : scriptOrAssetPolicy,
    },
    body: isPage ? withBridge(content.toString(), site.bridge) : content,
  };
}

export function answerPageRequest(site, { method, host, target }) {
  if (method !== "GET") return refusal(405);
  if (host !== hostOf(site)) return refusal(403);
  const path = packagePath(site, target);
  if (path === null || !isInPageFolder(site, path)) return refusal(404);
  if (path.split("/").includes("..")) return refusal(400);
  const content = site.plugin.files.get(path);
  return content ? fileAnswer(site, path, content) : refusal(404);
}
