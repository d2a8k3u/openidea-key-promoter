import assert from "node:assert/strict";
import { test } from "node:test";

import { CARD_STATES, GOAL } from "./states.js";
import { THEMES } from "./themes.js";
import strings from "../locales/en.json" with { type: "json" };
import { readCard } from "../web/view.js";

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

const TEXT_MIN_RATIO = 4.5;
const GRAPHIC_MIN_RATIO = 3;
const CONTRAST_PAIRS = [
  { front: "fg-strong", surface: ["bg-elevated"], min: TEXT_MIN_RATIO },
  { front: "fg", surface: ["bg-elevated"], min: TEXT_MIN_RATIO },
  { front: "fg-muted", surface: ["bg-elevated"], min: TEXT_MIN_RATIO },
  { front: "fg-muted", surface: ["bg"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg"], min: TEXT_MIN_RATIO },
  { front: "fg-on-accent", surface: ["accent"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg-selected"], min: TEXT_MIN_RATIO },
  { front: "fg", surface: ["bg-selected"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg-elevated", "bg-toolbar-hover"], min: TEXT_MIN_RATIO },
  { front: "fg-strong", surface: ["bg-elevated", "bg-toolbar-hover", "bg-toolbar-hover"], min: TEXT_MIN_RATIO },
  { front: "accent", surface: ["bg-elevated"], min: GRAPHIC_MIN_RATIO },
  { front: "accent", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
  { front: "success", surface: ["bg-elevated"], min: GRAPHIC_MIN_RATIO },
  { front: "success", surface: ["bg"], min: GRAPHIC_MIN_RATIO },
  { front: "danger", surface: ["bg-elevated"], min: GRAPHIC_MIN_RATIO },
];

function parseColor(hex) {
  assert.match(hex, /^#(?:[0-9a-f]{2}){3,4}$/);
  const [red, green, blue, alpha = 255] = hex
    .slice(1)
    .match(/../g)
    .map((pair) => Number.parseInt(pair, 16));
  return { rgb: [red, green, blue], alpha: alpha / 255 };
}

function layOver(below, { rgb, alpha }) {
  return rgb.map((channel, index) => channel * alpha + below[index] * (1 - alpha));
}

function luminance(rgb) {
  const [red, green, blue] = rgb.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(front, back) {
  const [darker, lighter] = [luminance(front), luminance(back)].sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

test("every text meets its contrast in every theme", (t) => {
  assert.deepEqual(
    THEMES.map(({ id }) => id),
    ["light", "dark", "contrast"],
  );
  for (const { id, vars } of THEMES) {
    const colorOf = (name) => parseColor(vars[`--openidea-${name}`]);
    const measured = CONTRAST_PAIRS.map(({ front, surface, min }) => {
      const [base, ...layers] = surface.map(colorOf);
      const ratio = contrastRatio(colorOf(front).rgb, layers.reduce(layOver, base.rgb));
      assert.ok(ratio >= min, `${id}: ${front} on ${surface.join(" + ")} is ${ratio.toFixed(2)}, needs ${min}`);
      return { min, ratio };
    });
    const textRatios = measured.filter(({ min }) => min === TEXT_MIN_RATIO).map(({ ratio }) => ratio);
    t.diagnostic(`${id}: lowest text contrast ${Math.min(...textRatios).toFixed(2)}`);
  }
});

test("the language file is flat text", () => {
  const expectedIds = [...CARD_TEXT_IDS, ...SPOKEN_KEY_LABELS.map((label) => `a11y.key.${label}`)];
  assert.deepEqual(Object.keys(strings).sort(), expectedIds.sort());
  for (const [id, text] of Object.entries(strings)) {
    assert.equal(typeof text, "string", id);
    assert.notEqual(text.trim(), "", id);
  }
});
