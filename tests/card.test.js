import assert from "node:assert/strict";
import { test } from "node:test";

import strings from "../locales/en.json" with { type: "json" };
import { openCardPage } from "./page-host.js";

const CARD_ID = 1767100000000;
const FULL_COUNTDOWN = [3500, 3000, 2500, 2000, 1500, 1000, 500, 0];

const cardMessage = (changes = {}) => ({
  type: "card",
  card: {
    id: CARD_ID,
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
  },
});

const typesOf = (messages) => messages.map(({ type }) => type);
const countOf = (type, messages) => messages.filter((message) => message.type === type).length;
const leftsOf = (messages) => messages.filter(({ type }) => type === "left").map(({ ms }) => ms);

async function openReadyPage(t, options) {
  const page = await openCardPage(t, options);
  page.applyTheme();
  return page;
}

async function openPaintedCard(t, changes) {
  const page = await openReadyPage(t);
  await page.receive(cardMessage(changes));
  page.paint(2);
  return page;
}

test("asks for its card after the theme, drops earlier messages", async (t) => {
  const page = await openCardPage(t);
  await page.receive(cardMessage());
  assert.deepEqual(page.sent, []);
  assert.equal(page.isVisible(), false);
  page.applyTheme();
  page.applyTheme();
  assert.deepEqual(page.sent, [{ type: "ready" }]);
  await page.receive(cardMessage());
  assert.equal(page.isVisible(), true);
});

test("reports a painted card after two frames", async (t) => {
  const page = await openReadyPage(t);
  await page.receive(cardMessage());
  page.paint(1);
  assert.equal(page.isVisible(), true);
  assert.deepEqual(typesOf(page.sent), ["ready"]);
  page.paint(1);
  assert.deepEqual(page.sent.slice(1), [
    { type: "shown", id: CARD_ID },
    { type: "left", id: CARD_ID, ms: 3500 },
  ]);
});

test("counts down in steps and closes", async (t) => {
  const page = await openPaintedCard(t);
  page.pass(3999);
  assert.deepEqual(leftsOf(page.sent), FULL_COUNTDOWN);
  assert.equal(countOf("closed", page.sent), 0);
  page.pass(1);
  assert.deepEqual(page.sent.at(-1), { type: "closed", id: CARD_ID });
  page.pass(10_000);
  assert.equal(page.sent.length, 11);
  assert.equal(page.isVisible(), false);
});

test("stays while the pointer is on it and leaves at least a second later", async (t) => {
  const visits = [
    { enterAtMs: 700, restMs: 3300, leftsAfter: [2800, 2300, 1800, 1300, 800, 300, 0], messages: 12 },
    { enterAtMs: 3800, restMs: 1000, leftsAfter: [500, 0], messages: 13 },
  ];
  for (const { enterAtMs, restMs, leftsAfter, messages } of visits) {
    await t.test(`pointer enters after ${enterAtMs} ms`, async (t) => {
      const page = await openPaintedCard(t);
      page.pass(enterAtMs);
      page.slots.card.dispatch("pointerenter");
      const sentBefore = page.sent.length;
      page.pass(10_000);
      assert.equal(page.sent.length, sentBefore);
      page.slots.card.dispatch("pointerleave");
      page.pass(restMs - 1);
      assert.deepEqual(leftsOf(page.sent.slice(sentBefore)), leftsAfter);
      assert.equal(countOf("closed", page.sent), 0);
      page.pass(1);
      assert.equal(countOf("closed", page.sent), 1);
      assert.equal(page.sent.length, messages);
    });
  }
});

test("gives a second to a pointer that rested on a returned card", async (t) => {
  const page = await openReadyPage(t);
  page.slots.card.dispatch("pointerenter");
  await page.receive(cardMessage({ remainingMs: 500 }));
  page.paint(2);
  page.pass(10_000);
  page.slots.card.dispatch("pointerleave");
  page.pass(1000);
  assert.deepEqual(leftsOf(page.sent), [0, 500, 0]);
  assert.equal(page.sent.at(-1).type, "closed");
});

test("sends only whole milliseconds", async (t) => {
  const page = await openPaintedCard(t);
  page.pass(700.3);
  page.slots.card.dispatch("pointerenter");
  page.slots.card.dispatch("pointerleave");
  page.pass(3300);
  assert.deepEqual(leftsOf(page.sent), [3500, 3000, 2800, 2300, 1800, 1300, 800, 300, 0]);
  assert.equal(page.sent.at(-1).type, "closed");
});

test("ends after eight popups with the pointer at rest", async (t) => {
  let remainingMs = 4000;
  const reported = [];
  for (let opened = 0; opened < 8; opened += 1) {
    const page = await openReadyPage(t);
    page.slots.card.dispatch("pointerenter");
    await page.receive(cardMessage({ remainingMs }));
    page.paint(2);
    page.pass(300);
    remainingMs = page.sent.at(-1).ms;
    reported.push(...leftsOf(page.sent));
  }
  assert.deepEqual(reported, FULL_COUNTDOWN);
});

