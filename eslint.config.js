import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Layer boundaries of the onion (ADR-0002, ADR-0008 B1), enforced
// mechanically on top of a type-aware config (project + strictTypeChecked):
// - no Node import anywhere under src/ - tsconfig.json compiles src/
//   with types: [], so the compiler already rejects it; the rule keeps
//   the boundary visible to lint and to the negative test;
// - no React outside the outer layers: domain and application stay
//   renderer-free, and the server is renderer-free too;
// - no outward imports: domain escapes to nothing, application only
//   reaches domain, the server only reaches domain and application.
// Harnesses (harnesses/) are dev tooling outside the product onion
// and may import anything.
//
// Flat-config rule options do not merge across blocks, so each layer
// block restates the bans it inherits from the blocks below it.

const REACT_PATTERNS = ["react", "react-dom", "react/**", "react-dom/**"];
const NODE_PATTERNS = ["node:*"];

// Parent-relative imports at one and two levels up, for a layer at
// src/<layer>/<module>/file.ts depth.
function outward(segment) {
  return [`../${segment}/**`, `../../${segment}/**`];
}

function ban(message, groups) {
  return groups.map((group) => ({ group: [group], message }));
}

const NODE_BAN = ban(
  "src/ compiles without Node types; I/O belongs to server/ or harnesses/",
  NODE_PATTERNS,
);
const REACT_BAN = ban("this layer cannot import React", REACT_PATTERNS);

function restrictImports(files, patterns) {
  return {
    files,
    rules: { "no-restricted-imports": ["error", { patterns }] },
  };
}

export default tseslint.config(
  {
    ignores: ["node_modules/**", "dist/**", ".venv/**", "package-lock.json"],
  },
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        // Type-aware linting over both tsconfigs: the workshop under
        // src/ and the Node side (server, harnesses, vite.config.ts).
        project: ["./tsconfig.json", "./tsconfig.node.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Node tool scripts are plain JS; their globals come from Node.
    files: ["**/*.mjs"],
    languageOptions: {
      globals: {
        URL: "readonly",
        console: "readonly",
        process: "readonly",
      },
    },
  },
  restrictImports(["src/domain/**/*.{ts,tsx}"], [
    ...NODE_BAN,
    ...REACT_BAN.map((entry) => ({ ...entry, message: "the domain cannot import React" })),
    ...ban("the domain imports nothing outside itself", ["../**", "../../**"]),
  ]),
  restrictImports(["src/application/**/*.{ts,tsx}"], [
    ...NODE_BAN,
    ...REACT_BAN.map((entry) => ({
      ...entry,
      message: "the application layer cannot import React",
    })),
    ...ban("the application layer only reaches the domain", [
      ...outward("infrastructure"),
      ...outward("main"),
      ...outward("server"),
      ...outward("harnesses"),
    ]),
  ]),
  restrictImports(["src/infrastructure/**/*.{ts,tsx}", "src/main.tsx", "src/main/**/*.{ts,tsx}"], [
    ...NODE_BAN,
    ...ban("the workshop frontend cannot import the server or the harnesses", [
      ...outward("server"),
      ...outward("harnesses"),
    ]),
  ]),
  restrictImports(["server/**/*.{ts,tsx}"], [
    ...REACT_BAN.map((entry) => ({ ...entry, message: "the server cannot import React" })),
    ...ban("the server cannot import the workshop frontend", [
      ...outward("src/infrastructure"),
      ...outward("src/main"),
    ]),
  ]),
);
