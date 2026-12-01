// Shared helpers for the react gate flavors (ADR-0012): a strict
// mini-reader for the gates.yaml activation manifest (the YAML subset
// this repository uses: nested maps, lists of maps, scalar values),
// dependency-free glob matching, and file discovery. Anything outside
// that subset is a hard error - a gate that cannot read its manifest
// fails closed, never open.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);

/** Directories never entered during file discovery. */
const SKIPPED_DIRECTORIES = new Set([".git", ".venv", "node_modules"]);

/** Cap on a spawned child's captured output (64 MiB) - the fail-closed buffer policy. */
export const MAX_OUTPUT_BUFFER_BYTES = 64 * 1024 * 1024;

/** Parse one flow-list item: a quoted scalar, a keyword, a number, or a plain scalar. */
function parseFlowItem(item) {
  const trimmed = item.trim();
  if (trimmed === "") throw new Error("gates_manifest: empty flow-list item");
  if (trimmed.includes("[") || trimmed.includes("]")) {
    throw new Error(`gates_manifest: nested flow lists are outside the subset: ${trimmed}`);
  }
  const first = trimmed[0];
  if (first === '"' || first === "'") {
    if (trimmed.length < 2 || trimmed[trimmed.length - 1] !== first) {
      throw new Error(`gates_manifest: unterminated quoted flow-list item: ${trimmed}`);
    }
    return trimmed.slice(1, -1);
  }
  return parseScalar(trimmed);
}

/** Parse one scalar: quoted string, number, boolean, flow list, or plain string. */
function parseScalar(raw) {
  const value = raw.trim();
  if (value.startsWith("[")) {
    if (!value.endsWith("]")) throw new Error(`gates_manifest: unbalanced flow list: ${value}`);
    const inner = value.slice(1, -1).trim();
    if (inner === "") return [];
    return inner.split(",").map((item) => parseFlowItem(item));
  }
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return value.slice(1, -1);
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1);
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
}

/**
 * Parse the YAML subset used by gates.yaml into plain objects.
 * Supports nested maps, lists of maps/scalars, comments and blank
 * lines; throws on any construct outside the subset.
 */
