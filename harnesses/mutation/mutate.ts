import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";

// Real mutation workflow for the product (issue 03, kernel group
// added by issue 17): deterministic mutants are applied one at a
// time to copies of the target sources, and the judging tests run
// against each mutant in an isolated workspace - the sources, the
// harnesses and the corpus are copied, node_modules is symlinked
// when it exists, so a kill means the suite genuinely failed, never
// that the workspace could not load. A mutant is killed when its
// suite fails; the gate fails when the mutation score falls below
// the group's threshold. Not a placebo: every mutant is executed
// against the real tests.
//
//   node harnesses/mutation/mutate.ts [kernel|app]
//
// The groups own their judges: the kernel (src/domain) is judged by
// the specification wrappers and the domain judges (the executable
// specification of items 12 to 16, the versioning and re-pin
// judges of the versioning milestone), the application layers
// (src/models, src/services) by the whole product suite. The kernel
// threshold is measured, not invented: the score below the constant
// was measured over the whole src/domain tree at the head that
// introduced the group, and the threshold stands at the measured
// floor - never weakened to pass (issue 17).

const run = promisify(execFile);
const ROOT = new URL("../../", import.meta.url).pathname;
const COPIED_ENTRIES = ["src", "server", "harnesses", "formalisms", "package.json"];

// The kernel threshold, measured before it was written: 84 of 92
// mutants killed (91.3%) over the whole src/domain tree at the
// establishing head of issue 17, and measured again at the fix
// head of the introducing pull request once the review hardened
// the judge (the baseline gate below, the string mutant leaving
// the import specifiers alone): the same 84 of 92, every kill
// now a behavior the assertions caught, none a load failure.
// Five survivors are equivalent:
// they mutate digits inside comments, brand strings inside type
// annotations (both erased at run time), or the citation pass
// reset (the expansion is idempotent, the extra passes answer
// identically). The three behavioral survivors are stated in the
// worklog card of the introducing pull request and become issues
// for the next working day (ADR-0004). The floor stands at the measured value, never
// weakened to pass; a stronger score raises nothing automatically
// - the floor moves only by a new measurement, stated in the
// worklog.
const KERNEL_THRESHOLD = 0.91;
const APP_THRESHOLD = 0.9;
// The classifier threshold, measured before it was written (the
// classifier issue, original dedicated-gate issue adapted to this
// repository's own mutation harness - no stryker, no c8: the node
// coverage runner carries the line floor of the verify chain and
// the mutation harness carries the dedicated score, both measured,
// never invented): every mutant of
// src/domain/versionClassifier.ts killed by
// harnesses/domain/versionClassifier.test.ts at the introducing
// head, the score 1.0 - the strictest gate of the repository, above
// the kernel's, with no equivalent-mutant allowance. The judge is
// built for it: the negative assertions pin false (never a truthy
// check), so even a value-morphing return cannot survive, and the
// module's comments carry no digits at all (stated in the module's
// header), so the digit mutant has nothing equivalent to feed on.
// The floor stands at the measured value, never weakened to pass; a
// stronger score raises nothing automatically - the floor moves only
// by a new measurement, stated in the worklog.
const CLASSIFIER_THRESHOLD = 1;

interface Mutation {
  readonly name: string;
  readonly from: RegExp;
  readonly to: string;
}

// One replacement per mutant, applied at every match. The
// string-literal mutant leaves the module specifiers alone
// (review of PR #100): every specifier in the domain follows the
// `from "..."` form (measured - no bare imports, no dynamic
// imports with literal specifiers), and a mutated import is a
// load failure, not a behavior - it kills the file for free and
// inflates the score with kills no assertion ever made.
const MUTATIONS: readonly Mutation[] = [
  { name: "equality-flip", from: /===/g, to: "!==" },
  { name: "and-or-swap", from: /&&/g, to: "||" },
  { name: "or-and-swap", from: /\|\|/g, to: "&&" },
  { name: "true-flip", from: /\btrue\b/g, to: "false" },
  { name: "false-flip", from: /\bfalse\b/g, to: "true" },
  { name: "string-literal", from: /(?<!from )"([^"]*)"/g, to: '"mutated"' },
  { name: "numeric-increment", from: /\b(\d+)\b/g, to: "$1$1" },
  { name: "return-null", from: /return /g, to: "return undefined as never; void " },
];

interface TargetGroup {
  readonly name: string;
  readonly directories: readonly string[];
  /** Single files of the group, in addition to (or instead of) the directories. */
  readonly files?: readonly string[];
  readonly judges: readonly string[];
  readonly threshold: number;
  readonly suiteTimeoutMs: number;
}

const GROUPS: readonly TargetGroup[] = [
  {
    name: "kernel",
    directories: ["src/domain"],
    judges: [
      "harnesses/specification/specification.test.ts",
      "harnesses/space/space.test.ts",
      "harnesses/language/language.test.ts",
      "harnesses/domain/versionClassifier.test.ts",
      "harnesses/domain/versioning.test.ts",
      "harnesses/domain/repin.test.ts",
    ],
    threshold: KERNEL_THRESHOLD,
    suiteTimeoutMs: 120_000,
  },
  {
    name: "app",
    directories: ["src/models", "src/services"],
    judges: ["harnesses/**/*.test.ts"],
    threshold: APP_THRESHOLD,
    suiteTimeoutMs: 600_000,
  },
  {
    // The dedicated classifier gate of issue 33 (original #162): one
    // file, one judge, every mutant killed. The threshold was
    // measured at the introducing head, not invented: see the
    // CLASSIFIER_THRESHOLD comment above.
    name: "classifier",
    directories: [],
    files: ["src/domain/versionClassifier.ts"],
    judges: ["harnesses/domain/versionClassifier.test.ts"],
    threshold: CLASSIFIER_THRESHOLD,
    suiteTimeoutMs: 120_000,
  },
];

