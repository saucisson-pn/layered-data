# Layered Data - normative semantic specification

> **Status in this repository.** This is the normative reference for
> `src/domain/`: what the kernel *does*, implementation-independent.
> The obligations below (O1 to O18) and the conformance requirements
> (C1 to C8) - and the two-regime theorems (T1 to T3) - are
> executable: the specification harness (rebuild plan item 12,
> `docs/rebuild-plan.md`) checks them as properties over the
> built-in corpus and over dedicated spaces - conformance
> measurements, not formal demonstrations. Bracketed names refer
> to the operations of the reference kernel (the original
> repository's TypeScript domain, the behavioral oracle of the
> rebuild charter); the rebuilt kernel names its own operations.
> The document is ported from the French original
> (`docs/specification.md` of the original repository, branch
> `daily`), which stays the source; obligations, conformance
> requirements and theorems carry over unchanged in substance.
> In-line decision citations are renumbered to the rebuild plan
> (appendix A), and numbered rule references (R2, R3, R6 to R10)
> keep the source paper's numbering. The port applies the rebuild
> vocabulary: `provides`, `transparent`, `absent` and `first-wins`
> are the observable vocabulary of the product.

**Status.** Normative specification, extracted from the reference
kernel (the original repository's TypeScript domain, itself extracted
from the original workshop). It describes what the kernel *does* -
address-based closure, re-rooting, first-wins, desugaring, checks,
invalidation - independently of any implementation. Every conforming
kernel must satisfy the obligations of §11. The terms **MUST**,
**MUST NOT**, **MAY** carry their usual normative sense. Details cited
in brackets refer to the kernel's functions: `[closure]`,
`[resolveRef]`...

**Scope.** The semantics of *reading*. Out of scope: the
domain-check registry (content, not mechanism), the rendering
views, the workshop interface.

---

## 1. Data model

A **space** is a named set of **layers**. A layer is a tree of values
whose keys are strings. The values are:

| Value | Role |
| --- | --- |
| dictionary (dict) | interior node; only a dict can be *seen* as a node |
| scalar (number, boolean, string) | leaf value |
| `null` (abstract slot) | **transparent**: present but silent, the read continues |
| `Ref(anchor, path)` | designation *through* layers (late binding) |
| `LRef(layer)` | designation *of a whole layer* |
| `AddrView(layer, path)` | address view, an internal product of reads (never posited in data) |

A **fixed set of special keys** structures every node and is never
seen as content: `refines`, `implicits`, `specification`, `anchors`,
`defaults`, `checks`, `check-definitions`, `bindings`, `note`,
`tests`. Any other key is a **member** of the node.

**Conventions.** The insertion order of keys is significant and
preserved by every implementation. A dict node with a key set to
`null` *declares* the key without providing it.

**Formalism identifiers** (plan item 30; original ADR-0115,
appendix A). A layer bears a **bare name**
(`[a-z0-9][a-z0-9-]{0,63}`): the built-in corpus's (read-only) or the
layer server's. A **qualified formalism** is written
`@user/formalism` - exactly two segments, the first names the owner,
the second the formalism. The qualified name is reserved: it cannot
designate a built-in layer, and a bare name of the layer server
cannot shadow a built-in name (staging verdict, plan item 30). The
optional version is added as a suffix (`@user/formalism@2`, plan
items 32 and 34) - out of scope of this section.

---

## 2. Addresses and raw

An **address** is a pair `(layer, path)` - path = a sequence of keys,
possibly empty (layer root).

**Raw** `[raw(l, p)]`: descends the path `p` in the layer `l`. Raw
returns the node reached if it is a dict; `null` in every other case:
missing key, non-dict intermediate, or **scalar** leaf node.

**Obligation O1.** A scalar is never visible as a node: the raw of a
scalar address is `null`. Scalars live only as *values of keys*.

**Raw value** `[rawValue(l, p, k)]`: the first **unresolved** value of
the key `k` found in the closure of `(l, p)` (§3), ignoring `null`
values. Used by desugaring to copy entries without resolving them
(§8).

---

## 3. Closure

