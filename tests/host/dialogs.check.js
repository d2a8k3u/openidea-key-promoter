import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  assertNoCardFor,
  assertNothingRuns,
  cardsSentTo,
  checksOf,
  clickDoNotShowAgain,
  closedAfter,
  createProject,
  EDITOR,
  openFile,
  SCREEN_LIMIT_MS,
  storedShortcut,
  tipFor,
  useHomeInside,
  visibleCard,
  waitUntilTipsAreAllowed,
} from "./check.js";
import { openHost } from "./host.js";

const FILE_NAME = "notes.js";
const FILE_TEXT = 'const one = "one";\nconst two = "two";\n';
const CHANGED_TEXT = `${FILE_TEXT}const three = "three";\n`;
const GIT_IDENTITY = ["-c", "user.name=Example", "-c", "user.email=example@example.invalid"];
const GIT_WITHOUT_USER_SETTINGS = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
const NO_CARD_MS = 5_000;
const LONG_NO_CARD_MS = 10_000;
const AT_ONCE_MS = 2_000;
const SETTINGS_REQUEST = "window_open_settings";
const REQUEST_BY_ACTION = {
  "file.newProject": "window_open_new_project",
  "vcs.cloneProject": "window_open_clone",
  "remote.connect": "window_open_connect",
};

function git(folder, args) {
  const env = { ...process.env, ...GIT_WITHOUT_USER_SETTINGS };
  const { status, stderr } = spawnSync("git", [...GIT_IDENTITY, ...args], { cwd: folder, env, encoding: "utf8" });
  assert.equal(status, 0, stderr);
}

function createGitProject(t) {
  const folder = createProject(t, { [FILE_NAME]: FILE_TEXT });
  git(folder, ["init", "--quiet"]);
  git(folder, ["add", FILE_NAME]);
  git(folder, ["commit", "--quiet", "--message", "Add notes"]);
  writeFileSync(join(folder, FILE_NAME), CHANGED_TEXT);
  return folder;
}

const dialogOf = ({ page }, name) => page.getByRole("dialog", name && { name });

const recordWindowRequests = ({ page }) =>
  page.evaluate(
    (recorded) => {
      const askHost = window.__openideaHost;
      window.windowRequests = [];
      window.__openideaHost = (command, args) => {
        if (recorded.includes(command)) window.windowRequests.push(command);
        return askHost(command, args);
      };
    },
    [SETTINGS_REQUEST, ...Object.values(REQUEST_BY_ACTION)],
  );

const windowRequestsOf = ({ page }) => page.evaluate(() => window.windowRequests);

