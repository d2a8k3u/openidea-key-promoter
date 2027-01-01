import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  checkOnOwnHost,
  clicksOf,
  clicksText,
  CONFIRM_RESET,
  countsSaveAll,
  describeRelay,
  describeTimes,
  drawnAfter,
  manyShortcuts,
  MISSES_OF_SAVE_ALL,
  openOverview,
  overviewButton,
  overviewFrame,
  RESET,
  runOnOwnHost,
  SAVE_ALL,
  storedFiles,
  storedShortcuts,
  THOUSAND_SHORTCUTS,
} from "./check.js";

const RUNS = 3;
const SHOWN_LIMIT_MS = 2_000;
const SAVED_LIMIT_MS = 2_000;
const ALL_ROWS_LIMIT_MS = 500;
const LATE_MESSAGES_MS = 1_000;
const ROW_AFTER_THE_FIRST_TEN = 10;

const THOUSAND = manyShortcuts(THOUSAND_SHORTCUTS);
const THOUSAND_MISSED = manyShortcuts({ missed: 1_000 });

const totalsOf = ({ missed, learned, muted }) => [missed, learned, muted].map((list) => list?.total ?? 0);

const showsTotals = (overview, totals) => totalsOf(overview).join() === totals.join();

async function measureOnOwnHosts(t, label, { shortcuts, limitMs }, measure) {
  const runs = [];
  for (let run = 1; run <= RUNS; run += 1) {
    const name = `${label}-${run}`;
    await t.test(name, (r) =>
      runOnOwnHost(r, name, { stored: storedShortcuts(shortcuts) }, async (tools) => {
        runs.push(await measure(tools));
      }),
    );
  }
  assert.equal(runs.length, RUNS);
  for (const what of Object.keys(runs[0])) {
    const times = runs.map((measured) => measured[what]);
    t.diagnostic(describeTimes(`${label} ${what}`, times));
    assert.ok(Math.max(...times) <= limitMs, `${what} took over ${limitMs} ms`);
  }
}

test("S1: 1,000 shortcuts are on screen within 2 seconds", (t) => {
  const options = { shortcuts: THOUSAND, limitMs: SHOWN_LIMIT_MS };
  return measureOnOwnHosts(t, "S1", options, async ({ window, note, takePicture }) => {
    const showAfterUse = async (misses) => {
      await window.chooseMenu(SAVE_ALL.action);
      await countsSaveAll(misses);
      const { ms, startedAt } = await drawnAfter(
        window,
        window.showOverview,
        (overview) => showsTotals(overview, [600, 300, 100]) && clicksOf(overview, SAVE_ALL) === clicksText(misses),
        `The overview did not show 1,000 shortcuts and ${misses} clicks`,
      );
      assert.equal(await overviewButton(window, "Show all 600").count(), 1);
      await sleep(LATE_MESSAGES_MS);
      note(`${ms} ms: ${describeRelay(window, startedAt)}`);
      return ms;
    };

    const firstShow = await showAfterUse(MISSES_OF_SAVE_ALL + 1);
    await takePicture("shown");
    await window.hideOverview();
    const secondShow = await showAfterUse(MISSES_OF_SAVE_ALL + 2);
    return { "first show": firstShow, "second show": secondShow };
  });
});

test("S2: mute, unmute and reset are answered within 2 seconds", (t) =>
  measureOnOwnHosts(t, "S2", { shortcuts: THOUSAND, limitMs: SAVED_LIMIT_MS }, async ({ window, note }) => {
    const press = async (name, isAnswered) => {
      const { ms, sawError, startedAt } = await drawnAfter(
        window,
        () => overviewButton(window, name).click(),
        isAnswered,
        `${name} was not answered`,
      );
      note(`${name} ${ms} ms: ${describeRelay(window, startedAt)}`);
      assert.equal(sawError, false);
      return ms;
    };

    await openOverview(window);
    const mute = await press(
      "Mute Save All",
      (overview) => showsTotals(overview, [599, 300, 101]) && overview.status === "Save All muted",
    );
    await overviewButton(window, "Show all 101").click();
    const unmute = await press(
      "Unmute Save All",
      (overview) => showsTotals(overview, [600, 300, 100]) && overview.status === "Save All unmuted",
    );
    await overviewButton(window, RESET).click();
    const reset = await press(CONFIRM_RESET, ({ isEmpty }) => isEmpty);
    assert.deepEqual(storedFiles(), {});
    return { mute, unmute, reset };
  }));

test("S3: all rows are built within half a second", async (t) => {
  for (const shortcuts of [THOUSAND, THOUSAND_MISSED]) {
    const total = shortcuts.filter(({ phase, muted }) => phase === "learning" && !muted).length;
    const options = { shortcuts, limitMs: ALL_ROWS_LIMIT_MS };
    await measureOnOwnHosts(t, `S3-${total}`, options, async ({ window, takePicture }) => {
      await openOverview(window);
      const { ms } = await drawnAfter(
        window,
        () => overviewButton(window, `Show all ${total}`).click(),
        ({ missed }) => missed.rows.length === total,
        `${total} rows were not shown`,
      );
      const focusedRow = await overviewFrame(window)
        .locator("body")
        .evaluate(() => [...document.querySelectorAll("section.missed .row")].indexOf(document.activeElement));
      assert.equal(focusedRow, ROW_AFTER_THE_FIRST_TEN);
      await takePicture("all");
      return { "all rows": ms };
    });
  }
});

checkOnOwnHost(
  "S4: weekly numbers are exact",
  { stored: storedShortcuts(THOUSAND) },
  async ({ window, note, takePicture }) => {
    const counted = THOUSAND.filter(({ muted }) => !muted).flatMap(({ weeks }) => weeks);
    const usesOfWeek = (wanted) => {
      const uses = counted.filter(({ weeksAgo }) => weeksAgo === wanted);
      const keys = uses.reduce((sum, week) => sum + week.keys, 0);
      const clicks = uses.reduce((sum, week) => sum + week.clicks, 0);
      return `${keys} of ${keys + clicks}`;
    };

    const { weeks } = await openOverview(window);
    note(weeks.map(({ label, uses }) => `${label}: ${uses}`).join(", "));
    await takePicture("weeks");
    assert.deepEqual(
      weeks.map(({ uses }) => uses),
      [0, 1, 2, 3, 4, 5, 6, 7].map(usesOfWeek),
    );
  },
);
