export const GOAL = 5;

const SAMPLE_CARD_ID = 1;
const SAMPLE_CARD_VISIBLE_MS = 4000;

const SHORTCUTS = {
  goToFile: {
    action: "navigate.gotoFile",
    title: "Go to File",
    macStrokes: [["⇧", "⌘", "O"]],
    windowsStrokes: [["Ctrl", "Shift", "N"]],
  },
  quickDocumentation: {
    action: "code.quickDocumentation",
    title: "Quick Documentation",
    macStrokes: [
      ["⌘", "K"],
      ["⌘", "I"],
    ],
    windowsStrokes: [
      ["Ctrl", "K"],
      ["Ctrl", "I"],
    ],
  },
  searchEverywhere: {
    action: "navigate.searchEverywhere",
    title: "Search Everywhere",
    macStrokes: [["⇧"], ["⇧"]],
    windowsStrokes: [["Shift"], ["Shift"]],
  },
  toggleCommitBookmark: {
    action: "vcs.log.toggleBookmarkWithMnemonic",
    title: "Toggle Commit Bookmark with Mnemonic",
    macStrokes: [["⌥", "F3"]],
    windowsStrokes: [["Ctrl", "F11"]],
  },
  editFileWithLongestName: {
    action: "claude.editFile",
    title: "Edit .claude/worktrees/agent-ae25bd8706bde6c50/tests/test_web_x.py",
    macStrokes: [
      ["⌘", "K"],
      ["⇧", "⌘", "I"],
    ],
    windowsStrokes: [
      ["Ctrl", "K"],
      ["Ctrl", "Shift", "I"],
    ],
  },
  toggleTemporaryBreakpoint: {
    action: "debug.toggleTemporaryBreakpoint",
    title: "Toggle Temporary Line Breakpoint",
    macStrokes: [["⌥", "⇧", "⌘", "F8"]],
    windowsStrokes: [["Ctrl", "Alt", "Shift", "F8"]],
  },
  reformatCode: {
    action: "code.reformat",
    title: "Reformat Code",
    macStrokes: [["⌥", "⌘", "L"]],
    windowsStrokes: [["Ctrl", "Alt", "L"]],
  },
  findInFiles: {
    action: "find.inPath",
    title: "Find in Files",
    macStrokes: [["⇧", "⌘", "F"]],
    windowsStrokes: [["Ctrl", "Shift", "F"]],
  },
  recentFiles: {
    action: "navigate.recentFiles",
    title: "Recent Files",
    macStrokes: [["⌘", "E"]],
    windowsStrokes: [["Ctrl", "E"]],
  },
  goToClass: {
    action: "navigate.gotoClass",
    title: "Go to Class",
    macStrokes: [["⌘", "O"]],
    windowsStrokes: [["Ctrl", "N"]],
  },
  findAction: {
    action: "navigate.findAction",
    title: "Find Action",
    macStrokes: [["⇧", "⌘", "A"]],
    windowsStrokes: [["Ctrl", "Shift", "A"]],
  },
  fileStructure: {
    action: "navigate.fileStructure",
    title: "File Structure",
    macStrokes: [["⌘", "F12"]],
    windowsStrokes: [["Ctrl", "F12"]],
  },
  rename: {
    action: "refactor.rename",
    title: "Rename",
    macStrokes: [["⇧", "F6"]],
    windowsStrokes: [["Shift", "F6"]],
  },
  recentLocations: {
    action: "navigate.recentLocations",
    title: "Recent Locations",
    macStrokes: [["⇧", "⌘", "E"]],
    windowsStrokes: [["Ctrl", "Shift", "E"]],
  },
  terminal: {
    action: "toolwindow.terminal",
    title: "Terminal",
    macStrokes: [["⌥", "F12"]],
    windowsStrokes: [["Alt", "F12"]],
  },
  replaceInFiles: {
    action: "find.replaceInPath",
    title: "Replace in Files",
    macStrokes: [["⇧", "⌘", "R"]],
    windowsStrokes: [["Ctrl", "Shift", "R"]],
  },
  projectStructure: {
    action: "file.projectStructure",
    title: "Project Structure",
    macStrokes: [["⌘", ";"]],
    windowsStrokes: [["Ctrl", "Alt", "Shift", "S"]],
  },
};

