import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { KEY_PRESS_MS, spokenKeys } from "../web/view.js";

const PACKAGE_FOLDER = new URL("../", import.meta.url);
const SOURCE_FOLDER = new URL("../src/", import.meta.url);
const WEB_FOLDER = new URL("../web/", import.meta.url);
const PAGES = ["card.html", "overview.html"];
const SHIPPED_FILES = [
  "card.css",
  "card.html",
  "card.js",
  "overview.css",
  "overview.html",
  "overview.js",
  "parts.css",
  "view.js",
];
const LETTER = /\p{L}/u;
const SPOKEN_ATTRIBUTE = /\s(?:title|aria-label|placeholder|alt)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const HTML_OR_NETWORK_CALL =
  /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|\bfetch\b|XMLHttpRequest|WebSocket/;
const SCRIPT_STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const VISIBLE_WORD = /\b(?!(?:Escape|Ctrl|Shift|Mac)\b)[A-Z][a-z]/;
const RAW_COLOR = /#[0-9a-f]{3,8}\b|\brgba?\(/i;
const TOKEN_BLOCK = /^:root[^{]*\{[^}]*\}/gm;

const TABLE_HEADER = /^\[+([^\]]+)\]+$/;
const TABLE_VALUE = /^(\S+) = (.+)$/;
const HOST_USE = /\bhost(?:(?:::\w+)+|::\W| as\b)/g;
const HOST_CALLS = [
  "host::log",
  "host::notify",
  "host::post_view_message",
  "host::set_context",
  "host::setting_bool",
  "host::storage::delete",
  "host::storage::get",
  "host::storage::keys",
  "host::storage::set",
];
const PROJECT_READ = /\.(?:project|root)\(\)/;
const TEXT_ID_IN_RUST = /\btext\("([^"]+)"\)/g;
const TEXT_ID_IN_SCRIPT = /"([a-z][a-z0-9]*(?:\.[a-z0-9]+)+)"|\bstrings\.(\w+)/g;
const KEY_NAME_PREFIX = "a11y.key.";
const MOST_SCREENSHOTS = 5;
const MOST_SCREENSHOT_BYTES = 1024 * 1024;
const LONGEST_SCREENSHOT_SIDE_PX = 4096;
const LONGEST_ALT = 300;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_WIDTH_AT = 16;
const PNG_HEIGHT_AT = 20;

const readPackageFile = (name) => readFileSync(new URL(name, PACKAGE_FOLDER), "utf8");
const readPageFile = (name) => readFileSync(new URL(name, WEB_FOLDER), "utf8");
const pageFilesEndingWith = (extension) => readdirSync(WEB_FOLDER).filter((name) => name.endsWith(extension));
const sourceFiles = () =>
  readdirSync(SOURCE_FOLDER).map((name) => ({ name, code: readFileSync(new URL(name, SOURCE_FOLDER), "utf8") }));
const sortedUnique = (values) => [...new Set(values)].sort();

function readManifest() {
  const tables = [{ name: "", values: {} }];
  for (const line of readPackageFile("plugin.toml").split("\n").filter(Boolean)) {
    const header = line.match(TABLE_HEADER);
    if (header) {
      tables.push({ name: header[1], values: {} });
      continue;
    }
    const [, key, value] = line.match(TABLE_VALUE);
    tables.at(-1).values[key.replaceAll('"', "")] = JSON.parse(value);
  }
  return tables;
}

const manifestTable = (name) => readManifest().find((table) => table.name === name)?.values;

test("nothing runs when the IDE starts", () => {
  const contributions = readManifest().filter(({ name }) => name.startsWith("contributes"));
  assert.deepEqual(manifestTable("").activation, ["on-event:action-performed"]);
  assert.deepEqual(
    contributions.map(({ name }) => name),
    ["contributes.overlays", "contributes.views", "contributes.commands", "contributes.settings"],
  );
  assert.equal(manifestTable("contributes.overlays").when, "plugin.d2a8k3u.key-promoter.card && !popupOpen");
  assert.deepEqual(manifestTable("contributes.views"), {
    id: "overview",
    title: "Key Promoter",
    icon: "keyboard",
    location: "right",
    web: "web/overview.html",
  });
});

test("people who miss Key Promoter X find the plugin", () => {
  assert.match(manifestTable("").description, /Key Promoter X/);
});

test("screenshots are ones the marketplace takes", () => {
  const screenshots = readManifest()
    .filter(({ name }) => name === "screenshots")
    .map(({ values }) => values);
  assert.ok(screenshots.length >= 2 && screenshots.length <= MOST_SCREENSHOTS, `${screenshots.length} screenshots`);
  assert.equal(new Set(screenshots.map(({ path }) => path)).size, screenshots.length);
  for (const { path, alt } of screenshots) {
    const picture = readFileSync(new URL(path, PACKAGE_FOLDER));
    const [width, height] = [picture.readUInt32BE(PNG_WIDTH_AT), picture.readUInt32BE(PNG_HEIGHT_AT)];
    assert.deepEqual(picture.subarray(0, PNG_SIGNATURE.length), PNG_SIGNATURE, path);
    assert.ok(picture.length <= MOST_SCREENSHOT_BYTES, `${path} has ${picture.length} bytes`);
    assert.ok(Math.max(width, height) <= LONGEST_SCREENSHOT_SIDE_PX, `${path} is ${width} × ${height}`);
    assert.ok(alt.length >= 1 && alt.length <= LONGEST_ALT, `${path} has an alt of ${alt.length} characters`);
  }
});

