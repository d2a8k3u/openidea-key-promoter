import { setTimeout as sleep } from "node:timers/promises";

import { answerForShell, isRefusal, messageFromPage, messageToPage, withServerChannels } from "./shell.js";

const COMMAND_LIMIT_MS = 60_000;
const POLL_MS = 25;
const FILE_DIALOGS = ["plugin:dialog|open", "plugin:dialog|save"];
const FIND_ACTION_KEYS = "Meta+Shift+A";
const CARD_VIEW = "card";
const CARD_FRAME = `[data-plugin-overlay$="/${CARD_VIEW}"] iframe`;
const OVERVIEW_VIEW = "overview";
const OVERVIEW_BUTTON = `[data-stripe-button^="plugin."][data-stripe-button$=".${OVERVIEW_VIEW}"]`;

export const OVERVIEW_FRAME = `[data-toolwindow^="plugin."][data-toolwindow$=".${OVERVIEW_VIEW}"] iframe`;

function connectWindow({ menuEvent, fileDialogs }) {
  Object.defineProperty(window, "isTauri", { value: true });
  const internals = window.__TAURI_INTERNALS__;
  const { invoke, transformCallback } = internals;
  const callbacks = new Map();
  const menuHandlers = [];

  const ask = async (cmd, args) => {
    const { value, error } = await window.__openideaHost(cmd, args);
    if (error) throw error;
    return value;
  };
  internals.transformCallback = (callback, isOnce) => {
    const id = transformCallback(callback, isOnce);
    callbacks.set(id, callback);
    return id;
  };
  internals.invoke = (cmd, args, options) => {
    if (cmd === "plugin:event|listen" && args.event === menuEvent) menuHandlers.push(args.handler);
    if (fileDialogs.includes(cmd)) return ask(cmd, {});
    return invoke(cmd, args, options);
  };
  window.__openideaForward = ask;
  window.__openideaMenu = (payload) => {
    if (menuHandlers.length === 0) throw new Error("The window does not listen to its menu");
    for (const id of menuHandlers) callbacks.get(id)({ event: menuEvent, id, payload });
  };
}

export function windowScript(installTauriShim, shimConfig) {
  const bridgeConfig = { menuEvent: "openidea://menu", fileDialogs: FILE_DIALOGS };
  return `if (window.top === window) {
    (${installTauriShim})(${JSON.stringify(shimConfig)});
    (${connectWindow})(${JSON.stringify(bridgeConfig)});
  }`;
}

function readCardSlots() {
  const slot = (name) => document.querySelector(`[data-slot="${name}"]`);
  const textOf = (name) => (slot(name).hidden ? null : slot(name).textContent);
  const card = slot("card");
  if (!card?.classList.contains("shown")) return null;
  const keys = slot("keys");
  return {
    kind: card.dataset.kind,
    name: textOf("name"),
    message: textOf("message"),
    count: textOf("count"),
    intro: textOf("intro"),
    button: textOf("mute"),
    keys: [...keys.querySelectorAll(".stroke")].map((stroke) =>
      [...stroke.querySelectorAll(".face")].map((face) => face.textContent),
    ),
    font: getComputedStyle(card).fontFamily,
    keysDown: keys.classList.contains("down"),
    moving: keys.classList.contains("moving"),
  };
}