const MAC = { strokesOf: ({ macStrokes }) => macStrokes, joiner: false };
const WINDOWS = { strokesOf: ({ windowsStrokes }) => windowsStrokes, joiner: true };

const cardSample = (content, shortcut, { strokesOf, joiner }) => ({
  ...content,
  title: shortcut.title,
  strokes: strokesOf(shortcut),
  joiner,
});
const samplesPerKeySet = (content, shortcut) => ({
  mac: cardSample(content, shortcut, MAC),
  windows: cardSample(content, shortcut, WINDOWS),
});
const sameSampleForBothKeySets = (sample) => ({ mac: sample, windows: sample });

const FIRST_MISS = { kind: "tip", misses: 1, streak: 0, intro: false, motion: true };
const FIRST_CARD_EVER = { ...FIRST_MISS, intro: true };
const REPEATED_MISS = { kind: "tip", misses: 3, streak: 0, intro: false, motion: false };
const PRAISE = { kind: "praise", misses: 1, streak: 1, intro: false, motion: false };
const LEARNED = { kind: "learned", misses: 1, streak: GOAL, intro: false, motion: false };

export const CARD_STATES = [
  { id: "first-card-ever", ...samplesPerKeySet(FIRST_CARD_EVER, SHORTCUTS.goToFile) },
  { id: "first-miss", ...samplesPerKeySet(FIRST_MISS, SHORTCUTS.goToFile) },
  {
    id: "repeated-miss",
    ...samplesPerKeySet({ ...REPEATED_MISS, misses: 10 }, SHORTCUTS.goToFile),
  },
  { id: "praise", ...samplesPerKeySet(PRAISE, SHORTCUTS.goToFile) },
  { id: "learned", ...samplesPerKeySet(LEARNED, SHORTCUTS.goToFile) },
  { id: "chord", ...samplesPerKeySet(FIRST_MISS, SHORTCUTS.quickDocumentation) },
  { id: "double-key", ...samplesPerKeySet(FIRST_MISS, SHORTCUTS.searchEverywhere) },
  { id: "long-name", ...samplesPerKeySet(REPEATED_MISS, SHORTCUTS.toggleCommitBookmark) },
  { id: "longest-name", ...samplesPerKeySet(PRAISE, SHORTCUTS.editFileWithLongestName) },
  {
    id: "mac-keys",
    ...sameSampleForBothKeySets(cardSample(REPEATED_MISS, SHORTCUTS.toggleTemporaryBreakpoint, MAC)),
  },
  {
    id: "windows-keys",
    ...sameSampleForBothKeySets(cardSample(REPEATED_MISS, SHORTCUTS.toggleTemporaryBreakpoint, WINDOWS)),
  },
  {
    id: "reduced-motion",
    ...samplesPerKeySet({ ...FIRST_MISS, motion: false }, SHORTCUTS.goToFile),
  },
];

export function cardAfterPress(card, id) {
  const streak = card.kind === "learned" ? GOAL : Math.min(card.streak + 1, GOAL);
  return { ...card, id, kind: streak === GOAL ? "learned" : "praise", streak, motion: true };
}

const WEEK_STARTS = [
  "2026-11-09",
  "2026-11-16",
  "2026-11-23",
  "2026-11-30",
  "2026-12-07",
  "2026-12-14",
  "2026-12-21",
  "2026-12-28",
];
const NOTHING_USED = { keys: 0, total: 0 };
const NO_WEEKS_USED = WEEK_STARTS.map(() => NOTHING_USED);
const ONLY_THIS_WEEK_USED = [...NO_WEEKS_USED.slice(1), { keys: 2, total: 9 }];
const EIGHT_WEEKS_USED = [
  { keys: 0, total: 21 },
  { keys: 1, total: 240 },
  { keys: 9, total: 22 },
  NOTHING_USED,
  { keys: 11, total: 23 },
  { keys: 14, total: 25 },
  { keys: 1720, total: 2400 },
  { keys: 14, total: 20 },
];