test("asks for three permissions and explains the project one", () => {
  assert.deepEqual(manifestTable("capabilities").required, ["events.input", "storage", "project.read"]);
  assert.match(manifestTable("capabilities.reasons")["project.read"], LETTER);
});

test("calls only the host functions it needs", () => {
  const sources = sourceFiles();
  assert.deepEqual(sortedUnique(sources.flatMap(({ code }) => code.match(HOST_USE) ?? [])), HOST_CALLS);
  assert.deepEqual(
    sources.filter(({ code }) => PROJECT_READ.test(code)).map(({ name }) => name),
    ["screen.rs"],
  );
});

test("every text is used and every used text exists", () => {
  const strings = JSON.parse(readPackageFile("locales/en.json"));
  const isSpokenKey = (id) =>
    id.startsWith(KEY_NAME_PREFIX) && spokenKeys([[id.slice(KEY_NAME_PREFIX.length)]], strings) === strings[id];
  const namedInRust = sourceFiles().flatMap(({ code }) => [...code.matchAll(TEXT_ID_IN_RUST)]);
  const namedInScripts = pageFilesEndingWith(".js").flatMap((name) => [
    ...readPageFile(name).matchAll(TEXT_ID_IN_SCRIPT),
  ]);
  const namedIds = [...namedInRust, ...namedInScripts].map(([, quoted, property]) => quoted ?? property);
  assert.deepEqual(
    sortedUnique(namedIds),
    Object.keys(strings)
      .filter((id) => !isSpokenKey(id))
      .sort(),
  );
});

test("every language file has the texts of the English one", () => {
  const differences = (strings, english) => ({
    missing: Object.keys(english).filter((id) => !Object.hasOwn(strings, id)),
    extra: Object.keys(strings).filter((id) => !Object.hasOwn(english, id)),
  });
  const readTexts = (name) => JSON.parse(readPackageFile(`locales/${name}`));

  assert.deepEqual(differences({ title: "Karty", old: "Staré" }, { title: "Cards", play: "Play" }), {
    missing: ["play"],
    extra: ["old"],
  });
  for (const name of readdirSync(new URL("locales/", PACKAGE_FOLDER))) {
    assert.deepEqual(differences(readTexts(name), readTexts("en.json")), { missing: [], extra: [] }, name);
  }
});

test("scripts hold no visible text", () => {
  const visibleTexts = (code) => (code.match(SCRIPT_STRING) ?? []).filter((text) => VISIBLE_WORD.test(text));

  assert.deepEqual(visibleTexts('show("Save it", "Escape", `${count} Rows`, "save");'), [
    '"Save it"',
    "`${count} Rows`",
  ]);
  for (const name of pageFilesEndingWith(".js")) assert.deepEqual(visibleTexts(readPageFile(name)), [], name);
});

test("settings have the defaults the plugin expects", () => {
  const { properties } = JSON.parse(readPackageFile(manifestTable("contributes.settings").schema));
  const settings = Object.entries(properties).map(([key, { type, title, default: value }]) => [key, type, title, value]);
  assert.deepEqual(settings, [
    ["cards", "boolean", "Show cards", true],
    ["reduceMotion", "boolean", "Reduce motion", false],
  ]);
});

test("the command in the manifest is the one the plugin runs", () => {
  const [, runId] = readFileSync(new URL("lib.rs", SOURCE_FOLDER), "utf8").match(/const MUTE_LAST: &str = "([^"]+)"/);
  assert.equal(manifestTable("contributes.commands")?.id, runId);
});

test("ships one card design", () => {
  assert.deepEqual(readdirSync(WEB_FOLDER).sort(), SHIPPED_FILES);
});

test("pages hold no visible text", () => {
  for (const page of PAGES) {
    const html = readPageFile(page);
    assert.match(html, /<title><\/title>/, page);
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ""), LETTER, page);
    for (const [attribute, ...values] of html.matchAll(SPOKEN_ATTRIBUTE)) {
      assert.doesNotMatch(values.join(""), LETTER, `${page}:${attribute}`);
    }
  }
});

test("pages run no inline script", () => {
  for (const page of PAGES) {
    const html = readPageFile(page);
    const scripts = html.match(/<script\b[^>]*>/gi);
    assert.ok(scripts, page);
    for (const script of scripts) assert.match(script, /\ssrc="[^"]+"/, page);
    assert.doesNotMatch(html, /<[^>]*\son\w+\s*=/i, page);
  }
});

test("scripts never write HTML or reach the network", () => {
  const scripts = pageFilesEndingWith(".js");
  assert.ok(scripts.includes("card.js"));
  for (const script of scripts) assert.doesNotMatch(readPageFile(script), HTML_OR_NETWORK_CALL, script);
});

test("styles use tokens", () => {
  const styles = pageFilesEndingWith(".css");
  assert.ok(styles.includes("parts.css"));
  for (const style of styles) {
    const css = readPageFile(style);
    const rules = style === "parts.css" ? css.replace(TOKEN_BLOCK, "") : css;
    assert.doesNotMatch(rules, RAW_COLOR, style);
  }
});

test("a key moves for as long as the timeline expects", () => {
  assert.match(readPageFile("parts.css"), new RegExp(`--kp-dur-press: ${KEY_PRESS_MS}ms;`));
});
