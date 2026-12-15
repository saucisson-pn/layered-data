# ADR-0112: Display functions - data kept, resolved per node, a closed grammar, never an eval

- Status: draft (date-opened: 2026-12-13; acceptance per ADR-0011;
  labeled `needs-human` - drafted by the agent, arbitrated by the
  human owner)
- Date: 2026-12-13
- Reversal cost: medium. The __fn form is already part of the
  language (the parser compiles `fn(a, b) [[ code ]]` into the
  `__fn` dictionary, legal only inside a display block) and the
  kernel already carries it as data; reversing this ADR means
  removing a grammar the language already accepts. What reverses
  cheaply is the RESOLVER's grammar: it is one module, born narrow.

## Context

Rebuild plan item 52 (milestone M8, original #288). The kernel's law
is already written (src/domain/display.ts): "display functions stay
DATA - the compiled `__fn` dictionary is kept as a typed value,
resolved by the renderers, never here." The kernel carries
DisplayFunction - its parameter list and its one code line - through
every glyph field (a radius, a curve, a label). What does not exist
yet is the resolver: the renderer-side evaluation that turns the
data into a drawn value, per node. This ADR writes the contract
FIRST (the plan's own order: the ADR, then the implementation), and
the implementation is its code anchor.

## Options considered

1. Host evaluation: run the code line as JavaScript. Rejected: an
   eval in the drawing path is a correctness and security hole no
   total chain can carry - the code line is DATA from a corpus, and
   data does not get to be code.
2. A full expression language (strings, comparisons, conditionals,
   string concatenation). Rejected as the born shape: every glyph
   field the corpus plausibly computes is numeric (a radius from a
   marking, a curve from a weight) or a label STRINGSIFIED from a
   number; the wider grammar can arrive with a need, born-narrow is
   the law here.
3. A closed arithmetic grammar over declared parameters, evaluated
   by a total recursive-descent parser: a refusal is data, never a
   throw. Chosen.

## Decision

1. The grammar is closed and small: numeric literals, the declared
   parameters, the four arithmetic operators, parentheses, unary
   minus. Nothing else: no host calls, no assignments, no loops, no
   strings - the result of a function is a NUMBER.
2. The parameters bind to the drawn node's OWN fields, read through
   the space: `fn(demand) [[ demand * 4 + 10 ]]` reads the node's
   `demand`. A parameter that is absent or not a finite number is a
   REFUSAL, stated with the parameter's name.
3. The evaluation is TOTAL: a syntax error, a division by zero, a
   non-finite result (an overflow past the finite numbers), an
   unresolved parameter - each is a typed refusal, data on the
   drawing's verdict channel (item 51's law), never a throw and
   never a silent default.
4. The consumers are typed: the numeric glyph fields (r, curve,
   ports) take the number; the LABEL field stringifies it; the
   textual fields (fill, stroke, d, arrow) REFUSE a function - the
   grammar is numeric, and a color computed by arithmetic is a need
   nobody has measured.
5. The kernel keeps its own law untouched: the __fn dictionary
   stays data through the space; the resolution happens once, at the
   drawing, per node.

## Code anchors

- src/domain/displayFunctions.ts - the grammar and its evaluator.
- src/models/viewDrawing.ts - the per-node resolution and its
  refusal verdicts.
- harnesses/views/functions.test.ts - the measured grammar.

## Consequences

- A display function is testable as pure data: the harness measures
  precedence, parentheses, unary minus, and every refusal kind,
  without a corpus or a renderer.
- The drawing's verdict channel gains one kind (function-refused,
  with the field and the reason) - the UI states what the lens
  promised and the node could not give.
- A future wider grammar (strings, conditionals) extends one module
  and one ADR - the born-narrow law makes the extension visible.
