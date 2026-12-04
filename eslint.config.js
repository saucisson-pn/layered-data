import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Onion layer boundaries, enforced mechanically (issue 02): a layer may
// only import from layers strictly inside it. The domain layers
// (src/models, server/models, server/services) cannot import React or
// Node at all - tsconfig.json backs the src side with "types": [] - and
// no layer may import outward, including the composition roots
// (src/main.tsx, src/App.tsx). The composition root may import every
// layer but still no Node.
const REACT_IMPORT_PATTERNS = ["react", "react/**", "react-dom", "react-dom/**"];
const NODE_IMPORT_PATTERNS = ["node:*", "node:**"];
const COMPOSITION_ROOT_PATTERNS = ["../App.tsx", "../main.tsx", "../../App.tsx", "../../main.tsx"];

export default tseslint.config([
  {
    // Product code only: the gabarit agent tooling (tools/), the loop
    // state dirs (.night/.review/.day) and the installed/cached trees
    // are not part of the TypeScript product lint.
    ignores: [
      "dist/**",
      "node_modules/**",
      "tools/**",
      ".night/**",
      ".review/**",
      ".day/**",
      ".venv/**",
      ".hypothesis/**",
      ".pytest_cache/**",
      ".mypy_cache/**",
      ".ruff_cache/**",
      ".import_linter_cache/**",
      "htmlcov/**",
      "build/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "server/**/*.ts", "harnesses/**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.node.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["src/models/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...REACT_IMPORT_PATTERNS,
            ...NODE_IMPORT_PATTERNS,
            "../services/**",
            "../infrastructure/**",
            ...COMPOSITION_ROOT_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ["src/services/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...REACT_IMPORT_PATTERNS,
            ...NODE_IMPORT_PATTERNS,
            "../infrastructure/**",
            ...COMPOSITION_ROOT_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ["src/infrastructure/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [...NODE_IMPORT_PATTERNS, ...COMPOSITION_ROOT_PATTERNS] },
      ],
    },
  },
  {
    files: ["src/App.tsx", "src/main.tsx"],
    rules: {
      "no-restricted-imports": ["error", { patterns: NODE_IMPORT_PATTERNS }],
    },
  },
  {
    // The server onion mirrors the frontend one: its models and
    // services layers are pure domain - no Node, no infrastructure.
    files: ["server/models/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [...NODE_IMPORT_PATTERNS, "../services/**", "../infrastructure/**"] },
      ],
    },
  },
  {
    files: ["server/services/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [...NODE_IMPORT_PATTERNS, "../infrastructure/**"] }],
    },
  },
]);
