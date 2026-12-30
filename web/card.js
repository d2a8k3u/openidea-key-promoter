import {
  countdownStep,
  countText,
  createCells,
  createIcon,
  createStrokes,
  fill,
  layoutFor,
  leftAfterHover,
  messageText,
  parseJson,
  readCard,
  SAVE_ANSWER_LIMIT_MS,
  setSaving,
  spokenKeys,
  statusText,
  whenThemed,
} from "./view.js";

const ERROR_VISIBLE_MIN_MS = 4000;

const { openidea } = window;
const slots = Object.fromEntries(
  [...document.querySelectorAll("[data-slot]")].map((element) => [element.dataset.slot, element]),
);

let card = null;
let lastCardId = null;
let isReady = false;
let isShown = false;
let isPainted = false;
let isPointerInside = false;
let leftMs = 0;
let stepStartedAt = 0;
let paintFrame = null;
let stepTimer = null;
let muteTimer = null;

const send = (message) => openidea.postMessage(JSON.stringify(message));

function setMessage(text, iconName) {
  slots.message.replaceChildren(...(iconName ? [createIcon(iconName)] : []), text);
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
  setSaving(slots.mute, false);
}

const isCountdownHeld = () => isPointerInside || muteTimer !== null;

function startStep() {
  const { stepMs, reportedMs } = countdownStep(leftMs);
  send({ type: "left", id: card.id, ms: reportedMs });
  if (isCountdownHeld()) return;
  stepStartedAt = performance.now();
  stepTimer = setTimeout(() => endStep(stepMs), stepMs);
}

function endStep(stepMs) {
  stepTimer = null;
  leftMs -= stepMs;
  if (leftMs > 0) startStep();
  else close();
}

function runCountdown() {
  if (!isPainted || isCountdownHeld() || stepTimer !== null) return;
  startStep();
}

function pauseCountdown() {
  if (stepTimer === null) return;
  clearTimeout(stepTimer);
  stepTimer = null;
  leftMs -= performance.now() - stepStartedAt;
}

function hide() {
  cancelAnimationFrame(paintFrame);
  clearTimeout(stepTimer);
  clearTimeout(muteTimer);
  paintFrame = null;
  stepTimer = null;
  muteTimer = null;
  card = null;
  isShown = false;
  isPainted = false;
  slots.card.classList.remove("shown");
  slots.status.textContent = "";
}

function show() {
  isShown = true;
  leftMs = card.remainingMs;
  slots.card.classList.add("shown");
  slots.status.textContent = statusText(card);
  paintFrame = requestAnimationFrame(() => {
    paintFrame = requestAnimationFrame(reportPainted);
  });
}

function reportPainted() {
  isPainted = true;
  send({ type: "shown", id: card.id });
  startStep();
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
  setSaving(slots.mute, true);
  muteTimer = setTimeout(failMute, SAVE_ANSWER_LIMIT_MS);
  send({ type: "mute", id: card.id });
}

function failMute() {
  clearTimeout(muteTimer);
  muteTimer = null;
  setSaving(slots.mute, false);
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

function receive(text) {
  if (!isReady) return;
  const message = parseJson(text) ?? {};
  if (message.type === "none") return hide();
  if (message.type === "muted") return settleMute(message);
  const nextCardId = message.card?.id;
  if (Number.isSafeInteger(nextCardId) && nextCardId === lastCardId) return;
  lastCardId = nextCardId;
  const nextCard = readCard(text);
  if (nextCard === null) return refuse();
  present(nextCard);
}

function start() {
  document.body.dataset.layout = layoutFor(window.innerWidth);
  isReady = true;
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
  if (isPainted) leftMs = leftAfterHover(leftMs);
  runCountdown();
});
slots.mute.addEventListener("click", mute);

openidea.onMessage(receive);
whenThemed(openidea, start);
