import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { OVERVIEW_STATES } from "../states.js";
import { openHost } from "./host.js";
import { readStoredEntries, storageFolder } from "./package.js";
import { OVERVIEW_FRAME } from "./window.js";

const PLUGIN_ID = "d2a8k3u.key-promoter";
const DAY_MS = 86_400_000;
const DAYS_PER_WEEK = 7;
const DAYS_FROM_MONDAY_TO_UNIX_EPOCH = 3;
const STORED_PHASES = {
  learning: (misses) => ({ learning: { scheduled: misses, tip_waiting: false } }),
  learned: () => ({ learned: { clicks: 0 } }),
};
const TIP_GAP_MS = 30_000;
const CLOCK_MARGIN_MS = 500;
const CARD_MESSAGES = ["card", "pressed"];
const FAR_FROM_THE_CARD = { x: 700, y: 300 };
const LIST_SETTLES_MS = 500;
const CLOSE_LIMIT_MS = 2_000;
const PROJECT_FILES = { "notes.txt": "one\ntwo\n" };
const NOTIFICATION = '[aria-live="polite"] > *';
const USES_WHILE_MUTED = [{ weeksAgo: 0, keys: 3, clicks: 2 }];
const GOAL = 5;
const WEEKS_KEPT = 8;
const SHORTEST_TITLE = 20;
const TITLE_LENGTHS = 41;
const KEYS_OF_MANY = ["⌘K", "⇧⌘O", "⌘K ⌘S"];
const MOST_MISSES_OF_OTHERS = 900;

export const SAVE_ALL = { action: "file.save", title: "Save All", keys: "⌘S" };
export const MISSES_OF_SAVE_ALL = 1_000;
export const THOUSAND_SHORTCUTS = { missed: 600, learned: 300, muted: 100 };
export const RESET = "Reset everything…";
export const CONFIRM_RESET = "Reset everything";
export const SAVE_ERROR = "Could not save this. Try again.";
export const MUTE_COMMAND = "Don't Show the Last Shortcut Again";
export const CARD_FRAME = '[data-plugin-overlay$="/card"] iframe';
export const EDITOR = '.cm-content[aria-label^="Editor for"]';
export const POLL_MS = 25;
export const SCREEN_LIMIT_MS = 10_000;
export const COUNT_LIMIT_MS = 2_000;

