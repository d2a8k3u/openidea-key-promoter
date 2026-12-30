import {
  countText,
  fill,
  layoutFor,
  leftAfterHover,
  messageText,
  pressTimeline,
  readCard,
  spokenKeys,
  statusText,
} from "./view.js";

const MUTE_ANSWER_LIMIT_MS = 2000;
const ERROR_VISIBLE_MIN_MS = 4000;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const ICON_LINES = {
  learned: "M3 7.5 6 10.5 11.5 4",
  error: "M7 3.25v4.5M7 10.25v.5",
};

const { openidea } = window;
const slots = Object.fromEntries(
  [...document.querySelectorAll("[data-slot]")].map((element) => [element.dataset.slot, element]),
);

let isStarted = false;
let card = null;
let isShown = false;
let isPointerInside = false;
let leftMs = 0;
let countdownStartedAt = 0;
let hideTimer = null;
let muteTimer = null;

const send = (message) => openidea.postMessage(JSON.stringify(message));

function createElement(tag, className, text = "") {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function createIcon(name) {
  const icon = document.createElementNS(SVG_NAMESPACE, "svg");
  icon.setAttribute("class", `icon ${name}`);
  icon.setAttribute("viewBox", "0 0 14 14");
  icon.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(SVG_NAMESPACE, "path");
  line.setAttribute("d", ICON_LINES[name]);
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-width", "1.75");
  line.setAttribute("stroke-linecap", "round");
  line.setAttribute("stroke-linejoin", "round");
  icon.append(line);
  return icon;
}

function createKey(label, { downMs, upMs }) {
  const key = createElement("kbd", "key");
  key.append(createElement("span", "face", label));
  key.style.setProperty("--kp-down-at", `${downMs}ms`);
  if (upMs !== null) key.style.setProperty("--kp-up-at", `${upMs}ms`);
  return key;
}

function createStrokes({ strokes, joiner, strings }, staysDown) {
  const timeline = pressTimeline(strokes, !staysDown);
  return strokes.map((labels, strokeIndex) => {
    const stroke = createElement("span", "stroke");
    if (strokeIndex > 0) stroke.append(createElement("span", "then", strings["keys.then"]));
    const presses = timeline.filter((press) => press.stroke === strokeIndex);
    labels.forEach((label, keyIndex) => {
      if (joiner && keyIndex > 0) stroke.append(createElement("span", "plus", strings["keys.plus"]));
      stroke.append(createKey(label, presses[keyIndex]));
    });
    return stroke;
  });
}

function createCells({ streak, goal }) {
  return Array.from({ length: goal }, (_, index) => createElement("span", index < streak ? "cell filled" : "cell"));
}

function setMessage(text, iconName) {
  slots.message.replaceChildren(...(iconName ? [createIcon(iconName)] : []), text);
}

function setSaving(isSaving) {
  if (isSaving) slots.mute.setAttribute("aria-disabled", "true");
  else slots.mute.removeAttribute("aria-disabled");
}

function fillSlots() {
  const { kind, title, strokes, strings, goal, intro, motion } = card;
  const isLearned = kind === "learned";
  const staysDown = kind !== "tip";
  document.title = strings["card.title"];
  slots.card.dataset.kind = kind;
  slots.keys.classList.toggle("down", staysDown);
  slots.keys.classList.toggle("moving", motion);
  slots.keys.setAttribute("aria-label", spokenKeys(strokes, strings));
  slots.keys.replaceChildren(...createStrokes(card, staysDown));
  slots.name.textContent = title;
  setMessage(messageText(card), isLearned ? "learned" : null);
  slots.meter.replaceChildren(...createCells(card));
  slots.count.textContent = countText(card);
  slots.intro.textContent = fill(strings.intro, { goal });
  slots.intro.hidden = !intro;
  slots.mute.textContent = strings["mute.action"];
  slots.mute.hidden = isLearned;
  setSaving(false);
}

function runCountdown() {
  if (!isShown || isPointerInside || muteTimer !== null || hideTimer !== null) return;
  countdownStartedAt = performance.now();
  hideTimer = setTimeout(close, leftMs);
}

function pauseCountdown() {
  if (hideTimer === null) return;
  clearTimeout(hideTimer);
  hideTimer = null;
  leftMs = leftAfterHover(leftMs, performance.now() - countdownStartedAt);
}

function hide() {
  clearTimeout(hideTimer);
  clearTimeout(muteTimer);
  hideTimer = null;
  muteTimer = null;
  card = null;
  isShown = false;
  slots.card.classList.remove("shown");
  slots.status.textContent = "";
}

function show() {
  isShown = true;
  leftMs = card.remainingMs;
  slots.card.classList.add("shown");
  slots.status.textContent = statusText(card);
  send({ type: "shown", id: card.id });
  runCountdown();
}

function close() {
  const { id } = card;
  hide();
  send({ type: "closed", id });
}

function refuse() {
  hide();
  send({ type: "unreadable" });
}

async function fitFrame() {
  const fittedCard = card;
  const { width, height } = document.body.getBoundingClientRect();
  const isPlaced = await openidea.overlay.place({ width: Math.ceil(width), height: Math.ceil(height) }).then(
    () => true,
    () => false,
  );
  if (card !== fittedCard) return false;
  if (!isPlaced) refuse();
  return isPlaced;
}

async function present(nextCard) {
  hide();
  card = nextCard;
  fillSlots();
  if (await fitFrame()) show();
}

function mute() {
  if (muteTimer !== null) return;
  pauseCountdown();
  setSaving(true);
  muteTimer = setTimeout(failMute, MUTE_ANSWER_LIMIT_MS);
  send({ type: "mute", id: card.id });
}

function failMute() {
  clearTimeout(muteTimer);
  muteTimer = null;
  setSaving(false);
  const errorText = card.strings["mute.error"];
  setMessage(errorText, "error");
  slots.status.textContent = errorText;
  leftMs = Math.max(ERROR_VISIBLE_MIN_MS, card.remainingMs);
  runCountdown();
  fitFrame();
}

function settleMute({ id, ok }) {
  if (!isShown || id !== card.id) return;
  if (ok === true) close();
  else if (muteTimer !== null) failMute();
}

function readMessage(text) {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

function receive(text) {
  const message = readMessage(text);
  if (message.type === "none") return hide();
  if (message.type === "muted") return settleMute(message);
  const nextCard = readCard(text);
  if (nextCard === null) return refuse();
  present(nextCard);
}

function start() {
  if (isStarted) return;
  isStarted = true;
  document.body.dataset.layout = layoutFor(window.innerWidth);
  send({ type: "ready" });
}

document.addEventListener("mousedown", (event) => event.preventDefault());
document.addEventListener("contextmenu", (event) => event.preventDefault());
slots.card.addEventListener("pointerenter", () => {
  isPointerInside = true;
  pauseCountdown();
});
slots.card.addEventListener("pointerleave", () => {
  isPointerInside = false;
  runCountdown();
});
slots.mute.addEventListener("click", mute);

openidea.onMessage(receive);
openidea.onThemeChange(start);
if (openidea.theme) start();
