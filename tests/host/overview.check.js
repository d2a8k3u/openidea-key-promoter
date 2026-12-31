import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import {
  assertNoCardFor,
  cardsSentTo,
  checkOnOwnHost,
  describeTimes,
  findStoredShortcut,
  isPluginSettingOn,
  MUTE_COMMAND,
  notificationOf,
  openOverview,
  overviewButton,
  overviewFrame,
  overviewMessages,
  POLL_MS,
  SCREEN_LIMIT_MS,
  storedFiles,
  storedShortcut,
  storedShortcuts,
  storedState,
  switchPluginSetting,
  visibleCard,
  waitFor,
  waitUntilTipsAreAllowed,
} from "./check.js";
import { OVERVIEW_FRAME } from "./window.js";

const OVERVIEW_WINDOW = "plugin.d2a8k3u.key-promoter.overview";
const NOT_REQUESTED = { isSaving: false, error: null };

const COUNT_LIMIT_MS = 2_000;
const CARD_GONE_LIMIT_MS = 2_000;
const CARD_AT_ONCE_MS = 2_000;
const CARD_TIME_MS = 4_000;
const NO_CARD_MS = 5_000;
const NOTHING_CHANGES_MS = 1_000;
const SCROLLED_PX = 150;
const MOST_REQUESTS_OF_A_LATE_PRESS = 2;
const EMPTY_EDITOR = { x: 670, y: 650 };

const SAVE_ALL = { action: "file.save", title: "Save All", keys: "⌘S" };
const OTHERS_IN_THE_LIST = [104, 103, 102, 101, 100, 6, 5, 4, 3, 2, 1].map((misses) => ({
  action: `test.missed${misses}`,
  title: `Missed ${misses} times`,
  keys: "⇧⌘O",
  misses,
}));
const RESET = "Reset everything…";
const CONFIRM_RESET = "Reset everything";

const clicksOf = (overview, { title }) => overview?.missed?.rows.find(({ name }) => name === title)?.clicks ?? null;
const clicksText = (misses) => `Clicks: ${misses}`;
const isMuted = ({ muted }, { title }) => muted?.rows.some(({ name }) => name === title) ?? false;

const showsClicks = (window, shortcut, misses) =>
  window.overviewShows(
    (overview) => clicksOf(overview, shortcut) === clicksText(misses),
    COUNT_LIMIT_MS,
    `The overview did not show ${misses} clicks of ${shortcut.title}`,
  );

const showsMuted = (window, shortcut) =>
  window.overviewShows(
    (overview) => isMuted(overview, shortcut),
    COUNT_LIMIT_MS,
    `${shortcut.title} did not move to Muted`,
  );

const showsEmpty = (window) =>
  window.overviewShows(({ isEmpty }) => isEmpty, COUNT_LIMIT_MS, "The overview did not become empty");

async function chooseSaveAll(window, times) {
  for (let choice = 0; choice < times; choice += 1) await window.chooseMenu(SAVE_ALL.action);
}

const countsSaveAll = (misses) =>
  waitFor(
    () => findStoredShortcut(SAVE_ALL.action)?.misses === misses,
    SCREEN_LIMIT_MS,
    `${misses} clicks were not stored`,
  );

const clickOutsideTheOverview = ({ page }) => page.mouse.click(EMPTY_EDITOR.x, EMPTY_EDITOR.y);

async function assertCountsWithoutCard(windows, window, { times, misses }) {
  const sentBefore = windows.flatMap(cardsSentTo).length;
  await chooseSaveAll(window, times);
  await countsSaveAll(misses);
  await assertNoCardFor(window, NO_CARD_MS);
  assert.equal(windows.flatMap(cardsSentTo).length, sentBefore);
}

async function readsOf(window, durationMs) {
  const startedAt = Date.now();
  const reads = [];
  while (Date.now() - startedAt < durationMs) {
    const overview = await window.overview();
    reads.push({ afterMs: Date.now() - startedAt, overview });
    await sleep(POLL_MS);
  }
  return reads;
}

const scrollTo = (window, scrolledPx) =>
  overviewFrame(window)
    .locator("body")
    .evaluate((_, top) => document.documentElement.scrollTo({ top }), scrolledPx);

const placeIn = (window) =>
  overviewFrame(window)
    .locator("body")
    .evaluate(() => ({
      scrolledPx: document.documentElement.scrollTop,
      focused: document.activeElement.textContent,
      hasFocus: document.hasFocus(),
    }));