export function createProject(t, files) {
  const folder = mkdtempSync(join(tmpdir(), "key-promoter-project-"));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

export function useHomeInside(t, name) {
  const parent = process.env.OPENIDEA_SERVER_HOME;
  const home = join(parent, name);
  mkdirSync(home, { recursive: true });
  process.env.OPENIDEA_SERVER_HOME = home;
  t.after(() => {
    process.env.OPENIDEA_SERVER_HOME = parent;
  });
}

const outputOf = (command, args) => spawnSync(command, args, { encoding: "utf8" }).stdout;

export const listeningPorts = () => outputOf("lsof", ["-nP", "-a", "-p", process.pid, "-iTCP", "-sTCP:LISTEN"]);

export function assertNothingRuns() {
  const processes = outputOf("ps", ["-axo", "command="]);
  assert.match(processes, /node/);
  for (const path of [process.env.OPENIDEA_SERVER, process.env.PLAYWRIGHT_BROWSERS_PATH]) {
    assert.ok(!processes.includes(path), `a process of ${path} is left`);
  }
  assert.equal(listeningPorts(), "");
}

const pluginStorage = () => storageFolder(process.env.OPENIDEA_SERVER_HOME, PLUGIN_ID);

export const storedFiles = () => readStoredEntries(pluginStorage());

export async function withLockedStorage(run) {
  const folder = pluginStorage();
  const files = readdirSync(folder).map((name) => join(folder, name));
  const setFlag = (flag) => assert.equal(spawnSync("chflags", [flag, ...files]).status, 0, `chflags ${flag} failed`);
  setFlag("uchg");
  try {
    await run();
  } finally {
    setFlag("nouchg");
  }
}

const weekIndexAt = (unixMs) => Math.floor((unixMs / DAY_MS + DAYS_FROM_MONDAY_TO_UNIX_EPOCH) / DAYS_PER_WEEK);

export function storedShortcuts(shortcuts) {
  const currentWeek = weekIndexAt(Date.now());
  const storedWeek = ({ weeksAgo, keys, clicks }) => ({ index: currentWeek - weeksAgo, keys, clicks });
  const entryOf = ({ action, title, keys, misses, streak = 0, phase = "learning", muted = false, weeks = [] }) => {
    const shortcut = {
      title,
      keys,
      misses,
      streak,
      phase: STORED_PHASES[phase](misses),
      muted,
      praised: true,
      carded: true,
      weeks: weeks.map(storedWeek).sort((a, b) => a.index - b.index),
    };
    return [`shortcut:${action}`, JSON.stringify(shortcut)];
  };
  return Object.fromEntries(shortcuts.map(entryOf));
}

export function manyShortcuts({ missed, learned = 0, muted = 0 }) {
  const madeUp = (_, index) => ({
    action: `test.action${index}`,
    title: `Made-up action ${index}, `.padEnd(SHORTEST_TITLE + (index % TITLE_LENGTHS), "with a longer name, "),
    keys: KEYS_OF_MANY[index % KEYS_OF_MANY.length],
    misses: 1 + (index % MOST_MISSES_OF_OTHERS),
    streak: index % GOAL,
    phase: index >= missed && index < missed + learned ? "learned" : "learning",
    muted: index >= missed + learned,
    weeks: Array.from({ length: WEEKS_KEPT }, (_, weeksAgo) => ({
      weeksAgo,
      keys: (index % 50) + 3 * weeksAgo,
      clicks: (index % 40) + WEEKS_KEPT - weeksAgo,
    })),
  });
  const [first, ...others] = Array.from({ length: missed + learned + muted }, madeUp);
  return [{ ...first, ...SAVE_ALL, misses: MISSES_OF_SAVE_ALL }, ...others];
}

function weeksOf({ weeks }) {
  return weeks
    .map(({ keys, total }, index) => ({ weeksAgo: weeks.length - 1 - index, keys, clicks: total - keys }))
    .filter(({ keys, clicks }) => keys + clicks > 0);
}

export function storedState(stateId) {
  const { mac: state } = OVERVIEW_STATES.find(({ id }) => id === stateId);
  const { missed, learned, muted } = state;
  const shortcutOf = ({ action, title, strokes, misses, streak }) => ({
    action,
    title,
    keys: strokes.map((labels) => labels.join("")).join(" "),
    misses,
    streak,
  });
  const counted = [...missed.map(shortcutOf), ...learned.map((row) => ({ ...shortcutOf(row), phase: "learned" }))];
  const [first, ...others] = counted;
  return storedShortcuts([
    ...(first ? [{ ...first, weeks: weeksOf(state) }, ...others] : []),
    ...muted.map((row) => ({ ...shortcutOf(row), muted: true, weeks: USES_WHILE_MUTED })),
  ]);
}

export function findStoredShortcut(action) {
  const entry = Object.values(storedFiles()).find((text) => text.includes(`shortcut:${action}{`));
  return entry ? JSON.parse(entry.slice(entry.indexOf("{"))) : null;
}

export function storedShortcut(action) {
  const shortcut = findStoredShortcut(action);
  assert.ok(shortcut, `nothing is stored for ${action}`);
  return shortcut;
}

export const countsSaveAll = (misses) =>
  waitFor(
    () => findStoredShortcut(SAVE_ALL.action)?.misses === misses,
    SCREEN_LIMIT_MS,
    `${misses} clicks were not stored`,
  );

export const clicksText = (misses) => `Clicks: ${misses}`;
export const clicksOf = (overview, { title }) =>
  overview?.missed?.rows.find(({ name }) => name === title)?.clicks ?? null;
export const isMuted = ({ muted }, { title }) => muted?.rows.some(({ name }) => name === title) ?? false;

export const showsClicks = (window, shortcut, misses) =>
  window.overviewShows(
    (overview) => clicksOf(overview, shortcut) === clicksText(misses),
    COUNT_LIMIT_MS,
    `The overview did not show ${misses} clicks of ${shortcut.title}`,
  );

export const showsMuted = (window, shortcut) =>
  window.overviewShows(
    (overview) => isMuted(overview, shortcut),
    COUNT_LIMIT_MS,
    `${shortcut.title} did not move to Muted`,
  );

export const showsEmpty = (window) =>
  window.overviewShows(({ isEmpty }) => isEmpty, COUNT_LIMIT_MS, "The overview did not become empty");

export const cardsSentTo = ({ messages }) =>
  messages.filter(({ direction, type }) => direction === "to page" && CARD_MESSAGES.includes(type));

export async function waitUntilTipsAreAllowed(windows) {
  const lastCardAt = Math.max(0, ...windows.flatMap(cardsSentTo).map(({ id }) => id));
  await sleep(Math.max(0, lastCardAt + TIP_GAP_MS + CLOCK_MARGIN_MS - Date.now()));
}

export async function waitFor(find, withinMs, what) {
  const endsAt = Date.now() + withinMs;
  for (;;) {
    const found = await find();
    if (found) return found;
    if (Date.now() > endsAt) throw new Error(`${what} within ${withinMs} ms`);
    await sleep(POLL_MS);
  }
}

export const cardFrame = ({ page }) => page.frameLocator(CARD_FRAME);
export const overviewFrame = ({ page }) => page.frameLocator(OVERVIEW_FRAME);
export const overviewButton = (window, name) => overviewFrame(window).getByRole("button", { name, exact: true });
export const overviewMessages = ({ messages }) => messages.filter(({ view }) => view === "overview");
export const notificationOf = ({ page }, text) => page.locator(NOTIFICATION, { hasText: text });

export async function openOverview(window) {
  await window.showOverview();
  return window.overviewShows(() => true, SCREEN_LIMIT_MS, "The overview stayed blank");
}

const twoFramesPass = (window) =>
  overviewFrame(window)
    .locator("body")
    .evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

export async function drawnAfter(window, act, isExpected, what) {
  let sawError = false;
  const isDrawn = (overview) => {
    sawError ||= overview.status === SAVE_ERROR;
    return isExpected(overview);
  };
  const startedAt = Date.now();
  await act();
  const overview = await window.overviewShows(isDrawn, SCREEN_LIMIT_MS, what);
  await twoFramesPass(window);
  return { overview, sawError, startedAt, ms: Date.now() - startedAt };
}

export function describeRelay(window, sinceMs) {
  const messages = overviewMessages(window).filter(({ atMs }) => atMs >= sinceMs);
  return messages.map(({ type, atMs, bytes }) => `${type} +${atMs - sinceMs} ms (${bytes} bytes)`).join(", ");
}

export const findFromPage = ({ messages }, wanted) =>
  messages.find((message) => message.direction === "from page" && wanted(message));

const pageReport = (window, type, id) =>
  waitFor(
    () => findFromPage(window, (message) => message.type === type && message.id === id),
    SCREEN_LIMIT_MS,
    `The page did not report ${type} for card ${id}`,
  );

export async function visibleCard(window) {
  const card = await window.cardAppears(SCREEN_LIMIT_MS);
  const { id } = cardsSentTo(window).at(-1);
  const { atMs } = await pageReport(window, "shown", id);
  return { ...card, id, atMs };
}

export async function closedAfter(window, id, sinceMs) {
  const closed = await pageReport(window, "closed", id);
  await window.cardLeaves(CLOSE_LIMIT_MS);
  return closed.atMs - sinceMs;
}

export async function tipFor(window, action) {
  await window.cardLeaves(SCREEN_LIMIT_MS);
  await waitUntilTipsAreAllowed([window]);
  const chosenAt = Date.now();
  await window.chooseMenu(action);
  const tip = await visibleCard(window);
  assert.equal(tip.kind, "tip");
  return { ...tip, afterMs: tip.atMs - chosenAt };
}

export async function assertNoCardFor(window, durationMs) {
  const endsAt = Date.now() + durationMs;
  do {
    assert.equal(await window.card(), null);
    await sleep(POLL_MS);
  } while (Date.now() < endsAt);
}

export async function clickDoNotShowAgain(window, { id, button }) {
  const clickedAt = Date.now();
  await cardFrame(window).getByRole("button", { name: button }).click();
  const closedMs = await closedAfter(window, id, clickedAt);
  await movePointerAway(window);
  return closedMs;
}

export const movePointerAway = ({ page }) => page.mouse.move(FAR_FROM_THE_CARD.x, FAR_FROM_THE_CARD.y);

export async function openFile(window, name) {
  await window.press("Meta+Shift+O");
  await window.page.getByRole("dialog").or(window.page.getByRole("listbox")).first().waitFor();
  await window.page.keyboard.type(name);
  await window.page.getByText(name).last().waitFor();
  await sleep(LIST_SETTLES_MS);
  await window.press("Enter");
  await window.page.locator(EDITOR).waitFor();
}

export async function changeSettings(window, pageName, change) {
  const { page } = window;
  await window.press("Meta+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const settingsPage = dialog.getByRole("treeitem", { name: pageName, exact: true }).first();
  const findSettingsPage = async () => {
    await dialog.getByRole("textbox", { name: "Search settings" }).fill(pageName);
    return settingsPage.isVisible();
  };
  await waitFor(findSettingsPage, SCREEN_LIMIT_MS, `Settings did not offer ${pageName}`);
  await settingsPage.click();
  await change(dialog);
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
}

export const switchPluginSetting = (window, name, isOn) =>
  changeSettings(window, "Key Promoter", (dialog) => dialog.getByRole("checkbox", { name }).setChecked(isOn));

export async function isPluginSettingOn(window, name) {
  let isOn = null;
  await changeSettings(window, "Key Promoter", async (dialog) => {
    isOn = await dialog.getByRole("checkbox", { name }).isChecked();
  });
  return isOn;
}

export function describeTimes(what, times) {
  const sorted = times.toSorted((one, other) => one - other);
  const middle = sorted.length / 2;
  const median = (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
  return `${what}: n ${sorted.length}, median ${median} ms, max ${sorted.at(-1)} ms, all ${times.join()}`;
}

const numberOf = (name) => name.split(":")[0];

async function runCheck(t, name, windows, run) {
  const note = (text) => t.diagnostic(text);
  const takePicture = async (moment) => {
    for (const window of windows) note(await window.screenshot(`${numberOf(name)}-${moment}`));
  };
  try {
    await run({ takePicture, note });
  } catch (error) {
    await takePicture("failed");
    for (const window of windows) {
      note(`${window.label}: ${JSON.stringify(window.messages)}`);
      await movePointerAway(window);
    }
    throw error;
  }
}

export const checksOf = (t, windows) => (name, run) => t.test(name, (k) => runCheck(k, name, windows, run));

export async function runOnOwnHost(t, name, { projectCount = 1, stored = {}, packageRoot }, run) {
  useHomeInside(t, numberOf(name));
  const projects = Array.from({ length: projectCount }, () => createProject(t, PROJECT_FILES));
  const host = await openHost({ projects, stored, packageRoot });
  try {
    for (const { page } of host.windows) page.setDefaultTimeout(SCREEN_LIMIT_MS);
    await runCheck(t, name, host.windows, (tools) => run({ ...tools, host, window: host.windows[0] }));
  } finally {
    await host.close();
  }
  assertNothingRuns();
}

export const checkOnOwnHost = (name, options, run) => test(name, (t) => runOnOwnHost(t, name, options, run));
