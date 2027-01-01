export const KEY_PRESS_MS = 140;
export const SAVE_ANSWER_LIMIT_MS = 2000;

const KEY_STEP_MS = 200;
const PRESSED_LIMIT_MS = 220;
const COUNTDOWN_STEP_MS = 500;
const MIN_LEFT_AFTER_HOVER_MS = 1000;
const WIDE_FRAME_MIN_PX = 640;
const PLACEHOLDER = /\{(\w+)\}/g;

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const ICON_LINES = {
  learned: "M3 7.5 6 10.5 11.5 4",
  error: "M7 3.25v4.5M7 10.25v.5",
};

const CARD_MESSAGE_TYPES = ["card", "pressed"];
const CARD_KINDS = ["tip", "praise", "learned"];
const WHOLE_NUMBER_FIELDS = ["id", "misses", "streak", "goal", "remainingMs"];
const BOOLEAN_FIELDS = ["joiner", "intro", "motion"];
const CARD_TEXT_IDS = [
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

const OVERVIEW_WEEKS = 8;
const OVERVIEW_LISTS = ["missed", "learned", "muted"];
const MAC_SAMPLE_KEYS = { strokes: [["⇧", "⌘", "O"]], joiner: false };
const OTHER_SAMPLE_KEYS = { strokes: [["Ctrl", "Shift", "N"]], joiner: true };
const OVERVIEW_TEXT_IDS = [
  "card.title",
  "tip.first",
  "progress.count",
  "intro",
  "mute.error",
  "keys.then",
  "keys.plus",
  "overview.empty.title",
  "overview.empty.note",
  "overview.sample.title",
  "overview.play",
  "overview.weeks.title",
  "overview.weeks.note",
  "overview.week.current",
  "overview.week.count",
  "overview.week.empty",
  "overview.missed.title",
  "overview.missed.note",
  "overview.missed.none",
  "overview.clicks",
  "overview.learned.title",
  "overview.learned.note",
  "overview.muted.title",
  "overview.muted.note",
  "overview.mute",
  "overview.unmute",
  "overview.all",
  "overview.reset",
  "overview.reset.question",
  "overview.reset.cancel",
  "overview.reset.confirm",
  "a11y.week",
  "a11y.uses",
  "a11y.mute",
  "a11y.unmute",
  "a11y.muted",
  "a11y.unmuted",
  "a11y.reset",
];

const isObject = (value) => typeof value === "object" && value !== null;
const isNonEmptyText = (value) => typeof value === "string" && value !== "";
const isNonEmptyListOf = (isItem, value) => Array.isArray(value) && value.length > 0 && value.every(isItem);
const isStroke = (value) => isNonEmptyListOf(isNonEmptyText, value);
const isWholeNumber = (value) => Number.isSafeInteger(value) && value >= 0;
const hasTexts = (strings, ids) => isObject(strings) && ids.every((id) => typeof strings[id] === "string");

function isCard(value) {
  return (
    isObject(value) &&
    CARD_KINDS.includes(value.kind) &&
    isNonEmptyText(value.title) &&
    isNonEmptyListOf(isStroke, value.strokes) &&
    WHOLE_NUMBER_FIELDS.every((field) => isWholeNumber(value[field])) &&
    value.streak <= value.goal &&
    BOOLEAN_FIELDS.every((field) => typeof value[field] === "boolean") &&
    hasTexts(value.strings, CARD_TEXT_IDS)
  );
}

function isWeek(value) {
  return (
    isObject(value) &&
    isWholeNumber(value.startMs) &&
    isWholeNumber(value.keys) &&
    isWholeNumber(value.total) &&
    value.keys <= value.total
  );
}

function isShortcutRow(value, goal) {
  return (
    isObject(value) &&
    isNonEmptyText(value.action) &&
    isNonEmptyText(value.title) &&
    isNonEmptyListOf(isStroke, value.strokes) &&
    typeof value.joiner === "boolean" &&
    isWholeNumber(value.misses) &&
    isWholeNumber(value.streak) &&
    value.streak <= goal
  );
}

function isOverview(value) {
  const isRow = (row) => isShortcutRow(row, value.goal);
  return (
    hasTexts(value.strings, OVERVIEW_TEXT_IDS) &&
    isWholeNumber(value.goal) &&
    typeof value.motion === "boolean" &&
    isNonEmptyListOf(isWeek, value.weeks) &&
    value.weeks.length === OVERVIEW_WEEKS &&
    OVERVIEW_LISTS.every((list) => Array.isArray(value[list]) && value[list].every(isRow))
  );
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function readCard(text) {
  const message = parseJson(text);
  return isObject(message) && CARD_MESSAGE_TYPES.includes(message.type) && isCard(message.card) ? message.card : null;
}

export function readOverview(text) {
  const message = parseJson(text);
  return isObject(message) && message.type === "overview" && isOverview(message) ? message : null;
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

export function pressedTimeline(strokes) {
  return strokes.flatMap((labels, stroke) => {
    const downMs = PRESSED_LIMIT_MS - KEY_PRESS_MS + stroke * KEY_STEP_MS;
    return labels.map((_, key) => ({ stroke, key, downMs, upMs: null }));
  });
}

export function leftAfterHover(leftMs) {
  return Math.max(MIN_LEFT_AFTER_HOVER_MS, leftMs);
}

export function countdownStep(leftMs) {
  const stepMs = Math.min(COUNTDOWN_STEP_MS, leftMs);
  return { stepMs, reportedMs: Math.ceil(leftMs - stepMs) };
}

export function usesText({ keys, total }, strings) {
  return total === 0 ? strings["overview.week.empty"] : fill(strings["overview.week.count"], { keys, total });
}

export function visibleWeeks(weeks) {
  const thisWeek = weeks.length - 1;
  const firstUsedWeek = weeks.findIndex(({ total }) => total > 0);
  return weeks
    .map((week, index) => ({ ...week, isCurrent: index === thisWeek }))
    .slice(firstUsedWeek === -1 ? thisWeek : firstUsedWeek)
    .reverse();
}

export function weekLabel({ startMs, isCurrent }, strings, language) {
  if (isCurrent) return strings["overview.week.current"];
  const format = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "UTC" });
  return format.format(new Date(startMs));
}

export function orderRows(list, rows, language) {
  const { compare } = new Intl.Collator(language);
  const byTitle = (a, b) => compare(a.title, b.title) || (a.action < b.action ? -1 : 1);
  const byMissesThenTitle = (a, b) => b.misses - a.misses || byTitle(a, b);
  return [...rows].sort(list === "missed" ? byMissesThenTitle : byTitle);
}

export function isEmptyOverview(overview) {
  return OVERVIEW_LISTS.every((list) => overview[list].length === 0);
}

export function sampleCard({ strings, goal, motion }, isMac) {
  return {
    ...(isMac ? MAC_SAMPLE_KEYS : OTHER_SAMPLE_KEYS),
    kind: "tip",
    title: strings["overview.sample.title"],
    misses: 1,
    streak: 0,
    goal,
    intro: true,
    motion,
    strings,
  };
}

export function requestOutcome({ type, action }, overview) {
  const isIn = (list) => overview[list].some((row) => row.action === action);
  if (type === "reset") return isEmptyOverview(overview) ? "saved" : "waiting";
  if (type === "unmute") {
    if (isIn("muted")) return "waiting";
    return isIn("missed") || isIn("learned") ? "saved" : "obsolete";
  }
  if (isIn("muted")) return "saved";
  return isIn("missed") ? "waiting" : "obsolete";
}

export function neighboursOf(items, item) {
  const index = items.indexOf(item);
  return index === -1 ? [] : [...items.slice(index + 1), ...items.slice(0, index).reverse()];
}

export function layoutFor(frameWidth) {
  return frameWidth >= WIDE_FRAME_MIN_PX ? "wide" : "narrow";
}

export function whenThemed(openidea, start) {
  let isStarted = false;
  const startOnce = () => {
    if (isStarted) return;
    isStarted = true;
    start();
  };
  openidea.onThemeChange(startOnce);
  if (openidea.theme) startOnce();
}

export function createElement(tag, className = "", text = "") {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function createIcon(name) {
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

export function createStrokes({ strokes, joiner, strings }, timeline) {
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

export function createCells({ streak, goal }) {
  return Array.from({ length: goal }, (_, index) => createElement("span", index < streak ? "cell filled" : "cell"));
}

export function setSaving(button, isSaving) {
  if (isSaving) button.setAttribute("aria-disabled", "true");
  else button.removeAttribute("aria-disabled");
}