async function takesTheCardAway(window, card, press) {
  const pressedAt = Date.now();
  await press();
  await window.cardLeaves(CARD_GONE_LIMIT_MS);
  const goneAt = Date.now();
  assert.ok(goneAt - card.atMs < CARD_TIME_MS, "the card may have left because its time was over");
  return goneAt - pressedAt;
}

checkOnOwnHost("O1: the stripe opens the overview", { stored: null }, async ({ window, note, takePicture }) => {
  assert.equal(await window.page.locator(OVERVIEW_FRAME).count(), 0);
  assert.equal(await window.overview(), null);
  assert.deepEqual(overviewMessages(window), []);

  await chooseSaveAll(window, 1);
  assert.equal((await visibleCard(window)).name, SAVE_ALL.title);

  const clickedAt = Date.now();
  const { weeks, missed, learned, muted } = await openOverview(window);
  note(`overview ${Date.now() - clickedAt} ms after the click`);
  await takePicture("open");
  assert.deepEqual(missed, {
    total: 1,
    rows: [
      {
        name: SAVE_ALL.title,
        keys: [["⌘", "S"]],
        count: "0 of 5 in a row",
        clicks: clicksText(1),
        button: "Mute",
        ...NOT_REQUESTED,
      },
    ],
  });
  assert.deepEqual(weeks, [{ label: "This week", uses: "0 of 1" }]);
  assert.deepEqual([learned, muted], [null, null]);

  await window.hideOverview();
  assert.equal(await window.overview(), null);
});

checkOnOwnHost(
  "O2: an open overview shows a new count and stays as it was",
  { stored: storedShortcuts([...OTHERS_IN_THE_LIST, { ...SAVE_ALL, misses: 11 }]) },
  async ({ window, note, takePicture }) => {
    await openOverview(window);
    await overviewButton(window, "Show all 12").click();
    await overviewButton(window, RESET).click();
    await scrollTo(window, SCROLLED_PX);
    const placeBefore = await placeIn(window);
    assert.deepEqual(placeBefore, { scrolledPx: SCROLLED_PX, focused: "Cancel", hasFocus: true });

    const times = [];
    for (const misses of [12, 13, 14, 15, 16]) {
      const chosenAt = Date.now();
      await chooseSaveAll(window, 1);
      const { missed, question } = await showsClicks(window, SAVE_ALL, misses);
      times.push(Date.now() - chosenAt);
      assert.equal(missed.rows.length, 12);
      assert.ok(question);
      assert.deepEqual(await placeIn(window), placeBefore);
    }
    await takePicture("counted");
    note(describeTimes("choice to drawn count", times));
    assert.ok(Math.max(...times) <= COUNT_LIMIT_MS);
  },
);

checkOnOwnHost(
  "O3: an overview shown again has the current count and no older one after it",
  { stored: storedShortcuts([{ ...SAVE_ALL, misses: 11 }]) },
  async ({ window, note }) => {
    await openOverview(window);
    await window.hideOverview();
    await chooseSaveAll(window, 2);
    await countsSaveAll(13);

    await window.showOverview();
    const reads = await readsOf(window, COUNT_LIMIT_MS);
    const counts = reads.map(({ overview }) => clicksOf(overview, SAVE_ALL));
    const firstCurrent = counts.indexOf(clicksText(13));
    note(`counts ${[...new Set(counts)].join(", ")}, current after ${reads[firstCurrent]?.afterMs} ms`);
    assert.notEqual(firstCurrent, -1);
    assert.deepEqual([...new Set(counts.slice(firstCurrent))], [clicksText(13)]);
  },
);