function readOverviewPage() {
  const textIn = (root, selector) => root.querySelector(selector)?.textContent ?? null;
  const itemsIn = (root, selector, read) => [...root.querySelectorAll(selector)].map(read);
  const facesIn = (root) =>
    itemsIn(root, ".stroke", (stroke) => itemsIn(stroke, ".face", ({ textContent }) => textContent));

  const page = document.querySelector('[data-slot="page"]');
  if (!page || page.hidden) return null;
  const readSection = (name, read) => {
    const section = page.querySelector(`section.${name}`);
    return section && read(section);
  };
  const readWeek = (line) => ({ label: textIn(line, "th"), uses: textIn(line, ".uses, .unused") });
  const readRow = (row) => ({
    name: textIn(row, ".name"),
    keys: facesIn(row),
    count: textIn(row, ".count"),
    clicks: textIn(row, ".clicks"),
    button: textIn(row, "button"),
    isSaving: row.querySelector('button[aria-disabled="true"]') !== null,
    error: textIn(row, ".message"),
  });
  const readList = (section) => ({
    total: Number(textIn(section, ".total")),
    rows: itemsIn(section, ".row", readRow),
  });
  const readSample = (section) => {
    const keys = section.querySelector(".keys");
    return {
      name: textIn(section, ".name"),
      message: textIn(section, ".message"),
      count: textIn(section, ".count"),
      intro: textIn(section, ".intro"),
      button: textIn(section, "button"),
      keys: facesIn(keys),
      keysDown: keys.classList.contains("down"),
      moving: keys.classList.contains("moving"),
    };
  };
  return {
    isEmpty: page.querySelector("section.empty") !== null,
    weeks: readSection("weeks", (section) => itemsIn(section, "tbody tr", readWeek)),
    missed: readSection("missed", readList),
    learned: readSection("learned", readList),
    muted: readSection("muted", readList),
    question: textIn(page, "#reset-question"),
    resetError: textIn(page, ".question .message"),
    status: textIn(page, '[data-slot="status"]'),
    sample: readSection("empty", readSample),
  };
}

function ideErrorOf(error) {
  try {
    return JSON.parse(error.message);
  } catch (parseError) {
    if (!(parseError instanceof SyntaxError)) throw parseError;
    return { kind: "protocol", message: error.message };
  }
}

