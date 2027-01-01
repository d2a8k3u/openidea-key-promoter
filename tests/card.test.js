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

const PRESS_ID = CARD_ID + 1;

const pressedMessage = (changes = {}) => ({
  ...cardMessage({ id: PRESS_ID, kind: "praise", streak: 1, ...changes }),
  type: "pressed",
});

const countdownOf = (id) => [
  { type: "shown", id },
  ...FULL_COUNTDOWN.map((ms) => ({ type: "left", id, ms })),
  { type: "closed", id },
];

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
    await page.receive(pressedMessage({ motion: !motion }));
    assert.equal(page.slots.keys.classList.contains("moving"), !motion);
  }
});

test("changes a visible card in place", async (t) => {
  const page = await openPaintedCard(t);
  const sentBefore = page.sent.length;
  await page.receive(pressedMessage());
  assert.equal(page.slots.message.textContent, strings["praise.used"]);
  assert.equal(page.slots.count.textContent, "1 of 5 in a row");
  assert.equal(page.slots.meter.children.filter((cell) => cell.classList.contains("filled")).length, 1);
  assert.equal(
    page.slots.status.textContent,
    "Go to File, Shift Command O. 1 of 5 in a row. Well done, you used the keys",
  );
  const [stroke] = page.slots.keys.children;
  assert.deepEqual(
    stroke.children.map(({ styles }) => styles),
    Array(3).fill({ "--kp-down-at": "80ms" }),
  );
  assert.equal(page.isVisible(), true);
  assert.equal(page.hideCount(), 0);
  page.paint(1);
  assert.equal(page.sent.length, sentBefore);
  page.paint(1);
  page.slots.mute.dispatch("click");
  assert.deepEqual(page.sent.slice(sentBefore), [
    { type: "shown", id: PRESS_ID },
    { type: "left", id: PRESS_ID, ms: 3500 },
    { type: "mute", id: PRESS_ID },
  ]);
});

test("a press starts a new four seconds", async (t) => {
  await t.test("shortly before the card would close", async (t) => {
    const page = await openPaintedCard(t);
    page.pass(3900);
    const sentBefore = page.sent.length;
    await page.receive(pressedMessage());
    page.pass(200);
    assert.equal(page.sent.length, sentBefore);
    page.paint(2);
    page.pass(3999);
    assert.deepEqual(page.sent.slice(sentBefore), countdownOf(PRESS_ID).slice(0, -1));
    page.pass(1);
    assert.deepEqual(page.sent.slice(sentBefore), countdownOf(PRESS_ID));
    assert.equal(page.isVisible(), false);
  });
  await t.test("before the card is painted", async (t) => {
    const page = await openReadyPage(t);
    await page.receive(cardMessage());
    page.paint(1);
    await page.receive(pressedMessage());
    page.paint(1);
    assert.deepEqual(typesOf(page.sent), ["ready"]);
    page.paint(1);
    page.pass(4000);
    assert.deepEqual(page.sent.slice(1), countdownOf(PRESS_ID));
  });
});

test("shows each state after a press", async (t) => {
  const page = await openPaintedCard(t, { intro: true });
  const presses = [
    ...[1, 2, 3, 4].map((streak) => ({ kind: "praise", streak })),
    { kind: "learned", streak: 5 },
    { kind: "praise", streak: 1 },
  ];
  for (const [index, { kind, streak }] of presses.entries()) {
    const isLearned = kind === "learned";
    await page.receive(pressedMessage({ id: PRESS_ID + index, kind, streak, intro: true }));
    assert.equal(page.slots.card.dataset.kind, kind);
    assert.equal(page.slots.message.textContent, strings[isLearned ? "praise.learned" : "praise.used"]);
    assert.equal(page.slots.message.children.length, isLearned ? 2 : 1);
    assert.equal(page.slots.count.textContent, `${streak} of 5 in a row`);
    assert.equal(page.slots.mute.hidden, isLearned);
    assert.equal(page.slots.intro.hidden, false);
  }
  assert.equal(page.hideCount(), 0);
});