checkOnOwnHost(
  "O4: after a restart, floating and docked again the counts are current",
  { stored: storedShortcuts([{ ...SAVE_ALL, misses: 11 }]) },
  async ({ host, window, note, takePicture }) => {
    const openPages = () => window.page.context().pages();
    const overviewPages = () =>
      openPages()
        .flatMap((page) => page.frames())
        .filter((frame) => frame.url().endsWith("/overview.html")).length;

    await openOverview(window);
    await chooseSaveAll(window, 1);
    await showsClicks(window, SAVE_ALL, 12);
    await host.restart();
    window.page.setDefaultTimeout(SCREEN_LIMIT_MS);
    await openOverview(window);
    await showsClicks(window, SAVE_ALL, 12);
    assert.equal(overviewPages(), 1);

    await chooseSaveAll(window, 1);
    await countsSaveAll(13);
    const popupOpens = window.page.context().waitForEvent("page", { timeout: SCREEN_LIMIT_MS });
    await window.chooseMenu("toolwindow.viewMode.float", OVERVIEW_WINDOW);
    const popup = await popupOpens;
    const floatingClicks = popup.frameLocator("iframe").locator(".clicks");
    await floatingClicks.waitFor({ timeout: SCREEN_LIMIT_MS });
    assert.equal(await floatingClicks.textContent(), clicksText(13));
    assert.equal(overviewPages(), 1);
    const path = (await window.screenshot("O4-floating")).replace("-main-", "-popup-");
    await popup.screenshot({ path });
    note(path);

    await chooseSaveAll(window, 1);
    await countsSaveAll(14);
    await window.chooseMenu("toolwindow.viewMode.dockPinned", OVERVIEW_WINDOW);
    await window.overviewShows(() => true, SCREEN_LIMIT_MS, "The docked overview stayed blank");
    await showsClicks(window, SAVE_ALL, 14);
    await waitFor(() => openPages().length === 1, SCREEN_LIMIT_MS, "The floating window did not close");
    assert.equal(overviewPages(), 1);
    await takePicture("docked");
  },
);

checkOnOwnHost(
  "O6: with cards off the overview still counts, mutes, unmutes and resets",
  { stored: storedShortcuts([{ ...SAVE_ALL, misses: 2 }]) },
  async ({ host: { windows }, window, takePicture }) => {
    await switchPluginSetting(window, "Show cards", false);
    await openOverview(window);
    await assertCountsWithoutCard(windows, window, { times: 1, misses: 3 });
    await showsClicks(window, SAVE_ALL, 3);

    await overviewButton(window, "Mute Save All").click();
    await showsMuted(window, SAVE_ALL);
    await overviewButton(window, "Unmute Save All").click();
    await showsClicks(window, SAVE_ALL, 3);

    await overviewButton(window, RESET).click();
    await overviewButton(window, CONFIRM_RESET).click();
    await showsEmpty(window);
    await takePicture("reset");
    await assertCountsWithoutCard(windows, window, { times: 1, misses: 1 });
    await showsClicks(window, SAVE_ALL, 1);
    assert.equal(await isPluginSettingOn(window, "Show cards"), false);
  },
);

checkOnOwnHost(
  "O7: Mute in the overview takes the card away and keeps it away",
  { projectCount: 2 },
  async ({ host, window, note, takePicture }) => {
    const [, second] = host.windows;
    await openOverview(window);
    await chooseSaveAll(window, 1);
    const card = await visibleCard(window);
    assert.equal(card.name, SAVE_ALL.title);
    const goneMs = await takesTheCardAway(window, card, () => overviewButton(window, "Mute Save All").click());
    note(`card gone ${goneMs} ms after the click`);
    await showsMuted(window, SAVE_ALL);
    await takePicture("muted");

    await waitUntilTipsAreAllowed(host.windows);
    await assertCountsWithoutCard(host.windows, window, { times: 2, misses: 3 });
    await assertCountsWithoutCard(host.windows, second, { times: 7, misses: 10 });
    await host.restart();
    await assertCountsWithoutCard(host.windows, window, { times: 25, misses: 35 });
    assert.equal(storedShortcut(SAVE_ALL.action).muted, true);
  },
);

checkOnOwnHost(
  "O8: Unmute brings the row back with its clicks and the next tip comes at 10",
  {},
  async ({ host: { windows }, window, note, takePicture }) => {
    await openOverview(window);
    await chooseSaveAll(window, 1);
    await visibleCard(window);
    await overviewButton(window, "Mute Save All").click();
    await showsMuted(window, SAVE_ALL);
    await window.cardLeaves(CARD_GONE_LIMIT_MS);

    await waitUntilTipsAreAllowed(windows);
    await assertCountsWithoutCard(windows, window, { times: 2, misses: 3 });
    await overviewButton(window, "Unmute Save All").click();
    await showsClicks(window, SAVE_ALL, 3);
    await assertNoCardFor(window, NO_CARD_MS);
    await takePicture("unmuted");

    for (const misses of [4, 5, 6, 7, 8, 9]) {
      await assertCountsWithoutCard(windows, window, { times: 1, misses });
    }
    const chosenAt = Date.now();
    await chooseSaveAll(window, 1);
    const tip = await visibleCard(window);
    note(`tip ${tip.atMs - chosenAt} ms after the choice`);
    assert.deepEqual([tip.kind, tip.name, tip.message], ["tip", SAVE_ALL.title, "Clicked 10 times so far"]);
  },
);

