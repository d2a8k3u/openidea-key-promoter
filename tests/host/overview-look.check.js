import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  cardFrame,
  changeSettings,
  checkOnOwnHost,
  openOverview,
  overviewButton,
  overviewFrame,
  overviewMessages,
  SCREEN_LIMIT_MS,
  storedFiles,
  storedState,
  switchPluginSetting,
  visibleCard,
  waitFor,
  withLockedStorage,
} from "./check.js";

const DAY_MS = 86_400_000;
const DAYS_PER_WEEK = 7;
const SHOWN_LIMIT_MS = 2_000;
const SAVE_ANSWER_LIMIT_MS = 2_000;
const COLOUR_CHANGE_LIMIT_MS = 1_000;
const KEY_LIMIT_MS = 220;
const KEYS_STAY_DOWN_MS = 1_000;
const FRAME_TOLERANCE_MS = 50;
const RECORDING_MS = 2_500;
const FULLY_DOWN_SLACK_PX = 0.01;
const MOST_TABS_TO_THE_OVERVIEW = 60;

const RESET = "Reset everything…";
const CONFIRM_RESET = "Reset everything";
const SAVE_ERROR = "Could not save this. Try again.";
const LONGEST_NAME = "Edit .claude/worktrees/agent-ae25bd8706bde6c50/tests/test_web_x.py";

const WEEKS_TITLE = "Keys instead of clicks";
const WEEKS_NOTE = "Keys used, out of all uses of the shortcuts below. Muted ones do not count.";
const MISSED_NOTE = "Use the keys 5 times in a row and a shortcut counts as learned.";
const NONE_MISSED_NOTE = "No missed shortcuts left. New ones show up here when you click.";
const LEARNED_NOTE = "Tips for these are off.";
const MUTED_NOTE = "No cards for these until you unmute them.";
const EIGHT_WEEKS = [
  "14 of 20",
  "1720 of 2400",
  "14 of 25",
  "11 of 23",
  "Nothing counted",
  "9 of 22",
  "1 of 240",
  "0 of 21",
];

const FIRST_TEN_MISSED = [
  [LONGEST_NAME, "4 of 5 in a row", "Clicks: 1284"],
  ["Toggle Temporary Line Breakpoint", "0 of 5 in a row", "Clicks: 41"],
  ["Go to File", "2 of 5 in a row", "Clicks: 23"],
  ["Search Everywhere", "3 of 5 in a row", "Clicks: 12"],
  ["Quick Documentation", "1 of 5 in a row", "Clicks: 9"],
  ["Toggle Commit Bookmark with Mnemonic", "0 of 5 in a row", "Clicks: 7"],
  ["Reformat Code", "4 of 5 in a row", "Clicks: 5"],
  ["Find in Files", "0 of 5 in a row", "Clicks: 4"],
  ["Recent Files", "1 of 5 in a row", "Clicks: 3"],
  ["Find Action", "0 of 5 in a row", "Clicks: 2"],
];
const LAST_TWO_MISSED = [
  ["Go to Class", "1 of 5 in a row", "Clicks: 2"],
  ["File Structure", "0 of 5 in a row", "Clicks: 1"],
];

