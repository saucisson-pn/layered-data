import {
  FORMALISM_VERSIONS_NAMESPACE,
  compareSemVer,
  parseFormalismVersionRecord,
  parseSemVerString,
} from "../models/formalismVersions.ts";
import type { FormalismVersionRecord, SemVer } from "../models/formalismVersions.ts";
import type { VersionedFormalismName } from "../models/formalismVersions.ts";
import type { StateStore } from "./ports.ts";

// The versioning service (issue 32, ADR-0108 draft): the read path of
// the formalism-versions schema, over the one StateStore contract
// exactly like every other service (issue 06; original issue #148's
// formalism_versions reads). The bare name resolves to the latest
// frozen version of the latest major (ADR-0108 draft rule 2, original
// ADR-0116 rule 2): majors pin in refines, and a bare reference rides
// the major boundary. Drafts never resolve - a draft has no version
// record at all, so a formalism that was never frozen answers
// nothing, structurally. A pinned reference (issue 34) resolves to
// the latest frozen version of its own major: the pin refuses the
// major boundary, and within the major the resolution still rides
// the minors - minor divergence never conflicts (ADR-0108 draft rule
// 3), it resolves to the newest frozen version of the pinned major.
// The classifier of issue 33 assigns levels, the assembly of issue 34
// polices the diamond and the drift; this service owns the resolution
// the rest of M6 builds on. The kernel is a set of built-in frozen
// formalisms (issue 37, original #158): the resolvers answer a
// built-in's bare name exactly like a user formalism's @owner/name -
// one resolution, one version store, no special case for the trunk. The certified fingerprints of the frozen
// versions (issue 36) are the drift verdicts' comparison base: the
// freeze reads them per dependency before it polices the assembly it
// certifies. A corrupt stored record is rejected loudly by the
// contract parser, never skipped silently.

/** Fields of frozenVersionsOf. */
interface FrozenVersionsOptions {
  readonly store: StateStore;
  /** The formalism being resolved: a user formalism's @owner/name or a built-in's bare name (issue 37). */
  readonly name: VersionedFormalismName;
}

/**
 * Every frozen version record of one formalism, with its parsed
 * semver, in the store's key order. The shared walk of both
 * resolvers: the name filter is the query, the parse is the
 * contract's, and a vanished record between keys() and get() is a
 * loud failure, never a silent skip.
 */
async function frozenVersionsOf(options: FrozenVersionsOptions): Promise<Array<{ record: FormalismVersionRecord; semver: SemVer }>> {
  const { store, name } = options;
  const keys = await store.keys(FORMALISM_VERSIONS_NAMESPACE);
  const versions: Array<{ record: FormalismVersionRecord; semver: SemVer }> = [];
  for (const key of keys) {
    const raw = await store.get(key);
    if (raw === undefined) {
      // Unreachable in practice: keys() just listed this key; a
      // vanished record between the listing and the read is a loud
      // failure, never a silent skip.
      throw new Error(`formalism version record vanished mid-resolution: ${key}`);
    }
    const record = parseFormalismVersionRecord(raw);
    if (record.name !== name) {
      continue;
    }
    const outcome = parseSemVerString({ semver: record.semver });
    // Justification: the contract parser already refused any semver the pattern rejects.
    if (outcome.parsed === null) {
      throw new Error(`unparsable semver in a parsed record: ${record.semver}`);
    }
    versions.push({ record, semver: outcome.parsed });
  }
  return versions;
}

/** Fields of resolveBareName. */
export interface ResolveBareNameOptions {
  readonly store: StateStore;
  /** The formalism being resolved: a user formalism's @owner/name or a built-in's bare name (issue 37). */
  readonly name: VersionedFormalismName;
}

/**
 * Resolves a bare formalism name to its latest frozen version of the
 * latest major (ADR-0108 draft rule 2). Null when the formalism has no
 * frozen version - a draft never resolves. Minor divergence within
 * the latest major resolves to the newest version of that major.
 */
