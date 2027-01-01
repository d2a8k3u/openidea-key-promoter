import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { assertNothingRuns, createProject, listeningPorts, useHomeInside } from "./check.js";
import { openHost } from "./host.js";

const FIRST_CARD_LIMIT_MS = 60_000;
const CARD_LIMIT_MS = 10_000;
const PROJECT_FILES = { "notes.txt": "one\ntwo\n" };

test("a menu action shows the card", async (t) => {
  useHomeInside(t, "first-card");
  const startedAt = Date.now();
  const host = await openHost({ projects: [createProject(t, PROJECT_FILES)] });
  try {
    const [window] = host.windows;
    await window.chooseMenu("file.save");
    const card = await window.cardAppears(CARD_LIMIT_MS);
    const firstCardMs = Date.now() - startedAt;
    t.diagnostic(`first card after ${firstCardMs} ms, ${await window.screenshot("first-card")}`);

    assert.ok(firstCardMs <= FIRST_CARD_LIMIT_MS, `${firstCardMs} ms`);
    assert.equal(card.kind, "tip");
    assert.equal(card.name, "Save All");
    assert.deepEqual(card.keys, [["⌘", "S"]]);
    assert.match(card.font, /system-ui/);
    assert.ok(window.messages.some(({ direction, type }) => direction === "from page" && type === "shown"));
    assert.notEqual(listeningPorts(), "");
  } finally {
    await host.close();
  }
  assertNothingRuns();
});

test("nothing stays behind after a failed start", async (t) => {
  useHomeInside(t, "failed-start");
  const missing = join(createProject(t, PROJECT_FILES), "missing");
  await assert.rejects(openHost({ projects: [missing] }), /The host did not start/);
  assertNothingRuns();
});
