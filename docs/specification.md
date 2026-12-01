# Layered Data - normative semantic specification

> **Status in this repository.** This is the normative reference for
> the space kernel under `src/domain/`: what the kernel *does*,
> implementation-independent. The obligations below (O1-O18), the
> conformance requirements (C1-C8) and, since ADR-0106, the two-regime
> theorems (T1-T3) are executable: the property harness of issue 12
> measures them over the bedrock corpus and dedicated spaces -
> conformance measurements, not formal demonstrations. Bracketed names
> refer to kernel operations.

**Status.** Normative specification, extracted from the reference
kernel (layered-data, TypeScript kernel extracted from the workshop).
It describes what the kernel *does* - address-based closure,
re-rooting, first-wins reads, desugaring, checks, invalidation -
independently of any implementation. Every conforming kernel must
satisfy the obligations of section 11. **MUST** and **MAY** follow
their usual normative meaning.

**Scope.** Read semantics. Out of scope: the domain check registry
(content, not mechanism), render lenses, the workshop interface.

---

## 1. Data model

A **space** is a named set of **layers**. A layer is a tree of values
whose keys are strings. The values are:

| Value | Role |
| --- | --- |
| dictionary (dict) | inner node; only a dict can be *seen* as a node |
| scalar (number, boolean, string) | leaf value |
| `null` (abstract slot) | **transparent**: present but silent, the read continues |
| `Ref(anchor, path)` | designation *across* layers (late binding) |
| `LRef(layer)` | designation *of an entire layer* |
| `AddrView(layer, path)` | address view, internal product of reads (never set in data) |

A **fixed set of special keys** structures each node and is never seen
as content: `refines`, `implicits`, `specification`, `anchors`,
`defaults`, `checks`, `check-definitions`, `bindings`, `note`, `tests`.
Any other key is a **member** of the node.

**Conventions.** Key insertion order is significant and preserved by
every implementation. A dict node whose key holds `null` *declares*
the key without providing it.

