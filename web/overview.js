import {
  countText,
  createCells,
  createElement,
  createIcon,
  createStrokes,
  fill,
  isEmptyOverview,
  messageText,
  neighboursOf,
  orderRows,
  parseJson,
  pressTimeline,
  readOverview,
  requestOutcome,
  SAVE_ANSWER_LIMIT_MS,
  sampleCard,
  setSaving,
  spokenKeys,
  usesText,
  visibleWeeks,
  weekLabel,
  whenThemed,
} from "./view.js";

const KEYS_STAY_DOWN_MS = 1000;
const ROWS_AT_FIRST = 10;
const ROW_REQUESTS = { missed: "mute", muted: "unmute" };
const SAVED_TEXT_IDS = { mute: "a11y.muted", unmute: "a11y.unmuted", reset: "a11y.reset" };

const { openidea } = window;
const language = document.documentElement.lang;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const isMac = navigator.platform.startsWith("Mac");
const slots = Object.fromEntries(
  [...document.querySelectorAll("[data-slot]")].map((element) => [element.dataset.slot, element]),
);
const openLists = new Set();
const requests = new Map();

let overview = null;
let isAskingReset = false;
let playTimer = null;
let isShown = true;
let isAskWanted = false;
let questionTimer = null;

const send = (message) => openidea.postMessage(JSON.stringify(message));
const textOf = (id, values = {}) => fill(overview.strings[id], values);
const requestKey = ({ type, action = "" }) => `${type}:${action}`;
const RESET_KEY = requestKey({ type: "reset" });
const isSaving = (key) => requests.get(key)?.status === "saving";

const controlsByName = () =>
  new Map([...slots.content.querySelectorAll("[data-control]")].map((element) => [element.dataset.control, element]));
const focusControl = (name) => controlsByName().get(name).focus();

function announce(text) {
  slots.status.textContent = text;
}

function makeFocusTarget(element, name) {
  element.tabIndex = -1;
  element.dataset.control = name;
}

function createButton(name, label, onPress) {
  const button = createElement("button", "button", label);
  button.type = "button";
  button.tabIndex = 0;
  button.dataset.control = name;
  button.addEventListener("click", onPress);
  return button;
}

function paintRequest(holder) {
  const status = requests.get(holder.dataset.request)?.status;
  for (const button of holder.querySelectorAll("button")) setSaving(button, status === "saving");
  holder.querySelector(".message")?.remove();
  if (status !== "failed") return;
  const message = createElement("p", "message");
  message.append(createIcon("error"), textOf("mute.error"));
  holder.append(message);
}

function repaintRequest(key) {
  const holders = [...slots.content.querySelectorAll("[data-request]")];
  const holder = holders.find(({ dataset }) => dataset.request === key);
  if (holder) paintRequest(holder);
}

function failRequest(key) {
  requests.set(key, { ...requests.get(key), status: "failed" });
  repaintRequest(key);
  announce(textOf("mute.error"));
}

function request(message, title = "") {
  const key = requestKey(message);
  if (isSaving(key)) return;
  const timer = setTimeout(() => failRequest(key), SAVE_ANSWER_LIMIT_MS);
  requests.set(key, { ...message, title, timer, status: "saving" });
  repaintRequest(key);
  announce("");
  send(message);
}

function settleRequests() {
  const savedTexts = [];
  for (const [key, { type, action, title, timer }] of requests) {
    const outcome = requestOutcome({ type, action }, overview);
    if (outcome === "waiting") continue;
    clearTimeout(timer);
    requests.delete(key);
    if (outcome === "saved") savedTexts.push(textOf(SAVED_TEXT_IDS[type], { title }));
  }
  return savedTexts;
}

function createSection(name, total = null) {
  const section = createElement("section", name);
  const heading = createElement("h2", "", textOf(`overview.${name}.title`));
  heading.id = `${name}-title`;
  if (total !== null) heading.append(" ", createElement("span", "total", total));
  section.setAttribute("aria-labelledby", heading.id);
  section.append(heading);
  return { section, heading };
}

function createKeys(shortcut) {
  const keys = createElement("div", "keys");
  keys.setAttribute("role", "img");
  keys.setAttribute("aria-label", spokenKeys(shortcut.strokes, shortcut.strings));
  keys.append(...createStrokes(shortcut, pressTimeline(shortcut.strokes, true)));
  return keys;
}

function createMeter(progress) {
  const meter = createElement("span", "meter");
  meter.setAttribute("aria-hidden", "true");
  meter.append(...createCells(progress));
  return meter;
}

function playKeys(keys, sample) {
  const moves = sample.motion && !reducedMotion.matches;
  clearTimeout(playTimer);
  keys.replaceChildren(...createStrokes(sample, pressTimeline(sample.strokes, true)));
  keys.classList.toggle("moving", moves);
  keys.classList.toggle("down", !moves);
  if (!moves) playTimer = setTimeout(() => keys.classList.remove("down"), KEYS_STAY_DOWN_MS);
}

