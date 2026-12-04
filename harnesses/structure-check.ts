import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Structure checker (issue 02), two mechanical rules:
// 1. Root whitelist: every tracked top-level entry must be declared in
//    allowed-root.txt - the same contract the root-inventory CI gate
//    enforces on the pull-request head.
// 2. JSX/tsx balance: JSX lives only in the UI layer. Every tracked
//    .tsx file is under src/ but not under src/models or src/services
//    (the domain layers are compiler-enforced JSX-free), and no .jsx
//    file exists anywhere.

const FRONTEND_ROOT = "src/";
const DOMAIN_LAYER_PREFIXES = ["src/models/", "src/services/"];
const TSX_EXTENSION = ".tsx";
const JSX_EXTENSION = ".jsx";

/** Fields of the structure check. */
export interface CheckStructureOptions {
  readonly trackedFiles: readonly string[];
  readonly allowedRoots: readonly string[];
}

/**
 * Pure structure check: returns the list of violations for the given
 * tracked files and allowed roots. Empty means green.
 */
export function checkStructure(options: CheckStructureOptions): string[] {
  const { trackedFiles, allowedRoots } = options;
  const actualRoots = [...new Set(trackedFiles.map((path) => path.split("/")[0] ?? path))].sort();
  const failures: string[] = [];
  for (const root of actualRoots) {
    if (!allowedRoots.includes(root)) {
      failures.push(`unknown top-level entry: ${root}`);
    }
  }

  const tsxFiles = trackedFiles.filter((path) => path.endsWith(TSX_EXTENSION));
  for (const file of trackedFiles.filter((path) => path.endsWith(JSX_EXTENSION))) {
    failures.push(`jsx file not allowed: ${file}`);
  }
  for (const file of tsxFiles) {
    const inFrontend = file.startsWith(FRONTEND_ROOT);
    const inDomainLayer = DOMAIN_LAYER_PREFIXES.some((prefix) => file.startsWith(prefix));
    if (!inFrontend || inDomainLayer) {
      failures.push(`tsx outside the UI layer: ${file}`);
    }
  }
  return failures;
}

function readAllowedRoots(): string[] {
  return readFileSync("allowed-root.txt", "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line !== "")
    .sort();
}

// Run only as a script, so the harness can import checkStructure.
const invokedDirectly = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line !== "");
  const failures = checkStructure({ trackedFiles: tracked, allowedRoots: readAllowedRoots() });
  if (failures.length > 0) {
    console.error("structure-check: failures:");
    for (const failure of failures) {
      console.error(`  ${failure}`);
    }
    process.exit(1);
  }
  const tsxCount = tracked.filter((path) => path.endsWith(TSX_EXTENSION)).length;
  const rootCount = new Set(tracked.map((path) => path.split("/")[0] ?? path)).size;
  console.log(`structure-check: ${rootCount} root entries whitelisted, ${tsxCount} tsx files balanced`);
}
