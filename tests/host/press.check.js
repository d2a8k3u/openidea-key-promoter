import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  assertNothingRuns,
  cardsSentTo,
  createProject,
  storedShortcut,
  useHomeInside,
  waitUntilTipsAreAllowed,
} from "./check.js";
import { openHost } from "./host.js";

const FILE_NAME = "notes.js";
const FILE_TEXT = ["one", "two", "three", "four", "five", "six"].map((name) => `const ${name} = "${name}";\n`).join("");
const CARD_FRAME = '[data-plugin-overlay$="/card"] iframe';
const EDITOR = ".cm-content";
const FAR_FROM_THE_CARD = { x: 700, y: 300 };

const POLL_MS = 25;
const SCREEN_LIMIT_MS = 10_000;
const REACTION_WAIT_MS = 3_000;
const CHANGE_LIMIT_MS = 1_000;
const MOTION_MS = 400;
const BETWEEN_PRESSES_MS = 500;
const TIP_MOTION_MS = 1_000;
const CARD_TIME_MS = 4_000;
const BEFORE_THE_END_MS = 300;
const NO_CARD_MS = 5_000;
const HOVER_MS = 6_000;
const OPEN_LIST_MS = 2_000;
const CLOSE_LIMIT_MS = 2_000;

const PRAISE = "Well done, you used the keys";
const LEARNED = "Learned. Tips for this one are off.";
const inARow = (count) => `${count} of 5 in a row`;

const cardFrame = ({ page }) => page.frameLocator(CARD_FRAME);
const findFromPage = ({ messages }, wanted) =>
  messages.find((message) => message.direction === "from page" && wanted(message));
const lastCardOf = (window) => cardsSentTo(window).at(-1);

async function waitFor(find, withinMs, what) {
  const endsAt = Date.now() + withinMs;
  for (;;) {
    const found = await find();
    if (found) return found;
    if (Date.now() > endsAt) throw new Error(`${what} within ${withinMs} ms`);
    await sleep(POLL_MS);
  }
}

const painted = (window, id) =>
  waitFor(
    () => findFromPage(window, (message) => message.type === "shown" && message.id === id),
    SCREEN_LIMIT_MS,
    `The page did not paint card ${id}`,
  );

const keyOffsets = (window) =>
  cardFrame(window)
    .locator('[data-slot="keys"] .face')
    .evaluateAll((faces) => faces.map((face) => new DOMMatrix(getComputedStyle(face).transform).f));

async function readWhile(window, isOver) {
  const reads = [];
  do {
    const card = await window.card();
    reads.push(card && { ...card, offsets: await keyOffsets(window) });
    await sleep(POLL_MS);
  } while (!isOver());
  return reads;
}

async function pressAndWatch(window, keys) {
  const pressedAt = Date.now();
  const reaction = () => findFromPage(window, ({ type, id }) => type === "shown" && id >= pressedAt);
  await window.press(keys);
  const reads = await readWhile(window, () => {
    const now = Date.now();
    return now > (reaction()?.atMs ?? pressedAt + REACTION_WAIT_MS) + MOTION_MS;
  });
  assert.ok(reaction(), `nothing changed in ${REACTION_WAIT_MS} ms after ${keys}`);
  const { id, atMs } = reaction();
  const isSameCard = cardsSentTo(window).some((sent) => sent.id === id && sent.type === "pressed");
  return { id, atMs, afterMs: atMs - pressedAt, isSameCard, reads, card: reads.at(-1) };
}

const areUp = ({ offsets }) => offsets.every((offset) => offset === 0);
const areDown = ({ offsets }) => offsets.every((offset) => offset > 0);
const upThenDown = (reads) => areDown(reads.at(-1)) && reads.some(areUp);

function assertCardStayed({ isSameCard, reads }) {
  assert.ok(isSameCard, "a new card replaced the visible one");
  assert.ok(reads.length > 1);
  assert.ok(!reads.includes(null), `the card was gone in read ${reads.indexOf(null) + 1} of ${reads.length}`);
}

function assertState(card, { kind, message, count }) {
  assert.deepEqual(
    { kind: card.kind, message: card.message, count: card.count },
    { kind, message, count: inARow(count) },
  );
}

const assertPraise = (card, count) => assertState(card, { kind: "praise", message: PRAISE, count });
const assertLearned = (card) => assertState(card, { kind: "learned", message: LEARNED, count: 5 });

function assertBetween(value, least, most, what) {
  assert.ok(value >= least && value <= most, `${what}: ${value} ms, expected ${least} to ${most} ms`);
}

async function closedAfter(window, id, sinceMs) {
  const closed = await waitFor(
    () => findFromPage(window, (message) => message.type === "closed" && message.id === id),
    SCREEN_LIMIT_MS,
    `Card ${id} did not leave`,
  );
  await window.cardLeaves(CLOSE_LIMIT_MS);
  return closed.atMs - sinceMs;
}

