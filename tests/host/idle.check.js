import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  assertNothingRuns,
  checkOnOwnHost,
  checksOf,
  clicksOf,
  clicksText,
  closedAfter,
  countsSaveAll,
  createProject,
  describeRelay,
  drawnAfter,
  isMuted,
  manyShortcuts,
  MISSES_OF_SAVE_ALL,
  openOverview,
  overviewButton,
  SAVE_ALL,
  SCREEN_LIMIT_MS,
  storedShortcuts,
  THOUSAND_SHORTCUTS,
  tipFor,
  useHomeInside,
} from "./check.js";
import { openHost } from "./host.js";

const IDLE_MS = 6 * 60_000;
const MS_PER_SECOND = 1_000;
const LATE_MESSAGES_MS = 1_000;
const AFTER_PAUSE_LIMIT_MS = 5_000;
const SAVED_LIMIT_MS = 2_000;

test("a card after a long pause", async (t) => {
  useHomeInside(t, "idle");
  const host = await openHost({ projects: [createProject(t, { "notes.txt": "one\n" })] });
  const [window] = host.windows;
  const check = checksOf(t, [window]);
  try {
    await check("41: the card appears after 6 minutes without any use", async ({ takePicture, note }) => {
      const earlier = await tipFor(window, "file.save");
      await closedAfter(window, earlier.id, earlier.atMs);
      const messagesBefore = window.messages.length;
      await sleep(IDLE_MS);
      assert.equal(window.messages.length, messagesBefore);
      const tip = await tipFor(window, "toolwindow.structure");
      note(`card ${(tip.afterMs / MS_PER_SECOND).toFixed(2)} s after the choice, limit ${SCREEN_LIMIT_MS} ms`);
      await takePicture("card");
      assert.equal(tip.name, "Structure");
    });
  } finally {
    await host.close();
  }
  assertNothingRuns();
});

async function waitWithoutUse(window) {
  await sleep(LATE_MESSAGES_MS);
  const messagesBefore = window.messages.length;
  await sleep(IDLE_MS);
  assert.equal(window.messages.length, messagesBefore);
}

function noteTime(note, window, { ms, startedAt }, limitMs) {
  note(`${ms} ms, limit ${limitMs} ms: ${describeRelay(window, startedAt)}`);
  assert.ok(ms <= limitMs, `${ms} ms is over ${limitMs} ms`);
}

checkOnOwnHost(
  "I1: the overview is on screen within 5 seconds after a long pause",
  { stored: storedShortcuts(manyShortcuts(THOUSAND_SHORTCUTS)) },
  async ({ window, note, takePicture }) => {
    const misses = MISSES_OF_SAVE_ALL + 1;
    await window.chooseMenu(SAVE_ALL.action);
    await countsSaveAll(misses);
    await waitWithoutUse(window);
    const shown = await drawnAfter(
      window,
      window.showOverview,
      (overview) => clicksOf(overview, SAVE_ALL) === clicksText(misses),
      "The overview did not show 1,000 shortcuts",
    );
    const { missed, learned, muted } = shown.overview;
    assert.deepEqual([missed.total, learned.total, muted.total], [600, 300, 100]);
    await takePicture("shown");
    noteTime(note, window, shown, AFTER_PAUSE_LIMIT_MS);
  },
);

checkOnOwnHost(
  "I2: a use after a long pause shows in the open overview within 5 seconds",
  { stored: storedShortcuts(manyShortcuts(THOUSAND_SHORTCUTS)) },
  async ({ window, note, takePicture }) => {
    const misses = MISSES_OF_SAVE_ALL + 1;
    await openOverview(window);
    await waitWithoutUse(window);
    const counted = await drawnAfter(
      window,
      () => window.chooseMenu(SAVE_ALL.action),
      (overview) => clicksOf(overview, SAVE_ALL) === clicksText(misses),
      `The overview did not show ${misses} clicks`,
    );
    await takePicture("counted");
    noteTime(note, window, counted, AFTER_PAUSE_LIMIT_MS);
  },
);

checkOnOwnHost(
  "I3: mute works as the first act after a long pause",
  { stored: storedShortcuts([{ ...SAVE_ALL, misses: 11 }]) },
  async ({ window, note, takePicture }) => {
    const { missed } = await openOverview(window);
    assert.equal(missed.rows.length, 1);
    await waitWithoutUse(window);
    const answered = await drawnAfter(
      window,
      () => overviewButton(window, "Mute Save All").click(),
      (overview) => isMuted(overview, SAVE_ALL),
      "Save All did not move to Muted",
    );
    await takePicture("muted");
    noteTime(note, window, answered, SAVED_LIMIT_MS);
    assert.equal(answered.sawError, false);
  },
);
