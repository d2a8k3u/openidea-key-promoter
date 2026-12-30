export const KEY_PRESS_MS = 140;

const KEY_STEP_MS = 200;
const MIN_LEFT_AFTER_HOVER_MS = 1000;
const WIDE_FRAME_MIN_PX = 640;
const PLACEHOLDER = /\{(\w+)\}/g;

const CARD_KINDS = ["tip", "praise", "learned"];
const WHOLE_NUMBER_FIELDS = ["id", "misses", "streak", "goal", "remainingMs"];
const BOOLEAN_FIELDS = ["joiner", "intro", "motion"];
const REQUIRED_TEXT_IDS = [
  "card.title",
  "tip.first",
  "tip.repeat",
  "praise.used",
  "praise.learned",
  "progress.count",
  "intro",
  "mute.action",
  "mute.error",
  "keys.then",
  "keys.plus",
  "a11y.status",
];

const isObject = (value) => typeof value === "object" && value !== null;
const isNonEmptyText = (value) => typeof value === "string" && value !== "";
const isNonEmptyListOf = (isItem, value) => Array.isArray(value) && value.length > 0 && value.every(isItem);
const isStroke = (value) => isNonEmptyListOf(isNonEmptyText, value);
const isWholeNumber = (value) => Number.isSafeInteger(value) && value >= 0;

function isCard(value) {
  return (
    isObject(value) &&
    CARD_KINDS.includes(value.kind) &&
    isNonEmptyText(value.title) &&
    isNonEmptyListOf(isStroke, value.strokes) &&
    WHOLE_NUMBER_FIELDS.every((field) => isWholeNumber(value[field])) &&
    value.streak <= value.goal &&
    BOOLEAN_FIELDS.every((field) => typeof value[field] === "boolean") &&
    isObject(value.strings) &&
    REQUIRED_TEXT_IDS.every((id) => typeof value.strings[id] === "string")
  );
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function readCard(text) {
  const message = parseJson(text);
  return isObject(message) && message.type === "card" && isCard(message.card) ? message.card : null;
}

export function fill(text, values) {
  return text.replace(PLACEHOLDER, (placeholder, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

function messageId({ kind, misses }) {
  if (kind === "praise") return "praise.used";
  if (kind === "learned") return "praise.learned";
  return misses > 1 ? "tip.repeat" : "tip.first";
}

export function messageText(card) {
  return fill(card.strings[messageId(card)], { misses: card.misses });
}

export function countText({ strings, streak, goal }) {
  return fill(strings["progress.count"], { streak, goal });
}

export function spokenKeys(strokes, strings) {
  const spokenKey = (label) => strings[`a11y.key.${label}`] ?? label;
  const spokenStrokes = strokes.map((labels) => labels.map(spokenKey).join(" "));
  return spokenStrokes.join(` ${strings["keys.then"]} `);
}

export function statusText(card) {
  return fill(card.strings["a11y.status"], {
    title: card.title,
    keys: spokenKeys(card.strokes, card.strings),
    count: countText(card),
    message: messageText(card),
  });
}

export function pressTimeline(strokes, release) {
  let strokeStartMs = KEY_STEP_MS;
  return strokes.flatMap((labels, stroke) => {
    const firstDownMs = strokeStartMs;
    const allUpMs = firstDownMs + (labels.length + 1) * KEY_STEP_MS;
    strokeStartMs = allUpMs + KEY_STEP_MS;
    return labels.map((_, key) => ({
      stroke,
      key,
      downMs: firstDownMs + key * KEY_STEP_MS,
      upMs: release ? allUpMs : null,
    }));
  });
}

export function leftAfterHover(remainingMs, elapsedMs) {
  return Math.max(MIN_LEFT_AFTER_HOVER_MS, remainingMs - elapsedMs);
}

export function layoutFor(frameWidth) {
  return frameWidth >= WIDE_FRAME_MIN_PX ? "wide" : "narrow";
}