**Formalism identifiers (ADR-0115).** A layer bears a **bare name**
(`[a-z0-9][a-z0-9-]{0,63}`): that of the kernel (read-only) or of the
visitor sandbox. A **qualified formalism** is written `@user/formalism`
- exactly two segments, the first names the owner, the second the
formalism. The qualified name is reserved: it cannot designate a kernel
layer, and a bare sandbox name cannot shadow a kernel name (staging
verdict, issue #144). An optional version suffixes it
(`@user/formalism@2`, ADR-0116) - out of scope for this section.

---

## 2. Addresses and raw reads

An **address** is a pair `(layer, path)` - path = sequence of keys,
possibly empty (layer root).

**Raw** `[raw(l, p)]`: descends path `p` in layer `l`. Raw returns the
reached node if it is a dict; `null` otherwise: absent key, non-dict
intermediate, or **scalar** leaf node.

**Obligation O1.** A scalar is never visible as a node: the raw of a
scalar address is `null`. Scalars live only as *key values*.

**Raw value** `[rawValue(l, p, k)]`: the first **unresolved** value of
key `k` in the closure of `(l, p)` (section 3), ignoring `null` values.
Used by desugaring to copy entries without resolving them (section 8).

---

## 3. Closure

The **closure** `C(l, p)` of an address is the **ordered, deduplicated**
list of addresses that define it, from the most specific to the most
generic. It is the heart of the semantics: every read walks it in this
order (section 6).

**Computation** `[computeClosure]`:

1. **Base.** Itself `[l, p]` if `raw(l, p) != null`. Then the **parent
   members**: for each `[pl, pp]` of `C(l, p')` (where `p'` = `p`
   without its last segment), the candidate `[pl, pp + last]`, if it is
   not the current address and its raw is non-null.
2. **Entries.** The first member of the base whose node bears `refines`
   provides the **entries**; this member is the `entriesFrom`. The
   **resolution holder** (`entriesHolder`) - the re-rooting, see
   section 4 - depends on it.
3. **Output order**:
   a. the own node (if it exists);
   b. the **refines chain**: each resolved entry (section 4) pushes its
      target, then all the sources of the closure of the designated view
      (union shadow, section 7), then, recursively, the refines of that
      view;
   c. the remaining parent members, **without re-expansion**, at the end
      of the list.

**Obligations.**

- **O2 (specificity).** The output order encodes specificity: own node,
  then the refines chain in declared order, then parent members (R3: in
  a `refines` list, the specific MUST precede the generic).
- **O3 (deduplication).** An address appears at most once; the first
  insertion wins.
- **O4 (parent members).** Parent members are never re-expanded: the
  `refines` of a parent member does not descend one step.
- **O5 (cycle guard).** If computing `C(a)` re-enters `a`, the
  re-entered entry returns an empty list and the frames in progress from
  that point are **tainted**: their results MUST NOT be memoized
  (section 10) - a result produced under a cycle guard depends on call
  order.

**Layer-level closure.** `C(l, [])` follows the same algorithm; its
`refines` are the LRefs of the root. The space MUST be **acyclic in
LRef at layer level** (prerequisite of desugaring, section 8); type
cycles are neutralized by O5.

**Major pinning (ADR-0116, rule 2).** A reference may pin a major:
`@user/formalism@2` (or `@layer@2` for a bare name). A pinned name
targets the last frozen version of that major; the bare name the last
frozen version of the last major. Resolution happens **once per name
and per assembly**, never per path. A draft never resolves, pinned or
not.

---

## 4. Resolving designations and re-rooting

**Entry** `[resolveEntry]`:

- `LRef(c)` -> the target and the designated view are `(c, [])`.
- `Ref(a, q)` -> resolved by `resolveRef` against the holder; the result
  MUST be an address (a view) - a scalar makes the entry moot (ignored).

**Anchor search** `[resolveRef(ref, holder)]`. A `Ref(anchor, path)`
resolves against a **holder** `(hl, hp)`:

1. For `i` from `|hp|` down to `0` (prefixes from longest to shortest):
   if `anchor` is in `anchorsAt(hl, hp[:i])` (section 5), the current
   prefix is retained; otherwise the search continues.
2. **Root anchors** (`i = 0`): if `anchor` is the name of a layer of the
   closure `C(hl, [])`, the position is the **current view** `(hl, [])`
   - the designation stays in the chain; otherwise it is a **foreign
   layer** and the position is `(anchor, [])`.
3. **Deep anchors** (`i > 0`): the position is `(hl, hp[:i])` - the
   reference is **re-rooted in the reading layer**, never in the member's
   original layer. This carries a specific field of a layer down its
   whole refinement chain (the diamond's weight arrives via the second
   path, `bd`'s crossed containers via the first - the note of
   `weighted-bipartite` is the measured trace).
4. **Path**: for each key `k` of `ref.path`, read `read(pos, k)`:
   - `null` -> total failure ("interrupted path"), resolution returns
     `null`;
   - `AddrView` view -> the position jumps to the view (the binding is
     **late**: the target may be set lower in the stack);
   - scalar -> the scalar is the result (end of path).

**Entry holder (re-rooting of entries).** For the `refines` entries of
the closure, the holder MUST be determined thus `[computeClosure]`: if
the `entriesFrom` member lives in the current layer (`b.layer == l`),
the holder is that member as is; otherwise, if its path has more than
one segment **and** its parent has a non-null raw in the `entriesFrom`
layer, the holder is re-rooted as `(l, b.path)` - the entry resolves in
the reading layer; otherwise the holder is the current address
`(l, p)`.

**Obligation O6 (late binding).** A `Ref` may target a path that does
not exist when it is set; resolution happens in the reading layer, at
read time. No resolution is frozen at set time.

---

## 5. Anchors

`anchorsAt(l, p)`: the **ordered union**, over the sources of `C(l, p)`,
of the last segment of each source's path - or of the **layer name** for
a root source. A source in progress (open frame) does not contribute
(cycle prudence).

**Obligation O7.** The anchors of an address are the union of the
anchors of its closure (R10); a fragment carries its name as an anchor,
otherwise it is invisible from an instance climbing back to the bedrock.

---

## 6. First-wins reads

`read(l, p, k)` `[read]`: walks `C(l, p)` **from the most recent to the
oldest** source, that is in the closure's output order:

1. If the node is a dict bearing `k` with a non-`null` value:
   - dict -> returns `AddrView(l, p + [k])`: the key opens a
     **sub-address**, read in the current layer (not in the source
     layer);
   - `LRef(c)` -> returns `AddrView(c, [])`;
   - `Ref` -> resolved against `(l, p)` (section 4); returns a view or
     the resolved scalar;
   - scalar -> returns the scalar.
2. Otherwise the source is skipped: absent key = silence, `null` key =
   **transparent** (the abstract slot provides nothing, the read
   continues).

The first source that provides wins: that is **first-wins**. The only
judge of a value is specificity - the structure of `refines` (O2): the
first source defining a key is the most specific. A value divergence
between INCOMPARABLE sources is not a semantics: it is an **order
conflict** (ADR-0106) - inventoried by the linter, refused by strict
staging, never signed: resolving it means restructuring.

**Obligation O8.** The observable statuses of a read are exactly:
`provided`, `transparent`, `absent` - in this walking order. Every
implementation MUST be able to expose this scan (the workshop does it
in panel 3).

**Obligation O9 (withdrawn, ADR-0106).** The opaque mask - a value that
short-circuits every read - is removed from the algebra: no act
overrides from below, inheritance monotonicity is a theorem. The number
stays reserved; the obligation describes nothing.

---

## 7. Unions and membership

A **union** is a collection whose `refines` designate other collections
(R6). Its semantics lives in the closure: by O3-b, the pushed target
brings along **all the concrete sources** of the designated view (union
shadow) - membership is the enumeration.

**Membership** `[memberOf]`: `val` is in `cont` iff (a) `val` is a
direct child of `cont` (same layer, `val`'s path = `cont`'s path + one
key), or (b) the **concrete node designated** by `val` - the first
source of its closure - is identical to the one designated by a member
of `cont`.

**Obligations.**

- **O10.** A union is valid only for sub-collections with disjoint keys;
  dedup is first-wins (O3).
- **O11 (R8).** At the address of a union, any exact-count constraint is
  structurally unreadable: on an aliased collection only a `minimum`
  can be set; exact constraints go through a domain check defining its
  members **by type** across the view.

---

## 8. Desugaring

Desugaring copies, **without resolving them** (late binding preserved,
O6), the `implicits` entries of a node into the `refines` of its
non-special dict children `[desugar]`:

1. Pre-order walk of the layer's raw, key insertion order.
2. For each node: children = non-special dict members. If none, nothing.
3. `implicits = rawValue(node, "implicits")` - the first **unresolved**
   value by first-wins, hence **inherited by models**. Empty list =
   nothing.
4. For each child: create `refines` if absent, then add each absent
   entry (structural equality of `Ref`/`LRef`, dedup).

**Obligations.**

- **O12 (idempotence).** Re-running desugaring on an already-desugared
  space changes nothing.
- **O13.** Desugaring happens in a **topological order of layers** (DFS
  over root LRefs, insertion order): implicits can only bind after their
  sources.
- **O14 (R9).** A collection of a model that does not refine
  `collection` has a closure that never reaches the collection root: its
  bounds would be read but never checked (vacant check). Every set
  collection MUST link to the root.

---

## 9. Running checks

A **check** is a label carried by the `checks` key of a node, inherited
through the closure, resolved by a **registry** external to the
mechanism (R7: the kernel is never modified for a formalism)
`[runChecks]`:

1. Walk of the layer's flattened view.
2. At each address: for each source of the closure bearing labels, run
   the registry function, **deduplicated by (address, label)**.
3. Errors are data messages, exact and stable formatting; the address is
   prefixed: `layer::path - message`.

**Obligation O15.** A label unknown to the registry is silently ignored
(never an exception). A label has **one semantics per registry**:
redefining `simple` in a sub-space with another meaning is a recorded
non-conformance, never a usage.

**The declarative stratum (ADR-0105).** A label may carry its semantics
in the language itself: `check name { ... }` defines the check by
setting it. The triple - level (the reading stratum judges only at
layer roots), condition (a read binding, the only value-parameter of
the bedrock), judgments (`when`/formula/message) - lands in the
internal `check-definitions` container, never addressed directly: sugar
is its only gate. Formulas are closed sentences of the first-order
fragment (forall/exists, `=`, `!=`, `not`, `and`, `or`, `=>`,
parentheses; a term in proposition position is the existence predicate -
a term may not denote); terms are slash paths anchored on a quantified
variable or on the judged address; a formula's universe is the definer's
declared vocabulary, never a layer name. The duplicate is refused at
assembly: a pair is never replaced - identical re-setting (up to
alpha-renaming, over the whole pair) is tolerated, divergent re-setting
is a verdict, and only settings co-visible at the same address confront
each other. O15 becomes structural: a label carrying a pair can no
longer be redefined. The algorithmic table remains the bedrock's
execution (ADR-0102); the declarative stratum is measured against it,
address by address, judging with the free witnesses of the falsified
assignment - all of them, templates `{x}` (key) and `{x*}` (address
tuple) rendered in place. A formula that exhausts its budget never
judges in silence: diagnostic, not blindness.

---

## 10. Memoization and invalidation

Closures may be memoized `[closure, touch]`. Every memo entry carries:

- its **list** (the result);
- its **dependencies**: every `raw(l, p)` read during the computation,
  including the own raw, collected in the open frame (and inherited by
  the parent frame, tainted ones included);
- its **generation**.

**Write protocol** (`touch(layer, path)`):

- **addition** of a path: zero invalidation (nothing memoized consulted
  it);
- **deletion / restructure**: declare the **parent**;
- **value write**: declare the **written node**.

An entry is **invalid** iff an event posterior to its computation
**covers** one of its dependencies: same layer, and the event's path is
an exact prefix of the dependency's path (segment boundaries are
explicit: `places` does not cover `places2`); empty path = whole layer.
An entry that survives verification re-stamps its generation.