function createSampleCard(sample) {
  const card = createElement("div", "card shown");
  const tray = createElement("div", "tray");
  const keys = createKeys(sample);
  const text = createElement("div", "text");
  const foot = createElement("div", "foot");
  tray.append(keys, createMeter(sample));
  text.append(createElement("p", "name", sample.title), createElement("p", "message", messageText(sample)));
  foot.append(
    createElement("span", "count", countText(sample)),
    createButton("play", textOf("overview.play"), () => playKeys(keys, sample)),
  );
  card.append(tray, text);
  if (sample.intro) card.append(createElement("p", "intro", fill(sample.strings.intro, { goal: sample.goal })));
  card.append(foot);
  return card;
}

function createEmptySection() {
  const { section, heading } = createSection("empty");
  makeFocusTarget(heading, "empty");
  section.append(
    createElement("p", "note", textOf("overview.empty.note")),
    createSampleCard(sampleCard(overview, isMac)),
  );
  return section;
}

function createBarCell({ keys, total }) {
  const cell = createElement("td", "bar");
  const track = createElement("span", "track");
  cell.setAttribute("aria-hidden", "true");
  if (keys > 0) {
    const share = createElement("span", "share");
    share.style.width = `${(100 * keys) / total}%`;
    track.append(share);
  }
  cell.append(track);
  return cell;
}

function createWeekLine(week) {
  const line = createElement("tr");
  const label = createElement("th", "", weekLabel(week, overview.strings, language));
  label.scope = "row";
  if (week.total === 0) {
    const unused = createElement("td", "unused", usesText(week, overview.strings));
    unused.colSpan = 2;
    line.append(label, unused);
  } else {
    line.append(label, createBarCell(week), createElement("td", "uses", usesText(week, overview.strings)));
  }
  return line;
}

function createSpokenHead() {
  const head = createElement("thead");
  const line = head.insertRow();
  const [week, bar, uses] = [textOf("a11y.week"), "", textOf("a11y.uses")].map((text) => {
    const cell = createElement("th");
    cell.scope = "col";
    cell.append(createElement("span", "spoken", text));
    return cell;
  });
  bar.setAttribute("aria-hidden", "true");
  line.append(week, bar, uses);
  return head;
}

function createWeeksSection() {
  const { section, heading } = createSection("weeks");
  const table = createElement("table");
  const lines = createElement("tbody");
  table.setAttribute("aria-labelledby", heading.id);
  lines.append(...visibleWeeks(overview.weeks).map(createWeekLine));
  table.append(createSpokenHead(), lines);
  section.append(createElement("p", "note", textOf("overview.weeks.note")), table);
  return section;
}

function createProgress({ streak, misses }) {
  const progress = { strings: overview.strings, goal: overview.goal, streak };
  const line = createElement("div", "progress");
  line.append(
    createMeter(progress),
    createElement("span", "count", countText(progress)),
    createElement("span", "clicks", textOf("overview.clicks", { misses })),
  );
  return line;
}

function createRequestButton(message, title) {
  const button = createButton(requestKey(message), textOf(`overview.${message.type}`), () => request(message, title));
  button.setAttribute("aria-label", textOf(`a11y.${message.type}`, { title }));
  return button;
}

function createRow(list, row) {
  const { action, title, strokes, joiner } = row;
  const item = createElement("li", "row");
  const name = createElement("p", "name");
  name.append(...(list === "learned" ? [createIcon("learned")] : []), title);
  item.append(name, createKeys({ strokes, joiner, strings: overview.strings }));
  if (list === "missed") item.append(createProgress(row));
  if (Object.hasOwn(ROW_REQUESTS, list)) {
    const message = { type: ROW_REQUESTS[list], action };
    item.dataset.request = requestKey(message);
    item.append(createRequestButton(message, title));
    paintRequest(item);
  }
  return item;
}

function createRowsWithShowAll(list) {
  const rows = orderRows(list, overview[list], language);
  const items = createElement("ul", "rows");
  items.setAttribute("role", "list");
  const addRows = (part) => items.append(...part.map((row) => createRow(list, row)));
  const addRest = () => {
    addRows(rows.slice(ROWS_AT_FIRST));
    makeFocusTarget(items.children[ROWS_AT_FIRST], `rest:${list}`);
  };
  addRows(rows.slice(0, ROWS_AT_FIRST));
  if (rows.length <= ROWS_AT_FIRST) return [items];
  if (openLists.has(list)) {
    addRest();
    return [items];
  }
  const showAll = createButton(`all:${list}`, textOf("overview.all", { total: rows.length }), () => {
    openLists.add(list);
    showAll.remove();
    addRest();
    focusControl(`rest:${list}`);
  });
  return [items, showAll];
}

