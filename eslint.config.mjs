import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import { noHardcodedCatalogLabels } from "./scripts/eslint/no-hardcoded-catalog-labels.mjs";
import { loadCatalogLabels } from "./scripts/localizations.mjs";
import architecture from "./scripts/eslint/architecture.mjs";

const catalogs = await loadCatalogLabels();

export default defineConfig(
  globalIgnores(["artifacts/windows/", "dist/", "dist-test/", "playwright-report/", "test-results/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  architecture,
  {
    files: ["src/renderer/**/*.{tsx,jsx}"],
    plugins: {
      renderer: {
        rules: {
          // Use source-language labels to avoid matching incidental text from other locales.
          "no-hardcoded-catalog-labels": noHardcodedCatalogLabels(catalogs),
        },
      },
    },
    rules: { "renderer/no-hardcoded-catalog-labels": "error" },
  },
  {
    files: ["tests/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression > MemberExpression.callee[object.type='MemberExpression']" +
            ":matches([computed=false][property.name='toPass'], [computed=true][property.value='toPass'])" +
            ":matches([object.computed=false][object.property.name='not']," +
            " [object.computed=true][object.property.value='not'])",
          message: "Observe a fixed window under a controlled clock, then assert.",
        },
      ],
    },
  },
);