test("a card and the dialog that its click opened", async (t) => {
  useHomeInside(t, "dialogs");
  const host = await openHost({ projects: [createGitProject(t)] });
  const [window] = host.windows;
  window.page.setDefaultTimeout(SCREEN_LIMIT_MS);
  const check = checksOf(t, [window]);

  async function openDialog(action, dialog) {
    await window.cardLeaves(SCREEN_LIMIT_MS);
    await waitUntilTipsAreAllowed([window]);
    await window.chooseMenu(action);
    await dialog.waitFor();
  }

  async function assertCardAtOnce(action, name, note) {
    const tip = await tipFor(window, action);
    note(`card ${tip.afterMs} ms after the choice`);
    assert.equal(tip.name, name);
    assert.ok(tip.afterMs <= AT_ONCE_MS, `the card came after ${tip.afterMs} ms`);
    return tip;
  }

  try {
    await openFile(window, FILE_NAME);
    await recordWindowRequests(window);
    let lineTip = null;

    await check("29: no card while Line/Column is open", async ({ takePicture }) => {
      await openDialog("navigate.gotoLine", dialogOf(window));
      await assertNoCardFor(window, LONG_NO_CARD_MS);
      await takePicture("open");
      assert.ok(await dialogOf(window).isVisible());
    });

    await check("30: the card appears after Escape", async ({ takePicture, note }) => {
      const pressedAt = Date.now();
      await window.press("Escape");
      lineTip = await visibleCard(window);
      note(`card ${lineTip.atMs - pressedAt} ms after Escape`);
      await takePicture("card");
      assert.equal(lineTip.name, "Go to Line:Column");
      assert.equal(await dialogOf(window).count(), 0);
    });

    await check("31: Don't show again closes that card", async ({ note }) => {
      note(`closed ${await clickDoNotShowAgain(window, lineTip)} ms after the click`);
      assert.equal(storedShortcut("navigate.gotoLine").muted, true);
    });

    await check("32: the card for Recent Files waits until the list closes", async ({ note }) => {
      await openDialog("navigate.recentFiles", dialogOf(window));
      await assertNoCardFor(window, LONG_NO_CARD_MS);
      const pressedAt = Date.now();
      await window.press("Escape");
      const tip = await visibleCard(window);
      note(`card ${tip.atMs - pressedAt} ms after Escape`);
      assert.equal(tip.name, "Recent Files");
      assert.equal(await dialogOf(window).count(), 0);
    });

    await check("33: no card while Find in Files is open and not pinned", async () => {
      await openDialog("find.inPath", dialogOf(window, "Find in Files"));
      await assertNoCardFor(window, NO_CARD_MS);
    });

    await check("34: the card appears once Find in Files is pinned", async ({ takePicture, note }) => {
      const dialog = dialogOf(window, "Find in Files");
      const pinnedAt = Date.now();
      await dialog.getByRole("button", { name: "Pin Window" }).click();
      const tip = await visibleCard(window);
      note(`card ${tip.atMs - pinnedAt} ms after the click on Pin Window`);
      await takePicture("pinned");
      assert.equal(tip.name, "Find in Files");
      assert.ok(await dialog.isVisible());
      await dialog.getByRole("textbox", { name: "Text to find" }).press("Escape");
      await dialog.waitFor({ state: "hidden" });
    });

    await check("35: the Commit tool window opens and the card appears at once", async ({ takePicture, note }) => {
      await assertCardAtOnce("vcs.commit", "Commit", note);
      await takePicture("commit");
      await window.page.getByRole("textbox", { name: /commit message/i }).waitFor();
      assert.equal(await dialogOf(window).count(), 0);
    });

    await check("36: the card for Settings appears in the main window at once", async ({ takePicture, note }) => {
      host.settingsWindow = "separate";
      const tip = await assertCardAtOnce("file.settings", "Settings", note);
      await takePicture("card");
      assert.equal(await dialogOf(window).count(), 0);
      assert.deepEqual(await windowRequestsOf(window), [SETTINGS_REQUEST]);
      note(`closed ${await clickDoNotShowAgain(window, tip)} ms after the click`);
      assert.equal(storedShortcut("file.settings").muted, true);
    });

    await check("37: with three other windows open the main window shows its card at once", async (k) => {
      const requestsBefore = (await windowRequestsOf(window)).length;
      for (const action of Object.keys(REQUEST_BY_ACTION)) await window.chooseMenu(action);
      await window.page.locator(EDITOR).click();
      await assertCardAtOnce("toolwindow.project", "Project", k.note);
      await k.takePicture("card");
      assert.equal(await dialogOf(window).count(), 0);
      const requests = (await windowRequestsOf(window)).slice(requestsBefore);
      assert.deepEqual(requests.toSorted(), Object.values(REQUEST_BY_ACTION).toSorted());
    });

    await check("38: the card comes while the file dialog is open and not again after Cancel", async ({ note }) => {
      const tip = await assertCardAtOnce("file.openProject", "Open", note);
      await closedAfter(window, tip.id, tip.atMs);
      await assertNoCardFor(window, tip.atMs + LONG_NO_CARD_MS - Date.now());
      const sentBefore = cardsSentTo(window).length;
      assert.equal(host.fileDialog.cancel(), 1);
      await assertNoCardFor(window, LONG_NO_CARD_MS);
      assert.equal(cardsSentTo(window).length, sentBefore);
    });
  } finally {
    await host.close();
  }
  assertNothingRuns();
});
