import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertNothingRuns,
  createProject,
  SCREEN_LIMIT_MS,
  storedFiles,
  storedShortcuts,
  useHomeInside,
  visibleCard,
} from "./check.js";
import { openHost } from "./host.js";
import { OVERVIEW_FRAME } from "./window.js";

const PROJECT_FILES = { "notes.txt": "one\ntwo\n" };
const NOT_REQUESTED = { isSaving: false, error: null };
const SHORTCUTS = [
  {
    action: "test.missed",
    title: "Missed One",
    keys: "⇧⌘O",
    misses: 4,
    streak: 1,
    weeks: [{ weeksAgo: 0, keys: 1, clicks: 4 }],
  },
  {
    action: "test.learned",
    title: "Learned One",
    keys: "⌘E",
    misses: 3,
    streak: 5,
    phase: "learned",
    weeks: [
      { weeksAgo: 1, keys: 2, clicks: 3 },
      { weeksAgo: 0, keys: 5, clicks: 0 },
    ],
  },
  {
    action: "test.muted",
    title: "Muted One",
    keys: "⌥⌘L",
    misses: 9,
    muted: true,
    weeks: [{ weeksAgo: 0, keys: 0, clicks: 9 }],
  },
];

const overviewMessages = ({ messages }) => messages.filter(({ view }) => view === "overview");

async function openOverview(t, window, name) {
  const clickedAt = Date.now();
  await window.showOverview();
  const overview = await window.overviewShows(({ isEmpty }) => !isEmpty, SCREEN_LIMIT_MS, "The overview was empty");
  t.diagnostic(`overview ${Date.now() - clickedAt} ms after the click, ${await window.screenshot(name)}`);
  return overview;
}

test("O1: the stripe opens the overview", async (t) => {
  useHomeInside(t, "overview-stripe");
  const host = await openHost({ projects: [createProject(t, PROJECT_FILES)] });
  try {
    const [window] = host.windows;
    assert.equal(await window.page.locator(OVERVIEW_FRAME).count(), 0);
    assert.equal(await window.overview(), null);
    assert.deepEqual(overviewMessages(window), []);

    await window.chooseMenu("file.save");
    assert.equal((await visibleCard(window)).name, "Save All");

    const { weeks, missed, learned, muted } = await openOverview(t, window, "O1");
    assert.deepEqual(missed, {
      total: 1,
      rows: [
        {
          name: "Save All",
          keys: [["⌘", "S"]],
          count: "0 of 5 in a row",
          clicks: "Clicks: 1",
          button: "Mute",
          ...NOT_REQUESTED,
        },
      ],
    });
    assert.deepEqual(weeks, [{ label: "This week", uses: "0 of 1" }]);
    assert.deepEqual([learned, muted], [null, null]);

    await window.hideOverview();
    assert.equal(await window.overview(), null);
  } finally {
    await host.close();
  }
  assertNothingRuns();
});

test("O5: stored shortcuts are listed", async (t) => {
  useHomeInside(t, "overview-stored");
  const host = await openHost({
    projects: [createProject(t, PROJECT_FILES)],
    stored: storedShortcuts(SHORTCUTS),
  });
  try {
    const [window] = host.windows;
    const filesBefore = storedFiles();
    assert.equal(Object.keys(filesBefore).length, SHORTCUTS.length);

    const { weeks, missed, learned, muted } = await openOverview(t, window, "O5");
    assert.deepEqual(missed, {
      total: 1,
      rows: [
        {
          name: "Missed One",
          keys: [["⇧", "⌘", "O"]],
          count: "1 of 5 in a row",
          clicks: "Clicks: 4",
          button: "Mute",
          ...NOT_REQUESTED,
        },
      ],
    });
    assert.deepEqual(learned, {
      total: 1,
      rows: [{ name: "Learned One", keys: [["⌘", "E"]], count: null, clicks: null, button: null, ...NOT_REQUESTED }],
    });
    assert.deepEqual(muted, {
      total: 1,
      rows: [
        { name: "Muted One", keys: [["⌥", "⌘", "L"]], count: null, clicks: null, button: "Unmute", ...NOT_REQUESTED },
      ],
    });
    assert.deepEqual(
      weeks.map(({ uses }) => uses),
      ["6 of 10", "2 of 5"],
    );
    assert.deepEqual(storedFiles(), filesBefore);
  } finally {
    await host.close();
  }
  assertNothingRuns();
});
