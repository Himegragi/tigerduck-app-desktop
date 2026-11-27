import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["artifacts/windows/", "dist/", "dist-test/", "playwright-report/", "test-results/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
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