const NO_ROWS = { missed: null, learned: null, muted: null };
const STATES = {
  empty: {
    outline: [
      {
        title: "No missed shortcuts yet",
        note: "Click something that has a shortcut and a card like this appears.",
        hasCheck: false,
        buttons: ["Play"],
      },
    ],
    weeks: null,
    ...NO_ROWS,
  },
  "first-week": {
    outline: [
      { title: WEEKS_TITLE, note: WEEKS_NOTE, hasCheck: false, buttons: [] },
      { title: "Missed 3", note: MISSED_NOTE, hasCheck: false, buttons: [] },
      { title: null, note: null, hasCheck: false, buttons: [RESET] },
    ],
    weeks: ["2 of 9"],
    missed: [
      ["Go to File", "2 of 5 in a row", "Clicks: 4"],
      ["Search Everywhere", "0 of 5 in a row", "Clicks: 2"],
      ["Find in Files", "1 of 5 in a row", "Clicks: 1"],
    ],
    learned: null,
    muted: null,
  },
  full: {
    outline: [
      { title: WEEKS_TITLE, note: WEEKS_NOTE, hasCheck: false, buttons: [] },
      { title: "Missed 12", note: MISSED_NOTE, hasCheck: false, buttons: ["Show all 12"] },
      { title: "Learned 3", note: LEARNED_NOTE, hasCheck: false, buttons: [] },
      { title: "Muted 2", note: MUTED_NOTE, hasCheck: false, buttons: [] },
      { title: null, note: null, hasCheck: false, buttons: [RESET] },
    ],
    weeks: EIGHT_WEEKS,
    missed: FIRST_TEN_MISSED,
    learned: ["Recent Locations", "Rename", "Terminal"],
    muted: ["Project Structure", "Replace in Files"],
  },
  "all-learned": {
    outline: [
      { title: WEEKS_TITLE, note: WEEKS_NOTE, hasCheck: false, buttons: [] },
      { title: "Missed 0", note: NONE_MISSED_NOTE, hasCheck: true, buttons: [] },
      { title: "Learned 4", note: LEARNED_NOTE, hasCheck: false, buttons: [] },
      { title: null, note: null, hasCheck: false, buttons: [RESET] },
    ],
    weeks: EIGHT_WEEKS,
    missed: [],
    learned: ["Go to File", "Recent Locations", "Rename", "Terminal"],
    muted: null,
  },
  muted: {
    outline: [
      { title: WEEKS_TITLE, note: WEEKS_NOTE, hasCheck: false, buttons: [] },
      { title: "Missed 0", note: NONE_MISSED_NOTE, hasCheck: false, buttons: [] },
      { title: "Muted 3", note: MUTED_NOTE, hasCheck: false, buttons: [] },
      { title: null, note: null, hasCheck: false, buttons: [RESET] },
    ],
    weeks: ["Nothing counted"],
    missed: [],
    learned: null,
    muted: ["Project Structure", "Quick Documentation", "Replace in Files"],
  },
};
const SAMPLE_CARD = {
  name: "Go to File",
  message: "Next time, try the keys",
  count: "0 of 5 in a row",
  intro: "Key Promoter shows the keys for what you click. Use them 5 times in a row and the tips stop.",
  button: "Play",
  keys: [["⇧", "⌘", "O"]],
  keysDown: false,
  moving: false,
};

const overviewBody = (window) => overviewFrame(window).locator("body");

function readOutline() {
  return [...document.querySelectorAll("section, .reset")].map((block) => ({
    title: block.querySelector("h2")?.textContent ?? null,
    note: block.querySelector(".note")?.textContent ?? null,
    hasCheck: block.querySelector(".note .icon.learned") !== null,
    buttons: [...block.querySelectorAll("button")]
      .filter((button) => button.closest(".row") === null)
      .map(({ textContent }) => textContent),
  }));
}

