/**
 * Checks and validation (issue 15): the check registry as data - a
 * corpus layer itself -, checks as coupled definition-and-use
 * (defining a check poses it), seam lint, validation verdicts and the
 * embedded test contract (`expect ... = ...`, `expect ... absent`).
 * This module is the innermost domain layer: pure data and pure
 * computation, no I/O, no imports.
 */

/** A JSON-shaped value: the data checks and expectations run against. */
export type CheckValue =
  | string
  | number
  | boolean
  | null
  | CheckValue[]
  | { [key: string]: CheckValue };

declare const CHECK_NAME_BRAND: unique symbol;

/**
 * A check name. Branded: only parseCheckName mints one, so an invalid
 * name cannot enter the registry without passing the parse boundary.
 */
export type CheckName = string & { readonly [CHECK_NAME_BRAND]: "CheckName" };

/** A contract: the named, readable specification a check guards. */
export type Contract = Readonly<{ name: string; spec: string }>;

/** An algorithm: the named evaluation a contract is bound to. */
export type Algorithm = Readonly<{
  name: string;
  run: (value: CheckValue) => boolean;
}>;

/**
 * A check couples its definition (the contract) with its use (the
 * algorithm): the two are posed together, never separately.
 */
export type Check = Readonly<{
  name: CheckName;
  contract: Contract;
  algorithm: Algorithm;
}>;

/**
 * One registry entry (a seam between contracts and algorithms): a
 * fully posed check, or an unpaired contract or algorithm that the
 * seam lint flags.
 */
export type Seam =
  | { kind: "check"; check: Check }
  | { kind: "contract"; contract: Contract }
  | { kind: "algorithm"; algorithm: Algorithm };

/**
 * The check registry as data: a plain record of named seams - itself
 * a corpus layer, with no behavior beyond its entries.
 */
export type CheckRegistry = Readonly<Record<string, Seam>>;

/** The embedded test contract: what a value is expected to be. */
export type Expectation =
  | { kind: "equal"; expected: CheckValue }
  | { kind: "absent" };

/** Typed domain errors of checks and validation; causes stay in the fields. */
export type CheckError =
  | { kind: "invalid-check-name"; value: string }
  | { kind: "duplicate-check"; name: CheckName }
  | {
      kind: "expectation-violated";
      expectation: Expectation;
      actual: CheckValue | undefined;
    };

/** Expected errors are values: a fallible operation returns this. */
export type CheckResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: CheckError };

/** One seam-lint finding; the kind names the unpaired or unreadable side. */
export type SeamFinding =
  | { kind: "contract-without-algorithm"; name: string }
  | { kind: "algorithm-without-contract"; name: string }
  | { kind: "contract-unreadable"; name: string };

/** The validation verdict of one check over one value. */
export type Verdict =
  | { check: CheckName; status: "pass" }
  | { check: CheckName; status: "fail" };

/** The empty registry every corpus layer starts from. */
export const EMPTY_REGISTRY: CheckRegistry = Object.freeze({});

/** Parse a check name; the empty or whitespace-padded string is rejected. */
export function parseCheckName(value: string): CheckResult<CheckName> {
  if (value.trim() === "" || value !== value.trim()) {
    return { ok: false, error: { kind: "invalid-check-name", value } };
  }
  // The single place the CheckName brand is minted: validation ran just above.
  return { ok: true, value: value as CheckName };
}

/**
 * Define a check and pose it: the returned registry carries the new
 * check under its name. Defining and posing are one act - a check is
 * never defined unposed. A duplicate name is an expected error.
 */
export function defineCheck(args: {
  registry: CheckRegistry;
  name: string;
  contract: Contract;
  algorithm: Algorithm;
}): CheckResult<{ registry: CheckRegistry; check: Check }> {
  const name = parseCheckName(args.name);
  if (!name.ok) return name;
  if (args.registry[name.value] !== undefined) {
    return { ok: false, error: { kind: "duplicate-check", name: name.value } };
  }
  const check: Check = Object.freeze({
    name: name.value,
    contract: args.contract,
    algorithm: args.algorithm,
  });
  const registry: CheckRegistry = Object.freeze({
    ...args.registry,
    [name.value]: { kind: "check", check },
  });
  return { ok: true, value: { registry, check } };
}

