import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertNoCardFor,
  CONFIRM_RESET,
  COUNT_LIMIT_MS,
  countsSaveAll,
  openOverview,
  overviewButton,
  overviewFrame,
  overviewMessages,
  RESET,
  runOnOwnHost,
  SAVE_ALL,
  SCREEN_LIMIT_MS,
  showsClicks,
  showsEmpty,
  showsMuted,
  storedFiles,
  storedShortcut,
  visibleCard,
  waitFor,
} from "./check.js";

const PACKAGE = fileURLToPath(new URL("../../dist/key-promoter.oiplugin", import.meta.url));
const PACKAGED_FILES = [
  "CHANGELOG.md",
  "LICENSE",
  "NOTICE",
  "README.md",
  "dist/plugin.wasm",
  "docs/listing.md",
  "icons/key-promoter-dark.svg",
  "icons/key-promoter.svg",
  "locales/en.json",
  "plugin.toml",
  "screenshots/card.png",
  "screenshots/overview.png",
  "settings.schema.json",
  "web/card.css",
  "web/card.html",
  "web/card.js",
  "web/overview.css",
  "web/overview.html",
  "web/overview.js",
  "web/parts.css",
  "web/view.js",
];
const NO_CARD_MS = 5_000;
const THE_STORY = "P2: from the first click to an empty overview";

function unpack(t) {
  const folder = mkdtempSync(join(tmpdir(), "key-promoter-package-"));
  t.after(() => rmSync(folder, { recursive: true }));
  execFileSync("unzip", ["-q", PACKAGE, "-d", folder]);
  return folder;
}

const filesIn = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map(({ parentPath, name }) => relative(folder, join(parentPath, name)))
    .sort();

const showsThisWeek = (window, uses) =>
  window.overviewShows(
    ({ weeks }) => weeks?.length === 1 && weeks[0].uses === uses,
    COUNT_LIMIT_MS,
    `This week did not show "${uses}"`,
  );

const isAKeyDown = (window) =>
  overviewFrame(window)
    .locator(".card .face")
    .evaluateAll((faces) => faces.some((face) => new DOMMatrix(getComputedStyle(face).transform).f > 0));

test("P1: the package holds what it should", (t) => {
  assert.deepEqual(filesIn(unpack(t)), PACKAGED_FILES);
});

test(THE_STORY, (t) =>
  runOnOwnHost(t, THE_STORY, { packageRoot: unpack(t) }, async ({ window, takePicture }) => {
    await window.chooseMenu(SAVE_ALL.action);
    const card = await visibleCard(window);
    assert.deepEqual([card.kind, card.name], ["tip", SAVE_ALL.title]);
    await takePicture("card");
    await openOverview(window);
    await showsThisWeek(window, "0 of 1");
    assert.equal((await showsClicks(window, SAVE_ALL, 1)).missed.total, 1);

    await overviewButton(window, "Mute Save All").click();
    await showsMuted(window, SAVE_ALL);
    await window.cardLeaves(SCREEN_LIMIT_MS);
    await window.chooseMenu(SAVE_ALL.action);
    await assertNoCardFor(window, NO_CARD_MS);
    await countsSaveAll(2);
    await showsThisWeek(window, "Nothing counted");
    await takePicture("muted");

    await overviewButton(window, "Unmute Save All").click();
    await showsClicks(window, SAVE_ALL, 2);
    await showsThisWeek(window, "0 of 2");

    await window.press("Meta+S");
    const counted = await showsThisWeek(window, "1 of 3");
    assert.equal(counted.missed.rows[0].count, "1 of 5 in a row");
    const storedBefore = storedShortcut(SAVE_ALL.action);
    assert.equal(storedBefore.streak, 1);
    await takePicture("counted");

    await overviewButton(window, RESET).click();
    await overviewButton(window, "Cancel").click();
    assert.deepEqual(await window.overview(), { ...counted, status: "" });
    assert.deepEqual(storedShortcut(SAVE_ALL.action), storedBefore);

    await overviewButton(window, RESET).click();
    await overviewButton(window, CONFIRM_RESET).click();
    await showsEmpty(window);
    assert.deepEqual(storedFiles(), {});

    const messagesBefore = overviewMessages(window).length;
    assert.equal(await isAKeyDown(window), false);
    await overviewButton(window, "Play").click();
    await waitFor(() => isAKeyDown(window), SCREEN_LIMIT_MS, "No key of the sample card went down");
    await takePicture("played");
    await waitFor(async () => !(await isAKeyDown(window)), SCREEN_LIMIT_MS, "The keys did not come up");
    assert.equal(overviewMessages(window).length, messagesBefore);
    assert.deepEqual(storedFiles(), {});
  }),
);
