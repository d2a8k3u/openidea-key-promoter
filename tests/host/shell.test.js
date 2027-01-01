import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

import {
  filesToSend,
  packageToSync,
  pluginsSnapshot,
  readPackage,
  readStoredEntries,
  storedEntry,
} from "./package.js";
import { answerPageRequest, pageAddress } from "./pages.js";
import {
  answerForShell,
  checkServerHome,
  isRefusal,
  messageFromPage,
  messageToPage,
  pageChannelOf,
  readEnvironment,
  receiversOf,
  withServerChannels,
} from "./shell.js";
import { createWindow, windowScript } from "./window.js";

const PLUGIN_ID = "test.cards";
const SETTINGS = { cards: { type: "boolean", title: "Show cards", description: "Counting goes on.", default: true } };
const MANIFEST = {
  id: PLUGIN_ID,
  name: "Cards",
  version: "0.1.0",
  description: "Shows cards.",
  "description-file": "docs/listing.md",
  "change-notes-file": "CHANGELOG.md",
  authors: ["test"],
  icon: "icons/light.svg",
  "icon-dark": "icons/dark.svg",
  wasm: "dist/plugin.wasm",
  activation: ["on-event:action-performed"],
  screenshots: [{ path: "screenshots/card.png", alt: "The card" }],
  capabilities: {
    required: ["events.input", "storage", "project.read"],
    reasons: { "project.read": "Tells windows apart." },
  },
  contributes: {
    overlays: [{ id: "card", web: "web/card.html", width: 640, height: 320, when: "cardIsUp" }],
    views: [
      { id: "overview", title: "Overview", icon: "keyboard", web: "pages/overview.html" },
      { id: "card-again", title: "Card", location: "left", web: "web/card.html" },
    ],
    commands: [{ id: "mute-last", title: "Mute", category: "Cards" }],
    settings: { schema: "settings.schema.json" },
  },
};
const PACKAGE_FILES = {
  "plugin.toml": JSON.stringify(MANIFEST),
  "settings.schema.json": JSON.stringify({ properties: SETTINGS }),
  "docs/listing.md": "Shows cards.",
  "CHANGELOG.md": "0.1.0",
  "icons/light.svg": "<svg/>",
  "icons/dark.svg": "<svg/>",
  "dist/plugin.wasm": "wasm",
  "screenshots/card.png": "picture",
  "web/card.html": '<!doctype html><html><head lang="en"><script src="card.js"></script></head></html>',
  "web/card.js": "card()",
  "web/card.css": "body{}",
  "web/card/icon.svg": "<svg/>",
  "pages/overview.html": "<!doctype html><html><head></head></html>",
  "pages/overview.js": "overview()",
};
const NOT_PART_OF_THE_PACKAGE = { "web/.DS_Store": "x", "src/lib.rs": "secret", "locales/en.json": "{}" };