function weekLabel(weeksAgo) {
  if (weeksAgo === 0) return "This week";
  const today = new Date();
  const daysSinceMonday = (today.getUTCDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
  const monday = new Date(today.getTime() - (daysSinceMonday + weeksAgo * DAYS_PER_WEEK) * DAY_MS);
  return monday.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
}

const namesIn = (list) => list && list.rows.map(({ name }) => name);
const countsIn = (list) => list && list.rows.map(({ name, count, clicks }) => [name, count, clicks]);

for (const [stateId, expected] of Object.entries(STATES)) {
  checkOnOwnHost(
    `O5-${stateId}: the stored state ${stateId} looks as designed`,
    { stored: storedState(stateId) },
    async ({ window, takePicture }) => {
      const filesBefore = storedFiles();
      const overview = await openOverview(window);
      await takePicture("open");
      const { weeks, missed, learned, muted } = overview;
      assert.deepEqual(await overviewBody(window).evaluate(readOutline), expected.outline);
      assert.deepEqual(weeks, expected.weeks?.map((uses, index) => ({ label: weekLabel(index), uses })) ?? null);
      assert.deepEqual(countsIn(missed), expected.missed);
      assert.deepEqual([namesIn(learned), namesIn(muted)], [expected.learned, expected.muted]);
      assert.deepEqual(overview.sample, stateId === "empty" ? SAMPLE_CARD : null);
      if (stateId === "full") {
        await overviewButton(window, "Show all 12").click();
        assert.deepEqual(countsIn((await window.overview()).missed), [...FIRST_TEN_MISSED, ...LAST_TWO_MISSED]);
        assert.equal(await overviewButton(window, "Show all 12").count(), 0);
      }
      assert.deepEqual(storedFiles(), filesBefore);
    },
  );
}

function recordKeys(body, durationMs) {
  const readKeys = (startedAt) => ({
    atMs: performance.now() - startedAt,
    offsets: [...document.querySelectorAll(".card .face")].map(
      (face) => new DOMMatrix(getComputedStyle(face).transform).f,
    ),
    animations: document.getAnimations().filter(({ playState }) => playState === "running").length,
  });
  return new Promise((resolve) => {
    const frames = [];
    let pressedAt = null;
    const record = () => {
      frames.push(readKeys(pressedAt));
      if (frames.at(-1).atMs < durationMs) requestAnimationFrame(record);
      else resolve(frames);
    };
    const start = () => {
      pressedAt = performance.now();
      delete body.dataset.isRecorded;
      requestAnimationFrame(record);
    };
    document.addEventListener("click", start, { once: true, capture: true });
    body.dataset.isRecorded = "true";
  });
}

async function playAndRecord(window) {
  const recording = overviewBody(window).evaluate(recordKeys, RECORDING_MS);
  await overviewFrame(window).locator('body[data-is-recorded="true"] .card button').click();
  return recording;
}

async function hideOverview(window) {
  await overviewFrame(window)
    .locator(".card")
    .evaluate((card) => {
      card.dataset.isOld = "true";
    });
  await window.hideOverview();
}

async function showOverviewAgain(window) {
  await window.showOverview();
  const oldCard = overviewFrame(window).locator('.card[data-is-old="true"]');
  await waitFor(async () => (await oldCard.count()) === 0, SHOWN_LIMIT_MS, "The overview was not drawn again");
}

const isUp = (offset) => offset === 0;

function moveOf(frames, key) {
  const offsets = frames.map((frame) => frame.offsets[key]);
  const isDown = (offset) => offset >= Math.max(...offsets) - FULLY_DOWN_SLACK_PX;
  const down = offsets.findIndex(isDown);
  const lastUpBefore = offsets.slice(0, down).findLastIndex(isUp);
  const lastDown = offsets.findLastIndex(isDown);
  const up = offsets.findIndex((offset, index) => index > lastDown && isUp(offset));
  const between = (from, to) => Math.round(frames[to].atMs - frames[from].atMs);
  assert.ok(Math.max(...offsets) > 0, `key ${key + 1} did not go down`);
  assert.ok(lastUpBefore !== -1 && up !== -1, `key ${key + 1} did not start and end up`);
  return { downAtMs: frames[down].atMs, downMs: between(lastUpBefore, down), upMs: between(lastDown, up) };
}

checkOnOwnHost("O11: Play presses the keys of the sample card and nothing else", {}, async (check) => {
  const { window, note, takePicture } = check;
  await openOverview(window);
  const messagesBefore = overviewMessages(window).length;
  const frames = await playAndRecord(window);
  const moves = [0, 1, 2].map((key) => moveOf(frames, key));
  const [downTimes, upTimes] = [moves.map(({ downMs }) => downMs), moves.map(({ upMs }) => upMs)];
  note(`${frames.length} frames, down in ${downTimes} ms, up in ${upTimes} ms`);
  await takePicture("played");
  assert.deepEqual((await window.overview()).sample.keys, [["⇧", "⌘", "O"]]);
  assert.ok(moves.every(({ downMs, upMs }) => downMs <= KEY_LIMIT_MS && upMs <= KEY_LIMIT_MS));
  assert.ok(moves[0].downAtMs < moves[1].downAtMs && moves[1].downAtMs < moves[2].downAtMs);
  assert.equal(overviewMessages(window).length, messagesBefore);
  assert.deepEqual(storedFiles(), {});
});

function assertStillPress(frames, note) {
  const isDownIn = ({ offsets }) => offsets.every((offset) => offset > 0);
  const isUpIn = ({ offsets }) => offsets.every(isUp);
  const downFrames = frames.filter(isDownIn);
  assert.ok(downFrames.length > 0, "the keys did not go down");
  const firstUpAfter = frames.find((frame) => frame.atMs > downFrames.at(-1).atMs);
  const downMs = Math.round(firstUpAfter.atMs - downFrames[0].atMs);
  note(`keys down for ${downMs} ms, most animations at once ${Math.max(...frames.map((frame) => frame.animations))}`);
  assert.ok(frames.every((frame) => isDownIn(frame) || isUpIn(frame)));
  assert.ok(Math.abs(downMs - KEYS_STAY_DOWN_MS) <= FRAME_TOLERANCE_MS, `the keys were down for ${downMs} ms`);
  assert.ok(isUpIn(frames.at(-1)));
  assert.ok(frames.every(({ animations }) => animations === 0));
}

checkOnOwnHost("O12: with reduced motion Play holds the keys down without moving them", {}, async (check) => {
  const { window, note, takePicture } = check;
  await switchPluginSetting(window, "Reduce motion", true);
  await openOverview(window);
  assertStillPress(await playAndRecord(window), (text) => note(`Reduce motion of the plugin: ${text}`));

  await hideOverview(window);
  await switchPluginSetting(window, "Reduce motion", false);
  await showOverviewAgain(window);
  assert.ok((await playAndRecord(window)).some(({ animations }) => animations > 0));
  await window.page.emulateMedia({ reducedMotion: "reduce" });
  assertStillPress(await playAndRecord(window), (text) => note(`reduced motion of the system: ${text}`));
  await takePicture("played");
});

const ENGLISH_TEXTS = JSON.parse(readFileSync(new URL("../../locales/en.json", import.meta.url), "utf8"));
const TEXTS_OF_OTHER_MOMENTS = [
  "tip.repeat",
  "praise.used",
  "praise.learned",
  "mute.error",
  "mute.none",
  "keys.plus",
  "overview.missed.none",
  "a11y.mute",
  "a11y.unmute",
  "a11y.muted",
  "a11y.unmuted",
];
const NUMBERS = ["misses", "streak", "goal", "keys", "total"];
const KEY_NAME_ID = /^a11y\.key\./;
const TEXT_ID = /^[a-z0-9]+(\.[a-z0-9]+)+$/;
const WEEK_OR_TOTAL = /^([A-Z][a-z]{2} \d{1,2}|\d+)$/;

function patternOf(id, text) {
  const parts = text.split(/(\{\w+\})/).map((part) => {
    if (!/^\{\w+\}$/.test(part)) return RegExp.escape(part);
    return id !== "a11y.status" && NUMBERS.includes(part.slice(1, -1)) ? "\\d+" : ".+";
  });
  return new RegExp(`^${parts.join("")}$`);
}

const ENGLISH_PATTERNS = Object.entries(ENGLISH_TEXTS)
  .filter(([id]) => !KEY_NAME_ID.test(id))
  .map(([id, text]) => ({ id, pattern: patternOf(id, text) }));

function readTexts(body) {
  const texts = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const { parentElement, data } = walker.currentNode;
    const isShown = parentElement.closest("[hidden], script") === null;
    if (isShown && parentElement.closest(".face") === null && data.trim() !== "") texts.push(data.trim());
  }
  const blankSlots = [...body.querySelectorAll("p, h1, h2, button, .count, .clicks")].filter(
    (element) => element.closest("[hidden]") === null && element.role !== "status" && element.textContent.trim() === "",
  );
  return { texts, blanks: blankSlots.map(({ outerHTML }) => outerHTML) };
}