test("waits under the pointer after a press", async (t) => {
  const page = await openPaintedCard(t);
  page.pass(3000);
  page.slots.card.dispatch("pointerenter");
  await page.receive(pressedMessage());
  page.paint(2);
  const sentBefore = page.sent.length;
  assert.deepEqual(page.sent.slice(-2), countdownOf(PRESS_ID).slice(0, 2));
  page.pass(10_000);
  assert.equal(page.sent.length, sentBefore);
  page.slots.card.dispatch("pointerleave");
  page.pass(3999);
  assert.deepEqual(leftsOf(page.sent.slice(sentBefore)), FULL_COUNTDOWN);
  assert.equal(countOf("closed", page.sent), 0);
  page.pass(1);
  assert.deepEqual(page.sent.at(-1), { type: "closed", id: PRESS_ID });
});

test("a press brings a gone card back without motion", async (t) => {
  const openings = {
    "after it closed": async (t) => {
      const page = await openPaintedCard(t);
      page.pass(4000);
      await page.receive(pressedMessage());
      return page;
    },
    "before the first card is placed": async (t) => {
      const page = await openReadyPage(t);
      await Promise.all([page.receive(cardMessage()), page.receive(pressedMessage())]);
      return page;
    },
  };
  for (const [name, open] of Object.entries(openings)) {
    await t.test(name, async (t) => {
      const page = await open(t);
      assert.equal(page.isVisible(), true);
      assert.equal(page.slots.keys.classList.contains("moving"), false);
      const sentBefore = page.sent.length;
      page.paint(2);
      page.pass(4000);
      assert.deepEqual(page.sent.slice(sentBefore), countdownOf(PRESS_ID));
    });
  }
});

test("takes a doubled press once", async (t) => {
  const page = await openPaintedCard(t);
  const sentBefore = page.sent.length;
  await page.receive(pressedMessage());
  page.paint(2);
  page.pass(700);
  await page.receive(pressedMessage());
  page.paint(2);
  page.pass(3300);
  assert.deepEqual(page.sent.slice(sentBefore), countdownOf(PRESS_ID));
});

test("a press while saving asks again", async (t) => {
  const page = await openPaintedCard(t);
  const learnedId = PRESS_ID + 1;
  page.slots.mute.dispatch("click");
  const sentBefore = page.sent.length;
  await page.receive(pressedMessage());
  await page.receive(pressedMessage({ id: learnedId, kind: "learned", streak: 5 }));
  assert.deepEqual(page.sent.slice(sentBefore), [
    { type: "mute", id: PRESS_ID },
    { type: "mute", id: learnedId },
  ]);
  await page.receive({ type: "muted", id: CARD_ID, ok: true });
  await page.receive({ type: "muted", id: PRESS_ID, ok: false });
  assert.equal(page.isVisible(), true);
  assert.equal(page.slots.message.textContent, strings["praise.learned"]);
  assert.equal(page.slots.mute.hidden, false);
  assert.equal(page.slots.mute.getAttribute("aria-disabled"), "true");
  await page.receive({ type: "muted", id: learnedId, ok: true });
  assert.deepEqual(page.sent.at(-1), { type: "closed", id: learnedId });
  assert.equal(page.isVisible(), false);
});

test("saving fails after a press", async (t) => {
  const refuseSave = (page) => page.receive({ type: "muted", id: PRESS_ID, ok: false });
  const failures = { "not saved": refuseSave, "no answer": (page) => page.pass(1) };
  for (const [name, fail] of Object.entries(failures)) {
    await t.test(name, async (t) => {
      const page = await openPaintedCard(t);
      page.slots.mute.dispatch("click");
      page.pass(1000);
      await page.receive(pressedMessage({ kind: "learned", streak: 5 }));
      page.paint(2);
      page.pass(999);
      assert.equal(page.slots.message.textContent, strings["praise.learned"]);
      await fail(page);
      assert.equal(page.slots.message.textContent, strings["mute.error"]);
      assert.equal(page.slots.mute.hidden, false);
      assert.equal(page.slots.mute.getAttribute("aria-disabled"), null);
      page.slots.mute.dispatch("click");
      assert.deepEqual(page.sent.at(-1), { type: "mute", id: PRESS_ID });
      const sentBefore = page.sent.length;
      await refuseSave(page);
      page.pass(4000);
      assert.deepEqual(page.sent.slice(sentBefore), countdownOf(PRESS_ID).slice(1));
    });
  }
});

