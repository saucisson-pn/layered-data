# ADR-0110: Site zones - Landing, Discover, Workshop, and the shared header

- Status: draft (date-opened: 2026-12-12; acceptance per ADR-0011; labeled
  `needs-human` - drafted by the agent, arbitrated by the human owner)
- Date: 2026-12-12
- Reversal cost: medium. The zones are a navigation and editorial
  contract, not a persistence schema: reversing means re-grouping the
  header, re-writing the visitor copy and updating the register
  harness - no data migration. What does not reverse cheaply is the
  visitor trust: a workshop that speaks engineering in its public
  pages teaches visitors to leave.

## Context

Rebuild plan item 46 (milestone M7), adapted from the original ADR-0120
and LD-7, LD-9, LD-10 (#373 to #375). The shell of issue 09 grew a flat
menu: eight entries, one row, no grouping - the workshop's own work
tools (the workshop, the editor) sit beside the public browsing pages
(the hierarchy, the formalisms) with no signal of what requires an
account and what does not. The public pages of item 38 and the
authentication of issues 18-20 make the split real: the Discover pages
read the corpus without an account, the Workshop writes through one.
The account exists (ADR-0104); the Preferences page of this item
(language, theme) gives the account a home, and the personal API
token lands there with plan item 57 (M9), not here.

## Options considered

1. No zones: the flat menu, ordered. Rejected: the visitor cannot
   tell the browsable corpus from the tools that need an account, and
   the editor's copy register (issue 38's) has no boundary to hold.
2. Zones by URL prefix (`/discover/...`, `/workshop/...`). Rejected:
   the public pages already have their addresses - the hierarchy is
   `/hierarchy`, a formalism is `/formalism/<name>` - and addresses
   are the artifact (the address IS the thing shared, pinned and
   written down). Moving them for a navigation contract breaks every
   written address for zero data gain.
3. Zones as a navigation and editorial contract over the existing
   routes: the route model names the zone of every route, the header
   groups its entries by zone, one editorial register per zone.
   Chosen.

## Decision

1. Three zones. LANDING is the public entry: the root page alone.
   DISCOVER is public browsing: the hierarchy, the formalisms, the
   filiation, the tutorial, the views, and the install page (a help
   page - technical by nature, its command blocks are artifacts, its
   prose stays honest about what it is). WORKSHOP is the authenticated
   work area: the workshop, the editor, the validation console, and the
   Preferences page of the account. The console is further restricted to
   the owner under draft ADR-0113; other authenticated users receive
   `403`.
2. The zone of a route is derived, never stored twice: the route
   model owns `zoneOf` and the header reads it. One route, one zone.
3. The shared header carries the zone navigation: the brand link home,
   the Discover group, the Workshop group, the theme picker, and the
   account menu. Every group is labeled in the visitor's tongue; the
   current entry keeps its `aria-current` truth (item 38's rule).
4. The account menu: the user's name, the Preferences page, and the
   sign-out. Anonymous visitors see the sign-in link - the Workshop
   zone is reachable and answers with its own sign-in prompt (issue
   41's rule), never a wall.
5. One editorial register per zone. The DISCOVER and LANDING copy
   speaks the visitor's language: no engineering jargon (the register
   harness pins the banned list, both tongues). The WORKSHOP copy may
   speak the craft - its readers signed in to practice it. The
   install page is the one DISCOVER exception: it exists to be
   technical, and its code blocks are not prose.
6. The common error pages share one shape: the route's 404 and the
   render-tree fallback both present a status code as their heading,
   the code in a data attribute, and exactly one recovery action -
   the 404 links home, the fallback reloads. An error page that
   offers two doors offers none.
7. The Preferences page is part of the account, not the menu: it
   holds the interface choices (language, theme) of the signed-in
   visitor, and item 57 (M9) adds the personal API token to it.

## Code anchors

- `src/models/zones.ts` - the zone of every route, the zone groups.
- `src/presentation/PageShell.tsx` - the grouped header, the account menu.
- `src/presentation/pages/PreferencesPage.tsx` - the account's page.
- `harnesses/frontend/zones.test.ts` - the zone model and the register.

## Consequences

- The header carries two labeled groups instead of a flat row: one
  more translation pair per group label, one honest glance for the
  visitor.
- The register harness is opinionated on purpose: adding a jargon word
  to a visitor page fails the suite, and the ban list is data in the
  harness - extend it with a test change, never by silence.
- A future zone (an admin zone is the likeliest) is one model entry,
  one header group, one register decision - the contract extends
  without a rewrite.
