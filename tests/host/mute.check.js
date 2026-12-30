import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertNoCardFor,
  assertNothingRuns,
  cardFrame,
  cardsSentTo,
  checksOf,
  clickDoNotShowAgain,
  createProject,
  openFile,
  SCREEN_LIMIT_MS,
  storedShortcut,
  tipFor,
  useHomeInside,
  visibleCard,
  waitFor,
  waitUntilTipsAreAllowed,
} from "./check.js";
import { openHost } from "./host.js";

const FILE_NAME = "notes.js";
const FILE_TEXT = "function outer() {\n  function inner() {\n    return 1;\n  }\n  return inner();\n}\n";
const MUTE_COMMAND = "Don't Show the Last Shortcut Again";
const NOTIFICATION = '[aria-live="polite"] > *';
const NO_CARD_MS = 5_000;
const THIRD_CHOICE = 3;

const notificationOf = ({ page }, text) => page.locator(NOTIFICATION, { hasText: text });

const doOverlap = (one, other) =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

async function assertStaysMuted(windows, window, action) {
  await waitUntilTipsAreAllowed(windows);
  const sentBefore = windows.flatMap(cardsSentTo).length;
  for (const misses of [THIRD_CHOICE - 1, THIRD_CHOICE]) {
    await window.chooseMenu(action);
    await assertNoCardFor(window, NO_CARD_MS);
    await waitFor(() => storedShortcut(action).misses === misses, SCREEN_LIMIT_MS, `${action} was not counted`);
  }
  assert.equal(storedShortcut(action).muted, true);
  assert.equal(windows.flatMap(cardsSentTo).length, sentBefore);
}

test("a muted shortcut stays muted", async (t) => {
  useHomeInside(t, "mute");
  const projects = [createProject(t, { [FILE_NAME]: FILE_TEXT }), createProject(t, { [FILE_NAME]: FILE_TEXT })];
  const host = await openHost({ projects });
  const [first, second] = host.windows;
  const check = checksOf(t, host.windows);
  const openFiles = async () => {
    for (const window of host.windows) {
      window.page.setDefaultTimeout(SCREEN_LIMIT_MS);
      await openFile(window, FILE_NAME);
    }
  };

  try {
    await openFiles();

    await check("25: Don't show again on the card closes it", async ({ takePicture, note }) => {
      const tip = await tipFor(first, "code.shrinkSelection");
      assert.equal(tip.name, "Shrink Selection");
      await takePicture("card");
      note(`closed ${await clickDoNotShowAgain(first, tip)} ms after the click`);
      assert.equal(storedShortcut("code.shrinkSelection").muted, true);
    });

    await check("27: the command mutes the last shortcut, says so and the card does not come back", async (k) => {
      const tip = await tipFor(first, "code.foldAll");
      assert.equal(tip.name, "Collapse All");
      const sentBefore = cardsSentTo(first).length;
      await first.runFromSearch(MUTE_COMMAND);
      await notificationOf(first, "Collapse All muted").waitFor();
      await k.takePicture("notification");
      await assertNoCardFor(first, NO_CARD_MS);
      assert.equal(cardsSentTo(first).length, sentBefore);
      assert.equal(storedShortcut("code.foldAll").muted, true);
    });

    await check("28: the card covers no part of the notification", async ({ takePicture, note }) => {
      await waitUntilTipsAreAllowed(host.windows);
      const notification = notificationOf(first, "Collapse All muted");
      await notification.waitFor({ state: "hidden" });
      await first.runFromSearch(MUTE_COMMAND);
      await first.chooseMenu("code.unfoldAll");
      assert.equal((await visibleCard(first)).name, "Expand All");
      const cardBox = await cardFrame(first).locator('[data-slot="card"]').boundingBox();
      const notificationBox = await notification.boundingBox();
      await takePicture("both");
      note(`card ${JSON.stringify(cardBox)}, notification ${JSON.stringify(notificationBox)}`);
      assert.ok(cardBox && notificationBox);
      assert.ok(!doOverlap(cardBox, notificationBox));
    });

    await check("44: the second project shows no card for the muted shortcut", () =>
      assertStaysMuted(host.windows, second, "code.shrinkSelection"),
    );

    await check("58: after a restart there is no card for the muted shortcut", async () => {
      await host.restart();
      await openFiles();
      await assertStaysMuted(host.windows, first, "code.foldAll");
    });
  } finally {
    await host.close();
  }
  assertNothingRuns();
});
