import assert from "node:assert/strict";

import { THEMES } from "./themes.js";

export const TEXT_MIN_RATIO = 4.5;
export const GRAPHIC_MIN_RATIO = 3;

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

export function assertContrastInEveryTheme(t, pairs) {
  assert.deepEqual(
    THEMES.map(({ id }) => id),
    ["light", "dark", "contrast"],
  );
  for (const { id, vars } of THEMES) {
    const colorOf = (name) => parseColor(vars[`--openidea-${name}`]);
    const measured = pairs.map(({ front, surface, min }) => {
      const [base, ...layers] = surface.map(colorOf);
      const ratio = contrastRatio(colorOf(front).rgb, layers.reduce(layOver, base.rgb));
      assert.ok(ratio >= min, `${id}: ${front} on ${surface.join(" + ")} is ${ratio.toFixed(2)}, needs ${min}`);
      return { min, ratio };
    });
    const textRatios = measured.filter(({ min }) => min === TEXT_MIN_RATIO).map(({ ratio }) => ratio);
    t.diagnostic(`${id}: lowest text contrast ${Math.min(...textRatios).toFixed(2)}`);
  }
}
