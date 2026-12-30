import assert from "node:assert/strict";
import { test } from "node:test";

import { CARD_STATES, GOAL } from "./states.js";
import strings from "../locales/en.json" with { type: "json" };
import { readCard } from "../web/view.js";
import { assertContrastInEveryTheme, GRAPHIC_MIN_RATIO, TEXT_MIN_RATIO } from "./contrast.js";

const CARD_TEXT_IDS = [
  "card.title",
  "tip.first",
  "tip.repeat",
  "praise.used",
  "praise.learned",
  "progress.count",
  "intro",
  "mute.action",
  "mute.error",
  "keys.then",
  "keys.plus",
  "a11y.status",
];
const OVERVIEW_TEXT_IDS = [
  "overview.empty.title",
  "overview.empty.note",
  "overview.play",
  "overview.weeks.title",
  "overview.weeks.note",
  "overview.week.current",
  "overview.week.count",
  "overview.week.empty",
  "overview.missed.title",
  "overview.missed.note",
  "overview.missed.none",
  "overview.clicks",
  "overview.learned.title",
  "overview.learned.note",
  "overview.muted.title",
  "overview.muted.note",
  "overview.mute",
  "overview.unmute",
  "overview.all",
  "overview.reset",
  "overview.reset.question",
  "overview.reset.cancel",
  "overview.reset.confirm",
  "a11y.week",
  "a11y.uses",
  "a11y.mute",
  "a11y.unmute",
  "a11y.muted",
  "a11y.unmuted",
  "a11y.reset",
];
const COMMAND_TEXT_IDS = ["mute.none"];
const SPOKEN_KEY_LABELS = ["⌘", "⌃", "⌥", "⇧", "↵", "⎋", "⇥", "⌫", "⌦", "↑", "↓", "←", "→", "⇞", "⇟"];

test("every sample is a card the page accepts", () => {
  assert.equal(new Set(CARD_STATES.map(({ id }) => id)).size, 12);
  for (const { id, mac, windows } of CARD_STATES) {
    for (const [keySet, sample] of Object.entries({ mac, windows })) {
      const card = { ...sample, id: 1767100000000, goal: GOAL, remainingMs: 4000, strings };
      assert.deepEqual(readCard(JSON.stringify({ type: "card", card })), card, `${id}, ${keySet}`);
    }
  }
});

const CONTRAST_PAIRS = [
  { front: "fg-strong", surface: ["bg-elevated"], min: TEXT_MIN_RATIO },
  { front: "fg", surface: ["bg-elevated"], min: TEXT_MIN_RATIO },
  { front: "fg-muted", surface: ["bg-elevated"], min: TEXT_MIN_RATIO },
  { front: "fg-muted", surface: ["bg"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg"], min: TEXT_MIN_RATIO },
  { front: "fg-on-accent", surface: ["accent"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg-elevated", "bg-toolbar-hover"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg-elevated", "bg-toolbar-hover", "bg-toolbar-hover"], min: TEXT_MIN_RATIO },
  { front: "accent", surface: ["bg-elevated"], min: GRAPHIC_MIN_RATIO },
  { front: "accent", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
  { front: "success", surface: ["bg-elevated"], min: GRAPHIC_MIN_RATIO },
  { front: "success", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
  { front: "danger", surface: ["bg-elevated"], min: GRAPHIC_MIN_RATIO },
];

test("every text meets its contrast in every theme", (t) => assertContrastInEveryTheme(t, CONTRAST_PAIRS));

test("the language file is flat text", () => {
  const spokenKeyIds = SPOKEN_KEY_LABELS.map((label) => `a11y.key.${label}`);
  const expectedIds = [...CARD_TEXT_IDS, ...OVERVIEW_TEXT_IDS, ...COMMAND_TEXT_IDS, ...spokenKeyIds];
  assert.deepEqual(Object.keys(strings).sort(), expectedIds.sort());
  for (const [id, text] of Object.entries(strings)) {
    assert.equal(typeof text, "string", id);
    assert.notEqual(text.trim(), "", id);
  }
});