async function assertNoCard(window) {
  const sentBefore = cardsSentTo(window).length;
  const endsAt = Date.now() + NO_CARD_MS;
  const reads = await readWhile(window, () => Date.now() > endsAt);
  assert.ok(reads.every((card) => card === null));
  assert.equal(cardsSentTo(window).length, sentBefore);
}

async function openFile(window, name) {
  await window.press("Meta+Shift+O");
  await window.page.getByRole("dialog").or(window.page.getByRole("listbox")).first().waitFor();
  await window.page.keyboard.type(name);
  await window.page.getByText(name).last().waitFor();
  await sleep(BETWEEN_PRESSES_MS);
  await window.press("Enter");
  await window.page.locator(EDITOR).waitFor();
}

async function visibleCard(window) {
  const card = await window.cardAppears(SCREEN_LIMIT_MS);
  const { id } = lastCardOf(window);
  const { atMs } = await painted(window, id);
  return { ...card, id, atMs };
}

async function tipFor(window, action) {
  await window.cardLeaves(SCREEN_LIMIT_MS);
  await waitUntilTipsAreAllowed([window]);
  await window.chooseMenu(action);
  const tip = await visibleCard(window);
  assert.equal(tip.kind, "tip");
  return tip;
}

const movePointerAway = ({ page }) => page.mouse.move(FAR_FROM_THE_CARD.x, FAR_FROM_THE_CARD.y);

async function switchReduceMotion(window, isOn) {
  const { page } = window;
  await window.press("Meta+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const pluginPage = dialog.getByRole("treeitem", { name: "Key Promoter" });
  const findPluginPage = async () => {
    await dialog.getByRole("textbox", { name: "Search settings" }).fill("Key Promoter");
    return pluginPage.isVisible();
  };
  await waitFor(findPluginPage, SCREEN_LIMIT_MS, "Settings did not offer the page of Key Promoter");
  await pluginPage.click();
  await dialog.getByRole("checkbox", { name: "Reduce motion" }).setChecked(isOn);
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "hidden" });
}

