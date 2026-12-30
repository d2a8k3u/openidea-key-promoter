import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openHost } from "./host.js";

const FIRST_CARD_LIMIT_MS = 60_000;
const CARD_LIMIT_MS = 10_000;

function createProject(t) {
  const folder = mkdtempSync(join(tmpdir(), "key-promoter-project-"));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(join(folder, "notes.txt"), "one\ntwo\n");
  return folder;
}

function useHomeInside(t, name) {
  const parent = process.env.OPENIDEA_SERVER_HOME;
  const home = join(parent, name);
  mkdirSync(home, { recursive: true });
  process.env.OPENIDEA_SERVER_HOME = home;
  t.after(() => {
    process.env.OPENIDEA_SERVER_HOME = parent;
  });
}

const outputOf = (command, args) => spawnSync(command, args, { encoding: "utf8" }).stdout;

function assertNothingRuns() {
  const processes = outputOf("ps", ["-axo", "command="]);
  assert.match(processes, /node/);
  for (const path of [process.env.OPENIDEA_SERVER, process.env.PLAYWRIGHT_BROWSERS_PATH]) {
    assert.ok(!processes.includes(path), `a process of ${path} is left`);
  }
  assert.equal(outputOf("lsof", ["-nP", "-a", "-p", process.pid, "-iTCP", "-sTCP:LISTEN"]), "");
}

test("a menu action shows the card", async (t) => {
  useHomeInside(t, "first-card");
  const startedAt = Date.now();
  const host = await openHost({ projects: [createProject(t)] });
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
    assert.notEqual(outputOf("lsof", ["-nP", "-a", "-p", process.pid, "-iTCP", "-sTCP:LISTEN"]), "");
  } finally {
    await host.close();
  }
  assertNothingRuns();
});

test("nothing stays behind after a failed start", async (t) => {
  useHomeInside(t, "failed-start");
  await assert.rejects(openHost({ projects: [join(createProject(t), "missing")] }), /The host did not start/);
  assertNothingRuns();
});
