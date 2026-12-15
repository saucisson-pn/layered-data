/// <reference types="vite/client" />

// The build-time application version (issue 24): vite.config.ts
// injects it from the version field of package.json via `define`.
declare const __APP_VERSION__: string;

// The build-time extension version (item 45): vite.config.ts injects
// it from the version field of the VS Code extension's own manifest
// (editors/vscode/package.json) - the Install page displays the same
// value the shipped .vsix carries, measured, never hardcoded.
declare const __EXTENSION_VERSION__: string;
