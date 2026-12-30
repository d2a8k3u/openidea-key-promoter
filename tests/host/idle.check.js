import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  assertNothingRuns,
  checksOf,
  closedAfter,
  createProject,
  SCREEN_LIMIT_MS,
  tipFor,
  useHomeInside,
} from "./check.js";
import { openHost } from "./host.js";

const IDLE_MS = 6 * 60_000;
const MS_PER_SECOND = 1_000;

test("a card after a long pause", async (t) => {
  useHomeInside(t, "idle");
  const host = await openHost({ projects: [createProject(t, { "notes.txt": "one\n" })] });
  const [window] = host.windows;
  const check = checksOf(t, [window]);
  try {
    await check("41: the card appears after 6 minutes without any use", async ({ takePicture, note }) => {
      const earlier = await tipFor(window, "file.save");
      await closedAfter(window, earlier.id, earlier.atMs);
      const messagesBefore = window.messages.length;
      await sleep(IDLE_MS);
      assert.equal(window.messages.length, messagesBefore);
      const tip = await tipFor(window, "toolwindow.structure");
      note(`card ${(tip.afterMs / MS_PER_SECOND).toFixed(2)} s after the choice, limit ${SCREEN_LIMIT_MS} ms`);
      await takePicture("card");
      assert.equal(tip.name, "Structure");
    });
  } finally {
    await host.close();
  }
  assertNothingRuns();
});
