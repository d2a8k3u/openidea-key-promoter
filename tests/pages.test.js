import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { KEY_PRESS_MS } from "../web/view.js";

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
  /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|\bfetch\b|XMLHttpRequest/;
const RAW_COLOR = /#[0-9a-f]{3,8}\b|\brgba?\(/i;
const TOKEN_BLOCK = /^:root[^{]*\{[^}]*\}/gm;

const readPageFile = (name) => readFileSync(new URL(name, WEB_FOLDER), "utf8");
const pageFilesEndingWith = (extension) => readdirSync(WEB_FOLDER).filter((name) => name.endsWith(extension));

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