checkOnOwnHost(
  "O9: Cancel and Escape on the reset question change nothing",
  { stored: storedState("full") },
  async ({ window, takePicture }) => {
    const overviewBefore = await openOverview(window);
    const filesBefore = storedFiles();
    assert.equal(Object.keys(filesBefore).length, 17);

    const leaveQuestion = {
      Cancel: () => overviewButton(window, "Cancel").click(),
      Escape: () => window.press("Escape"),
    };
    for (const [way, leave] of Object.entries(leaveQuestion)) {
      await overviewButton(window, RESET).click();
      assert.equal(
        (await window.overview()).question,
        "Reset all counts, learned and muted shortcuts? This cannot be undone.",
      );
      await takePicture(way);
      await leave();
      for (const { overview } of await readsOf(window, NOTHING_CHANGES_MS)) assert.deepEqual(overview, overviewBefore);
      assert.deepEqual(storedFiles(), filesBefore);
    }
    assert.deepEqual([...new Set(overviewMessages(window).map(({ type }) => type))], ["ready", "overview"]);
  },
);

checkOnOwnHost(
  "O10: a confirmed reset starts over",
  { stored: storedState("full") },
  async ({ window, note, takePicture }) => {
    await openOverview(window);
    await chooseSaveAll(window, 1);
    const card = await visibleCard(window);
    const goneMs = await takesTheCardAway(window, card, async () => {
      await overviewButton(window, RESET).click();
      await overviewButton(window, CONFIRM_RESET).click();
    });
    note(`card gone ${goneMs} ms after the click on Reset everything…`);
    await showsEmpty(window);
    assert.deepEqual(storedFiles(), {});
    await takePicture("empty");

    await clickOutsideTheOverview(window);
    await window.runFromSearch(MUTE_COMMAND);
    await notificationOf(window, "No card has been shown yet.").waitFor();

    const chosenAt = Date.now();
    await chooseSaveAll(window, 1);
    const next = await visibleCard(window);
    note(`next card ${next.atMs - chosenAt} ms after the choice, ${next.atMs - card.atMs} ms after the last one`);
    await takePicture("next");
    assert.ok(next.atMs - chosenAt <= CARD_AT_ONCE_MS);
    assert.deepEqual(
      [next.name, next.message, next.intro],
      [
        SAVE_ALL.title,
        "Next time, try the keys",
        "Key Promoter shows the keys for what you click. Use them 5 times in a row and the tips stop.",
      ],
    );
    assert.equal(next.moving, true);
    assert.equal(await isPluginSettingOn(window, "Show cards"), true);
    assert.equal(await isPluginSettingOn(window, "Reduce motion"), false);
  },
);

checkOnOwnHost(
  "O13: a change in one project shows in the other and an old row leaves without an error",
  { projectCount: 2, stored: storedState("first-week") },
  async ({ host: { windows }, note, takePicture }) => {
    const [first, second] = windows;
    const goToFile = { title: "Go to File" };
    const findInFiles = { title: "Find in Files" };
    await openOverview(first);
    await openOverview(second);
    await second.hideOverview();

    await overviewButton(first, "Mute Go to File").click();
    await showsMuted(first, goToFile);
    await second.showOverview();
    await showsMuted(second, goToFile);

    await overviewButton(first, RESET).click();
    await overviewButton(first, CONFIRM_RESET).click();
    await showsEmpty(first);
    assert.equal(clicksOf(await second.overview(), findInFiles), clicksText(1));
    await takePicture("old-row");

    const requestsBefore = overviewMessages(second).filter(({ direction }) => direction === "from page").length;
    await overviewButton(second, "Mute Find in Files").click();
    const reads = await readsOf(second, SCREEN_LIMIT_MS);
    const requests = overviewMessages(second).filter(({ direction }) => direction === "from page");
    const sent = requests.slice(requestsBefore).map(({ type }) => type);
    const gone = reads.find(({ overview }) => clicksOf(overview, findInFiles) === null);
    note(`old row gone ${gone?.afterMs} ms after the click, requests ${sent.join(", ")}`);
    await takePicture("gone");
    assert.ok(gone && gone.afterMs <= COUNT_LIMIT_MS);
    assert.equal(reads.at(-1).overview.isEmpty, true);
    for (const { overview } of reads) {
      assert.deepEqual(overview.missed?.rows.filter(({ error }) => error !== null) ?? [], []);
      assert.notEqual(overview.status, "Could not save this. Try again.");
    }
    assert.ok(sent.length <= MOST_REQUESTS_OF_A_LATE_PRESS);
  },
);