test("mute closes, fails or times out", async (t) => {
  const openMutedCard = async (t) => {
    const page = await openPaintedCard(t);
    page.slots.mute.dispatch("click");
    page.slots.mute.dispatch("click");
    assert.deepEqual(page.sent.slice(3), [{ type: "mute", id: CARD_ID }]);
    assert.equal(page.slots.mute.getAttribute("aria-disabled"), "true");
    return page;
  };

  await t.test("saved", async (t) => {
    const page = await openMutedCard(t);
    await page.receive({ type: "muted", id: CARD_ID, ok: true });
    assert.deepEqual(page.sent.slice(4), [{ type: "closed", id: CARD_ID }]);
    assert.equal(page.isVisible(), false);
  });

  const failures = {
    "not saved": (page) => page.receive({ type: "muted", id: CARD_ID, ok: false }),
    "no answer": (page) => page.pass(2000),
  };
  for (const [name, fail] of Object.entries(failures)) {
    await t.test(name, async (t) => {
      const page = await openMutedCard(t);
      page.pass(1);
      await fail(page);
      assert.equal(page.slots.message.textContent, strings["mute.error"]);
      assert.equal(page.slots.mute.getAttribute("aria-disabled"), null);
      page.pass(4000);
      assert.deepEqual(leftsOf(page.sent.slice(3)), FULL_COUNTDOWN);
      assert.equal(page.sent.at(-1).type, "closed");
      assert.equal(page.sent.length, 13);
    });
  }
});

test("refuses a card it cannot place or read", async (t) => {
  const refusals = {
    "no place": { canPlace: false, message: cardMessage() },
    "broken card": { canPlace: true, message: cardMessage({ kind: "party" }) },
  };
  for (const [name, { canPlace, message }] of Object.entries(refusals)) {
    await t.test(name, async (t) => {
      const page = await openReadyPage(t, { canPlace });
      await page.receive(message);
      await page.receive(message);
      page.paint(2);
      assert.deepEqual(typesOf(page.sent), ["ready", "unreadable"]);
      assert.equal(page.isVisible(), false);
    });
  }
  await t.test("not a message", async (t) => {
    const page = await openReadyPage(t);
    await page.receive("{");
    assert.deepEqual(typesOf(page.sent), ["ready", "unreadable"]);
  });
});

test("takes a doubled card once and a newer one at once", async (t) => {
  const page = await openPaintedCard(t);
  page.pass(700);
  await page.receive(cardMessage());
  page.paint(2);
  assert.equal(countOf("shown", page.sent), 1);
  page.slots.card.dispatch("pointerenter");
  const sentBefore = page.sent.length;
  await page.receive(cardMessage({ id: CARD_ID + 1, title: "Find in Files" }));
  page.paint(2);
  assert.equal(page.slots.name.textContent, "Find in Files");
  page.slots.card.dispatch("pointerleave");
  page.pass(4000);
  assert.deepEqual(page.sent.slice(sentBefore), [
    { type: "shown", id: CARD_ID + 1 },
    ...[3500, ...FULL_COUNTDOWN].map((ms) => ({ type: "left", id: CARD_ID + 1, ms })),
    { type: "closed", id: CARD_ID + 1 },
  ]);
  await page.receive(cardMessage({ id: CARD_ID + 1 }));
  assert.equal(page.isVisible(), false);
});

test("none hides the card", async (t) => {
  await t.test("before it is painted", async (t) => {
    const page = await openReadyPage(t);
    await page.receive(cardMessage());
    page.paint(1);
    await page.receive({ type: "none" });
    page.paint(2);
    assert.deepEqual(typesOf(page.sent), ["ready"]);
    assert.equal(page.isVisible(), false);
  });
  await t.test("while it is shown", async (t) => {
    const page = await openPaintedCard(t);
    await page.receive({ type: "none" });
    page.pass(10_000);
    assert.deepEqual(typesOf(page.sent), ["ready", "shown", "left"]);
    assert.equal(page.isVisible(), false);
  });
});

test("shows titles as plain text", async (t) => {
  for (const title of ["<img onerror=x>", "{keys}"]) {
    const page = await openPaintedCard(t, { title });
    assert.equal(page.slots.name.textContent, title);
    assert.ok(page.slots.status.textContent.startsWith(`${title}, `));
    assert.equal(page.document.createdTags.includes("img"), false);
  }
});

test("moves keys only when told to", async (t) => {
  for (const motion of [true, false]) {
    const page = await openPaintedCard(t, { motion });
    assert.equal(page.slots.keys.classList.contains("moving"), motion);
  }
});

test("keeps the focus in the editor", async (t) => {
  const page = await openCardPage(t);
  for (const type of ["mousedown", "contextmenu"]) {
    assert.equal(page.document.dispatch(type).isPrevented, true, type);
  }
});