checkOnOwnHost(
  "O14: in an IDE in Simplified Chinese the texts of the plugin stay English",
  { stored: storedState("full") },
  async ({ window, note, takePicture }) => {
    const chinese = JSON.parse(
      readFileSync(join(process.env.OPENIDEA_HOST_TREE, "src/platform/locales/text/zh.json"), "utf8"),
    );
    await changeSettings(window, "Language and Region", async (dialog) => {
      await dialog.getByLabel("Language", { exact: true }).click();
      await window.page.getByRole("option", { name: "简体中文 (Chinese, Simplified)" }).click();
    });
    await waitFor(
      () => window.page.evaluate(() => document.documentElement.lang === "zh-CN"),
      SCREEN_LIMIT_MS,
      "The IDE did not switch to Simplified Chinese",
    );

    const names = [...FIRST_TEN_MISSED, ...LAST_TWO_MISSED]
      .map(([name]) => name)
      .concat(STATES.full.learned, STATES.full.muted, chinese["Save All"]);
    const seenIds = new Set();
    const strangers = [];
    const readPage = async (body) => {
      const { texts, blanks } = await body.evaluate(readTexts);
      assert.ok(texts.length > 0);
      assert.deepEqual(blanks, []);
      for (const text of texts) {
        const matching = ENGLISH_PATTERNS.filter(({ pattern }) => pattern.test(text));
        for (const { id } of matching) seenIds.add(id);
        const isKnown = matching.length > 0 || names.includes(text) || WEEK_OR_TOTAL.test(text);
        if (!isKnown || TEXT_ID.test(text)) strangers.push(text);
      }
    };

    await openOverview(window);
    await window.chooseMenu("file.save");
    const card = await visibleCard(window);
    await takePicture("card");
    await readPage(cardFrame(window).locator("body"));
    assert.equal(card.name, chinese["Save All"]);
    note(`the IDE calls Save All ${card.name}`);

    await window.overviewShows(({ missed }) => missed.total === 13, SHOWN_LIMIT_MS, "Save All was not listed");
    await readPage(overviewBody(window));
    await overviewButton(window, "Show all 13").click();
    await overviewButton(window, RESET).click();
    await readPage(overviewBody(window));
    assert.ok(namesIn((await window.overview()).missed).includes(chinese["Save All"]));
    await overviewButton(window, CONFIRM_RESET).click();
    await window.overviewShows(({ isEmpty }) => isEmpty, SHOWN_LIMIT_MS, "The overview did not become empty");
    await readPage(overviewBody(window));
    await takePicture("empty");

    assert.deepEqual(strangers, []);
    const expectedIds = ENGLISH_PATTERNS.map(({ id }) => id).filter((id) => !TEXTS_OF_OTHER_MOMENTS.includes(id));
    assert.deepEqual([...seenIds].sort(), expectedIds.sort());
    note(`${seenIds.size} texts seen in English`);
  },
);

