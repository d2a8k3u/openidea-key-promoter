import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const PLUGIN_STORAGE = "data/remote-plugins/.data/d2a8k3u.key-promoter/storage";
const TIP_GAP_MS = 30_000;
const CLOCK_MARGIN_MS = 500;
const CARD_MESSAGES = ["card", "pressed"];

export function createProject(t, files) {
  const folder = mkdtempSync(join(tmpdir(), "key-promoter-project-"));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

export function useHomeInside(t, name) {
  const parent = process.env.OPENIDEA_SERVER_HOME;
  const home = join(parent, name);
  mkdirSync(home, { recursive: true });
  process.env.OPENIDEA_SERVER_HOME = home;
  t.after(() => {
    process.env.OPENIDEA_SERVER_HOME = parent;
  });
}

const outputOf = (command, args) => spawnSync(command, args, { encoding: "utf8" }).stdout;

export const listeningPorts = () => outputOf("lsof", ["-nP", "-a", "-p", process.pid, "-iTCP", "-sTCP:LISTEN"]);

export function assertNothingRuns() {
  const processes = outputOf("ps", ["-axo", "command="]);
  assert.match(processes, /node/);
  for (const path of [process.env.OPENIDEA_SERVER, process.env.PLAYWRIGHT_BROWSERS_PATH]) {
    assert.ok(!processes.includes(path), `a process of ${path} is left`);
  }
  assert.equal(listeningPorts(), "");
}

export function storedShortcut(action) {
  const folder = join(process.env.OPENIDEA_SERVER_HOME, PLUGIN_STORAGE);
  const entries = readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8"));
  const entry = entries.find((text) => text.includes(`shortcut:${action}{`));
  assert.ok(entry, `nothing is stored for ${action}`);
  return JSON.parse(entry.slice(entry.indexOf("{")));
}

export const cardsSentTo = ({ messages }) =>
  messages.filter(({ direction, type }) => direction === "to page" && CARD_MESSAGES.includes(type));

export async function waitUntilTipsAreAllowed(windows) {
  const lastCardAt = Math.max(0, ...windows.flatMap(cardsSentTo).map(({ id }) => id));
  await sleep(Math.max(0, lastCardAt + TIP_GAP_MS + CLOCK_MARGIN_MS - Date.now()));
}
