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
          selector: "CallExpression > MemberExpression.callee[property.name='toPass']" +
            "[object.type='MemberExpression'][object.property.name='not']" +
            "[object.object.type='CallExpression'][object.object.callee.name='expect']",
          message: "Observe a fixed window under a controlled clock, then assert.",
        },
      ],
    },
  },
);