The **closure** `C(l, p)` of an address is the **ordered,
deduplicated** list of the addresses that define it, from the most
specific to the most generic. It is the heart of the semantics:
every read walks it in this order (§6).

**Computation** `[computeClosure]`:

1. **Base.** Itself `[l, p]` if `raw(l, p) != null`. Then the
   **parent's members**: for each `[pl, pp]` of `C(l, p')` (where
   `p'` = `p` without its last segment), the candidate
   `[pl, pp + last]`, if it is not the current address and if its
   raw is non-null.
2. **Entries.** The first member of the base whose node carries
   `refines` provides the **entries**; that member is the
   `entriesFrom`. The **resolution holder** (`entriesHolder`) - the
   re-rooting, see §4 - depends on it.
3. **Output order**:
   a. the own node (if it exists);
   b. the **refines chain**: each resolved entry (§4) pushes its
      target, then all the sources of the closure of the designated
      *view* (**union** shadow, §7), then, recursively, the refines
      of that view;
   c. the remaining parent's members, **without re-expansion**, at
      the end of the list.

**Obligations.**

- **O2 (specificity).** The output order encodes specificity: own
  node, then the refines chain in declared order, then the parent's
  members. This is the semantics of R3: in a `refines` list, the
  specific MUST precede the generic.
- **O3 (deduplication).** An address appears at most once; the first
  insertion wins.