export function parseManifest(text) {
  const lines = [];
  for (const rawLine of text.split("\n")) {
    const withoutComment = rawLine.replace(/\s+#.*$/, "");
    if (withoutComment.trim() === "" || withoutComment.trim().startsWith("#")) continue;
    const indent = withoutComment.length - withoutComment.trimStart().length;
    if (withoutComment.slice(indent).startsWith("- ")) {
      lines.push({ indent, kind: "item", content: withoutComment.trimStart().slice(2) });
    } else {
      lines.push({ indent, kind: "pair", content: withoutComment.trimStart() });
    }
  }
  const [value, next] = parseBlock({
    lines,
    index: 0,
    indent: lines.length > 0 ? lines[0].indent : 0,
  });
  if (next !== lines.length) throw new Error("gates_manifest: trailing unparsed lines");
  return value;
}

function parseBlock({ lines, index, indent }) {
  if (index >= lines.length) return [{}, index];
  if (lines[index].kind === "item") return parseList({ lines, index, indent });
  return parseMap({ lines, index, indent });
}

/** Does this line look like a "key:" or "key: value" pair (vs folded prose)? */
function looksLikePair(content) {
  return /^[^\s:]+:(\s|$)/.test(content);
}

/** Was this scalar written plain (unquoted, unbracketed) and therefore foldable? */
function isPlainScalar(raw) {
  const value = raw.trim();
  if (value === "" || '"\'['.includes(value[0])) return false;
  return !["true", "false", "null", "~"].includes(value) && !/^-?\d+(\.\d+)?$/.test(value);
}

/** Fold a multi-line plain scalar: deeper-indented non-pair lines continue the value. */
function foldPlainScalar({ lines, cursor, indent, value }) {
  let folded = value;
  let position = cursor;
  while (
    position < lines.length &&
    lines[position].indent > indent &&
    lines[position].kind === "pair" &&
    !looksLikePair(lines[position].content)
  ) {
    folded = `${folded} ${lines[position].content.trim()}`;
    position += 1;
  }
  return [folded, position];
}

function parseMap({ lines, index, indent }) {
  const result = {};
  let cursor = index;
  while (cursor < lines.length && lines[cursor].indent === indent && lines[cursor].kind === "pair") {
    const { content } = lines[cursor];
    const colon = content.indexOf(":");
    if (colon <= 0) throw new Error(`gates_manifest: expected "key: value", got: ${content}`);
    const key = content.slice(0, colon).trim();
    const rest = content.slice(colon + 1).trim();
    if (rest !== "") {
      result[key] = parseScalar(rest);
      cursor += 1;
      if (isPlainScalar(rest)) {
        const [folded, next] = foldPlainScalar({ lines, cursor, indent, value: result[key] });
        result[key] = folded;
        cursor = next;
      }
    } else if (cursor + 1 < lines.length && lines[cursor + 1].indent > indent) {
      const [child, next] = parseBlock({ lines, index: cursor + 1, indent: lines[cursor + 1].indent });
      result[key] = child;
      cursor = next;
    } else {
      result[key] = null;
      cursor += 1;
    }
  }
  return [result, cursor];
}

function parseList({ lines, index, indent }) {
  const result = [];
  let cursor = index;
  while (cursor < lines.length && lines[cursor].indent === indent && lines[cursor].kind === "item") {
    const { content } = lines[cursor];
    if (content.includes(":")) {
      // A map inside a list item: re-parse the first pair at a virtual
      // indent, then continue with the deeper-indented lines.
      const virtual = [{ indent: indent + 2, kind: "pair", content }];
      let next = cursor + 1;
      while (next < lines.length && lines[next].indent > indent) {
        virtual.push(lines[next]);
        next += 1;
      }
      const [map, consumed] = parseMap({ lines: virtual, index: 0, indent: indent + 2 });
      if (consumed !== virtual.length) {
        throw new Error("gates_manifest: unsupported nested construct in list item");
      }
      result.push(map);
      cursor = next;
    } else {
      result.push(parseScalar(content));
      cursor += 1;
    }
  }
  return [result, cursor];
}

/** Read one gate's activation record (enabled flag + parameters) from gates.yaml. */
export function readGate({ root, gateId }) {
  const manifestPath = path.join(root, "gates.yaml");
  const manifest = parseManifest(fs.readFileSync(manifestPath, "utf8"));
  const gates = manifest.gates;
  if (!Array.isArray(gates)) throw new Error("gates_manifest: gates.yaml has no gates list");
  const gate = gates.find((entry) => entry && entry.id === gateId);
  if (!gate) throw new Error(`gates_manifest: gate not declared in gates.yaml: ${gateId}`);
  return { enabled: gate.enabled === true, parameters: gate.parameters ?? {} };
}

/** Convert a glob (with * and **) to an anchored RegExp over posix paths. */
export function globToRegExp(glob) {
  let pattern = "";
  let index = 0;
  while (index < glob.length) {
    const char = glob[index];
    if (char === "*") {
      if (glob[index + 1] === "*") {
        if (glob[index + 2] === "/") {
          pattern += "(?:.*/)?";
          index += 3;
        } else {
          pattern += ".*";
          index += 2;
        }
      } else {
        pattern += "[^/]*";
        index += 1;
      }
    } else if (char === "?") {
      pattern += "[^/]";
      index += 1;
    } else {
      pattern += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      index += 1;
    }
  }
  return new RegExp(`^${pattern}$`);
}

/** Recursively list the files under root whose relative posix path matches glob. */
export function discoverFiles({ root, glob }) {
  const matcher = globToRegExp(glob);
  const matches = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else {
        const relative = path.relative(root, absolute).split(path.sep).join("/");
        if (matcher.test(relative)) matches.push(relative);
      }
    }
  };
  walk(root);
  return matches.sort();
}