test("a press takes the save error away", async (t) => {
  for (const kind of ["praise", "learned"]) {
    await t.test(kind, async (t) => {
      const page = await openPaintedCard(t);
      page.slots.mute.dispatch("click");
      await page.receive({ type: "muted", id: CARD_ID, ok: false });
      await page.receive(pressedMessage({ kind }));
      assert.equal(page.slots.message.textContent, strings[kind === "learned" ? "praise.learned" : "praise.used"]);
      assert.equal(page.slots.mute.getAttribute("aria-disabled"), null);
      assert.equal(page.slots.mute.hidden, kind === "learned");
    });
  }
});

test("places the card only when its size changed", async (t) => {
  const firstBox = { width: 344.4, height: 210.2 };
  const tallerBox = { width: 344.4, height: 230.2 };
  const firstSize = { width: 345, height: 211 };
  const tallerSize = { width: 345, height: 231 };

  await t.test("same size, then another", async (t) => {
    const page = await openPaintedCard(t);
    await page.receive(pressedMessage());
    page.slots.mute.dispatch("click");
    await page.receive({ type: "muted", id: PRESS_ID, ok: false });
    assert.deepEqual(page.placements, [firstSize]);
    page.resizeCard(tallerBox);
    page.holdPlaces();
    await page.receive(pressedMessage({ id: PRESS_ID + 1 }));
    page.paint(2);
    assert.equal(countOf("shown", page.sent), 2);
    await page.finishOldestPlace();
    await page.receive(pressedMessage({ id: PRESS_ID + 2 }));
    assert.deepEqual(page.placements, [firstSize, tallerSize]);
  });
  await t.test("sizes change while a place is running", async (t) => {
    const page = await openPaintedCard(t);
    page.holdPlaces();
    page.resizeCard(tallerBox);
    await page.receive(pressedMessage());
    page.resizeCard(firstBox);
    await page.receive(pressedMessage({ id: PRESS_ID + 1 }));
    await page.finishOldestPlace();
    page.resizeCard(tallerBox);
    await page.receive(pressedMessage({ id: PRESS_ID + 2 }));
    assert.deepEqual(page.placements, [firstSize, tallerSize, firstSize, tallerSize]);
  });
  await t.test("refused", async (t) => {
    const page = await openPaintedCard(t);
    page.refusePlaces();
    page.resizeCard(tallerBox);
    await page.receive(pressedMessage());
    assert.deepEqual(page.sent.at(-1), { type: "unreadable" });
    assert.equal(page.placements.length, 2);
    assert.equal(page.isVisible(), false);
  });
  await t.test("refused for a card that a newer press replaced", async (t) => {
    const page = await openPaintedCard(t);
    page.holdPlaces();
    page.resizeCard(tallerBox);
    await page.receive(pressedMessage());
    await page.receive(pressedMessage({ id: PRESS_ID + 1 }));
    await page.refuseOldestPlace();
    await page.finishOldestPlace();
    assert.equal(page.isVisible(), true);
    assert.equal(countOf("unreadable", page.sent), 0);
  });
});

test("writes the status line only when it changed", async (t) => {
  const page = await openPaintedCard(t);
  const { textWrites } = page.slots.status;
  const writesBefore = textWrites.length;
  const learned = { kind: "learned", streak: 5 };
  await page.receive(pressedMessage(learned));
  await page.receive(pressedMessage({ id: PRESS_ID + 1, ...learned }));
  assert.deepEqual(textWrites.slice(writesBefore), [
    "Go to File, Shift Command O. 5 of 5 in a row. Learned. Tips for this one are off.",
  ]);
});

test("keeps the focus in the editor", async (t) => {
  const page = await openCardPage(t);
  for (const type of ["mousedown", "contextmenu"]) {
    assert.equal(page.document.dispatch(type).isPrevented, true, type);
  }
});