function describeTimes(times) {
  const sorted = times.toSorted((one, other) => one - other);
  const middle = sorted.length / 2;
  const median = (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
  return `press to painted change: n ${sorted.length}, median ${median} ms, max ${sorted.at(-1)} ms, all ${times.join()}`;
}

test("the card reacts to its own keys", async (t) => {
  useHomeInside(t, "press");
  const host = await openHost({ projects: [createProject(t, { [FILE_NAME]: FILE_TEXT })] });
  const [window] = host.windows;
  window.page.setDefaultTimeout(SCREEN_LIMIT_MS);
  const changeTimes = [];

  const check = (name, run) =>
    t.test(name, async (k) => {
      const [number] = name.split(":");
      const takePicture = async (moment) => k.diagnostic(await window.screenshot(`${number}-${moment}`));
      try {
        await run({ takePicture, note: (text) => k.diagnostic(text) });
      } catch (error) {
        await takePicture("failed");
        k.diagnostic(JSON.stringify(window.messages));
        await movePointerAway(window);
        throw error;
      }
    });

  async function pressOnCard(keys) {
    const change = await pressAndWatch(window, keys);
    changeTimes.push(change.afterMs);
    assert.ok(change.afterMs <= CHANGE_LIMIT_MS, `the card changed ${change.afterMs} ms after ${keys}`);
    assertCardStayed(change);
    return change;
  }

  try {
    await openFile(window, FILE_NAME);

    await check("K1: the card stays, its keys go down and it says 1 of 5", async ({ takePicture }) => {
      const tip = await tipFor(window, "file.save");
      assert.equal(tip.name, "Save All");
      assert.ok(tip.intro);
      await sleep(TIP_MOTION_MS);
      const { reads, card } = await pressOnCard("Meta+S");
      await takePicture("changed");
      assertPraise(card, 1);
      assert.equal(card.intro, tip.intro);
      assert.ok(card.keysDown && upThenDown(reads));
    });

    await check("K2: the keys come up and go down again, 2 of 5", async () => {
      const { reads, card } = await pressOnCard("Meta+S");
      assertPraise(card, 2);
      assert.ok(areDown(reads[0]) && upThenDown(reads));
    });

    await check("K3: the fifth press says Learned and takes the button away", async ({ takePicture }) => {
      for (const count of [3, 4]) {
        await sleep(BETWEEN_PRESSES_MS);
        assertPraise((await pressOnCard("Meta+S")).card, count);
      }
      await sleep(BETWEEN_PRESSES_MS);
      const { card } = await pressOnCard("Meta+S");
      await takePicture("learned");
      assertLearned(card);
      assert.equal(card.button, null);
    });

    await check("K4: a press on the learned card moves the keys, and it leaves after 4 s", async ({ note }) => {
      const { reads, card, id, atMs } = await pressOnCard("Meta+S");
      assertLearned(card);
      assert.ok(areDown(reads[0]) && upThenDown(reads));
      const stayedMs = await closedAfter(window, id, atMs);
      note(`left after ${stayedMs} ms`);
      assertBetween(stayedMs, CARD_TIME_MS - 100, CARD_TIME_MS + 1_000, "the card stayed");
    });

    await check("K5: a first press after the card has left brings praise at once", async ({ takePicture, note }) => {
      const tip = await tipFor(window, "code.commentLine");
      await closedAfter(window, tip.id, tip.atMs);
      const { card, id, afterMs } = await pressAndWatch(window, "Meta+/");
      await takePicture("praise");
      note(`praise ${afterMs} ms after the press, ${id - tip.id} ms after the tip`);
      assert.equal(card.name, tip.name);
      assertPraise(card, 1);
    });

    await check("K6: the second press without a card shows nothing", async () => {
      await window.cardLeaves(SCREEN_LIMIT_MS);
      assert.equal(storedShortcut("code.commentLine").streak, 1);
      await window.press("Meta+/");
      await assertNoCard(window);
      assert.equal(storedShortcut("code.commentLine").streak, 2);
    });

    await check("K7: under the pointer the card changes and stays, then leaves after 4 s", async ({ note }) => {
      await tipFor(window, "code.duplicateLine");
      await window.page.locator(CARD_FRAME).hover();
      const { card, id } = await pressOnCard("Meta+D");
      assertPraise(card, 1);
      await sleep(HOVER_MS);
      assert.ok(await window.card());
      const pointerLeftAt = Date.now();
      await movePointerAway(window);
      const stayedMs = await closedAfter(window, id, pointerLeftAt);
      note(`left ${stayedMs} ms after the pointer`);
      assertBetween(stayedMs, CARD_TIME_MS - 500, CARD_TIME_MS + 1_000, "the card stayed");
    });

    await check("K8: the card goes with the list and comes back at 1 of 5 with still keys", async (k) => {
      await waitUntilTipsAreAllowed([window]);
      await window.chooseMenu("navigate.gotoFile");
      await sleep(OPEN_LIST_MS);
      assert.equal(await window.card(), null);
      await window.press("Escape");
      assert.equal((await visibleCard(window)).kind, "tip");
      await window.press("Meta+Shift+O");
      await window.cardLeaves(CHANGE_LIMIT_MS);
      await sleep(OPEN_LIST_MS);
      assert.equal(await window.card(), null);
      await window.press("Escape");
      const card = await visibleCard(window);
      await k.takePicture("back");
      assertPraise(card, 1);
      assert.ok(card.keysDown && !card.moving);
      const stayedMs = await closedAfter(window, card.id, card.atMs);
      k.note(`left ${stayedMs} ms after it came back`);
      assertBetween(stayedMs, CARD_TIME_MS - 1_000, CARD_TIME_MS + 1_000, "the card stayed");
    });

    await check("K9: Don't show again closes the changed card", async ({ note }) => {
      await tipFor(window, "code.moveLineDown");
      const { card, id } = await pressOnCard("Alt+Shift+ArrowDown");
      assertPraise(card, 1);
      const clickedAt = Date.now();
      await cardFrame(window).getByRole("button", { name: card.button }).click();
      const closedMs = await closedAfter(window, id, clickedAt);
      note(`closed ${closedMs} ms after the click`);
      assertBetween(closedMs, 0, CLOSE_LIMIT_MS, "the card stayed");
      assert.equal(storedShortcut("code.moveLineDown").muted, true);
      await movePointerAway(window);
    });

    await check("K10: a press at the last moment still brings 1 of 5 at once", async ({ note }) => {
      const tip = await tipFor(window, "code.deleteLine");
      await sleep(tip.atMs + CARD_TIME_MS - BEFORE_THE_END_MS - Date.now());
      const { card, afterMs, isSameCard } = await pressAndWatch(window, "Meta+Backspace");
      note(`${isSameCard ? "changed" : "new card"} after ${afterMs} ms`);
      assert.equal(card.name, tip.name);
      assertPraise(card, 1);
    });

    await check("K11: with Reduce motion the new state is there at once and nothing moves", async ({ takePicture }) => {
      await window.cardLeaves(SCREEN_LIMIT_MS);
      await switchReduceMotion(window, true);
      const tip = await tipFor(window, "code.extendSelection");
      assert.equal(tip.moving, false);
      const change = await pressAndWatch(window, "Alt+ArrowUp");
      await takePicture("still");
      assertCardStayed(change);
      assertPraise(change.card, 1);
      assert.ok(change.reads.every((read) => !read.moving && (areUp(read) || areDown(read))));
      const restingOffsets = new Set(change.reads.flatMap(({ offsets }) => offsets));
      assert.equal(restingOffsets.size, 2);
      await window.cardLeaves(SCREEN_LIMIT_MS);
      await switchReduceMotion(window, false);
    });
  } finally {
    t.diagnostic(describeTimes(changeTimes));
    await host.close();
  }
  assertNothingRuns();
});
