import { readdirSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve, sep } from "node:path";

const ENGINES = ["chromium", "webkit"];
const REQUIRED_VARIABLES = [
  "OPENIDEA_SERVER",
  "OPENIDEA_HOST_UI",
  "OPENIDEA_HOST_TREE",
  "PLAYWRIGHT_BROWSERS_PATH",
  "OPENIDEA_SERVER_HOME",
  "OPENIDEA_HOST_ENGINE",
];
const FOLDERS_OF_THE_USER = [".openidea", "Library"];
const CHANNELS_PER_WINDOW = 1_000_000;
const REFUSAL = "is not available remotely";
const FONTS_OF_EVERY_MAC = [{ name: "Menlo", monospaced: true }];

export function readEnvironment(environment) {
  for (const name of REQUIRED_VARIABLES) {
    if (!environment[name]) throw new Error(`${name} is not set`);
  }
  const engine = environment.OPENIDEA_HOST_ENGINE;
  if (!ENGINES.includes(engine)) throw new Error(`OPENIDEA_HOST_ENGINE is ${engine}: use ${ENGINES.join(" or ")}`);
  return {
    ui: resolve(environment.OPENIDEA_HOST_UI),
    tree: environment.OPENIDEA_HOST_TREE,
    home: environment.OPENIDEA_SERVER_HOME,
    engine,
  };
}

const isInside = (path, folder) => `${path}${sep}`.startsWith(`${folder}${sep}`);

export function checkServerHome(home, userHome) {
  if (!isAbsolute(home)) throw new Error(`The server's home ${home} is not an absolute path`);
  const status = statSync(home, { throwIfNoEntry: false });
  if (!status) throw new Error(`The server's home ${home} does not exist`);
  if (!status.isDirectory()) throw new Error(`The server's home ${home} is not a folder`);
  const realHome = realpathSync.native(home);
  const realUserHome = realpathSync.native(userHome);
  if (FOLDERS_OF_THE_USER.some((folder) => isInside(realHome, join(realUserHome, folder)))) {
    throw new Error(`The server's home ${home} is in the user's own data`);
  }
  if (readdirSync(realHome).length > 0) throw new Error(`The server's home ${home} is not empty`);
  return realHome;
}

const unavailable = (message) => ({ error: { kind: "unavailable", message } });

const launchPayload = (project) => ({
  project,
  files: [],
  remote: null,
  settingsPage: null,
  newProjects: false,
  positions: [],
  comparison: null,
  diffWindow: null,
  diff: null,
  diffBeforeFiles: false,
  deployment: null,
  editor: null,
});

const openProject = (root, current) => ({ name: basename(root), root, current, remote: null });

const separateWindow = ({ settingsWindow }) =>
  settingsWindow === "separate" ? { value: null } : unavailable("This window cannot be opened here");

const appInfo = ({ version, home }) => ({
  version,
  platform: "macos",
  windowsBuildNumber: null,
  configDir: join(home, "config"),
  dataDir: join(home, "data"),
  wayland: false,
  webkitVersion: null,
  launcherBadge: false,
  windowButtons: { left: [], right: [] },
});

const buildInfo = ({ version }) => ({
  version,
  build: "host-bridge",
  profile: "release",
  os: "macos",
  arch: "aarch64",
  tauri: "host-bridge",
  updates: false,
});

const always = (value, commands) => Object.fromEntries(commands.map((cmd) => [cmd, () => ({ value })]));

const SHELL_ANSWERS = {
  ...always(null, [
    "log_frontend",
    "menu_configure",
    "menu_refresh",
    "menu_set_disabled",
    "plugin_activation_event",
    "plugin_set_theme_frame",
    "plugin_subscribe",
    "remote_current",
    "show_system_notification",
    "window_complete_launch",
    "window_flash_taskbar",
    "window_group_cancel_close",
    "window_group_restore",
    "window_request_attention",
    "window_set_smooth_scrolling",
    "window_set_titlebar_height",
    "wsl_resolve",
  ]),
  ...always(false, [
    "app_update_announcement",
    "clipboard_has_files",
    "clipboard_has_image",
    "clipboard_has_text",
    "file_dialog_needs_gtk",
    "window_is_fullscreen",
    "window_start_drag",
  ]),
  ...always(
    [],
    ["plugin_catalog", "recent_project_groups", "recent_projects", "system_probe_hotkeys", "window_group_current"],
  ),
  ...always(FONTS_OF_EVERY_MAC, ["system_font_families"]),
  app_info: (desktop) => ({ value: appInfo(desktop) }),
  app_build_info: (desktop) => ({ value: buildInfo(desktop) }),
  plugin_list: ({ snapshot }) => ({ value: snapshot }),
  plugin_web_page: ({ pageOf }, { view }) => ({ value: { path: pageOf(view) } }),
  window_take_launch: ({ launch }) => ({ value: launch && launchPayload(launch) }),
  window_open_projects: ({ projects, project }) => ({
    value: projects.map((root) => openProject(root, root === project)),
  }),
  window_open_settings: separateWindow,
  window_open_new_project: separateWindow,
  window_open_clone: separateWindow,
  window_open_connect: separateWindow,
};

export function answerForShell(desktop, cmd, args) {
  return SHELL_ANSWERS[cmd]?.(desktop, args) ?? null;
}

export const isRefusal = ({ message }) => message.endsWith(REFUSAL);

export function receiversOf(label, windows) {
  return label === null ? windows : windows.filter((window) => window.label === label);
}

export function withServerChannels(args, windowIndex) {
  return Object.fromEntries(
    Object.entries(args).map(([name, value]) => [
      name,
      Number.isInteger(value?.$channel) ? { $channel: windowIndex * CHANNELS_PER_WINDOW + value.$channel } : value,
    ]),
  );
}

export function pageChannelOf(serverChannel) {
  return {
    windowIndex: Math.floor(serverChannel / CHANNELS_PER_WINDOW),
    channel: serverChannel % CHANNELS_PER_WINDOW,
  };
}

function logged(direction, view, text) {
  const { type, id, card } = JSON.parse(text);
  return { direction, view, type, id: id ?? card?.id ?? null, bytes: Buffer.byteLength(text) };
}

export function messageFromPage(cmd, { view, event }) {
  return cmd === "plugin_view_event" && event.kind === "message" ? logged("from page", view, event.text) : null;
}

export function messageToPage({ type, view, message }) {
  return type === "viewMessage" ? logged("to page", view, message) : null;
}