function createListSection(list) {
  const { section } = createSection(list, overview[list].length);
  const note = createElement("p", "note", textOf(`overview.${list}.note`, { goal: overview.goal }));
  section.append(note, ...createRowsWithShowAll(list));
  return section;
}

function createNoneMissedSection() {
  const { section } = createSection("missed", 0);
  const note = createElement("p", "note");
  note.append(...(overview.learned.length > 0 ? [createIcon("learned")] : []), textOf("overview.missed.none"));
  section.append(note);
  return section;
}

function createMissedSection() {
  const section = overview.missed.length > 0 ? createListSection("missed") : createNoneMissedSection();
  makeFocusTarget(section.querySelector("h2"), "missed");
  return section;
}

function showReset(isAsking) {
  isAskingReset = isAsking;
  slots.content.querySelector(".reset").replaceChildren(createResetControl());
}

function askReset() {
  showReset(true);
  focusControl("cancel");
}

function cancelReset() {
  if (isSaving(RESET_KEY)) return;
  requests.delete(RESET_KEY);
  announce("");
  showReset(false);
  focusControl("reset");
}

function createResetQuestion() {
  const question = createElement("div", "question");
  const text = createElement("p", "", textOf("overview.reset.question"));
  const choices = createElement("div", "choices");
  text.id = "reset-question";
  question.setAttribute("role", "group");
  question.setAttribute("aria-labelledby", text.id);
  question.dataset.request = RESET_KEY;
  choices.append(
    createButton("cancel", textOf("overview.reset.cancel"), cancelReset),
    createButton("confirm", textOf("overview.reset.confirm"), () => request({ type: "reset" })),
  );
  question.append(text, choices);
  question.addEventListener("keydown", ({ key }) => {
    if (key === "Escape") cancelReset();
  });
  paintRequest(question);
  return question;
}

function createResetControl() {
  return isAskingReset ? createResetQuestion() : createButton("reset", textOf("overview.reset"), askReset);
}

function createResetHolder() {
  const holder = createElement("div", "reset");
  holder.append(createResetControl());
  return holder;
}

function createContent() {
  if (isEmptyOverview(overview)) return [createEmptySection()];
  const listsWithRows = ["learned", "muted"].filter((list) => overview[list].length > 0);
  return [createWeeksSection(), createMissedSection(), ...listsWithRows.map(createListSection), createResetHolder()];
}

function rowControlsNextTo(name, { missed, muted }) {
  return Object.entries({ missed, muted }).flatMap(([list, rows]) => {
    const names = orderRows(list, rows, language).map(({ action }) => requestKey({ type: ROW_REQUESTS[list], action }));
    return neighboursOf(names, name);
  });
}

function restoreFocus(name, previousOverview) {
  const controls = controlsByName();
  if (controls.has(name)) {
    controls.get(name).focus({ preventScroll: true });
    return;
  }
  const nextName = rowControlsNextTo(name, previousOverview).find((neighbour) => controls.has(neighbour));
  controls.get(nextName ?? (isEmptyOverview(overview) ? "empty" : "missed")).focus();
}

function ask() {
  isAskWanted = questionTimer !== null;
  if (isAskWanted) return;
  questionTimer = setTimeout(closeQuestion, SAVE_ANSWER_LIMIT_MS);
  send({ type: "ready" });
}

function closeQuestion() {
  clearTimeout(questionTimer);
  questionTimer = null;
  if (isAskWanted) ask();
}

function followVisibility(entries) {
  const wasShown = isShown;
  isShown = entries.at(-1).isIntersecting;
  if (!isShown) isAskWanted = false;
  else if (!wasShown) ask();
}

function refuse() {
  slots.page.hidden = true;
  send({ type: "unreadable" });
}

function draw(nextOverview) {
  const previousOverview = overview;
  const focusedName = document.activeElement?.dataset.control;
  overview = nextOverview;
  const savedTexts = settleRequests();
  if (isEmptyOverview(overview)) isAskingReset = false;
  document.title = textOf("card.title");
  slots.title.textContent = textOf("card.title");
  slots.content.replaceChildren(...createContent());
  slots.page.hidden = false;
  if (focusedName !== undefined) restoreFocus(focusedName, previousOverview);
  if (savedTexts.length > 0) announce(savedTexts.join(", "));
}

function receive(text) {
  if (parseJson(text)?.type === "changed") {
    if (isShown) ask();
    return;
  }
  const nextOverview = readOverview(text);
  if (nextOverview === null) refuse();
  else draw(nextOverview);
  closeQuestion();
}

document.addEventListener("contextmenu", (event) => event.preventDefault());

whenThemed(openidea, () => {
  openidea.onMessage(receive);
  new IntersectionObserver(followVisibility).observe(document.documentElement);
  ask();
});