export async function resolveBareName(options: ResolveBareNameOptions): Promise<FormalismVersionRecord | null> {
  const versions = await frozenVersionsOf({ store: options.store, name: options.name });
  let latest: FormalismVersionRecord | null = null;
  let latestSemver: SemVer | null = null;
  for (const { record, semver } of versions) {
    if (latest === null || latestSemver === null || compareSemVer({ first: semver, second: latestSemver }) > 0) {
      latest = record;
      latestSemver = semver;
    }
  }
  return latest;
}

/** Fields of resolvePinnedName. */
export interface ResolvePinnedNameOptions {
  readonly store: StateStore;
  /** The formalism being resolved: a user formalism's @owner/name or a built-in's bare name (issue 37). */
  readonly name: VersionedFormalismName;
  /** The pinned major of the reference (`@owner/name@2`, issue 34); never chosen by the resolved side. */
  readonly major: number;
}

/**
 * Resolves a pinned formalism name to the latest frozen version of
 * its own major (ADR-0108 draft rule 2): the pin refuses the major
 * boundary - a newer major never reaches a pinned dependent - and
 * within the major the resolution rides the minors, the newest
 * frozen version of that major. Null when the major has no frozen
 * version: a draft never resolves, pinned or not.
 */
export async function resolvePinnedName(options: ResolvePinnedNameOptions): Promise<FormalismVersionRecord | null> {
  const versions = await frozenVersionsOf({ store: options.store, name: options.name });
  let latest: FormalismVersionRecord | null = null;
  let latestSemver: SemVer | null = null;
  for (const { record, semver } of versions) {
    if (semver.major !== options.major) {
      continue;
    }
    if (latest === null || latestSemver === null || compareSemVer({ first: semver, second: latestSemver }) > 0) {
      latest = record;
      latestSemver = semver;
    }
  }
  return latest;
}

/** Fields of certifiedFingerprintsOf. */
export interface CertifiedFingerprintsOfOptions {
  readonly store: StateStore;
  /** The dependency names the assembly's closure reached; a name without a frozen version certifies nothing. */
  readonly names: readonly VersionedFormalismName[];
}

/**
 * The certified dump fingerprints of the named formalisms' latest
 * frozen versions (ADR-0108 draft rule 4): one scan of the
 * formalism-versions namespace, the newest record per name winning
 * by the semver comparison. A name without any frozen version, or
 * whose latest record predates fingerprint measurement (a null
 * fingerprint), certifies nothing and is simply absent - the drift
 * verdict is about a dependency that certified a dump, and absence
 * is the caller's concern, never a guess here.
 */
export async function certifiedFingerprintsOf(options: CertifiedFingerprintsOfOptions): Promise<Readonly<Record<VersionedFormalismName, string>>> {
  const wanted = new Set<VersionedFormalismName>(options.names);
  const keys = await options.store.keys(FORMALISM_VERSIONS_NAMESPACE);
  const latest: Record<VersionedFormalismName, { record: FormalismVersionRecord; semver: SemVer }> = {};
  for (const key of keys) {
    const raw = await options.store.get(key);
    if (raw === undefined) {
      // Unreachable in practice: keys() just listed this key; a
      // vanished record between the listing and the read is a loud
      // failure, never a silent skip.
      throw new Error(`formalism version record vanished mid-read: ${key}`);
    }
    const record = parseFormalismVersionRecord(raw);
    if (!wanted.has(record.name)) {
      continue;
    }
    const outcome = parseSemVerString({ semver: record.semver });
    // Justification: the contract parser already refused any semver the pattern rejects.
    if (outcome.parsed === null) {
      throw new Error(`unparsable semver in a parsed record: ${record.semver}`);
    }
    const known = latest[record.name];
    if (known === undefined || compareSemVer({ first: outcome.parsed, second: known.semver }) > 0) {
      latest[record.name] = { record, semver: outcome.parsed };
    }
  }
  const certified: Record<VersionedFormalismName, string> = {};
  for (const { record } of Object.values(latest)) {
    if (record.dumpFingerprint !== null) {
      certified[record.name] = record.dumpFingerprint;
    }
  }
  return certified;
}
