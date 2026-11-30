import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import ts from "typescript";

/**
 * Structure checker (issue 02): the mechanical half of the scaffold's
 * layout contract, next to ESLint's layer boundaries.
 *
 * - root-whitelist: the tracked top-level entries equal
 *   allowed-root.txt (the same comparison CI runs, runnable locally);
 * - jsx-balance: JSX lives in .tsx files only - a .ts file containing
 *   JSX, or a .tsx file containing none, is a violation.
 *
 * Exit 0 when the tree is clean, exit 1 with one line per violation.
 */

export type StructureCheck = "root-whitelist" | "jsx-balance";

export type Violation = {
  check: StructureCheck;
  file: string;
  detail: string;
};

/** Parse allowed-root.txt: bare names, `#` comments, blank lines. */
export function readAllowedRoots(repositoryRoot: string): string[] {
  return readFileSync(join(repositoryRoot, "allowed-root.txt"), "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line !== "")
    .sort();
}

/** The tracked top-level entries of the repository, sorted. */
export function collectRootEntries(repositoryRoot: string): string[] {
  const tracked = execFileSync("git", ["ls-files"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  const roots = new Set(
    tracked
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.split("/")[0] ?? ""),
  );
  return [...roots].sort();
}

/** Compare tracked top-level entries against the whitelist. */
export function checkRootWhitelist(args: {
  actualRoots: string[];
  allowedRoots: string[];
}): Violation[] {
  const allowed = new Set(args.allowedRoots);
  return args.actualRoots
    .filter((root) => !allowed.has(root))
    .map((root) => ({
      check: "root-whitelist" as const,
      file: root,
      detail: "top-level entry missing from allowed-root.txt",
    }));
}

/** List every .ts/.tsx source file under a directory, with its text. */
export function listSourceFiles(directory: string): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(fullPath));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push({ path: fullPath, text: readFileSync(fullPath, "utf8") });
    }
  }
  return files;
}

function countJsxNodes(source: ts.SourceFile): number {
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxElement(node) ||
      ts.isJsxSelfClosingElement(node) ||
      ts.isJsxFragment(node)
    ) {
      count += 1;
    }
    node.forEachChild(visit);
  };
  visit(source);
  return count;
}

/**
 * JSX/tsx balance over the given files. Every file is parsed as TSX so
 * JSX syntax is recognized in both extensions; a .ts file must contain
 * no JSX node and a .tsx file at least one.
 */
export function checkJsxBalance(files: { path: string; text: string }[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    const source = ts.createSourceFile(
      file.path,
      file.text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const jsxCount = countJsxNodes(source);
    if (file.path.endsWith(".ts") && jsxCount > 0) {
      violations.push({
        check: "jsx-balance",
        file: file.path,
        detail: `.ts file contains ${String(jsxCount)} JSX node(s); JSX belongs in .tsx`,
      });
    }
    if (file.path.endsWith(".tsx") && jsxCount === 0) {
      violations.push({
        check: "jsx-balance",
        file: file.path,
        detail: ".tsx file contains no JSX; rename it to .ts",
      });
    }
  }
  return violations;
}

/** Run every structure check over a repository tree. */
export function checkStructure(args: { repositoryRoot: string }): Violation[] {
  const { repositoryRoot } = args;
  return [
    ...checkRootWhitelist({
      actualRoots: collectRootEntries(repositoryRoot),
      allowedRoots: readAllowedRoots(repositoryRoot),
    }),
    ...checkJsxBalance(listSourceFiles(join(repositoryRoot, "src"))),
  ];
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const repositoryRoot = process.cwd();
  const violations = checkStructure({ repositoryRoot });
  for (const violation of violations) {
    console.error(`structure: [${violation.check}] ${violation.file}: ${violation.detail}`);
  }
  if (violations.length > 0) {
    console.error(`structure: ${String(violations.length)} violation(s)`);
    process.exit(1);
  }
  console.log("structure: clean");
}
