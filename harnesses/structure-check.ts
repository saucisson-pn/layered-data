import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Structure checker (issue 02), two mechanical rules:
// 1. Root whitelist: every tracked top-level entry must be declared in
//    allowed-root.txt - the same contract the root-inventory CI gate
//    enforces on the pull-request head.
// 2. JSX/tsx balance: JSX lives only in the UI layer. Every tracked
//    .tsx file is under src/ but not under src/models or src/services
//    (the domain layers are compiler-enforced JSX-free), and no .jsx
//    file exists anywhere.
const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" })
  .split("\n")
  .filter((line) => line !== "");

const actualRoots = [...new Set(tracked.map((path) => path.split("/")[0] ?? path))].sort();
const allowedRoots = readFileSync("allowed-root.txt", "utf8")
  .split("\n")
  .map((line) => line.replace(/#.*$/, "").trim())
  .filter((line) => line !== "")
  .sort();

const failures: string[] = [];
for (const root of actualRoots) {
  if (!allowedRoots.includes(root)) {
    failures.push(`unknown top-level entry: ${root}`);
  }
}

const tsxFiles = tracked.filter((path) => path.endsWith(".tsx"));
for (const file of tracked.filter((path) => path.endsWith(".jsx"))) {
  failures.push(`jsx file not allowed: ${file}`);
}
for (const file of tsxFiles) {
  const inFrontend = file.startsWith("src/");
  const inDomainLayer = file.startsWith("src/models/") || file.startsWith("src/services/");
  if (!inFrontend || inDomainLayer) {
    failures.push(`tsx outside the UI layer: ${file}`);
  }
}

if (failures.length > 0) {
  console.error("structure-check: failures:");
  for (const failure of failures) {
    console.error(`  ${failure}`);
  }
  process.exit(1);
}
console.log(
  `structure-check: ${actualRoots.length} root entries whitelisted, ${tsxFiles.length} tsx files balanced`,
);
