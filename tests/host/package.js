import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export const MANIFEST_FILE = "plugin.toml";

const IGNORED_WEB_FILE = ".DS_Store";
const FIELD_END = Buffer.from([0]);
const OVERLAY_DEFAULTS = { anchor: "bottom-right", interactive: true };
const CAPABILITIES = {
  "events.input": { risk: "medium", description: "Observe keystrokes and editor input" },
  "project.read": { risk: "low", description: "Read files in the open project" },
  storage: { risk: "low", description: "Store its own data" },
};
const NO_CALLS_YET = {
  activations: 0,
  activationMs: 0,
  calls: 0,
  errors: 0,
  maxCallMs: 0,
  p95CallMs: 0,
  slowCalls: 0,
  crashes: 0,
  reclaims: 0,
};

function webFilesBeside(root, page) {
  const folder = posix.dirname(page);
  return readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== IGNORED_WEB_FILE)
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1));
}

export function readPackage(root, parseToml) {
  const manifest = parseToml(readFileSync(join(root, MANIFEST_FILE), "utf8"));
  const { overlays = [], settings } = manifest.contributes;
  if (!existsSync(join(root, manifest.wasm))) {
    throw new Error(`${manifest.wasm} is missing in ${root}: build the plugin first`);
  }
  const paths = new Set([
    MANIFEST_FILE,
    ...(settings ? [settings.schema] : []),
    ...overlays.flatMap(({ web }) => webFilesBeside(root, web)),
    manifest.wasm,
  ]);
  const files = new Map([...paths].map((path) => [path, readFileSync(join(root, path))]));
  return { root, manifest, files };
}

const grantedCapabilities = ({ capabilities }) => [...capabilities.required, ...(capabilities.optional ?? [])];

function capabilityInfo({ capabilities }, id) {
  const known = CAPABILITIES[id];
  if (!known) throw new Error(`The desktop's words for capability ${id} are not known here`);
  return {
    id,
    ...known,
    optional: !capabilities.required.includes(id),
    granted: true,
    reason: capabilities.reasons?.[id] ?? null,
  };
}

function settingDeclaration([key, { type, title, description, default: value = false }]) {
  if (type !== "boolean") throw new Error(`Setting ${key} is a ${type}: only boolean settings are listed here`);
  return { key, type, title, ...(description && { description }), default: value, multiline: false };
}

const LISTED_POINTS = {
  overlays: ({ manifest }) =>
    manifest.contributes.overlays.map((overlay) => ({
      key: overlay.id,
      label: overlay.id,
      decl: { ...OVERLAY_DEFAULTS, ...overlay },
    })),
  commands: ({ manifest }) =>
    manifest.contributes.commands.map((command) => ({ key: command.id, label: command.title, decl: command })),
  settings: ({ manifest, files }) => {
    const { schema, title = manifest.name } = manifest.contributes.settings;
    const properties = Object.entries(JSON.parse(files.get(schema)).properties).map(settingDeclaration);
    return [{ key: "settings", label: title, decl: { title, properties, pages: [] } }];
  },
};

function contributionsOf(plugin) {
  return Object.keys(plugin.manifest.contributes).flatMap((point) => {
    const list = LISTED_POINTS[point];
    if (!list) throw new Error(`Contributions to ${point} are not listed here`);
    return list(plugin).map((contribution) => ({ point, ...contribution }));
  });
}

export function pluginsSnapshot(plugin) {
  const { manifest, root } = plugin;
  const contributions = contributionsOf(plugin);
  const info = {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    authors: manifest.authors,
    homepage: manifest.homepage ?? null,
    changeNotes: null,
    icon: null,
    javaAgent: null,
    source: "linked",
    path: root,
    enabled: true,
    globalEnabled: true,
    projectOverride: null,
    status: "inactive",
    error: null,
    hasCode: true,
    capabilities: grantedCapabilities(manifest).map((id) => capabilityInfo(manifest, id)),
    netHosts: [],
    netSettings: [],
    fsReadSettings: [],
    contributions: contributions.map(({ point, label }) => ({ point, label })),
    activation: manifest.activation,
    warnings: [],
    stats: NO_CALLS_YET,
    publisher: null,
    previousVersion: null,
    depends: [],
    dependents: [],
    extensionPoints: [],
  };
  const ui = contributions.map(({ point, key, decl }) => ({ pluginId: manifest.id, point, key, decl }));
  return { plugins: [info], activeTheme: null, ui };
}

function byPathParts([a], [b]) {
  const [left, right] = [a.split("/"), b.split("/")];
  const differing = left.findIndex((part, index) => part !== right[index]);
  if (differing === -1) return left.length - right.length;
  return right[differing] === undefined || left[differing] > right[differing] ? 1 : -1;
}

export function packageToSync({ manifest, files }, hash) {
  const hashedFields = [...files]
    .sort(byPathParts)
    .flatMap(([path, content]) => [Buffer.from(path), FIELD_END, content, FIELD_END]);
  return {
    id: manifest.id,
    digest: hash(Buffer.concat(hashedFields)),
    granted: grantedCapabilities(manifest),
    enabled: true,
  };
}

export function filesToSend({ files }) {
  return [...files].map(([path, content]) => ({ path, data: content.toString("base64") }));
}
