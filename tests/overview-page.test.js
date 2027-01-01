import assert from "node:assert/strict";
import { test } from "node:test";

import strings from "../locales/en.json" with { type: "json" };
import { openOverviewPage } from "./page-host.js";

const FIRST_WEEK_START_MS = Date.UTC(2026, 10, 9);
const WEEK_MS = 604_800_000;
const ANSWER_LIMIT_MS = 2000;
const KEYS_STAY_DOWN_MS = 1000;
const SAVE_ERROR = "Could not save this. Try again.";
const CHANGED = { type: "changed" };
const MUTE_GO_TO_FILE = { type: "mute", action: "GotoFile" };
const UNMUTE_GO_TO_FILE = { type: "unmute", action: "GotoFile" };

const rowOf = (action, title, changes = {}) => ({
  action,
  title,
  strokes: [["⇧", "⌘", "O"]],
  joiner: false,
  misses: 3,
  streak: 2,
  ...changes,
});
const GO_TO_FILE = rowOf("GotoFile", "Go to File");
const RENAME = rowOf("Rename", "Rename");
const TWELVE_ROWS = Array.from({ length: 12 }, (_, index) =>
  rowOf(`action${index}`, `Action ${index}`, { misses: 50 - index }),
);

const overviewWith = (changes = {}) => ({
  type: "overview",
  strings,
  goal: 5,
  motion: true,
  weeks: Array.from({ length: 8 }, (_, index) => ({
    startMs: FIRST_WEEK_START_MS + index * WEEK_MS,
    keys: 14,
    total: 20,
  })),
  missed: [GO_TO_FILE, RENAME],
  learned: [],
  muted: [],
  ...changes,
});
const EMPTY = overviewWith({ missed: [] });
const UNREADABLE = overviewWith({ goal: "5" });

const isPageVisible = ({ slots }) => !slots.page.hidden;
const statusOf = ({ slots }) => slots.status.textContent;
const titlesIn = ({ slots }, list) =>
  (slots.content.querySelector(`.${list}`)?.querySelectorAll(".row") ?? []).map(
    (row) => row.querySelector(".name").textContent,
  );
const controlNamed = ({ slots }, name) =>
  slots.content.querySelectorAll("[data-control]").find(({ dataset }) => dataset.control === name);
const errorsIn = ({ slots }) =>
  slots.content
    .querySelectorAll("[data-request]")
    .filter((holder) => holder.querySelector(".message"))
    .map((holder) => ({ request: holder.dataset.request, text: holder.querySelector(".message").textContent }));
const focusedControl = ({ document }) => document.activeElement.dataset.control;
const sampleKeys = ({ slots }) => slots.content.querySelector(".card").querySelector(".keys");

function sentBy(page, action) {
  const sentBefore = page.sent.length;
  action();
  return page.sent.slice(sentBefore);
}

function readyCountOf(page, action) {
  const messages = sentBy(page, action);
  assert.ok(messages.every(({ type }) => type === "ready"));
  return messages.length;
}

async function openShownPage(t, message = overviewWith(), options = {}) {
  const page = await openOverviewPage(t, options);
  page.applyTheme();
  page.receive(message);
  return page;
}

function openQuestion(page) {
  controlNamed(page, "reset").focus();
  controlNamed(page, "reset").click();
}

test("asks once after the first theme", async (t) => {
  const page = await openOverviewPage(t);
  assert.deepEqual(page.sent, []);
  assert.equal(isPageVisible(page), false);
  page.applyTheme();
  page.applyTheme();
  page.reportShown(true);
  assert.deepEqual(page.sent, [{ type: "ready" }]);
  assert.equal(isPageVisible(page), false);
  page.receive(overviewWith());
  assert.equal(isPageVisible(page), true);
  assert.equal(page.sent.length, 1);
});

test("asks twice for a burst of 16 changes", async (t) => {
  const page = await openShownPage(t);
  const burst = () => {
    for (let change = 0; change < 16; change += 1) page.receive(CHANGED);
  };
  assert.equal(readyCountOf(page, burst), 1);
  assert.equal(
    readyCountOf(page, () => page.receive(overviewWith())),
    1,
  );
  assert.equal(
    readyCountOf(page, () => page.receive(overviewWith())),
    0,
  );
});

test("asks again when no answer comes", async (t) => {
  await t.test("once for a change during the open question", async (t) => {
    const page = await openShownPage(t);
    page.receive(CHANGED);
    page.receive(CHANGED);
    assert.equal(
      readyCountOf(page, () => page.pass(ANSWER_LIMIT_MS - 1)),
      0,
    );
    assert.equal(
      readyCountOf(page, () => page.pass(1)),
      1,
    );
  });
  await t.test("not without a wish, but on the next show", async (t) => {
    const page = await openShownPage(t);
    page.receive(CHANGED);
    assert.equal(
      readyCountOf(page, () => page.pass(3 * ANSWER_LIMIT_MS)),
      0,
    );
    const showAgain = () => {
      page.reportShown(false);
      page.reportShown(true);
    };
    assert.equal(readyCountOf(page, showAgain), 1);
  });
});

