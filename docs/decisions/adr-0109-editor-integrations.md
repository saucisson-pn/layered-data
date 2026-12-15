# ADR-0109: The editors/ top-level directory - editor integrations as pure-data extensions

- Status: draft (date-opened: 2026-12-15; acceptance per ADR-0011)
- Date: 2026-12-15
- Reversal cost: low. The directory is pure data (a VS Code
  extension: manifest, grammar, language configuration, README) plus
  one allowed-root.txt line; removing it deletes four files and that
  line, and the only consumers - the build-time .vsix packager in
  vite.config.ts and the Install page link - live in the same pull
  request.

## Context

The repository layout rule (docs/rules.md): a new top-level directory
is an ADR-worthy decision, not a convenience. Item 45 adds a VS Code
extension for `.ld`; the product code lives under `src/` and
`server/`, and an editor integration belongs to neither.

## Decision

`editors/` is the top-level home for editor integrations, one
self-contained directory per editor (`editors/vscode` first). Each
integration is a zero-dependency, zero-code, pure-data extension
declared in allowed-root.txt from its issue's contract. The build
packages the extension into the static output (dist/layered-data.vsix)
with a pure-Node ZIP writer in vite.config.ts, and the Install page
serves the built file from the same origin as the app.

## Options considered

1. Inside `src/` or `server/` - rejected: neither is editor tooling,
   and `src/` is bundled into the browser app.
2. Under `tools/` - rejected: `tools/` is the gabarit drivers
   package (ADR-0018); an editor extension is not a driver.
3. One directory per editor under `editors/` - chosen: keeps the root
   inventory honest (allowed-root.txt), keeps the extension pure
   data, and leaves room for other editors.
