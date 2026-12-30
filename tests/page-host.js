import { readFileSync } from "node:fs";

const CARD_HTML = readFileSync(new URL("../web/card.html", import.meta.url), "utf8");
const CARD_SCRIPT = new URL("../web/card.js", import.meta.url);
const SLOT = /<(\w+)[^>]*\sdata-slot="(\w+)"/g;
const FRAME_WIDTH_PX = 640;
const CARD_BOX = { width: 344.4, height: 210.2 };
const TICK_MS = 1;
const REPLACED_GLOBALS = ["window", "document", "performance", "requestAnimationFrame", "cancelAnimationFrame"];

let openedPages = 0;

class FakeTarget {
  #listeners = new Map();

  addEventListener(type, listener) {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  dispatch(type) {
    const event = {
      isPrevented: false,
      preventDefault() {
        this.isPrevented = true;
      },
    };
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
    return event;
  }
}

class FakeElement extends FakeTarget {
  #classes = new Set();
  #attributes = new Map();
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

  #removeClass(name) {
    if (this.#classes.delete(name)) this.removedClasses.push(name);
  }

  set className(names) {
    this.#classes = new Set(names.split(" ").filter(Boolean));
  }

  get textContent() {
    return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }

  set textContent(text) {
    this.children = text === "" ? [] : [String(text)];
    this.textWrites.push(String(text));
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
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

function createSlots() {
  return Object.fromEntries(
    [...CARD_HTML.matchAll(SLOT)].map(([, , name]) => {
      const element = new FakeElement();
      element.dataset.slot = name;
      return [name, element];
    }),
  );
}

function createDocument(slots) {
  const page = new FakeTarget();
  const createdTags = [];
  const createElement = (tag) => {
    createdTags.push(tag);
    return new FakeElement();
  };
  return Object.assign(page, {
    title: "",
    body: new FakeElement(),
    createdTags,
    querySelectorAll: () => Object.values(slots),
    createElement,
    createElementNS: (_, tag) => createElement(tag),
  });
}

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
  const originals = REPLACED_GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const name of REPLACED_GLOBALS) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
  }
  t.after(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
}

const pendingPromises = () => new Promise((resolve) => setImmediate(resolve));

export async function openCardPage(t, { canPlace = true } = {}) {
  const sent = [];
  const placements = [];
  const slots = createSlots();
  const page = createDocument(slots);
  const frames = createFrames();
  let receive = null;
  let changeTheme = null;
  let isPlaceable = canPlace;
  let heldPlaces = null;

  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const openidea = {
    theme: null,
    postMessage: (text) => sent.push(JSON.parse(text)),
    onMessage: (listener) => {
      receive = listener;
    },
    onThemeChange: (listener) => {
      changeTheme = listener;
    },
    overlay: {
      place: async (size) => {
        placements.push(size);
        if (heldPlaces) await new Promise((resolve, reject) => heldPlaces.push({ resolve, reject }));
        if (!isPlaceable) throw new Error("No overlay");
      },
    },
  };
  replaceGlobals(t, {
    window: { openidea, innerWidth: FRAME_WIDTH_PX },
    document: page,
    performance: { now: () => Date.now() },
    requestAnimationFrame: frames.request,
    cancelAnimationFrame: frames.cancel,
  });
  openedPages += 1;
  await import(`${CARD_SCRIPT}?page=${openedPages}`);

  return {
    sent,
    placements,
    slots,
    document: page,
    isVisible: () => slots.card.classList.contains("shown"),
    hideCount: () => slots.card.removedClasses.filter((name) => name === "shown").length,
    resizeCard: (box) => {
      page.body.box = box;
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
    applyTheme: () => changeTheme({}),
    receive: async (message) => {
      receive(typeof message === "string" ? message : JSON.stringify(message));
      await pendingPromises();
    },
    paint: (frameCount) => {
      for (let frame = 0; frame < frameCount; frame += 1) frames.paint();
    },
    pass: (durationMs) => {
      for (let restMs = durationMs; restMs > 0; restMs -= TICK_MS) t.mock.timers.tick(Math.min(TICK_MS, restMs));
    },
  };
}