test("asks on its next show", async (t) => {
  await t.test("for a change while hidden", async (t) => {
    const page = await openShownPage(t);
    page.reportShown(false);
    assert.equal(
      readyCountOf(page, () => page.receive(CHANGED)),
      0,
    );
    page.receive(overviewWith({ missed: [RENAME] }));
    assert.deepEqual(titlesIn(page, "missed"), ["Rename"]);
    assert.equal(
      readyCountOf(page, () => page.reportShown(true)),
      1,
    );
  });
  await t.test("instead of a wish it remembered before it was hidden", async (t) => {
    const page = await openShownPage(t);
    page.receive(CHANGED);
    page.receive(CHANGED);
    page.reportShown(false);
    assert.equal(
      readyCountOf(page, () => page.pass(ANSWER_LIMIT_MS)),
      0,
    );
    assert.equal(
      readyCountOf(page, () => page.reportShown(true)),
      1,
    );
  });
});

test("hides itself for data it cannot read", async (t) => {
  const page = await openShownPage(t);
  page.receive(CHANGED);
  const messages = sentBy(page, () => {
    page.receive(UNREADABLE);
    page.pass(ANSWER_LIMIT_MS);
  });
  assert.deepEqual(messages, [{ type: "unreadable" }]);
  assert.equal(isPageVisible(page), false);
  page.receive(overviewWith());
  assert.equal(isPageVisible(page), true);
});

test("takes data it cannot read as the answer to its question", async (t) => {
  const page = await openShownPage(t);
  page.receive(CHANGED);
  page.receive(UNREADABLE);
  assert.equal(
    readyCountOf(page, () => page.receive(CHANGED)),
    1,
  );
});

test("says when a mute was not saved", async (t) => {
  const page = await openShownPage(t);
  const muteButton = () => controlNamed(page, "mute:GotoFile");
  assert.deepEqual(
    sentBy(page, () => {
      muteButton().click();
      muteButton().click();
    }),
    [MUTE_GO_TO_FILE],
  );
  assert.equal(muteButton().getAttribute("aria-disabled"), "true");

  page.pass(ANSWER_LIMIT_MS - 1);
  page.receive(overviewWith());
  assert.equal(muteButton().getAttribute("aria-disabled"), "true");
  assert.deepEqual(errorsIn(page), []);

  page.pass(1);
  assert.deepEqual(errorsIn(page), [{ request: "mute:GotoFile", text: SAVE_ERROR }]);
  assert.equal(statusOf(page), SAVE_ERROR);
  assert.equal(muteButton().getAttribute("aria-disabled"), null);
  assert.deepEqual(
    sentBy(page, () => muteButton().click()),
    [MUTE_GO_TO_FILE],
  );
  page.pass(ANSWER_LIMIT_MS);

  page.receive(overviewWith({ missed: [RENAME], muted: [GO_TO_FILE] }));
  assert.deepEqual(titlesIn(page, "muted"), ["Go to File"]);
  assert.deepEqual(errorsIn(page), []);
  assert.equal(statusOf(page), "Go to File muted");
});

test("lets a stale row go without an error", async (t) => {
  const withRow = {
    mute: { before: overviewWith(), sent: MUTE_GO_TO_FILE },
    unmute: { before: overviewWith({ missed: [RENAME], muted: [GO_TO_FILE] }), sent: UNMUTE_GO_TO_FILE },
  };
  for (const [type, { before, sent }] of Object.entries(withRow)) {
    await t.test(type, async (t) => {
      const page = await openShownPage(t, before);
      assert.deepEqual(
        sentBy(page, () => controlNamed(page, `${type}:GotoFile`).click()),
        [sent],
      );
      page.receive(overviewWith({ missed: [RENAME] }));
      page.pass(ANSWER_LIMIT_MS);
      assert.deepEqual(titlesIn(page, "missed"), ["Rename"]);
      assert.deepEqual(titlesIn(page, "muted"), []);
      assert.deepEqual(errorsIn(page), []);
      assert.equal(statusOf(page), "");
    });
  }
});

