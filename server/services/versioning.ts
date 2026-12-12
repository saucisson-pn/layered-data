import {
  FORMALISM_VERSIONS_NAMESPACE,
  compareSemVer,
  parseFormalismVersionRecord,
  parseSemVerString,
} from "../models/formalismVersions.ts";
import type { FormalismVersionRecord, SemVer } from "../models/formalismVersions.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import type { StateStore } from "./ports.ts";

// The versioning service (issue 32, ADR-0108 draft): the read path of
// the formalism-versions schema, over the one StateStore contract
// exactly like every other service (issue 06; original issue #148's
// formalism_versions reads). The bare name resolves to the latest
// frozen version of the latest major (ADR-0108 draft rule 2, original
// ADR-0116 rule 2): majors pin in refines, and a bare reference rides
// the major boundary. Drafts never resolve - a draft has no version
// record at all, so a formalism that was never frozen answers
// nothing, structurally. The classifier of issue 33 assigns levels,
// the assembly of issue 34 polices the diamond and the drift; this
// service owns the resolution the rest of M6 builds on. A corrupt
// stored record is rejected loudly by the contract parser, never
// skipped silently.

/** Fields of resolveBareName. */
export interface ResolveBareNameOptions {
  readonly store: StateStore;
  readonly name: FormalismName;
}

/**
 * Resolves a bare formalism name to its latest frozen version of the
 * latest major (ADR-0108 draft rule 2). Null when the formalism has no
 * frozen version - a draft never resolves. Minor divergence within
 * the latest major resolves to the newest version of that major.
 */
export async function resolveBareName(options: ResolveBareNameOptions): Promise<FormalismVersionRecord | null> {
  const { store, name } = options;
  const keys = await store.keys(FORMALISM_VERSIONS_NAMESPACE);
  let latest: FormalismVersionRecord | null = null;
  let latestSemver: SemVer | null = null;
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
    const semver = outcome.parsed;
    if (latest === null || latestSemver === null || compareSemVer({ first: semver, second: latestSemver }) > 0) {
      latest = record;
      latestSemver = semver;
    }
  }
  return latest;
}