const THEMES = ["High Contrast", "Islands Dark", "Islands Light"];
const FONT_SIZES_PX = [13, 16];
const ONE_LINE_FROM_PX = 800;
const WIDTHS_PX = [240, 300, 799, 800, 900];

function readColours() {
  const styleOf = (selector) => getComputedStyle(document.querySelector(selector));
  return [
    getComputedStyle(document.documentElement).backgroundColor,
    styleOf("h2").color,
    styleOf(".note").color,
    styleOf(".button").color,
  ];
}

function readFit() {
  const SLACK_PX = 0.5;
  const isInside = (inner, outer) =>
    inner.left >= outer.left - SLACK_PX &&
    inner.right <= outer.right + SLACK_PX &&
    inner.top >= outer.top - SLACK_PX &&
    inner.bottom <= outer.bottom + SLACK_PX;
  const doOverlap = (one, other) =>
    one.left < other.right - SLACK_PX &&
    other.left < one.right - SLACK_PX &&
    one.top < other.bottom - SLACK_PX &&
    other.top < one.bottom - SLACK_PX;
  const { documentElement: root, body } = document;

  const cut = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const { parentElement, data } = walker.currentNode;
    if (data.trim() === "" || parentElement.closest(".spoken") !== null) continue;
    const text = document.createRange();
    text.selectNodeContents(walker.currentNode);
    const holder = parentElement.closest(".face, .button, .row, td, th, section, .reset").getBoundingClientRect();
    const isWhole = [...text.getClientRects()].every(
      (line) => isInside(line, holder) && line.left >= 0 && line.right <= root.clientWidth,
    );
    if (!isWhole) cut.push(data);
  }

  const rows = [...document.querySelectorAll(".row")];
  const overlaps = rows.filter((row) => {
    const parts = [...row.children].map((part) => part.getBoundingClientRect());
    return parts.some((part, index) => parts.slice(index + 1).some((other) => doOverlap(part, other)));
  });
  return {
    width: root.clientWidth,
    overflowPx: root.scrollWidth - root.clientWidth,
    cut,
    overlaps: overlaps.map(({ textContent }) => textContent),
    columns: getComputedStyle(rows[0]).gridTemplateColumns.split(" ").length,
    fontPx: Number.parseFloat(getComputedStyle(body).fontSize),
  };
}

