import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertNothingRuns,
  cardFrame,
  changeSettings,
  checksOf,
  createProject,
  openFile,
  SCREEN_LIMIT_MS,
  tipFor,
  useHomeInside,
  visibleCard,
  waitFor,
  waitUntilTipsAreAllowed,
} from "./check.js";
import { openHost } from "./host.js";

const FILE_NAME = "notes.js";
const FILE_TEXT = 'const one = "one";\nconst two = "two";\n';
const TOOL_PROGRAM = "/usr/bin/true";
const MARKUP_TOOL = { name: "<img src=x onerror=alert(1)> {keys}", keys: "Control+Alt+Shift+Digit1" };
const LONG_TOOL = {
  name: "Edit .claude/worktrees/agent-ae25bd8706bde6c50/tests/test_web_x.py",
  keys: "Control+Alt+Shift+Digit2",
};
const LARGE_FONT_PX = 18;
const COLOUR_CHANGE_LIMIT_MS = 1_000;

function readLook() {
  const styleOf = (slot) => getComputedStyle(document.querySelector(`[data-slot="${slot}"]`));
  return {
    colours: [styleOf("card").backgroundColor, styleOf("name").color, styleOf("message").color],
    sizes: ["name", "message", "count", "mute"].map((slot) => Number.parseFloat(styleOf(slot).fontSize)),
  };
}

function readFit() {
  const card = document.querySelector('[data-slot="card"]');
  const name = document.querySelector('[data-slot="name"]');
  const text = document.createRange();
  text.selectNodeContents(name);
  const lines = [...text.getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
  const { left, top, right, bottom } = card.getBoundingClientRect();
  return {
    lines,
    card: { left, top, right, bottom },
    view: { left: 0, top: 0, right: innerWidth, bottom: innerHeight },
    isClipped: [card, name].some(
      (element) => element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
    ),
  };
}

const isWithin = (inner, outer) =>
  inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom;

const cardBody = (window) => cardFrame(window).locator("body");
const lookOf = (window) => cardBody(window).evaluate(readLook);

async function addTools(window, tools) {
  await changeSettings(window, "External Tools", async (dialog) => {
    for (const { name } of tools) {
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      await dialog.getByRole("textbox", { name: /^Name:?$/ }).fill(name);
      await dialog.getByRole("textbox", { name: /^Program:?$/ }).fill(TOOL_PROGRAM);
    }
  });
  await changeSettings(window, "Keymap", async (dialog) => {
    for (const { name, keys } of tools) {
      await dialog.getByRole("textbox", { name: "Search actions" }).fill(name);
      await dialog.getByRole("treeitem", { name }).click({ button: "right" });
      await window.page.getByRole("menuitem", { name: "Add Keyboard Shortcut" }).click();
      const recorder = window.page.getByRole("dialog", { name: "Keyboard Shortcut" });
      await recorder.getByRole("textbox", { name: "First stroke" }).press(keys);
      await recorder.getByRole("button", { name: "OK", exact: true }).click();
      await recorder.waitFor({ state: "hidden" });
    }
  });
}

async function cardForTool(window, { name }) {
  await window.cardLeaves(SCREEN_LIMIT_MS);
  await waitUntilTipsAreAllowed([window]);
  await window.runFromSearch(name);
  return visibleCard(window);
}

test("the look of the card", async (t) => {
  useHomeInside(t, "look");
  const host = await openHost({ projects: [createProject(t, { [FILE_NAME]: FILE_TEXT })] });
  const [window] = host.windows;
  window.page.setDefaultTimeout(SCREEN_LIMIT_MS);
  const openedAlerts = [];
  window.page.on("dialog", (alert) => {
    openedAlerts.push(alert.message());
    return alert.dismiss();
  });
  const check = checksOf(t, [window]);

  try {
    await openFile(window, FILE_NAME);
    let usualSizes = null;

    await check("46: the colours of the card change with the theme", async ({ takePicture, note }) => {
      const tip = await tipFor(window, "navigate.toggleBookmark");
      assert.equal(tip.name, "Toggle Bookmark");
      const before = await lookOf(window);
      usualSizes = before.sizes;
      await takePicture("before");
      const chosenAt = Date.now();
      await window.chooseMenu("view.toggleTheme");
      const isChanged = async () => {
        const { colours } = await lookOf(window);
        return colours.every((colour, index) => colour !== before.colours[index]);
      };
      await waitFor(isChanged, COLOUR_CHANGE_LIMIT_MS, "The colours did not change");
      note(`changed ${Date.now() - chosenAt} ms after the choice`);
      const card = await window.card();
      await takePicture("after");
      assert.equal(card?.name, tip.name);
      note(`${before.colours.join(" · ")} → ${(await lookOf(window)).colours.join(" · ")}`);
    });

    await check("49: the text of the card is larger with a larger interface font", async ({ takePicture, note }) => {
      await window.cardLeaves(SCREEN_LIMIT_MS);
      let usualFont = null;
      const customFont = (dialog) => dialog.getByRole("checkbox", { name: "Use custom font" });
      const fontSize = (dialog) => dialog.getByRole("textbox", { name: "UI font size" });
      await changeSettings(window, "Appearance", async (dialog) => {
        await customFont(dialog).setChecked(true);
        usualFont = await fontSize(dialog).inputValue();
        await fontSize(dialog).fill(String(LARGE_FONT_PX));
      });
      const tip = await tipFor(window, "toolwindow.services");
      const { sizes } = await lookOf(window);
      await takePicture("large");
      note(`name, message, count, button: ${usualSizes.join(", ")} px → ${sizes.join(", ")} px`);
      assert.equal(tip.name, "Services");
      assert.ok(sizes.every((size, index) => size > usualSizes[index]));
      await window.cardLeaves(SCREEN_LIMIT_MS);
      await changeSettings(window, "Appearance", async (dialog) => {
        await fontSize(dialog).fill(usualFont);
        await customFont(dialog).setChecked(false);
      });
    });

    await check("50: a name with markup shows exactly as it was typed", async ({ takePicture }) => {
      await addTools(window, [MARKUP_TOOL, LONG_TOOL]);
      const card = await cardForTool(window, MARKUP_TOOL);
      await takePicture("card");
      assert.equal(card.name, MARKUP_TOOL.name);
      assert.deepEqual(card.keys, [["⌃", "⌥", "⇧", "1"]]);
      assert.equal(await cardFrame(window).locator("img").count(), 0);
      assert.deepEqual(openedAlerts, []);
    });

    await check("51: a long name is whole and stays inside the card", async ({ takePicture, note }) => {
      const card = await cardForTool(window, LONG_TOOL);
      const fit = await cardBody(window).evaluate(readFit);
      await takePicture("card");
      const tops = new Set(fit.lines.map(({ top }) => top));
      note(`${tops.size} lines, card ${fit.card.right - fit.card.left} × ${fit.card.bottom - fit.card.top} px`);
      assert.equal(card.name, LONG_TOOL.name);
      assert.ok(tops.size > 1);
      assert.ok(fit.lines.every((line) => isWithin(line, fit.card)));
      assert.ok(isWithin(fit.card, fit.view));
      assert.equal(fit.isClipped, false);
    });
  } finally {
    await host.close();
  }
  assertNothingRuns();
});