**Obligations.**

- **O16.** On an **immutable** space, no event is set and every entry is
  valid in O(1): results are independent of call order.
- **O17.** Results produced under a cycle guard (tainted frame, O5) are
  not memoized. **Assumed consequence**: on a *mutable* space with a
  type cycle, the closure may depend on call order - the space's layers
  MUST therefore be acyclic to guarantee determinism.
- **O18.** The parent inherits the dependencies of everything it reads
  (closures and memo entries), otherwise its own memo is blind.

---

## 11. Conformance requirements

An implementation is conformant if, on a reference space:

1. **C1 - Closures.** For each address of the space, the closure list is
   identical, component-wise, to the reference (orders O2-O4 included).
2. **C2 - Reads.** Each read `(address, key)` returns the same value
   **and the same observable status** (O8).
3. **C3 - Keys.** `keys` returns the same ordered list.
4. **C4 - Anchors.** `anchorsAt` returns the same ordered union (O7).
5. **C5 - Desugaring.** After topological desugaring (O13), the space's
   raw is identical, and idempotence O12 holds on a second pass.
6. **C6 - Checks.** Check errors are identical, order and format
   included (O15).
7. **C7 - Invalidation.** For the three mutation scenarios (addition,
   deletion, write): the invalidated entries are exactly those covered
   by the section 10 protocol; after `touch`, the golden re-walk equals
   the original golden walk outside the mutated zone.