async function dragOverviewTo(window, widthPx) {
  const { mouse } = window.page;
  const edge = window.page.getByRole("separator", { name: "Resize right tool window", exact: true });
  const box = await edge.boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const { width } = await overviewBody(window).evaluate(readFit);
  await mouse.move(from.x, from.y);
  await mouse.down();
  await mouse.move(from.x - (widthPx - width), from.y, { steps: 2 });
  await mouse.up();
  await waitFor(
    async () => (await overviewBody(window).evaluate(readFit)).width === widthPx,
    SCREEN_LIMIT_MS,
    `The overview did not become ${widthPx} px wide`,
  );
}

async function pickTheme(window, theme) {
  let changedMs = null;
  await changeSettings(window, "Appearance", async (dialog) => {
    const before = await overviewBody(window).evaluate(readColours);
    await dialog.getByLabel("Theme", { exact: true }).click();
    const option = window.page.getByRole("option", { name: theme, exact: true });
    await option.waitFor();
    const pickedAt = Date.now();
    await option.click();
    const isRecoloured = async () =>
      (await overviewBody(window).evaluate(readColours)).every((colour, index) => colour !== before[index]);
    await waitFor(isRecoloured, COLOUR_CHANGE_LIMIT_MS, `The overview kept its colours in ${theme}`);
    changedMs = Date.now() - pickedAt;
  });
  return changedMs;
}

const setFontSizeForTheNextTheme = (window, sizePx) =>
  changeSettings(window, "Appearance", async (dialog) => {
    await dialog.getByRole("checkbox", { name: "Use custom font" }).setChecked(true);
    await dialog.getByRole("textbox", { name: "UI font size" }).fill(String(sizePx));
  });

checkOnOwnHost(
  "O15: every theme recolours the open overview, and every width and font size fits",
  { stored: storedState("full") },
  async ({ window, note, takePicture }) => {
    await window.page.locator('[data-stripe-button="project"]').click();
    await openOverview(window);
    await overviewButton(window, "Show all 12").click();
    await overviewBody(window).evaluate((body) => {
      body.dataset.isFirstPage = "true";
    });

    for (const fontPx of FONT_SIZES_PX) {
      await setFontSizeForTheNextTheme(window, fontPx);
      for (const theme of THEMES) {
        note(`${theme} after ${await pickTheme(window, theme)} ms`);
        for (const width of WIDTHS_PX) {
          await dragOverviewTo(window, width);
          const columns = width >= ONE_LINE_FROM_PX ? 4 : 2;
          await takePicture(`${theme.replace(" ", "-")}-${fontPx}-${width}`);
          assert.deepEqual(
            await overviewBody(window).evaluate(readFit),
            { width, overflowPx: 0, cut: [], overlaps: [], columns, fontPx },
            `${theme}, ${width} px, font ${fontPx} px`,
          );
        }
      }
    }
    assert.equal(await overviewBody(window).getAttribute("data-is-first-page"), "true");
  },
);

function readFocus() {
  const button = document.activeElement;
  if (!document.hasFocus() || !(button instanceof HTMLButtonElement)) return null;
  const { left, top, right, bottom } = button.getBoundingClientRect();
  const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(button);
  return {
    name: button.getAttribute("aria-label") ?? button.textContent,
    topPx: top + document.documentElement.scrollTop,
    isOnScreen: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
    ring: `${outlineStyle} ${outlineWidth}`,
    ringDiffers: outlineColor !== getComputedStyle(document.documentElement).backgroundColor,
  };
}

const focusIn = (window) => overviewBody(window).evaluate(readFocus);
const focusedText = (window) =>
  overviewBody(window).evaluate(() => (document.hasFocus() ? document.activeElement.textContent : null));

async function pressTabUntilInOverview(window) {
  for (let presses = 1; presses <= MOST_TABS_TO_THE_OVERVIEW; presses += 1) {
    await window.press("Tab");
    const focus = await focusIn(window);
    if (focus) return { focus, presses };
  }
  throw new Error(`Tab did not reach the overview in ${MOST_TABS_TO_THE_OVERVIEW} presses`);
}