test("changes nothing when the reset is not confirmed", async (t) => {
  const waysOut = {
    Cancel: (page) => controlNamed(page, "cancel").click(),
    Escape: (page) => page.document.activeElement.dispatch("keydown", { key: "Escape" }),
  };
  for (const [name, leave] of Object.entries(waysOut)) {
    await t.test(name, async (t) => {
      const page = await openShownPage(t);
      const messages = sentBy(page, () => {
        openQuestion(page);
        assert.equal(focusedControl(page), "cancel");
        leave(page);
      });
      assert.deepEqual(messages, []);
      assert.equal(controlNamed(page, "confirm"), undefined);
      assert.deepEqual(titlesIn(page, "missed"), ["Go to File", "Rename"]);
      assert.equal(focusedControl(page), "reset");
    });
  }
});

test("keeps the question while a reset is not saved", async (t) => {
  const page = await openShownPage(t);
  const confirm = () => controlNamed(page, "confirm").click();
  openQuestion(page);
  assert.deepEqual(
    sentBy(page, () => {
      confirm();
      confirm();
    }),
    [{ type: "reset" }],
  );

  page.receive(overviewWith({ missed: [RENAME] }));
  assert.deepEqual(errorsIn(page), []);
  page.pass(ANSWER_LIMIT_MS);
  assert.deepEqual(errorsIn(page), [{ request: "reset:", text: SAVE_ERROR }]);
  assert.deepEqual(sentBy(page, confirm), [{ type: "reset" }]);

  page.receive(EMPTY);
  assert.notEqual(page.slots.content.querySelector(".empty"), null);
  assert.equal(controlNamed(page, "confirm"), undefined);
  assert.equal(statusOf(page), "Everything was reset");
});

test("a redraw keeps what the user opened", async (t) => {
  const page = await openShownPage(t, overviewWith({ missed: TWELVE_ROWS }));
  assert.equal(titlesIn(page, "missed").length, 10);
  controlNamed(page, "all:missed").click();
  openQuestion(page);
  controlNamed(page, "mute:action4").focus();

  page.receive(overviewWith({ missed: TWELVE_ROWS }));
  assert.equal(titlesIn(page, "missed").length, 12);
  assert.notEqual(controlNamed(page, "confirm"), undefined);
  assert.equal(focusedControl(page), "mute:action4");

  page.receive(overviewWith({ missed: TWELVE_ROWS.filter(({ action }) => action !== "action4") }));
  assert.equal(focusedControl(page), "mute:action5");
});

test("shows a title as text", async (t) => {
  const title = "<img src=x onerror=alert(1)> {keys}";
  const page = await openShownPage(t, overviewWith({ missed: [rowOf("GotoFile", title)] }));
  assert.deepEqual(titlesIn(page, "missed"), [title]);
  assert.equal(page.document.createdTags.includes("img"), false);
});

test("joins the keys of each row the way the row says", async (t) => {
  const windowsRow = rowOf("Rename", "Rename", { strokes: [["Ctrl", "Alt", "R"]], joiner: true });
  const page = await openShownPage(t, overviewWith({ missed: [GO_TO_FILE, windowsRow] }));
  const rows = page.slots.content.querySelector(".missed").querySelectorAll(".row");
  assert.deepEqual(
    rows.map((row) => row.querySelector(".keys").textContent),
    ["⇧⌘O", "Ctrl+Alt+R"],
  );
});

test("plays the sample without telling anybody", async (t) => {
  const play = (page) => controlNamed(page, "play").click();
  await t.test("with motion", async (t) => {
    const page = await openShownPage(t, EMPTY);
    assert.deepEqual(
      sentBy(page, () => play(page)),
      [],
    );
    assert.equal(sampleKeys(page).classList.contains("moving"), true);
    assert.equal(sampleKeys(page).classList.contains("down"), false);
  });
  const reasonsForNoMotion = {
    "motion switched off": [{ ...EMPTY, motion: false }, {}],
    "reduced motion of the system": [EMPTY, { prefersReducedMotion: true }],
  };
  for (const [name, [message, options]] of Object.entries(reasonsForNoMotion)) {
    await t.test(name, async (t) => {
      const page = await openShownPage(t, message, options);
      assert.deepEqual(
        sentBy(page, () => play(page)),
        [],
      );
      assert.equal(sampleKeys(page).classList.contains("moving"), false);
      page.pass(KEYS_STAY_DOWN_MS - 1);
      assert.equal(sampleKeys(page).classList.contains("down"), true);
      page.pass(1);
      assert.equal(sampleKeys(page).classList.contains("down"), false);
    });
  }
});

test("shows the keys of the platform", async (t) => {
  for (const [platform, keys] of Object.entries({ MacIntel: "⇧⌘O", Win32: "Ctrl+Shift+N" })) {
    await t.test(platform, async (t) => {
      const page = await openShownPage(t, EMPTY, { platform });
      assert.equal(sampleKeys(page).textContent, keys);
    });
  }
});