8. **C8 - Immutability.** On the immutable space, results do not depend
   on call order (O16), including in the presence of type cycles (O5:
   empty lists, not memoized).

**Recommended verification style.** Conformance is verified by
**normalized-dump equivalence** over dedicated spaces (the harness's
DATA/OUT protocol), complemented by property tests: desugaring
idempotence, closure invariance under permutation of unrelated layers,
exact `touch` propagation (C7). A byte diff is acceptable only on dumps
with frozen typography; otherwise prefer the normalized **semantic**
diff.

---

## 12. Threaded example (the diamond, a step-by-step read)

Reading `wb1::arcsAB::e2::weight` in the diamond `weighted-bipartite =
[bipartite-digraph, weighted-hypergraph]`:

1. Closure of `wb1::arcsAB::e2`: the own node `e2`, then the refines
   chain - the re-rooted target pushes `bd`'s `arcAB_type` (crossed
   containers), then `edge_type` re-rooted in the diamond's chain, where
   `bd`'s **crossed record arrives first** (O2: refines order, specific
   first), then the parent members (`e1`, the other member, silent).
2. `weight` is set neither on `e2` nor in the crossed record; the first
   source defining it is `weighted-hypergraph::edge_type` (`weight`,
   default 1) - reached via the diamond's **second path**.
