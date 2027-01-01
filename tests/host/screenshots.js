import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  assertNothingRuns,
  movePointerAway,
  openFile,
  openOverview,
  SCREEN_LIMIT_MS,
  storedShortcuts,
  visibleCard,
} from "./check.js";
import { openHost } from "./host.js";

const SCREENSHOTS_FOLDER = fileURLToPath(new URL("../../screenshots/", import.meta.url));
const NAME_THAT_HIDES_THE_PATH = "weather-station-dashboard-demo";
const OPEN_FILE = "forecast.js";
const PROJECT_FILES = {
  [OPEN_FILE]: `import { toFahrenheit } from "./units.js";

const RAIN_LIKELY_PERCENT = 60;

export function describeDay({ name, highCelsius, rainPercent }) {
  const high = Math.round(toFahrenheit(highCelsius));
  const isRainLikely = rainPercent >= RAIN_LIKELY_PERCENT;
  return \`\${name}: up to \${high} °F\${isRainLikely ? ", rain" : ""}\`;
}

export function warmestDay(days) {
  return days.toSorted((one, other) => other.highCelsius - one.highCelsius)[0];
}
`,
  "units.js": "export const toFahrenheit = (celsius) => (celsius * 9) / 5 + 32;\n",
};
const WEEKS = [
  { weeksAgo: 7, keys: 3, clicks: 18 },
  { weeksAgo: 6, keys: 5, clicks: 16 },
  { weeksAgo: 5, keys: 9, clicks: 13 },
  { weeksAgo: 4, keys: 12, clicks: 11 },
  { weeksAgo: 3, keys: 14, clicks: 8 },
  { weeksAgo: 2, keys: 17, clicks: 6 },
  { weeksAgo: 1, keys: 19, clicks: 4 },
  { weeksAgo: 0, keys: 16, clicks: 2 },
];
const SHORTCUTS = [
  { action: "find.inPath", title: "Find in Files", keys: "⇧⌘F", misses: 23, streak: 2, weeks: WEEKS },
  { action: "code.reformat", title: "Reformat Code", keys: "⌥⌘L", misses: 14, streak: 3 },
  { action: "navigate.recentFiles", title: "Recent Files", keys: "⌘E", misses: 9, streak: 1 },
  { action: "refactor.rename", title: "Rename", keys: "⇧F6", misses: 6 },
  { action: "navigate.gotoClass", title: "Go to Class", keys: "⌘O", misses: 4, streak: 4 },
  { action: "navigate.recentLocations", title: "Recent Locations", keys: "⇧⌘E", misses: 12, phase: "learned" },
  { action: "toolwindow.terminal", title: "Terminal", keys: "⌥F12", misses: 10, phase: "learned" },
  { action: "file.projectStructure", title: "Project Structure", keys: "⌘;", misses: 3, muted: true },
];
const LIST_OPENS_MS = 1_000;
const KEYS_STOP_MOVING_MS = 2_000;

function createProject(parent) {
  const project = join(parent, NAME_THAT_HIDES_THE_PATH);
  mkdirSync(project);
  for (const [name, text] of Object.entries(PROJECT_FILES)) writeFileSync(join(project, name), text);
  return project;
}

const takePicture = ({ page }, name) => page.screenshot({ path: join(SCREENSHOTS_FOLDER, `${name}.png`) });

async function takeCard(window) {
  await window.chooseMenu("navigate.gotoFile");
  await sleep(LIST_OPENS_MS);
  await window.press("Escape");
  await visibleCard(window);
  await sleep(KEYS_STOP_MOVING_MS);
  await takePicture(window, "card");
}

async function takeOverview(window) {
  await window.cardLeaves(SCREEN_LIMIT_MS);
  await openOverview(window);
  await movePointerAway(window);
  await takePicture(window, "overview");
}

process.env.OPENIDEA_HOST_ENGINE = "chromium";
const parent = mkdtempSync(join(tmpdir(), "key-promoter-screenshots-"));
try {
  const host = await openHost({ projects: [createProject(parent)], stored: storedShortcuts(SHORTCUTS) });
  try {
    const [window] = host.windows;
    window.page.setDefaultTimeout(SCREEN_LIMIT_MS);
    mkdirSync(SCREENSHOTS_FOLDER, { recursive: true });
    await openFile(window, OPEN_FILE);
    await takeCard(window);
    await takeOverview(window);
  } finally {
    await host.close();
  }
} finally {
  rmSync(parent, { recursive: true });
}
assertNothingRuns();
