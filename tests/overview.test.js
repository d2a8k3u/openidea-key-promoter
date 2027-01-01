import assert from "node:assert/strict";
import { test } from "node:test";

import { OVERVIEW_STATES, overviewMessage } from "./states.js";
import strings from "../locales/en.json" with { type: "json" };
import {
  neighboursOf,
  orderRows,
  readOverview,
  requestOutcome,
  sampleCard,
  usesText,
  visibleWeeks,
  weekLabel,
} from "../web/view.js";
import { assertContrastInEveryTheme, GRAPHIC_MIN_RATIO, TEXT_MIN_RATIO } from "./contrast.js";

const WEEK_STARTS = [
  "2026-11-09",
  "2026-11-16",
  "2026-11-23",
  "2026-11-30",
  "2026-12-07",
  "2026-12-14",
  "2026-12-21",
  "2026-12-28",
];

const OVERVIEW_TEXT_ID = /^overview\.|^a11y\.(?!key\.|status$)/;

const rowWith = (changes) => ({
  action: "GotoFile",
  title: "Go to File",
  strokes: [["⇧", "⌘", "O"]],
  joiner: false,
  misses: 3,
  streak: 2,
  ...changes,
});

const overviewWith = (changes) => ({
  type: "overview",
  strings,
  goal: 5,
  motion: true,
  weeks: WEEK_STARTS.map((start) => ({ startMs: Date.parse(start), keys: 14, total: 20 })),
  missed: [rowWith({})],
  learned: [rowWith({ action: "SearchEverywhere", title: "Search Everywhere", strokes: [["⇧"], ["⇧"]], streak: 5 })],
  muted: [],
  ...changes,
});

const lastWeekWith = (changes) =>
  overviewWith({}).weeks.map((week, index, weeks) => (index === weeks.length - 1 ? { ...week, ...changes } : week));

test("accepts a full overview", () => {
  const overview = overviewWith({});
  assert.deepEqual(readOverview(JSON.stringify(overview)), overview);
});

test("refuses a broken overview", async (t) => {
  const message = (changes) => JSON.stringify(overviewWith(changes));
  const brokenMessages = {
    "not JSON": "{",
    "another message type": message({ type: "card" }),
    "7 weeks": message({ weeks: overviewWith({}).weeks.slice(1) }),
    "9 weeks": message({ weeks: [...overviewWith({}).weeks, { startMs: Date.parse("2027-01-04"), keys: 0, total: 0 }] }),
    "more keys than uses": message({ weeks: lastWeekWith({ keys: 21 }) }),
    "negative keys": message({ weeks: lastWeekWith({ keys: -1 }) }),
    "week that starts at a fraction": message({ weeks: lastWeekWith({ startMs: 1798416000000.5 }) }),
    "week that starts at a negative time": message({ weeks: lastWeekWith({ startMs: -1 }) }),
    "week that starts at a string": message({ weeks: lastWeekWith({ startMs: "2026-12-28" }) }),
    "empty title": message({ missed: [rowWith({ title: "" })] }),
    "empty action": message({ muted: [rowWith({ action: "" })] }),
    "empty key label": message({ learned: [rowWith({ strokes: [["⌘", ""]] })] }),
    "fraction of a miss": message({ missed: [rowWith({ misses: 1.5 })] }),
    "streak over the goal": message({ missed: [rowWith({ streak: 6 })] }),
    "list that is not an array": message({ missed: { 0: rowWith({}) } }),
    "goal that is a string": message({ goal: "5" }),
    "row without a joiner": message({ missed: [rowWith({ joiner: undefined })] }),
    "no motion": message({ motion: undefined }),
    "no texts": message({ strings: null }),
  };
  for (const [name, text] of Object.entries(brokenMessages)) {
    await t.test(name, () => assert.equal(readOverview(text), null));
  }
});

test("refuses an overview that lacks one of its texts", () => {
  const overviewTextIds = Object.keys(strings).filter((id) => OVERVIEW_TEXT_ID.test(id));
  assert.ok(overviewTextIds.length > 0);
  const sampleTextIds = ["tip.first", "intro", "overview.sample.title"];
  const sharedTextIds = ["card.title", "progress.count", "mute.error", "keys.then", "keys.plus"];
  for (const id of new Set([...sampleTextIds, ...sharedTextIds, ...overviewTextIds])) {
    const { [id]: _, ...stringsWithoutOne } = strings;
    assert.equal(readOverview(JSON.stringify(overviewWith({ strings: stringsWithoutOne }))), null, id);
  }
});

test("says each week as keys of total", () => {
  assert.equal(usesText({ keys: 14, total: 20 }, strings), "14 of 20");
  assert.equal(usesText({ keys: 0, total: 21 }, strings), "0 of 21");
  assert.equal(usesText({ keys: 0, total: 0 }, strings), "Nothing counted");
});

