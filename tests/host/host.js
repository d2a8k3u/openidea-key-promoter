import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { filesToSend, packageToSync, pluginsSnapshot, readPackage, storageFolder, storedEntry } from "./package.js";
import { answerPageRequest, contentTypeOf, pageAddress } from "./pages.js";
import { checkServerHome, pageChannelOf, readEnvironment, receiversOf } from "./shell.js";
import { createWindow, windowScript } from "./window.js";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LOOPBACK = "127.0.0.1";
const NOT_A_FILE = ["ENOENT", "ENOTDIR", "EISDIR"];
const START_LIMIT_MS = 30_000;
const VIEWPORT = { width: 1400, height: 900 };
const TEMP_DIRECTORY = 12;
const HOME_DIRECTORY = 21;
const ACTIVATION_EVENT = /^on-event:/;
const TREE_MODULES = {
  server: "smoke/server.ts",
  shim: "smoke/tauriShim.ts",
  playwright: "node_modules/@playwright/test/index.mjs",
  blake3: "node_modules/.pnpm/@noble+hashes@2.4.0/node_modules/@noble/hashes/blake3.js",
  toml: "node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/index.js",
};

async function loadTree(tree) {
  const load = (path) => import(pathToFileURL(join(tree, path)).href);
  const names = Object.keys(TREE_MODULES);
  const modules = await Promise.all(names.map((name) => load(TREE_MODULES[name])));
  const readTree = (path) => readFileSync(join(tree, path), "utf8");
  const { app, version } = JSON.parse(readTree("src-tauri/tauri.conf.json"));
  return {
    ...Object.fromEntries(names.map((name, index) => [name, modules[index]])),
    bridge: readTree("src/features/plugins/views/frame-bridge.js"),
    windowPolicy: app.security.csp,
    version,
    userAgent: /userAgent:\s*"([^"]+)"/.exec(readTree("playwright.config.ts"))[1],
  };
}

async function listen(answer) {
  const server = createServer(async (request, response) => {
    const { status, headers, body } = await answer(request);
    response.writeHead(status, headers).end(body);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, LOOPBACK, resolve);
  });
  const close = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  return { port: server.address().port, close };
}

async function answerUiRequest(folder, policy, { method, url }) {
  const { pathname } = new URL(url, `http://${LOOPBACK}`);
  const path = join(folder, pathname === "/" ? "index.html" : pathname);
  if (method !== "GET" || !path.startsWith(folder + sep)) return { status: 404, headers: {}, body: "" };
  try {
    const headers = { "Content-Type": contentTypeOf(path), "Content-Security-Policy": policy };
    return { status: 200, headers, body: await readFile(path) };
  } catch (error) {
    if (!NOT_A_FILE.includes(error.code)) throw error;
    return { status: 404, headers: {}, body: "" };
  }
}

function contextOptions(engine, { playwright: { devices }, userAgent }) {
  if (engine === "webkit") return { ...devices["Desktop Safari"], viewport: VIEWPORT };
  return { ...devices["Desktop Chrome"], viewport: VIEWPORT, userAgent };
}

async function syncPlugin(server, plugin, hash) {
  const packages = [packageToSync(plugin, hash)];
  const { id } = packages[0];
  const sync = (files) =>
    server.request(
      "invoke",
      { window: "main", cmd: "plugin_sync_packages", args: { packages, files } },
      START_LIMIT_MS,
    );
  const { missing } = await sync(null);
  if (missing.includes(id)) await sync({ [id]: filesToSend(plugin) });
  const { missing: stillMissing, failed } = await sync(null);
  if (stillMissing.length + failed.length > 0) {
    throw new Error(`The server did not take the plugin: missing ${stillMissing.join()}, failed ${failed.join()}`);
  }
}

function createFileDialog() {
  let pending = [];
  return {
    open: () => new Promise((resolve) => pending.push(resolve)),
    cancel() {
      const dialogs = pending;
      pending = [];
      for (const resolve of dialogs) resolve(null);
      return dialogs.length;
    },
  };
}

function writeStored(folder, stored, hash) {
  mkdirSync(folder, { recursive: true });
  for (const [key, value] of Object.entries(stored)) {
    const { name, content } = storedEntry(key, value, hash);
    writeFileSync(join(folder, name), content);
  }
}

