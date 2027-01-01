import assert from "node:assert/strict";
import { test } from "node:test";

import strings from "../locales/en.json" with { type: "json" };
import {
  KEY_PRESS_MS,
  countdownStep,
  countText,
  layoutFor,
  leftAfterHover,
  messageText,
  pressedTimeline,
  pressTimeline,
  readCard,
  spokenKeys,
  statusText,
} from "../web/view.js";

const cardWith = (changes) => ({
  id: 1767100000000,
  kind: "tip",
  title: "Go to File",
  strokes: [["⇧", "⌘", "O"]],
  joiner: false,
  misses: 1,
  streak: 0,
  goal: 5,
  intro: false,
  motion: true,
  remainingMs: 4000,
  strings,
  ...changes,
});

test("picks the message by kind and misses", () => {
  const messages = [
    { kind: "tip", misses: 1 },
    { kind: "tip", misses: 2 },
    { kind: "tip", misses: 10 },
    { kind: "praise", misses: 1 },
    { kind: "learned", misses: 1 },
  ].map((changes) => messageText(cardWith(changes)));
  assert.deepEqual(messages, [
    "Next time, try the keys",
    "Clicked 2 times so far",
    "Clicked 10 times so far",
    "Well done, you used the keys",
    "Learned. Tips for this one are off.",
  ]);
});

test("says the progress and the goal from the numbers", () => {
  assert.equal(countText(cardWith({ streak: 0 })), "0 of 5 in a row");
  assert.equal(countText(cardWith({ streak: 5 })), "5 of 5 in a row");
});

test("fills every placeholder once", () => {
  assert.equal(
    statusText(cardWith({ title: "Run {keys} $& now" })),
    "Run {keys} $& now, Shift Command O. 0 of 5 in a row. Next time, try the keys",
  );
});

test("reads keys as words", () => {
  assert.equal(
    spokenKeys(
      [
        ["⌘", "K"],
        ["⌘", "I"],
      ],
      strings,
    ),
    "Command K then Command I",
  );
  assert.equal(spokenKeys([["Ctrl", "NumPad +"]], strings), "Ctrl NumPad +");
});

test("presses the keys of one stroke in order", () => {
  const timeline = pressTimeline([["⇧", "⌘", "O"]], true);
  assert.deepEqual(timeline, [
    { stroke: 0, key: 0, downMs: 200, upMs: 1000 },
    { stroke: 0, key: 1, downMs: 400, upMs: 1000 },
    { stroke: 0, key: 2, downMs: 600, upMs: 1000 },
  ]);
  assert.equal(timeline.at(-1).upMs + KEY_PRESS_MS, 1140);
});

test("starts the second stroke after the first is up", () => {
  const stroke = ["Ctrl", "Alt", "Shift", "K"];
  const timeline = pressTimeline([stroke, stroke], true);
  assert.deepEqual(timeline[4], { stroke: 1, key: 0, downMs: 1400, upMs: 2400 });
  assert.equal(timeline.at(-1).upMs + KEY_PRESS_MS, 2540);
});

test("leaves the keys down for praise", () => {
  assert.deepEqual(pressTimeline([["⇧", "⌘", "O"]], false), [
    { stroke: 0, key: 0, downMs: 200, upMs: null },
    { stroke: 0, key: 1, downMs: 400, upMs: null },
    { stroke: 0, key: 2, downMs: 600, upMs: null },
  ]);
});

test("a press puts the keys of a stroke down together", () => {
  const timeline = pressedTimeline([
    ["⌘", "K"],
    ["⌘", "I"],
  ]);
  assert.deepEqual(timeline, [
    { stroke: 0, key: 0, downMs: 80, upMs: null },
    { stroke: 0, key: 1, downMs: 80, upMs: null },
    { stroke: 1, key: 0, downMs: 280, upMs: null },
    { stroke: 1, key: 1, downMs: 280, upMs: null },
  ]);
  assert.equal(timeline[1].downMs + KEY_PRESS_MS, 220);
  assert.equal(timeline[3].downMs + KEY_PRESS_MS, 420);
});

test("accepts a full card", () => {
  const card = cardWith({});
  assert.deepEqual(readCard(JSON.stringify({ type: "card", card })), card);
});

test("accepts a press like a card", () => {
  const card = cardWith({ kind: "praise", streak: 1 });
  assert.deepEqual(readCard(JSON.stringify({ type: "pressed", card })), card);
  assert.equal(readCard(JSON.stringify({ type: "pressed", card: { ...card, title: "" } })), null);
  assert.equal(readCard(JSON.stringify({ type: "released", card })), null);
});

test("refuses a broken card", async (t) => {
  const { intro: _, ...stringsWithoutIntro } = strings;
  const message = (changes) => JSON.stringify({ type: "card", card: cardWith(changes) });
  const brokenMessages = {
    "not JSON": "{",
    "JSON null": "null",
    "another message type": JSON.stringify({ type: "none", card: cardWith({}) }),
    "no card": JSON.stringify({ type: "card" }),
    "unknown kind": message({ kind: "party" }),
    "empty title": message({ title: "" }),
    "no strokes": message({ strokes: [] }),
    "stroke that is not a list": message({ strokes: ["⌘K"] }),
    "empty stroke": message({ strokes: [[]] }),
    "empty label": message({ strokes: [["⌘", ""]] }),
    "negative number": message({ misses: -1 }),
    fraction: message({ remainingMs: 1.5 }),
    "streak over the goal": message({ streak: 6 }),
    "missing text": message({ strings: stringsWithoutIntro }),
    "no texts": message({ strings: null }),
    "joiner that is a string": message({ joiner: "true" }),
  };
  for (const [name, text] of Object.entries(brokenMessages)) {
    await t.test(name, () => assert.equal(readCard(text), null));
  }
});

test("keeps at least one second after hover", () => {
  assert.equal(leftAfterHover(3000), 3000);
  assert.equal(leftAfterHover(500), 1000);
});

test("splits the time left into steps", () => {
  assert.deepEqual([4000, 1250.4, 500, 120, 0].map(countdownStep), [
    { stepMs: 500, reportedMs: 3500 },
    { stepMs: 500, reportedMs: 751 },
    { stepMs: 500, reportedMs: 0 },
    { stepMs: 120, reportedMs: 0 },
    { stepMs: 0, reportedMs: 0 },
  ]);
});

test("switches the layout at 640", () => {
  assert.equal(layoutFor(639), "narrow");
  assert.equal(layoutFor(640), "wide");
});
