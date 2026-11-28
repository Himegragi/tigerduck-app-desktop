import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["artifacts/windows/", "dist/", "dist-test/", "playwright-report/", "test-results/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["src/**"],
    ignores: ["src/main/desktop-windows.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression > MemberExpression.callee[object.name='ipcMain']" +
            ":matches([computed=false][property.name=/^(handle|handleOnce|on|once)$/]," +
            " [computed=true][property.value=/^(handle|handleOnce|on|once)$/])",
          message: "Register IPC handlers through handle() in src/main/desktop-windows.ts.",
        },
      ],
    },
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