test("lists the weeks from this one back to the first with a use", () => {
  const weeksWithTotals = (totals) => totals.map((total, index) => ({ start: WEEK_STARTS[index], keys: 0, total }));
  const shown = (totals) =>
    visibleWeeks(weeksWithTotals(totals)).map(({ start, isCurrent }) => (isCurrent ? `this ${start}` : start));
  assert.deepEqual(shown([0, 0, 0, 0, 3, 0, 5, 0]), ["this 2026-12-28", "2026-12-21", "2026-12-14", "2026-12-07"]);
  assert.deepEqual(shown([0, 0, 0, 0, 0, 0, 0, 0]), ["this 2026-12-28"]);
});

test("names a week by its Monday in every time zone", (t) => {
  const { TZ } = process.env;
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
  process.env.TZ = "America/New_York";
  assert.equal(weekLabel({ startMs: Date.UTC(2026, 11, 21), isCurrent: false }, strings, "en"), "Dec 21");
  assert.equal(weekLabel({ startMs: Date.UTC(2026, 11, 28), isCurrent: true }, strings, "en"), "This week");
});

test("makes the sample card for both platforms", () => {
  const overview = overviewWith({ motion: false });
  const card = {
    kind: "tip",
    title: "Go to File",
    misses: 1,
    streak: 0,
    goal: 5,
    intro: true,
    motion: false,
    strings,
  };
  assert.deepEqual(sampleCard(overview, true), { ...card, strokes: [["⇧", "⌘", "O"]], joiner: false });
  assert.deepEqual(sampleCard(overview, false), { ...card, strokes: [["Ctrl", "Shift", "N"]], joiner: true });
});

test("orders missed shortcuts by clicks and the other lists by title", () => {
  const rows = [
    rowWith({ action: "b", title: "Rename", misses: 2 }),
    rowWith({ action: "a", title: "Rename", misses: 2 }),
    rowWith({ action: "c", title: "Find Action", misses: 2 }),
    rowWith({ action: "d", title: "Run", misses: 10 }),
  ];
  const ordered = (list) => orderRows(list, rows, "en").map(({ action }) => action);
  assert.deepEqual(ordered("missed"), ["d", "c", "a", "b"]);
  assert.deepEqual(ordered("learned"), ["c", "a", "b", "d"]);
  assert.deepEqual(ordered("muted"), ["c", "a", "b", "d"]);
});

test("every overview sample is accepted", () => {
  assert.deepEqual(
    OVERVIEW_STATES.map(({ id }) => id),
    ["empty", "first-week", "full", "all-learned", "muted"],
  );
  for (const { id, mac, windows } of OVERVIEW_STATES) {
    for (const [keySet, sample] of Object.entries({ mac, windows })) {
      const message = overviewMessage(sample, strings);
      assert.deepEqual(readOverview(JSON.stringify(message)), message, `${id}, ${keySet}`);
    }
  }
});

test("every overview text meets its contrast", (t) =>
  assertContrastInEveryTheme(t, [
    { front: "fg-strong", surface: ["bg"], min: TEXT_MIN_RATIO },
    { front: "fg", surface: ["bg"], min: TEXT_MIN_RATIO },
    { front: "fg-muted", surface: ["bg"], min: TEXT_MIN_RATIO },
    { front: "fg-strong", surface: ["bg", "bg-toolbar-hover"], min: TEXT_MIN_RATIO },
    { front: "fg-strong", surface: ["bg", "bg-toolbar-hover", "bg-toolbar-hover"], min: TEXT_MIN_RATIO },
    { front: "accent", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
    { front: "focus-ring", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
    { front: "success", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
    { front: "danger", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
  ]));

test("looks for the next row first, then for the closest one before", () => {
  assert.deepEqual(neighboursOf(["a", "b", "c", "d"], "b"), ["c", "d", "a"]);
  assert.deepEqual(neighboursOf(["a", "b", "c"], "c"), ["b", "a"]);
  assert.deepEqual(neighboursOf(["a", "b"], "gone"), []);
});

test("tells from a new overview whether a change was saved", () => {
  const missed = overviewWith({ missed: [rowWith({})], learned: [], muted: [] });
  const learned = overviewWith({ missed: [], learned: [rowWith({})], muted: [] });
  const muted = overviewWith({ missed: [], learned: [], muted: [rowWith({})] });
  const empty = overviewWith({ missed: [], learned: [], muted: [] });
  const outcomes = (request) => [missed, learned, muted, empty].map((overview) => requestOutcome(request, overview));
  assert.deepEqual(outcomes({ type: "mute", action: "GotoFile" }), ["waiting", "obsolete", "saved", "obsolete"]);
  assert.deepEqual(outcomes({ type: "unmute", action: "GotoFile" }), ["saved", "saved", "waiting", "obsolete"]);
  assert.deepEqual(outcomes({ type: "reset" }), ["waiting", "waiting", "waiting", "saved"]);
});