/**
 * Pose a contract without its algorithm. The seam lint flags the
 * unpaired contract; binding the algorithm happens through
 * defineCheck, which poses both sides at once.
 */
export function poseContract(args: {
  registry: CheckRegistry;
  name: string;
  contract: Contract;
}): CheckResult<{ registry: CheckRegistry }> {
  const name = parseCheckName(args.name);
  if (!name.ok) return name;
  if (args.registry[name.value] !== undefined) {
    return { ok: false, error: { kind: "duplicate-check", name: name.value } };
  }
  const registry: CheckRegistry = Object.freeze({
    ...args.registry,
    [name.value]: { kind: "contract", contract: args.contract },
  });
  return { ok: true, value: { registry } };
}

/**
 * Pose an algorithm without its contract. The seam lint flags the
 * unpaired algorithm; the contract arrives through defineCheck.
 */
export function poseAlgorithm(args: {
  registry: CheckRegistry;
  name: string;
  algorithm: Algorithm;
}): CheckResult<{ registry: CheckRegistry }> {
  const name = parseCheckName(args.name);
  if (!name.ok) return name;
  if (args.registry[name.value] !== undefined) {
    return { ok: false, error: { kind: "duplicate-check", name: name.value } };
  }
  const registry: CheckRegistry = Object.freeze({
    ...args.registry,
    [name.value]: { kind: "algorithm", algorithm: args.algorithm },
  });
  return { ok: true, value: { registry } };
}

/** Type guard: a contract is readable when its spec is not blank. */
export function isReadableContract(contract: Contract): boolean {
  return contract.spec.trim() !== "";
}

/**
 * Seam lint over a registry: every posed contract must be paired with
 * an algorithm and readable, every posed algorithm with a contract.
 * Findings come back as typed data, in registry order.
 */
export function lintSeams(args: { registry: CheckRegistry }): SeamFinding[] {
  const findings: SeamFinding[] = [];
  for (const [name, seam] of Object.entries(args.registry)) {
    if (seam.kind === "contract") {
      findings.push({ kind: "contract-without-algorithm", name });
    } else if (seam.kind === "algorithm") {
      findings.push({ kind: "algorithm-without-contract", name });
    } else if (!isReadableContract(seam.check.contract)) {
      findings.push({ kind: "contract-unreadable", name });
    }
  }
  return findings;
}

/**
 * Validate one value against every posed check in the registry: one
 * verdict per check, pass when the check's algorithm accepts the value.
 */
export function validate(args: {
  registry: CheckRegistry;
  value: CheckValue;
}): Verdict[] {
  const verdicts: Verdict[] = [];
  for (const seam of Object.values(args.registry)) {
    if (seam.kind !== "check") continue;
    const passed = seam.check.algorithm.run(args.value);
    verdicts.push({
      check: seam.check.name,
      status: passed ? "pass" : "fail",
    });
  }
  return verdicts;
}

/** Deep equality over JSON-shaped values: arrays and objects compare by content. */
export function checkValuesEqual(a: CheckValue, b: CheckValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((element, index) => checkValuesEqual(element, b[index] as CheckValue));
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(b, key) &&
        checkValuesEqual(a[key], b[key]),
    );
  }
  return a === b;
}

/**
 * Evaluate one embedded expectation against an actual value. An
 * `expect ... = ...` that does not hold, or an `expect ... absent`
 * over a present value, is the `expectation-violated` error.
 */
export function checkExpectation(args: {
  expectation: Expectation;
  actual: CheckValue | undefined;
}): CheckResult<null> {
  if (args.expectation.kind === "absent") {
    if (args.actual === undefined) return { ok: true, value: null };
    return {
      ok: false,
      error: {
        kind: "expectation-violated",
        expectation: args.expectation,
        actual: args.actual,
      },
    };
  }
  if (args.actual === undefined || !checkValuesEqual(args.actual, args.expectation.expected)) {
    return {
      ok: false,
      error: {
        kind: "expectation-violated",
        expectation: args.expectation,
        actual: args.actual,
      },
    };
  }
  return { ok: true, value: null };
}