interface Mutant {
  readonly file: string;
  readonly mutation: string;
  readonly original: string;
  readonly mutated: string;
}

const nodeMajor = Number.parseInt(process.versions.node, 10);
// Node runs the .ts judges through native type stripping: the flag
// is needed before 23.6, default behavior after (the wrappers spawn
// their harnesses with the same conditional).
const STRIP_TYPES_FLAGS = nodeMajor < 23 ? ["--experimental-strip-types"] : [];

/** Every .ts file under the group's directories, recursively (the
 * kernel owns src/domain/language, a directory of its own), plus the
 * group's single files when it declares any (the classifier group
 * owns one file alone). */
function collectTargetFiles(group: TargetGroup): string[] {
  const files: string[] = [];
  const walk = (absolute: string): void => {
    for (const entry of readdirSync(absolute)) {
      const full = join(absolute, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(".ts")) files.push(full);
    }
  };
  for (const directory of group.directories) walk(join(ROOT, directory));
  for (const file of group.files ?? []) files.push(join(ROOT, file));
  return files.sort();
}

function buildMutants(group: TargetGroup): Mutant[] {
  const mutants: Mutant[] = [];
  for (const file of collectTargetFiles(group)) {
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

/** The judging suite of one workspace: true when it passes (the
 * mutant survived), false when it fails or hangs (killed). */
async function runSuite(group: TargetGroup, directory: string): Promise<boolean> {
  try {
    await run("node", [...STRIP_TYPES_FLAGS, "--test", ...group.judges], {
      cwd: directory,
      timeout: group.suiteTimeoutMs,
    });
    return true;
  } catch {
    return false;
  }
}

interface GroupScore {
  readonly group: string;
  readonly killed: number;
  readonly total: number;
  readonly score: number;
  readonly survivors: readonly string[];
}

async function judgeGroup(group: TargetGroup, workspace: string): Promise<GroupScore> {
  // The judge must be sound before it judges: the suite runs once
  // on the unmutated sources, and a failure here aborts the group
  // loudly - a judge that cannot pass on the real kernel kills
  // every mutant for free and the score would be a vacuous 100%
  // (review of PR #100). The workspace is pristine here: no mutant
  // has been written yet.
  const baseline = await runSuite(group, workspace);
  if (!baseline) {
    throw new Error(
      "mutation(" + group.name + "): the judging suite does not pass on the unmutated sources - " +
        "every mutant would die for free and the score would be vacuous, the gate refuses to measure a broken judge",
    );
  }
  const mutants = buildMutants(group);
  if (mutants.length === 0) {
    throw new Error("mutation(" + group.name + "): no mutants produced - the harness is placebo, failing");
  }
  let killed = 0;
  const survivors: string[] = [];
  for (const mutant of mutants) {
    const target = join(workspace, relative(ROOT, mutant.file));
    writeFileSync(target, mutant.mutated);
    const survived = await runSuite(group, workspace);
    writeFileSync(target, mutant.original);
    if (survived) {
      survivors.push(relative(ROOT, mutant.file) + " [" + mutant.mutation + "]");
    } else {
      killed += 1;
    }
  }
  return { group: group.name, killed, total: mutants.length, score: killed / mutants.length, survivors };
}

async function main(): Promise<void> {
  const requested = process.argv[2] ?? "all";
  const selected = requested === "all" ? GROUPS : GROUPS.filter((group) => group.name === requested);
  if (selected.length === 0) {
    console.error("mutation: unknown group " + requested + " - known groups: " + GROUPS.map((group) => group.name).join(", "));
    process.exit(1);
  }

  const workspace = mkdtempSync(join(tmpdir(), "mutation-"));
  try {
    for (const entry of COPIED_ENTRIES) {
      cpSync(join(ROOT, entry), join(workspace, entry), { recursive: true });
    }
    // The judges must run, not fail to load: node_modules is
    // symlinked when the repository carries it (the CI runner
    // installs it; a bare sandbox has none and runs the kernel
    // group only, whose judges are dependency-free).
    const nodeModules = join(ROOT, "node_modules");
    if (existsSync(nodeModules)) {
      symlinkSync(nodeModules, join(workspace, "node_modules"), "dir");
    }

    let belowThreshold = 0;
    for (const group of selected) {
      const result = await judgeGroup(group, workspace);
      console.log(
        "mutation(" + result.group + "): " + result.killed + "/" + result.total +
        " killed (score " + (result.score * 100).toFixed(1) + "%), threshold " + (group.threshold * 100).toFixed(0) + "%",
      );
      for (const survivor of result.survivors) {
        console.log("  survived: " + survivor);
      }
      if (result.score < group.threshold) {
        belowThreshold += 1;
        console.error(
          "mutation(" + result.group + "): score " + (result.score * 100).toFixed(1) +
          "% below threshold " + (group.threshold * 100).toFixed(0) + "%",
        );
      }
    }
    if (belowThreshold > 0) process.exitCode = 1;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

void main();

