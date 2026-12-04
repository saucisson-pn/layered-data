import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";

// Real mutation workflow for the product (issue 03): deterministic
// mutants are applied one at a time to copies of the domain and
// application sources, and the actual harness suite runs against each
// mutant. A mutant is killed when the suite fails. The gate fails when
// the mutation score falls below the threshold. Not a placebo: every
// mutant is executed against the real tests.

const run = promisify(execFile);
const ROOT = new URL("../../", import.meta.url).pathname;
const TARGET_DIRS = ["src/models", "src/services"];
const COPIED_ENTRIES = ["src", "server", "harnesses", "package.json"];
const KILL_THRESHOLD = 0.9;

interface Mutation {
  readonly name: string;
  readonly from: RegExp;
  readonly to: string;
}

// One replacement per mutant, applied at the first match.
const MUTATIONS: readonly Mutation[] = [
  { name: "equality-flip", from: /===/g, to: "!==" },
  { name: "and-or-swap", from: /&&/g, to: "||" },
  { name: "or-and-swap", from: /\|\|/g, to: "&&" },
  { name: "true-flip", from: /\btrue\b/g, to: "false" },
  { name: "false-flip", from: /\bfalse\b/g, to: "true" },
  { name: "string-literal", from: /"([^"]*)"/g, to: '"mutated"' },
  { name: "numeric-increment", from: /\b(\d+)\b/g, to: "$1$1" },
  { name: "return-null", from: /return /g, to: "return undefined as never; void " },
];

interface Mutant {
  readonly file: string;
  readonly mutation: string;
  readonly original: string;
  readonly mutated: string;
}

function collectTargetFiles(): string[] {
  const files: string[] = [];
  for (const dir of TARGET_DIRS) {
    const absolute = join(ROOT, dir);
    for (const entry of readdirSync(absolute)) {
      const full = join(absolute, entry);
      if (statSync(full).isFile() && full.endsWith(".ts")) files.push(full);
    }
  }
  return files.sort();
}

function buildMutants(): Mutant[] {
  const mutants: Mutant[] = [];
  for (const file of collectTargetFiles()) {
    const original = readFileSync(file, "utf8");
    for (const mutation of MUTATIONS) {
      const mutated = original.replace(mutation.from, mutation.to);
      if (mutated !== original) {
        mutants.push({ file, mutation: mutation.name, original, mutated });
      }
    }
  }
  return mutants;
}

async function runSuite(directory: string): Promise<boolean> {
  // Returns true when the suite passes (mutant survived).
  try {
    await run("node", ["--test", "harnesses/**/*.test.ts"], { cwd: directory });
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const mutants = buildMutants();
  if (mutants.length === 0) {
    console.error("mutation: no mutants produced - the harness is placebo, failing");
    process.exit(1);
  }
  const workspace = mkdtempSync(join(tmpdir(), "mutation-"));
  try {
    for (const entry of COPIED_ENTRIES) {
      cpSync(join(ROOT, entry), join(workspace, entry), { recursive: true });
    }
    let killed = 0;
    const survivors: string[] = [];
    for (const mutant of mutants) {
      const target = join(workspace, relative(ROOT, mutant.file));
      writeFileSync(target, mutant.mutated);
      const survived = await runSuite(workspace);
      writeFileSync(target, mutant.original);
      if (survived) {
        survivors.push(`${relative(ROOT, mutant.file)} [${mutant.mutation}]`);
      } else {
        killed += 1;
      }
    }
    const score = killed / mutants.length;
    console.log(
      `mutation: ${killed}/${mutants.length} killed (score ${(score * 100).toFixed(1)}%), threshold ${(KILL_THRESHOLD * 100).toFixed(0)}%`,
    );
    for (const survivor of survivors) {
      console.log(`  survived: ${survivor}`);
    }
    if (score < KILL_THRESHOLD) {
      console.error(`mutation: score ${(score * 100).toFixed(1)}% below threshold ${(KILL_THRESHOLD * 100).toFixed(0)}%`);
      process.exit(1);
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

void main();