export function createWindow({
  index,
  project,
  desktop,
  refusedCommands,
  fileDialog,
  screenshotPath,
  describeFailure,
}) {
  const label = index === 0 ? "main" : `project-${index + 1}`;
  const messages = [];
  const pageLog = [];
  let page = null;
  let server = null;
  let launch = null;
  let eventChannel = null;
  let isLaunched = false;
  let eventKinds = [];
  let deliveries = Promise.resolve();

  const log = (message) => {
    if (message) messages.push({ atMs: Date.now(), ...message });
  };

  async function askServer(cmd, args) {
    try {
      const params = { window: label, cmd, args: withServerChannels(args, index) };
      const value = await server.request("invoke", params, COMMAND_LIMIT_MS);
      if (cmd === "plugin_event_kinds") eventKinds = value;
      return { value };
    } catch (failure) {
      const error = ideErrorOf(failure);
      if (isRefusal(error)) refusedCommands.push({ window: label, cmd });
      else pageLog.push({ level: "error", message: `${cmd}: ${error.message}` });
      return { error };
    }
  }

  async function answer(cmd, args) {
    if (FILE_DIALOGS.includes(cmd)) return { value: await fileDialog.open() };
    log(messageFromPage(cmd, args));
    if (cmd === "log_frontend") pageLog.push(args);
    if (cmd === "plugin_subscribe") eventChannel = args.onEvent.$channel;
    const shellAnswer = answerForShell({ ...desktop(), project, launch }, cmd, args);
    if (cmd === "window_take_launch") launch = null;
    if (cmd === "window_complete_launch") isLaunched = true;
    return shellAnswer ?? askServer(cmd, args);
  }

  function deliver(run, argument) {
    const receiver = page;
    if (receiver === null) return deliveries;
    deliveries = deliveries
      .then(() => receiver.evaluate(run, argument))
      .catch((error) => {
        if (!receiver.isClosed()) pageLog.push({ level: "error", message: `delivery: ${error.message}` });
      });
    return deliveries;
  }

  async function until(condition, withinMs, what) {
    const limit = new AbortController();
    let isOver = false;
    const end = sleep(withinMs, null, { signal: limit.signal }).then(() => {
      isOver = true;
    });
    try {
      for (;;) {
        const result = await Promise.race([condition(), end]);
        if (result) return result;
        if (isOver) {
          throw new Error(describeFailure(`${what} within ${withinMs} ms in ${label}`, { messages, pageLog }));
        }
        await sleep(POLL_MS);
      }
    } finally {
      limit.abort();
    }
  }

  async function chooseMenu(action, arg = null) {
    const choose = async () => {
      await deliveries;
      await page.evaluate((payload) => window.__openideaMenu(payload), { action, arg });
      return true;
    };
    await until(choose, COMMAND_LIMIT_MS, `The window did not take ${action}`);
  }

  async function readShownPage(view, frameSelector, read) {
    const address = desktop().pageOf(view);
    const frame = page.frames().find((candidate) => candidate.url().startsWith(address));
    if (!frame || !(await page.locator(frameSelector).isVisible())) return null;
    try {
      return await frame.evaluate(read);
    } catch (error) {
      if (frame.isDetached()) return null;
      throw error;
    }
  }

  const card = () => readShownPage(CARD_VIEW, CARD_FRAME, readCardSlots);
  const overview = () => readShownPage(OVERVIEW_VIEW, OVERVIEW_FRAME, readOverviewPage);

  async function toggleOverview(isWanted) {
    const button = page.locator(OVERVIEW_BUTTON);
    const isAsWanted = async () =>
      (await button.getAttribute("aria-pressed", { timeout: COMMAND_LIMIT_MS })) === String(isWanted);
    if (await isAsWanted()) return;
    await button.click({ timeout: COMMAND_LIMIT_MS });
    await until(isAsWanted, COMMAND_LIMIT_MS, `The overview did not ${isWanted ? "open" : "close"}`);
  }

  async function overviewWhere(condition) {
    const shown = await overview();
    return shown !== null && condition(shown) ? shown : null;
  }

  return {
    label,
    project,
    messages,
    get page() {
      return page;
    },

    async open({ newPage, address, onServer, isReady, withinMs }) {
      server = onServer;
      launch = project;
      eventChannel = null;
      isLaunched = false;
      eventKinds = [];
      deliveries = Promise.resolve();
      page = newPage;
      await page.exposeBinding("__openideaHost", ({ frame }, cmd, args) => {
        if (frame !== newPage.mainFrame()) throw new Error("Only the window itself asks the host");
        return answer(cmd, args);
      });
      await page.goto(address, { timeout: withinMs });
      await until(() => isLaunched && isReady(eventKinds), withinMs, "The window did not open its project");
    },
    receiveChannel: (channel, data) =>
      deliver(([id, value]) => window.__openideaShim.channel(id, value), [channel, data]),
    receiveEvent: (event) => deliver((value) => window.__openideaShim.event(null, value), event),
    receivePluginEvent(event) {
      log(messageToPage(event));
      if (eventChannel !== null) this.receiveChannel(eventChannel, event);
    },

    chooseMenu,
    press: (keys) => page.keyboard.press(keys),
    async runFromSearch(title) {
      await page.keyboard.press(FIND_ACTION_KEYS);
      await page.keyboard.type(title);
      const option = page.getByRole("option", { name: title }).first();
      await until(() => option.isVisible(), COMMAND_LIMIT_MS, `The search did not offer ${title}`);
      await option.click({ timeout: COMMAND_LIMIT_MS });
    },
    card,
    cardAppears: (withinMs) => until(card, withinMs, "No card appeared"),
    cardLeaves: (withinMs) => until(async () => (await card()) === null, withinMs, "The card did not leave"),
    showOverview: () => toggleOverview(true),
    hideOverview: () => toggleOverview(false),
    overview,
    overviewShows: (condition, withinMs, what) => until(() => overviewWhere(condition), withinMs, what),
    async screenshot(name) {
      const path = screenshotPath(`${label}-${name}`);
      await page.screenshot({ path });
      return path;
    },
  };
}