function createFolder(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "key-promoter-host-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const readTestPackage = (t, files) =>
  readPackage(createFolder(t, { ...PACKAGE_FILES, ...NOT_PART_OF_THE_PACKAGE, ...files }), JSON.parse);

test("lists the plugin as the desktop does", (t) => {
  const { plugins, activeTheme, ui } = pluginsSnapshot(readTestPackage(t));

  assert.equal(activeTheme, null);
  assert.equal(plugins.length, 1);
  assert.equal(plugins[0].id, PLUGIN_ID);
  assert.deepEqual(plugins[0].capabilities, [
    {
      id: "events.input",
      risk: "medium",
      description: "Observe keystrokes and editor input",
      optional: false,
      granted: true,
      reason: null,
    },
    { id: "storage", risk: "low", description: "Store its own data", optional: false, granted: true, reason: null },
    {
      id: "project.read",
      risk: "low",
      description: "Read files in the open project",
      optional: false,
      granted: true,
      reason: "Tells windows apart.",
    },
  ]);
  assert.deepEqual(plugins[0].contributions, [
    { point: "overlays", label: "card" },
    { point: "views", label: "Overview" },
    { point: "views", label: "Card" },
    { point: "commands", label: "Mute" },
    { point: "settings", label: "Cards" },
  ]);
  assert.deepEqual(ui, [
    {
      pluginId: PLUGIN_ID,
      point: "overlays",
      key: "card",
      decl: {
        id: "card",
        web: "web/card.html",
        width: 640,
        height: 320,
        anchor: "bottom-right",
        when: "cardIsUp",
        interactive: true,
      },
    },
    {
      pluginId: PLUGIN_ID,
      point: "views",
      key: "overview",
      decl: { id: "overview", title: "Overview", icon: "keyboard", location: "right", web: "pages/overview.html" },
    },
    {
      pluginId: PLUGIN_ID,
      point: "views",
      key: "card-again",
      decl: { id: "card-again", title: "Card", location: "left", web: "web/card.html" },
    },
    {
      pluginId: PLUGIN_ID,
      point: "commands",
      key: "mute-last",
      decl: { id: "mute-last", title: "Mute", category: "Cards" },
    },
    {
      pluginId: PLUGIN_ID,
      point: "settings",
      key: "settings",
      decl: { title: "Cards", properties: [{ key: "cards", ...SETTINGS.cards, multiline: false }], pages: [] },
    },
  ]);

  const [overlay] = MANIFEST.contributes.overlays;
  const contributes = { ...MANIFEST.contributes, overlays: [{ ...overlay, width: 500, anchor: "center" }] };
  const changed = readTestPackage(t, { "plugin.toml": JSON.stringify({ ...MANIFEST, contributes }) });
  const changedOverlay = pluginsSnapshot(changed).ui[0].decl;
  assert.equal(changedOverlay.width, 500);
  assert.equal(changedOverlay.anchor, "center");
});

test("refuses a declaration it does not know how to list", (t) => {
  const contributes = { ...MANIFEST.contributes, themes: [{ id: "night" }] };
  const unknownPoint = readTestPackage(t, { "plugin.toml": JSON.stringify({ ...MANIFEST, contributes }) });
  const unknownSetting = readTestPackage(t, {
    "settings.schema.json": JSON.stringify({ properties: { goal: { type: "integer", title: "Goal" } } }),
  });

  assert.throws(() => pluginsSnapshot(unknownPoint), /themes/);
  assert.throws(() => pluginsSnapshot(unknownSetting), /goal/);
});

test("sends the files the desktop sends", (t) => {
  const sent = filesToSend(readTestPackage(t));

  assert.equal(sent[0].path, "plugin.toml");
  assert.equal(sent.length, Object.keys(PACKAGE_FILES).length);
  assert.deepEqual(
    Object.fromEntries(sent.map(({ path, data }) => [path, Buffer.from(data, "base64").toString()])),
    PACKAGE_FILES,
  );

  const { "dist/plugin.wasm": _, ...unbuilt } = PACKAGE_FILES;
  assert.throws(() => readPackage(createFolder(t, unbuilt), JSON.parse), /dist\/plugin\.wasm is missing.*build/);
});

test("hashes a package like the ledger", (t) => {
  const { digest, ...sent } = packageToSync(readTestPackage(t), (bytes) => Buffer.from(bytes).toString("latin1"));

  const pathsInLedgerOrder = [
    "CHANGELOG.md",
    "dist/plugin.wasm",
    "docs/listing.md",
    "icons/dark.svg",
    "icons/light.svg",
    "pages/overview.html",
    "pages/overview.js",
    "plugin.toml",
    "screenshots/card.png",
    "settings.schema.json",
    "web/card/icon.svg",
    "web/card.css",
    "web/card.html",
    "web/card.js",
  ];
  assert.equal(digest, pathsInLedgerOrder.map((path) => `${path}\0${PACKAGE_FILES[path]}\0`).join(""));
  assert.deepEqual(sent, { id: PLUGIN_ID, granted: ["events.input", "storage", "project.read"], enabled: true });
});

test("stores an entry as the host does", () => {
  const { name, content } = storedEntry("shortcut:ä", '{"misses":1}', (bytes) => `hash of ${bytes}`);

  assert.equal(name, "hash of shortcut:ä");
  assert.deepEqual(content, Buffer.concat([Buffer.from([11, 0]), Buffer.from('shortcut:ä{"misses":1}')]));
});

test("reads the stored entries while the host replaces one", (t) => {
  const folder = createFolder(t, { "3f82": "entry" });
  symlinkSync(join(folder, "renamed-since"), join(folder, ".entry-17CFus.tmp"));

  assert.deepEqual(readStoredEntries(folder), { "3f82": "entry" });
});

const PORT = 5123;
const PAGE_SOURCE = `http://127.0.0.1:${PORT}/token/`;

const pageSite = (t) => ({
  plugin: readTestPackage(t),
  port: PORT,
  token: "token",
  revision: "r1",
  bridge: "(theme) => { window.openidea = theme; };\n",
});

const requestTo = (target, changes = {}) => ({ method: "GET", host: `127.0.0.1:${PORT}`, target, ...changes });

test("serves a page with the bridge first", (t) => {
  const site = pageSite(t);
  const address = pageAddress(site, "card");
  assert.equal(address, `${PAGE_SOURCE}${PLUGIN_ID}/r1/web/card.html`);
  assert.throws(() => pageAddress(site, "other"), /other/);

  const { pathname } = new URL(address);
  const page = answerPageRequest(site, requestTo(`${pathname}?openidea=overlay`));
  const script = answerPageRequest(site, requestTo(pathname.replace("card.html", "card.js")));
  const style = answerPageRequest(site, requestTo(pathname.replace("card.html", "card.css")));

  assert.equal(
    page.body.toString(),
    '<!doctype html><html><head lang="en"><script>((theme) => { window.openidea = theme; })(null);</script>' +
      '<script src="card.js"></script></head></html>',
  );
  for (const [answer, type] of [
    [page, "text/html; charset=utf-8"],
    [script, "text/javascript; charset=utf-8"],
    [style, "text/css; charset=utf-8"],
  ]) {
    assert.equal(answer.status, 200);
    assert.equal(answer.headers["Content-Type"], type);
    assert.equal(answer.headers["X-Content-Type-Options"], "nosniff");
    assert.equal(answer.headers["Cache-Control"], "no-cache");
  }
  assert.equal(
    page.headers["Content-Security-Policy"],
    "sandbox allow-scripts; default-src 'none'; " +
      `script-src ${PAGE_SOURCE} 'unsafe-inline' 'wasm-unsafe-eval'; style-src ${PAGE_SOURCE} 'unsafe-inline'; ` +
      `img-src ${PAGE_SOURCE} data: blob:; font-src ${PAGE_SOURCE} data:; media-src ${PAGE_SOURCE} data: blob:; ` +
      `connect-src ${PAGE_SOURCE} data: blob:; form-action 'none'`,
  );
  assert.equal(
    script.headers["Content-Security-Policy"],
    `default-src 'none'; script-src ${PAGE_SOURCE} 'wasm-unsafe-eval'; connect-src ${PAGE_SOURCE} data: blob:`,
  );
  assert.equal(style.headers["Content-Security-Policy"], "sandbox; default-src 'none'");

  const overviewAddress = pageAddress(site, "overview");
  assert.equal(overviewAddress, `${PAGE_SOURCE}${PLUGIN_ID}/r1/pages/overview.html`);
  const overview = answerPageRequest(site, requestTo(new URL(overviewAddress).pathname));
  assert.match(overview.body, /<head><script>/);
});

test("refuses everything outside the page folder", (t) => {
  const site = pageSite(t);
  const page = new URL(pageAddress(site, "card")).pathname;
  const statusOf = (target, changes) => answerPageRequest(site, requestTo(target, changes)).status;

  assert.equal(statusOf(page.replace("/web/", "/%77eb/")), 200);
  assert.equal(statusOf(page.replace("/token/", "/guess/")), 404);
  assert.equal(statusOf(page.replace("/r1/", "/r2/")), 404);
  assert.equal(statusOf(page.replace("web/card.html", "%2e%2e/src/lib.rs")), 404);
  assert.equal(statusOf(page.replace("card.html", "%2e%2e/src/lib.rs")), 400);
  assert.equal(statusOf(page.replace("web/card.html", "src/lib.rs")), 404);
  assert.equal(statusOf(page.replace("web/card.html", "plugin.toml")), 404);
  assert.equal(statusOf(page.replace("card.html", "%ff")), 404);
  assert.equal(statusOf(page, { host: `localhost:${PORT}` }), 403);
  assert.equal(statusOf(page, { method: "POST" }), 405);
});

const DESKTOP = {
  snapshot: { plugins: [], activeTheme: null, ui: [] },
  pageOf: (view) => `http://127.0.0.1:${PORT}/${view}`,
  version: "0.1.64",
  home: "/home/of/the/server",
  projects: ["/projects/one", "/projects/two"],
  project: "/projects/two",
  launch: "/projects/two",
  settingsWindow: "dialog",
};

test("answers for the shell and leaves the rest to the server", () => {
  const answer = (cmd, args = {}, changes = {}) => answerForShell({ ...DESKTOP, ...changes }, cmd, args);

  assert.deepEqual(answer("plugin_list"), { value: DESKTOP.snapshot });
  assert.deepEqual(answer("plugin_web_page", { pluginId: PLUGIN_ID, view: "card", detachedFrame: null }), {
    value: { path: `http://127.0.0.1:${PORT}/card` },
  });
  for (const forwarded of ["plugin_context_keys", "plugin_event_kinds", "plugin_post_events", "open_project"]) {
    assert.equal(answer(forwarded), null);
  }

  assert.equal(answer("app_build_info").value.os, "macos");
  assert.equal(answer("app_info").value.configDir, "/home/of/the/server/config");
  assert.deepEqual(answer("file_dialog_needs_gtk"), { value: false });
  assert.deepEqual(answer("window_complete_launch"), { value: null });
  assert.deepEqual(answer("recent_projects"), { value: [] });
  assert.deepEqual(answer("system_font_families"), { value: [{ name: "Menlo", monospaced: true }] });

  assert.equal(answer("window_take_launch").value.project, "/projects/two");
  assert.deepEqual(answer("window_take_launch", {}, { launch: null }), { value: null });

  for (const opensWindow of [
    "window_open_settings",
    "window_open_new_project",
    "window_open_clone",
    "window_open_connect",
  ]) {
    assert.equal(answer(opensWindow).error.kind, "unavailable");
    assert.deepEqual(answer(opensWindow, {}, { settingsWindow: "separate" }), { value: null });
  }
});

test("gives a plugin event to its window", () => {
  const windows = [{ label: "main" }, { label: "project-2" }];

  assert.deepEqual(receiversOf("project-2", windows), [windows[1]]);
  assert.deepEqual(receiversOf(null, windows), windows);
  assert.deepEqual(receiversOf("closed", windows), []);
});

test("keeps the streams of two windows apart", () => {
  const args = { onEvent: { $channel: 7 }, path: "/projects/one" };
  const sent = [0, 1].map((windowIndex) => withServerChannels(args, windowIndex));

  assert.notEqual(sent[0].onEvent.$channel, sent[1].onEvent.$channel);
  assert.equal(sent[1].path, "/projects/one");
  assert.deepEqual(
    sent.map(({ onEvent }) => pageChannelOf(onEvent.$channel)),
    [
      { windowIndex: 0, channel: 7 },
      { windowIndex: 1, channel: 7 },
    ],
  );
});

test("logs what a page and the plugin tell each other", () => {
  const fromPage = (view, event) => messageFromPage("plugin_view_event", { pluginId: PLUGIN_ID, view, event });
  const toPage = (view, message) => messageToPage({ type: "viewMessage", pluginId: PLUGIN_ID, view, message });

  assert.deepEqual(fromPage("card", { kind: "message", text: '{"type":"shown","id":4}' }), {
    direction: "from page",
    view: "card",
    type: "shown",
    id: 4,
    bytes: 23,
  });
  assert.equal(fromPage("card", { kind: "closed" }), null);
  assert.equal(messageFromPage("plugin_post_events", { events: [] }), null);

  assert.deepEqual(toPage("card", '{"type":"card","card":{"id":4}}'), {
    direction: "to page",
    view: "card",
    type: "card",
    id: 4,
    bytes: 31,
  });
  assert.deepEqual(toPage("overview", '{"type":"overview","title":"é"}'), {
    direction: "to page",
    view: "overview",
    type: "overview",
    id: null,
    bytes: 32,
  });
  assert.equal(messageToPage({ type: "contextChanged" }), null);
});

test("tells a command the server does not have from one that failed", () => {
  const missing = "command menu_model is not available remotely";

  assert.equal(isRefusal({ kind: "unavailable", message: missing }), true);
  assert.equal(isRefusal({ kind: "notFound", message: "No such file or directory (os error 2)" }), false);
});

test("starts only in a home of its own", (t) => {
  const userHome = createFolder(t, { ".openidea/server/x": "", "Library/Application Support/x": "", "used/file": "" });
  for (const folder of ["free", ".openidea/free", "Library/free"]) mkdirSync(join(userHome, folder));
  symlinkSync(join(userHome, "Library/free"), join(userHome, "link"));
  const check = (home) => checkServerHome(home, userHome);

  assert.equal(check(join(userHome, "free")), realpathSync(join(userHome, "free")));
  assert.throws(() => check("free"), /absolute/);
  assert.throws(() => check(join(userHome, "missing")), /does not exist/);
  assert.throws(() => check(join(userHome, "used/file")), /not a folder/);
  assert.throws(() => check(join(userHome, "used")), /not empty/);
  for (const own of [".openidea/free", "Library/free", "link"]) {
    assert.throws(() => check(join(userHome, own)), /user's own/);
  }
});

test("names what is missing in its environment", () => {
  const environment = {
    OPENIDEA_SERVER: "/server",
    OPENIDEA_HOST_UI: "/ui",
    OPENIDEA_HOST_TREE: "/tree",
    PLAYWRIGHT_BROWSERS_PATH: "/browsers",
    OPENIDEA_SERVER_HOME: "/home",
    OPENIDEA_HOST_ENGINE: "webkit",
  };

  assert.deepEqual(readEnvironment({ ...environment, OTHER: "x" }), {
    ui: "/ui",
    tree: "/tree",
    home: "/home",
    engine: "webkit",
  });
  assert.equal(readEnvironment({ ...environment, OPENIDEA_HOST_UI: "/ui/" }).ui, "/ui");
  for (const name of Object.keys(environment)) {
    assert.throws(() => readEnvironment({ ...environment, [name]: "" }), new RegExp(`${name} is not set`));
  }
  assert.throws(() => readEnvironment({ ...environment, OPENIDEA_HOST_ENGINE: "firefox" }), /chromium or webkit/);
});

function installSilentShim() {
  let nextCallback = 1;
  window.__TAURI_INTERNALS__ = { invoke: async () => null, transformCallback: () => nextCallback++ };
}

async function openTestWindow(changes = {}) {
  const page = createContext({});
  page.window = page;
  page.top = page;
  runInContext(windowScript(installSilentShim, {}), page);
  const mainFrame = {};
  const newPage = {
    mainFrame: () => mainFrame,
    frames: () => [],
    isClosed: () => false,
    exposeBinding: async (_, binding) => {
      newPage.goto = () => binding({ frame: mainFrame }, "window_complete_launch", {});
    },
    evaluate: async (run, argument) => runInContext(`(${run})`, page)(argument),
    ...changes,
  };
  const window = createWindow({
    index: 0,
    project: "/projects/one",
    desktop: () => ({ pageOf: () => PAGE_SOURCE }),
    describeFailure: (what) => what,
  });
  await window.open({ newPage, isReady: () => true, withinMs: 1_000 });
  return { window, internals: page.__TAURI_INTERNALS__ };
}

test("fails a menu choice the window does not take", async () => {
  const { window, internals } = await openTestWindow();
  await assert.rejects(window.chooseMenu("file.save"), /does not listen to its menu/);

  const taken = [];
  const handler = internals.transformCallback(({ payload }) => taken.push(payload));
  await internals.invoke("plugin:event|listen", { event: "openidea://menu", handler });
  await window.chooseMenu("file.save");
  assert.deepEqual(taken, [{ action: "file.save", arg: null }]);
});

test("ends a wait for a card in a page that hangs", { timeout: 5_000 }, async () => {
  const hangingFrame = { url: () => PAGE_SOURCE, evaluate: () => new Promise(() => {}) };
  const { window } = await openTestWindow({
    frames: () => [hangingFrame],
    locator: () => ({ isVisible: async () => true }),
  });

  await assert.rejects(window.cardAppears(50), /No card appeared within 50 ms/);
});
