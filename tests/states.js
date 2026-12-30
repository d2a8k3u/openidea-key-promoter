export const GOAL = 5;

const macSample = (content, strokes) => ({ ...content, strokes, joiner: false });
const windowsSample = (content, strokes) => ({ ...content, strokes, joiner: true });
const samplesPerKeySet = (content, { macStrokes, windowsStrokes }) => ({
  mac: macSample(content, macStrokes),
  windows: windowsSample(content, windowsStrokes),
});
const sameSampleForBothKeySets = (sample) => ({ mac: sample, windows: sample });

const FIRST_MISS = { kind: "tip", misses: 1, streak: 0, intro: false, motion: true };
const REPEATED_MISS = { kind: "tip", misses: 3, streak: 0, intro: false, motion: false };
const PRAISE = { kind: "praise", misses: 1, streak: 1, intro: false, motion: false };
const LEARNED = { kind: "learned", misses: 1, streak: GOAL, intro: false, motion: false };

const GO_TO_FILE = "Go to File";
const GO_TO_FILE_KEYS = { macStrokes: [["⇧", "⌘", "O"]], windowsStrokes: [["Ctrl", "Shift", "N"]] };
const TOGGLE_TEMPORARY_BREAKPOINT = "Toggle Temporary Line Breakpoint";

export const CARD_STATES = [
  {
    id: "first-card-ever",
    ...samplesPerKeySet({ ...FIRST_MISS, title: GO_TO_FILE, intro: true }, GO_TO_FILE_KEYS),
  },
  {
    id: "first-miss",
    ...samplesPerKeySet({ ...FIRST_MISS, title: GO_TO_FILE }, GO_TO_FILE_KEYS),
  },
  {
    id: "repeated-miss",
    ...samplesPerKeySet({ ...REPEATED_MISS, title: GO_TO_FILE, misses: 10 }, GO_TO_FILE_KEYS),
  },
  {
    id: "praise",
    ...samplesPerKeySet({ ...PRAISE, title: GO_TO_FILE }, GO_TO_FILE_KEYS),
  },
  {
    id: "learned",
    ...samplesPerKeySet({ ...LEARNED, title: GO_TO_FILE }, GO_TO_FILE_KEYS),
  },
  {
    id: "chord",
    ...samplesPerKeySet(
      { ...FIRST_MISS, title: "Quick Documentation" },
      {
        macStrokes: [
          ["⌘", "K"],
          ["⌘", "I"],
        ],
        windowsStrokes: [
          ["Ctrl", "K"],
          ["Ctrl", "I"],
        ],
      },
    ),
  },
  {
    id: "double-key",
    ...samplesPerKeySet(
      { ...FIRST_MISS, title: "Search Everywhere" },
      { macStrokes: [["⇧"], ["⇧"]], windowsStrokes: [["Shift"], ["Shift"]] },
    ),
  },
  {
    id: "long-name",
    ...samplesPerKeySet(
      { ...REPEATED_MISS, title: "Toggle Commit Bookmark with Mnemonic" },
      { macStrokes: [["⌥", "F3"]], windowsStrokes: [["Ctrl", "F11"]] },
    ),
  },
  {
    id: "longest-name",
    ...samplesPerKeySet(
      { ...PRAISE, title: "Edit .claude/worktrees/agent-ae25bd8706bde6c50/tests/test_web_x.py" },
      {
        macStrokes: [
          ["⌘", "K"],
          ["⇧", "⌘", "I"],
        ],
        windowsStrokes: [
          ["Ctrl", "K"],
          ["Ctrl", "Shift", "I"],
        ],
      },
    ),
  },
  {
    id: "mac-keys",
    ...sameSampleForBothKeySets(
      macSample({ ...REPEATED_MISS, title: TOGGLE_TEMPORARY_BREAKPOINT }, [["⌥", "⇧", "⌘", "F8"]]),
    ),
  },
  {
    id: "windows-keys",
    ...sameSampleForBothKeySets(
      windowsSample({ ...REPEATED_MISS, title: TOGGLE_TEMPORARY_BREAKPOINT }, [["Ctrl", "Alt", "Shift", "F8"]]),
    ),
  },
  {
    id: "reduced-motion",
    ...samplesPerKeySet({ ...FIRST_MISS, title: GO_TO_FILE, motion: false }, GO_TO_FILE_KEYS),
  },
];
