import { readFileSync } from "node:fs";

const WEB_FOLDER = new URL("../web/", import.meta.url);
const SLOT = /<\w+[^>]*\sdata-slot="(\w+)"[^>]*>/g;
const HIDDEN_ATTRIBUTE = /\shidden\b/;
const SIMPLE_SELECTOR = /^(?:\[data-(\w+)\]|\.(\w+)|(\w+))$/;
const FRAME_WIDTH_PX = 640;
const CARD_BOX = { width: 344.4, height: 210.2 };
const TICK_MS = 1;

let openedPages = 0;

class FakeTarget {
  #listeners = new Map();
  parent = null;

  addEventListener(type, listener) {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  dispatch(type, details = {}) {
    const event = {
      ...details,
      isPrevented: false,
      preventDefault() {
        this.isPrevented = true;
      },
    };
    this.bubble(type, event);
    return event;
  }

  bubble(type, event) {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
    this.parent?.bubble(type, event);
  }
}

class FakeElement extends FakeTarget {
  #classes = new Set();
  #attributes = new Map();
  #tag;
  #onFocus;
  children = [];
  dataset = {};
  hidden = false;
  box = CARD_BOX;
  removedClasses = [];
  textWrites = [];
  styles = {};
  style = {
    setProperty: (name, value) => {
      this.styles[name] = value;
    },
  };
  classList = {
    add: (name) => this.#classes.add(name),
    remove: (name) => this.#removeClass(name),
    toggle: (name, isOn) => (isOn ? this.#classes.add(name) : this.#removeClass(name)),
    contains: (name) => this.#classes.has(name),
  };

  constructor(tag, onFocus = () => {}) {
    super();
    this.#tag = tag;
    this.#onFocus = onFocus;
  }

  #removeClass(name) {
    if (this.#classes.delete(name)) this.removedClasses.push(name);
  }

  #detachChildren() {
    for (const child of this.children) if (child instanceof FakeElement) child.parent = null;
    this.children = [];
  }

  set className(names) {
    this.#classes = new Set(names.split(" ").filter(Boolean));
  }

  get textContent() {
    return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }

  set textContent(text) {
    this.#detachChildren();
    if (text !== "") this.children = [String(text)];
    this.textWrites.push(String(text));
  }

  append(...children) {
    for (const child of children) {
      if (child instanceof FakeElement) {
        child.remove();
        child.parent = this;
      }
      this.children.push(child instanceof FakeElement ? child : String(child));
    }
  }

  replaceChildren(...children) {
    this.#detachChildren();
    this.append(...children);
  }