const counted = (shortcut, misses, streak) => ({ shortcut, misses, streak });

const EMPTY = { uses: NO_WEEKS_USED, missed: [], learned: [], muted: [] };
const FIRST_WEEK = {
  ...EMPTY,
  uses: ONLY_THIS_WEEK_USED,
  missed: [
    counted(SHORTCUTS.goToFile, 4, 2),
    counted(SHORTCUTS.searchEverywhere, 2, 0),
    counted(SHORTCUTS.findInFiles, 1, 1),
  ],
};
const FULL = {
  uses: EIGHT_WEEKS_USED,
  missed: [
    counted(SHORTCUTS.goToFile, 23, 2),
    counted(SHORTCUTS.searchEverywhere, 12, 3),
    counted(SHORTCUTS.quickDocumentation, 9, 1),
    counted(SHORTCUTS.editFileWithLongestName, 1284, 4),
    counted(SHORTCUTS.toggleTemporaryBreakpoint, 41, 0),
    counted(SHORTCUTS.toggleCommitBookmark, 7, 0),
    counted(SHORTCUTS.reformatCode, 5, 4),
    counted(SHORTCUTS.findInFiles, 4, 0),
    counted(SHORTCUTS.recentFiles, 3, 1),
    counted(SHORTCUTS.goToClass, 2, 1),
    counted(SHORTCUTS.findAction, 2, 0),
    counted(SHORTCUTS.fileStructure, 1, 0),
  ],
  learned: [
    counted(SHORTCUTS.rename, 6, GOAL),
    counted(SHORTCUTS.terminal, 8, GOAL),
    counted(SHORTCUTS.recentLocations, 3, 0),
  ],
  muted: [counted(SHORTCUTS.replaceInFiles, 4, 0), counted(SHORTCUTS.projectStructure, 2, 1)],
};
const ALL_LEARNED = {
  ...EMPTY,
  uses: EIGHT_WEEKS_USED,
  learned: [...FULL.learned, counted(SHORTCUTS.goToFile, 23, GOAL)],
};
const ALL_MUTED = { ...EMPTY, muted: [...FULL.muted, counted(SHORTCUTS.quickDocumentation, 9, 1)] };

function overviewSample({ uses, missed, learned, muted }, keySet) {
  const rowsOf = (list) =>
    list.map(({ shortcut, misses, streak }) => ({
      action: shortcut.action,
      title: shortcut.title,
      strokes: keySet.strokesOf(shortcut),
      misses,
      streak,
    }));
  return {
    joiner: keySet.joiner,
    weeks: WEEK_STARTS.map((start, index) => ({ start, ...uses[index] })),
    missed: rowsOf(missed),
    learned: rowsOf(learned),
    muted: rowsOf(muted),
    sample: cardSample(FIRST_CARD_EVER, SHORTCUTS.goToFile, keySet),
  };
}

const overviewsPerKeySet = (content) => ({
  mac: overviewSample(content, MAC),
  windows: overviewSample(content, WINDOWS),
});

export const OVERVIEW_STATES = [
  { id: "empty", ...overviewsPerKeySet(EMPTY) },
  { id: "first-week", ...overviewsPerKeySet(FIRST_WEEK) },
  { id: "full", ...overviewsPerKeySet(FULL) },
  { id: "all-learned", ...overviewsPerKeySet(ALL_LEARNED) },
  { id: "muted", ...overviewsPerKeySet(ALL_MUTED) },
];

export function overviewMessage({ sample, ...overview }, strings) {
  const sampleCard = { ...sample, id: SAMPLE_CARD_ID, goal: GOAL, remainingMs: SAMPLE_CARD_VISIBLE_MS, strings };
  return { type: "overview", goal: GOAL, strings, ...overview, sample: sampleCard };
}