- **O4 (parent's members).** The parent's members are never
  re-expanded: a parent member's refines does not descend a notch.
- **O5 (cycle guard).** If the computation of `C(a)` re-enters on
  `a`, the re-entered entry returns an empty list and the frames in
  progress from that point are **tainted**: their results MUST NOT
  be memoized (§10), because a result from a cycle guard depends on
  call order.

**Layer-level closure.** `C(l, [])` follows the same algorithm; its
`refines` are the LRefs of the root. The space MUST be **acyclic in
LRef at layer level** (a prerequisite of desugaring, §8); cycles in
the types are neutralized by O5.

**Major pinning** (plan items 32 and 34; original ADR-0116,
appendix A, rule 2). A reference may pin a major:
`@user/formalism@2` (or `@layer@2` for a bare name). The resolution
of a pinned name targets the latest frozen version of that major;
the bare name targets the latest frozen version of the latest
major. Resolution happens **once per name and per assembly**, never
per path. A draft never resolves, pinned or not.

---

## 4. Designation resolution and re-rooting

**Entry** `[resolveEntry]`:

- `LRef(c)` -> the target AND the designated view are `(c, [])`.
- `Ref(a, q)` -> resolved by `resolveRef` against the holder; the
  result MUST be an address (a view) - a scalar leaves the entry
  without an object (ignored).

**Anchor search** `[resolveRef(ref, holder)]`. A `Ref(anchor, path)`
resolves against a **holder** `(hl, hp)`:

1. For `i` from `|hp|` to `0` (prefixes longest first): if `anchor`
   is in `anchorsAt(hl, hp[:i])` (§5), the current prefix is
   retained; otherwise continue.
2. **Root anchors** (`i = 0`): if `anchor` is the name of a layer of
   the closure `C(hl, [])`, the position is the **current view**
   `(hl, [])` - the designation stays in the chain; otherwise it is
   a **foreign layer** and the position is `(anchor, [])`.
3. **Deep anchors** (`i > 0`): the position is `(hl, hp[:i])` - the
   reference is **re-rooted in the reading layer**, never in the
   origin layer of the member. This is the mechanism that carries a
   specific field of a layer down its whole refinement chain (the
   diamond's weight arrives by the second way, the crossed
   containers of `bd` by the first - the `weighted-bipartite` note
   is its measured trace).
4. **Path**: for each key `k` of `ref.path`, read `read(pos, k)`:
   - `null` -> total failure ("interrupted path"), the resolution
     returns `null`;
   - an `AddrView` view -> the position jumps to the view (the
     binding is **late**: the target may be posited lower in the
     stack);
   - scalar -> the scalar is the result (end of the path).

**Entry holder (re-rooting of entries).** For the `refines` entries
of the closure, the holder MUST be determined thus
`[computeClosure]`: if the `entriesFrom` member lives in the current
layer (`b.layer == l`), the holder is that member as is; otherwise,
if its path has more than one segment AND its parent has a
non-null raw in the `entriesFrom` layer, the holder is re-rooted as
`(l, b.path)` - the entry resolves *in the reading layer*; otherwise
the holder is the current address `(l, p)`.

**Obligation O6 (late binding).** A `Ref` may target a path
nonexistent at the time it is posited; the resolution happens in the
reading layer, at read time. No resolution is frozen at positing.

---

## 5. Anchors

`anchorsAt(l, p)`: the **ordered union**, over the sources of
`C(l, p)`, of the last segment of each source's path - or the
**layer name** for a root source `[anchorsAt]`. A source in the
course of computation (an open frame) contributes nothing (cycle
prudence).

**Obligation O7.** The anchors of an address are the union of the
anchors of its closure (R10); a fragment carries its name as an
anchor, otherwise it is invisible from an instance that climbs back
toward the built-in corpus.

---

## 6. First-wins reading

`read(l, p, k)` `[read]`: walks `C(l, p)` **from the most recent to
the oldest** source, that is, in the output order of the closure:

1. If the node is a dict carrying `k` with a non-`null` value:
   - dict -> returns `AddrView(l, p + [k])`: the key opens a
     **sub-address**, read in the current layer (not in the source
     layer);
   - `LRef(c)` -> returns `AddrView(c, [])`;
   - `Ref` -> resolution against `(l, p)` (§4); returns a view or
     the resolved scalar;
   - scalar -> returns the scalar.
2. Otherwise the source is skipped: missing key = silence, key
   `null` = **transparent** (the abstract slot provides nothing,
   the read continues).

The first source that provides decides: this is **first-wins**.
The only judge of a value is specificity - the structure of the
`refines` (O2): the first source defining a key = most specific. A
divergence of value between INCOMPARABLE sources is not a
semantics: it is an **order conflict** (plan item 12; original
ADR-0106, appendix A) - inventoried by the linter, refused by
strict staging, never signed: resolving it is restructuring.

**Obligation O8.** The observable statuses of a read are exactly:
`provides`, `transparent`, `absent` - in that walk order. Every
implementation MUST be able to expose this scan (the workshop does
it in panel 3).

**Obligation O9 (withdrawn, plan item 12; original ADR-0106,
appendix A).** The opaque mask - a value that short-circuits every
read - is withdrawn from the algebra: no act subtracts from below,
the monotonicity of inheritance is a theorem. The number stays
reserved, the obligation no longer describes anything.

---

## 7. Unions and membership

A **union** is a collection whose `refines` designates other
collections (R6). Its semantics lives in the closure: by O3-b, the
pushed target carries with it **all the concrete sources** of the
designated view (**union shadow**) - membership is the enumeration.

**Membership** `[memberOf]`: `val` is in `cont` iff (a) shortcut:
`val` is a direct child of `cont` (same layer, `val`'s path =
`cont`'s path + one key), or (b) the **concrete node designated**
by `val` - the first source of its closure - is identical to the
one designated by a member of `cont`.

**Obligations.**

- **O10.** A union is valid only for sub-collections with disjoint
  keys; the dedup is first-wins (O3).
- **O11 (R8).** At the address of a union, any exact-counting
  constraint is structurally unreadable: on an aliased collection,
  only a `minimum` can be posited; exact constraints go through a
  domain check defining its members **by type** through the view.

---

## 8. Desugaring

Desugaring copies, **without resolving them** (late binding
preserved, O6), the `implicits` entries of a node into the
`refines` of its non-special children `[desugar]`:

1. Pre-order walk of the layer's raw, key insertion order.
2. For each node: children = non-special dict members. If there
   are none, nothing.
3. `implicits = rawValue(node, "implicits")` - the first
   **unresolved** value by first-wins, hence **inherited by the
   models**. An empty list = nothing.
4. For each child: create `refines` if absent, then add each absent
   entry (structural equality of `Ref`/`LRef`, deduplication).

**Obligations.**

- **O12 (idempotence).** Re-running desugaring on an already
  desugared space changes nothing.
- **O13.** Desugaring happens in a **topological order of the
  layers** (DFS over the root LRefs, insertion order): implicits
  can bind only after their sources.
- **O14 (R9).** A model collection that does not refine
  `collection` has a closure that never reaches the root of
  collections: its bounds would be read but never verified (a
  vacant check). Every posited collection MUST tie back to the
  root.

**Assembly preconditions** (plan items 32 and 34; ADR-0108 draft,
original ADR-0116 rules 3 to 5). Desugaring presupposes an
assembled space the versioning policy has already policed:

- **One major per name per closure.** The transitive LRef closure
  of an assembly contains at most one major per formalism name
  (§3); a diamond with divergent majors is a `version-conflict`
  verdict naming the formalism, the divergent majors and both
  diamond paths. Minor divergence within one major never
  conflicts, and an unpinned reference never conflicts - the bare
  name rides the major boundary.
- **Acyclicity on majors.** The graph of majors - one node per
  name and pinned major, edges the root LRefs - MUST be acyclic;
  a cycle (the unpinned instance included) is a `major-cycle`
  verdict carrying the label chain.
- **No silent drift.** Every frozen dependency's measured dump is
  compared with the certified fingerprint the host recorded; a
  divergence is a `drift` verdict naming the assembly, the
  dependency and both fingerprints, and requires explicit
  re-certification of the dependent. Never a silent behavior
  change.

---

## 9. Check execution

A **check** is a label carried by the `checks` key of a node,
inherited through the closure, resolved by a **registry** external
to the mechanism (R7: the kernel is never modified for a formalism)
`[runChecks]`:

1. Walk of the layer's flattened view.
2. At each address: for each source of the closure carrying
   labels, execute the registry's function, **deduplicated by
   (address, label)**.
3. Errors are data messages, exact and stable formatting; the
   address is prefixed: `layer::path - message`.

**Obligation O15.** A label unknown to the registry is silently
ignored (never an exception). A label has **one semantics per
registry**: redefining `simple` in a sub-space with another meaning
is a non-conformity to record, never a usage.

**The declarative stratum** (plan item 15; original ADR-0105,
appendix A). A label may carry its semantics in the language
itself: `check name { ... }` defines the check by positing it. The
couple - level (the reading stratum judges only at layer roots),
condition (a read binding, the base's only value-parameter),
judgements (`when`/formula/message) - lands in the internal
container `check-definitions`, never addressed directly: the sugar
is its only door. The formulas are closed phrases of the
first-order fragment (forall/exists, `=`, `!=`, `not`, `and`, `or`,
`=>`, parentheses; a term in proposition position is the existence
predicate - a term may fail to denote); the terms are slash paths
anchored on a quantified variable or the judged address, and a
formula's universe is the definer's declared vocabulary, never a
layer name. The duplicate is refused at assembly: a couple is never
replaced - identical re-positing (up to alpha-renaming, over the
whole couple) is tolerated, divergent re-positing is a verdict, and
only co-visible posits at the same address confront each other. O15
becomes structural: a label carrying a couple can no longer be
redefined. The algorithmic table remains the base's execution (plan
item 15; original ADR-0102, appendix A); the declarative stratum is
measured against it, address by address, and judges with the
witnesses free of the falsifying assignment - all of them,
templates `{x}` (key) and `{x*}` (address tuple) rendered in place.
A formula that exhausts its budget never judges in silence:
diagnosis, not blinding.

---

## 10. Memoization and invalidation

Closures may be memoized `[closure, touch]`. Every memo entry
carries:

- its **list** (the result);
- its **dependencies**: every raw `raw(l, p)` read during the
  computation, including the own raw, collected in the open frame
  (and inherited by the parent frame, tainted included);
- its **generation**.

**Write protocol** (`touch(layer, path)`):

- **addition** of a path: zero invalidation (nothing memoized
  consulted it);
- **removal / restructure**: declare the **parent**;
- **value write**: declare the **written node**.

An entry is **invalid** iff an event posterior to its computation
**covers** one of its dependencies: same layer, and the event's
path is an **exact** prefix of the dependency's path (segment
bounds are explicit: `places` does not cover `places2`); empty path
= the whole layer. An entry that survives the check re-stamps its
generation.

**Obligations.**

- **O16.** On an **immutable** space, no event is posited and every
  entry is valid in O(1): results are independent of call order.
- **O17.** Results from a cycle guard (tainted frame, O5) are not
  memoized. **Assumed consequence**: on a *mutable* space
  containing a type cycle, the closure may depend on call order -
  the space's layers MUST therefore be acyclic to guarantee
  determinism.
- **O18.** The parent inherits the dependencies of everything it
  reads (closures and memo entries), otherwise its own memo is
  blind.

---

## 11. Conformance requirements

An implementation is conforming if, on a reference space:

1. **C1 - Closures.** For each address of the space, the closure
   list is identical, component-wise, to the reference (orders
   O2 to O4 included).
2. **C2 - Reads.** Each read `(address, key)` returns the same
   value **and the same observable status** (O8).
3. **C3 - Keys.** `keys` returns the same ordered list.
4. **C4 - Anchors.** `anchorsAt` returns the same ordered union
   (O7).
5. **C5 - Desugaring.** After topological desugaring (O13), the
   space's raw is identical, and idempotence O12 holds on a second
   pass.
6. **C6 - Checks.** Check errors are identical, order and format
   included (O15).
7. **C7 - Invalidation.** For the three mutation scenarios
   (addition, removal, write): the invalidated entries are exactly
   those covered by §10's protocol; after `touch`, the golden
   re-walk is identical to the original golden walk outside the
   mutated zone.
8. **C8 - Immutability.** On the immutable space, results do not
   depend on call order (O16), including in the presence of type
   cycles (O5: empty lists, not memoized).

**Recommended verification style.** Conformance is verified by
**equivalence of normalized dumps** on dedicated spaces (the
harness's DATA/OUT protocol), completed by property tests:
desugaring idempotence, invariance of closures under permutation
of unlinked layers, exact propagation of `touch` (C7). A byte diff
is acceptable only on dumps whose typography is frozen; for
everything else, prefer the **normalized semantic** diff.

---

## 12. Worked example (the diamond, a read step by step)

Reading `wb1::arcsAB::e2::weight` in the diamond
`weighted-bipartite = [bipartite-digraph, weighted-hypergraph]`:

1. Closure of `wb1::arcsAB::e2`: own node `e2`, then the refines
   chain - the re-rooted target pushes `bd`'s `arcAB_type`
   (crossed containers), then `edge_type` re-rooted in the
   diamond's chain, where `bd`'s **crossed record arrives at the
   head** (O2: the refines order, specific first), then the
   parent's members (`e1`, the other member, silent).
2. `weight` is posited neither on `e2` nor in the crossed record;
   the first source defining it is
   `weighted-hypergraph::edge_type` (`weight`, default 1) -
   reached by the **second way** of the diamond.
3. The read returns `1`: the weight inherited across the
   composition, without `wb1` having declared anything. This is
   the measured scenario S10, and the reason why a junction node
   declared as its own self-refers and **demotes** its way (R2):
   the re-rooting (§4.3) would prevent it from arriving at the
   head.

---

## 13. Clarifications settled by measurement (normative)

Two points left open by the text above were settled by a measured
conformance pass and are now normative:

- desugaring copies the `implicits` into the **direct non-special
  dict children** of the carrying node - and `implicits` itself is
  read **by first-wins in the closure**, hence inherited by the
  models (§8.3);
- an entry invalidated by `touch` is invalidated **if and only if**
  one of its *dependencies* (not its own address) is covered by the
  event - a closure of `vertices` depends on `places` and
  invalidates with it (§10).

---

## 14. Theorems of the two-regime algebra (plan item 12; original
ADR-0106, appendix A)

The decision behind item 12 withdrew two gestures and gained three
guarantees: what `mask` and `assume` took for granted becomes
demonstrable - the algebra is small enough to carry its own
theorems. Here they are, stated and sketched in the terms of this
specification; the specification harness measures them (T1, T2,
T3) with the discipline of the rest of the dossier: measured first,
frozen afterward.

**The two regimes.** The MEMBERS merge cumulatively - union,
insertion order preserved, re-merged at every read (§7, O3, O10);
the LEAVES are declared points, read first-wins by SPECIFICITY -
the structure of the `refines` is the only judge (§6, O2). No act
subtracts from below, no act replaces, no act blesses (O9
withdrawn).

### Theorem T1 (confluence)

The read of an address is a function of the specificity order of
its closure: no act can change a read it does not structurally
dominate.

*Sketch.* The closure `C(l, p)` is a deterministic walk of the raw
tree and of the `refines` structure (§3, O2 to O4); the read walks
`C(l, p)` from the most recent to the oldest source and stops at
the first provider (§6). Between comparable sources, specificity
decides - it is structure, not convention. Between incomparable
sources, no act decides anymore: the leaf divergence is an order
conflict - inventoried, refused in strict staging, never a
semantics (§6) - and the read falls back on insertion order, which
possesses only determinism (O16). The read therefore depends only
on what structurally dominates it. **Measured** (original reference
corpus): the census of leaf conflicts over the whole built-in
corpus is empty; the divergence probe inventories exactly its
conflict, reads it in the `refines` order, inverts when the order
inverts - and nothing can silence it anymore; the permutation
invariance of the assembly (C8) is the same theorem over the 47
layers.

### Theorem T2 (conservativity)

An added layer provides members and points leaves only within its
own posterity: the space never disturbs the read of layers it does
not descend from.

*Sketch.* Let `L` be a layer and `P(L)` its posterity - the layers
that a node, anywhere in the tree, transitively designates the
branch of `L` through the anchors of its `refines` (§3). The
posterity is taken node by node, not root by root: a `positions`
refines `@collection` without its root descending from it
(measured). An address `A` of a layer `B` not in `P(L)` reads only
what its closure reaches; each `refines` is posited by the layer
that carries it, and the closure of `A` borrows only edges posited
outside the branch of `L` - the walk of `A` never enters it.
Removing `L` and its whole posterity therefore changes neither the
closure, nor the keys, nor the reads of `A`. **Measured** (original
reference corpus): for each of the 47 layers of the built-in
corpus, removing the layer and its posterity leaves intact, address
by address, everything outside the posterity - closures, keys and
reads compared identical.

### Theorem T3 (monotonicity)

Growing a space can only grow what a walk enumerates: no arrival
removes a member, a name, or a check couple.

*Sketch.* The three cumulative containers - the members, the names
(the alias law: `extend` adds a synonym, the original survives),
the check couples (plan item 15; original ADR-0105, appendix A: a
couple is never replaced - identical re-positing is tolerated,
divergent re-positing is a verdict posited at assembly) - are
ordered unions, re-merged at every read (§7, O3, O10): one more
source adds its entries in position, removes none. The arrival of
an ANCESTOR - the difficult direction, a base landing after its
descendants - only lengthens the closures: no key of an old
address disappears; an arrival can displace one (the first
provider changes), never erase it (measured). **Measured**
(original reference corpus): the 46 growths of the assembly
starting from the most recent layers - every arrival is an
ancestor or an incomparable, never a descendant - every old
address keeps all its keys and can only gain; and the couple probe:
identical re-positing is tolerated, silent, divergent re-positing
is refused - a replacement never lands.

---

## Appendix A - Ported decision references

The French original cites its repository's decision series; this
port renumbers in-line citations to the decisions that carry them
here (`docs/rebuild-plan.md` section 5), per the port rule of
rebuild plan section 8.5. Mapping:

| Original citation | Carried here by |
| --- | --- |
| ADR-0102 (algorithmic checks table) | plan item 15 |
| ADR-0105 (declarative check stratum) | plan item 15 |
| ADR-0106 (executable specification, two-regime algebra, O9 withdrawal) | plan items 12 and 17 |
| ADR-0115 (formalism identifiers) | plan item 30 |
| ADR-0116 (versioning, major pinning) | plan items 32 and 34 |
| issue #144 (built-in shadowing refused by staging) | plan item 30 |

When the instance ADRs of these decisions land, they carry the
back-references. The ADR index (`docs/decisions/README.md`) may
take this mapping over then; touching it here would exceed the
sanctioned ADR-draft exception of the review preconditions.