  remove() {
    if (this.parent === null) return;
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  insertRow() {
    const line = new FakeElement("tr", this.#onFocus);
    this.append(line);
    return line;
  }

  matches(selector) {
    const [, dataName, className, tag] = selector.match(SIMPLE_SELECTOR);
    if (dataName) return Object.hasOwn(this.dataset, dataName);
    return className ? this.#classes.has(className) : this.#tag === tag;
  }

  querySelectorAll(selector) {
    return this.children
      .filter((child) => child instanceof FakeElement)
      .flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  isShownIn(root) {
    if (this.hidden) return false;
    return this === root || (this.parent?.isShownIn(root) ?? false);
  }

  focus() {
    this.#onFocus(this);
  }

  click() {
    this.dispatch("click");
  }

  setAttribute(name, value) {
    this.#attributes.set(name, value);
  }

  getAttribute(name) {
    return this.#attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.#attributes.delete(name);
  }

  getBoundingClientRect() {
    return this.box;
  }
}

function createDocument(html) {
  const page = new FakeTarget();
  const createdTags = [];
  const body = new FakeElement("body");
  let focused = body;
  const focus = (element) => {
    if (element.isShownIn(body)) focused = element;
  };
  const createElement = (tag) => {
    createdTags.push(tag);
    return new FakeElement(tag, focus);
  };
  const slots = Object.fromEntries(
    [...html.matchAll(SLOT)].map(([tag, name]) => {
      const element = new FakeElement("slot", focus);
      element.dataset.slot = name;
      element.hidden = HIDDEN_ATTRIBUTE.test(tag);
      return [name, element];
    }),
  );
  Object.assign(page, {
    title: "",
    body,
    createdTags,
    documentElement: { lang: "en" },
    querySelectorAll: () => Object.values(slots),
    createElement,
    createElementNS: (_, tag) => createElement(tag),
  });
  Object.defineProperty(page, "activeElement", { get: () => (focused.isShownIn(body) ? focused : body) });
  return { document: page, slots };
}

function createBridge() {
  const sent = [];
  const listeners = { message: null, theme: null };
  return {
    sent,
    listeners,
    openidea: {
      theme: null,
      postMessage: (text) => sent.push(JSON.parse(text)),
      onMessage: (listener) => {
        listeners.message = listener;
      },
      onThemeChange: (listener) => {
        listeners.theme = listener;
      },
    },
  };
}

const asText = (message) => (typeof message === "string" ? message : JSON.stringify(message));

function createFrames() {
  let lastHandle = 0;
  let callbacks = new Map();
  return {
    request: (callback) => {
      lastHandle += 1;
      callbacks.set(lastHandle, callback);
      return lastHandle;
    },
    cancel: (handle) => callbacks.delete(handle),
    paint: () => {
      const due = callbacks;
      callbacks = new Map();
      for (const callback of due.values()) callback();
    },
  };
}

function replaceGlobals(t, values) {
  const originals = Object.keys(values).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  t.after(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
}

function useFakeTime(t) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
}

function passTime(t, durationMs) {
  for (let restMs = durationMs; restMs > 0; restMs -= TICK_MS) t.mock.timers.tick(Math.min(TICK_MS, restMs));
}

async function runPageScript(name) {
  openedPages += 1;
  await import(`${new URL(name, WEB_FOLDER)}?page=${openedPages}`);
}

const pendingPromises = () => new Promise((resolve) => setImmediate(resolve));

export async function openCardPage(t, { canPlace = true } = {}) {
  const placements = [];
  const { document, slots } = createDocument(readFileSync(new URL("card.html", WEB_FOLDER), "utf8"));
  const { sent, listeners, openidea } = createBridge();
  const frames = createFrames();
  let isPlaceable = canPlace;
  let heldPlaces = null;

  useFakeTime(t);
  openidea.overlay = {
    place: async (size) => {
      placements.push(size);
      if (heldPlaces) await new Promise((resolve, reject) => heldPlaces.push({ resolve, reject }));
      if (!isPlaceable) throw new Error("No overlay");
    },
  };
  replaceGlobals(t, {
    window: { openidea, innerWidth: FRAME_WIDTH_PX },
    document,
    performance: { now: () => Date.now() },
    requestAnimationFrame: frames.request,
    cancelAnimationFrame: frames.cancel,
  });
  await runPageScript("card.js");

  return {
    sent,
    placements,
    slots,
    document,
    isVisible: () => slots.card.classList.contains("shown"),
    hideCount: () => slots.card.removedClasses.filter((name) => name === "shown").length,
    resizeCard: (box) => {
      document.body.box = box;
    },
    refusePlaces: () => {
      isPlaceable = false;
    },
    holdPlaces: () => {
      heldPlaces = [];
    },
    finishOldestPlace: async () => {
      heldPlaces.shift().resolve();
      await pendingPromises();
    },
    refuseOldestPlace: async () => {
      heldPlaces.shift().reject(new Error("No overlay"));
      await pendingPromises();
    },
    applyTheme: () => listeners.theme({}),
    receive: async (message) => {
      listeners.message(asText(message));
      await pendingPromises();
    },
    paint: (frameCount) => {
      for (let frame = 0; frame < frameCount; frame += 1) frames.paint();
    },
    pass: (durationMs) => passTime(t, durationMs),
  };
}

export async function openOverviewPage(t, { platform = "MacIntel", prefersReducedMotion = false } = {}) {
  const { document, slots } = createDocument(readFileSync(new URL("overview.html", WEB_FOLDER), "utf8"));
  const { sent, listeners, openidea } = createBridge();
  const observers = new Map();

  useFakeTime(t);
  slots.page.append(slots.title, slots.content, slots.status);
  document.body.append(slots.page);
  replaceGlobals(t, {
    window: { openidea, matchMedia: () => ({ matches: prefersReducedMotion }) },
    document,
    navigator: { platform },
    IntersectionObserver: class {
      #callback;

      constructor(callback) {
        this.#callback = callback;
      }

      observe(element) {
        observers.set(element, this.#callback);
      }
    },
  });
  await runPageScript("overview.js");

  return {
    sent,
    slots,
    document,
    applyTheme: () => listeners.theme({}),
    receive: (message) => listeners.message(asText(message)),
    reportShown: (isIntersecting) => observers.get(document.documentElement)([{ isIntersecting }]),
    pass: (durationMs) => passTime(t, durationMs),
  };
}