const showsStatus = (window, text, withinMs = SHOWN_LIMIT_MS) =>
  window.overviewShows(({ status }) => status === text, withinMs, `The status line did not say ${text}`);

const errorOf = ({ missed }, title) => missed.rows.find(({ name }) => name === title)?.error ?? null;

checkOnOwnHost(
  "O16: the keyboard alone reaches and presses everything",
  { stored: storedState("full") },
  async ({ window, note, takePicture }) => {
    await openOverview(window);
    const { focus, presses } = await pressTabUntilInOverview(window);
    note(`first button after ${presses} presses of Tab`);
    const walk = [focus];
    for (;;) {
      await window.press("Tab");
      const next = await focusIn(window);
      if (next === null || next.name === walk[0].name) break;
      walk.push(next);
    }
    assert.deepEqual(
      walk.map(({ name }) => name),
      [
        ...FIRST_TEN_MISSED.map(([name]) => `Mute ${name}`),
        "Show all 12",
        "Unmute Project Structure",
        "Unmute Replace in Files",
        RESET,
      ],
    );
    assert.ok(walk.every(({ topPx }, index) => index === 0 || topPx > walk[index - 1].topPx));
    for (const { name, isOnScreen, ring, ringDiffers } of walk) {
      assert.deepEqual(
        { isOnScreen, ring, ringDiffers },
        { isOnScreen: true, ring: "solid 2px", ringDiffers: true },
        name,
      );
    }

    const tabTo = async (name) => {
      const isThere = async () => (await focusIn(window))?.name === name;
      for (let press = 0; press < MOST_TABS_TO_THE_OVERVIEW && !(await isThere()); press += 1) {
        await window.press("Shift+Tab");
      }
      assert.ok(await isThere(), `Shift+Tab did not reach ${name}`);
    };

    await tabTo(RESET);
    await takePicture("ring");
    await window.press("Enter");
    assert.equal(await focusedText(window), "Cancel");
    await window.press("Escape");
    assert.equal(await focusedText(window), RESET);
    assert.equal((await window.overview()).question, null);

    await tabTo("Unmute Replace in Files");
    await window.press("Enter");
    await showsStatus(window, "Replace in Files unmuted");
    await tabTo("Show all 13");
    await window.press("Space");
    assert.equal((await window.overview()).missed.rows.length, 13);
    assert.ok((await focusedText(window)).startsWith("Find Action"));

    await tabTo("Mute Find in Files");
    await withLockedStorage(async () => {
      const pressedAt = Date.now();
      await window.press("Space");
      const failed = await showsStatus(window, SAVE_ERROR, SAVE_ANSWER_LIMIT_MS + SHOWN_LIMIT_MS);
      note(`error ${Date.now() - pressedAt} ms after the press`);
      assert.equal(errorOf(failed, "Find in Files"), SAVE_ERROR);
      await takePicture("error");
    });
    assert.equal(await focusedText(window), "Mute");
    await window.press("Space");
    const saved = await showsStatus(window, "Find in Files muted");
    assert.ok(namesIn(saved.muted).includes("Find in Files"));

    await tabTo("Mute Find Action");
    await window.press("Enter");
    await showsStatus(window, "Find Action muted");
    assert.equal(await overviewFrame(window).locator('[role="status"]').count(), 1);
    for (let press = 0; press < MOST_TABS_TO_THE_OVERVIEW; press += 1) {
      if ((await focusIn(window))?.name === RESET) break;
      await window.press("Tab");
    }
    await window.press("Space");
    assert.equal(await focusedText(window), "Cancel");
    await window.press("Tab");
    assert.equal(await focusedText(window), CONFIRM_RESET);
    await window.press("Enter");
    await showsStatus(window, "Everything was reset");
    assert.equal(await focusedText(window), "No missed shortcuts yet");
    await window.press("Tab");
    assert.equal((await focusIn(window)).name, "Play");
    await window.press("Enter");
    await sleep(KEY_LIMIT_MS);
    assert.equal((await window.overview()).sample.moving, true);
    await takePicture("reset");
  },
);