export async function openHost({ projects, packageRoot = PLUGIN_ROOT, stored = null }) {
  const { home, ui, tree, engine } = readEnvironment(process.env);
  const serverHome = checkServerHome(home, homedir());
  const modules = await loadTree(tree);
  const hash = (bytes) => Buffer.from(modules.blake3.blake3(bytes)).toString("hex");
  const plugin = readPackage(resolve(packageRoot), modules.toml.parse);
  const snapshot = pluginsSnapshot(plugin);
  const wantedKinds = plugin.manifest.activation
    .filter((event) => ACTIVATION_EVENT.test(event))
    .map((event) => event.replace(ACTIVATION_EVENT, ""));

  const userHome = join(serverHome, "user");
  const temporary = join(userHome, "tmp");
  const screenshots = join(serverHome, "screenshots");
  for (const folder of [userHome, temporary, screenshots]) mkdirSync(folder);
  if (stored !== null) writeStored(storageFolder(serverHome, plugin.manifest.id), stored, hash);

  const refusedCommands = [];
  const fileDialog = createFileDialog();
  const opened = new AsyncDisposableStack();
  let server = null;

  const refusedNames = () => [...new Set(refusedCommands.map(({ cmd }) => cmd))].join(", ") || "none";

  const describeFailure = (what, windowState = {}) =>
    [
      what,
      `window: ${JSON.stringify(windowState)}`,
      `refused: ${refusedNames()}`,
      `server log: ${server?.log() ?? "not started"}`,
    ].join("\n");

  const site = { plugin, bridge: modules.bridge, token: randomBytes(16).toString("hex"), revision: "linked" };
  const host = {
    settingsWindow: "dialog",
    fileDialog,
    refusedCommands,
    async restart() {
      await Promise.all(host.windows.map(({ page }) => page.close()));
      await server.close();
      await startServer();
      await openWindows();
    },
    async close() {
      fileDialog.cancel();
      await opened.disposeAsync();
      console.log(`Commands the server refused: ${refusedNames()}`);
    },
  };
  const desktop = () => ({
    snapshot,
    pageOf: (view) => pageAddress(site, view),
    version: modules.version,
    home: serverHome,
    projects,
    settingsWindow: host.settingsWindow,
  });
  host.windows = projects.map((project, index) =>
    createWindow({
      index,
      project,
      desktop,
      refusedCommands,
      fileDialog,
      describeFailure,
      screenshotPath: (name) => join(screenshots, `${engine}-${name}.png`),
    }),
  );

  function receive(message, dispatch) {
    if (message.method !== "plugin") return dispatch(message);
    const { window, event } = message.params;
    for (const receiver of receiversOf(window, host.windows)) receiver.receivePluginEvent(event);
  }

  async function startServer() {
    server = await modules.server.Server.start(serverHome, { HOME: userHome }, START_LIMIT_MS);
    const dispatch = server.dispatch.bind(server);
    server.dispatch = (message) => receive(message, dispatch);
    server.onChannel = (serverChannel, data) => {
      const { windowIndex, channel } = pageChannelOf(serverChannel);
      host.windows[windowIndex].receiveChannel(channel, data);
    };
    server.onEvent = (label, event) => {
      for (const receiver of receiversOf(label, host.windows)) receiver.receiveEvent(event);
    };
    const invoke = (window, cmd, args) => server.request("invoke", { window, cmd, args }, START_LIMIT_MS);
    for (const { label, project } of host.windows) {
      await invoke(label, "project_trust_set", { path: project, trusted: true, folder: false });
      await invoke(label, "open_project", { path: project });
    }
    await syncPlugin(server, plugin, hash);
  }

  let uiAddress = null;
  let context = null;
  async function openWindows() {
    for (const window of host.windows) {
      await window.open({
        newPage: await context.newPage(),
        address: uiAddress,
        onServer: server,
        isReady: (kinds) => wantedKinds.every((kind) => kinds.includes(kind)),
        withinMs: START_LIMIT_MS,
      });
    }
  }

  try {
    const uiServer = await listen((request) => answerUiRequest(ui, modules.windowPolicy, request));
    opened.defer(uiServer.close);
    uiAddress = `http://${LOOPBACK}:${uiServer.port}/`;
    const pageServer = await listen(({ method, url, headers }) =>
      answerPageRequest(site, { method, host: headers.host, target: url }),
    );
    opened.defer(pageServer.close);
    site.port = pageServer.port;

    opened.defer(() => server?.close());
    await startServer();

    const browser = await modules.playwright[engine].launch({ timeout: START_LIMIT_MS });
    opened.defer(() => browser.close());
    context = await browser.newContext(contextOptions(engine, modules));
    const directories = { [TEMP_DIRECTORY]: temporary, [HOME_DIRECTORY]: userHome };
    await context.addInitScript({ content: windowScript(modules.shim.installTauriShim, { directories, sep }) });
    await openWindows();
    return host;
  } catch (error) {
    const failure = new Error(describeFailure(`The host did not start: ${error.message}`), { cause: error });
    await opened.disposeAsync();
    throw failure;
  }
}
