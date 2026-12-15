# Layered Data for VS Code

Language support for `.ld`, the layered formalism language of the
[Layered Data](https://layered-data.linard.fr/) workshop: definitions
are data, layers stack by refinement, the first definition wins.

The extension is pure data - a TextMate grammar and a language
configuration, zero dependencies, zero code. The grammar's rules are
validated by the repository's own harness over the workshop's whole
kernel corpus: every token the real tokenizer produces is claimed by a
rule, and every rule is exercised - by the corpus, except the display
code block, the one construct the corpus never writes, which a named
synthetic sample exercises.

- Comments: `//` to the end of the line.
- Strings: double-quoted.
- Display code blocks: `[[ ... ]]`, the one raw-code slot.
- Keywords: the language's closed set (`layer`, `refines`, `then`,
  `extend`, `override`, `abstract`, `bind`, `expect`, `when`, `in`,
  `fn`, `absent`, `true`, `false`, `check`).
- Namespace references: `@owner/name` paths.
- Operators: `->`, the comparison set (`=`, `!=`, `<`, `>`, `<=`, `>=`).

The extension's version is the repository's own version; the Install
page of the workshop displays the same value, read from this manifest
at build time.

## Install

Download `layered-data.vsix` from the
[Install page](https://layered-data.linard.fr/install), then:

```
code --install-extension layered-data.vsix
```
