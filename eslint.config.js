import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Onion layer boundaries, enforced mechanically (issue 02): a layer may
// only import from layers strictly inside it. The domain (src/models)
// cannot import React or Node at all - tsconfig.json backs that with
// "types": [] - and no layer may import outward. The composition root
// (src/main.tsx, src/App.tsx) may import every layer but still no Node.
const REACT_IMPORT_PATTERNS = ["react", "react/**", "react-dom", "react-dom/**"];
const NODE_IMPORT_PATTERNS = ["node:*", "node:**"];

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
            "../App.tsx",
            "../main.tsx",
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
            "../App.tsx",
            "../main.tsx",
          ],
        },
      ],
    },
  },
  {
    files: ["src/infrastructure/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: NODE_IMPORT_PATTERNS }],
    },
  },
  {
    files: ["src/App.tsx", "src/main.tsx"],
    rules: {
      "no-restricted-imports": ["error", { patterns: NODE_IMPORT_PATTERNS }],
    },
  },
]);