3. The read returns `1`: the weight inherited through composition,
   without `wb1` declaring anything. This is measured scenario S10, and
   the reason a junction node declared in the own layer self-refers and
   **retrogrades** its path (R2): re-rooting (section 4, rule 3) would
   stop it from arriving first.

---

## 13. Rulings settled by measurement (normative)

Two points left open above were settled by a measured conformance pass:

- desugaring copies `implicits` into the **direct non-special dict
  children** of the carrying node - and the `implicits` is itself read
  **first-wins in the closure**, hence inherited by models (section 8,
  step 3);
- an entry invalidated by `touch` is invalidated **if and only if** one
  of its *dependencies* (not its own address) is covered by the event -
  a closure of `vertices` depends on `places` and is invalidated with it
  (section 10).

---

## 14. Theorems of the two-regime algebra (ADR-0106)

ADR-0106 removes two acts and gains three guarantees: what `mask` and
`assume` took for granted becomes provable - the algebra is small enough
to carry its own theorems. They are stated and sketched here; the
property harness measures them (T1, T2, T3): measured first, frozen
afterwards.

**The two regimes.** MEMBERS merge cumulatively - union, insertion
order preserved, re-merged at each read (section 7, O3, O10); LEAVES
are declared pointers, read first-wins by SPECIFICITY - the `refines`
structure is the only judge (section 6, O2). No act overrides from
below, no act replaces, no act blesses (O9 withdrawn).

### Theorem T1 (confluence)

Reading an address is a function of the specificity order of its
closure: no act can change a read it does not structurally dominate.

*Sketch.* The closure `C(l, p)` is a deterministic walk of the raw tree
and of the `refines` structure (section 3, O2-O4); the read walks
`C(l, p)` from the most recent to the oldest source and stops at the
first provider (section 6). Between comparable sources, specificity
decides - structure, not convention. Between incomparable sources, no
act decides further: leaf divergence is an order conflict - inventoried,
refused in strict staging, never a semantics (section 6) - and the read
falls back on insertion order, which has only determinism (O16). The
read therefore depends only on what structurally dominates it.
**Measured**: the census of leaf conflicts over the whole bedrock is
zero; the divergence probe inventories exactly its conflict, reads it
in `refines` order, inverts when the order inverts - and nothing can
silence it anymore; assembly permutation invariance (C8) is the same
theorem over the bedrock layers.

### Theorem T2 (conservativity)

An added layer provides members and points leaves only in its own
posterity: the space never disturbs the reads of layers it does not
descend from.

*Sketch.* Let `L` be a layer and `P(L)` its posterity - the layers one
of whose nodes, anywhere in the tree, designates, transitively, `L`'s
branch through the anchors of its `refines` (section 3). Posterity is
taken node by node, not root by root: a `positions` refines
`@collection` without its root descending from it (measured). An
address `A` of a layer `B` not in `P(L)` reads only what its closure
reaches; each `refines` is set by the layer that carries it, and the
closure of `A` borrows only edges set outside `L`'s branch - the walk
of `A` never enters it. Removing `L` and its posterity therefore changes
neither the closure, nor the keys, nor the reads of `A`. **Measured**:
for each layer of the bedrock, removing the layer and its posterity
leaves intact, address by address, everything outside the posterity -
closures, keys and reads compared identical.

### Theorem T3 (monotonicity)

Growing a space can only grow what a walk enumerates: no arrival removes
a member, a name, or a check pair.

*Sketch.* The three cumulative containers - members, names (the alias
law: `extend` adds a synonym, the original survives), check pairs
(ADR-0105: a pair is never replaced - identical re-setting is
tolerated, divergent re-setting is a verdict set at assembly) - are
ordered unions, re-merged at each read (section 7, O3, O10): one more
source adds its entries in position, removes none. The arrival of an
ANCESTOR - the difficult case, a base landing after its descendants -
only lengthens closures: no key of an old address disappears; an
arrival may displace one (the first provider changes), never erase it
(measured). **Measured**: every growth of the assembly from the most
recent layers - each arrival is an ancestor or an incomparable, never a
descendant - each old address keeps all its keys and can only gain;
and the pair probe: identical re-setting is tolerated, silent,
divergent re-setting is refused - a replacement never lands.
