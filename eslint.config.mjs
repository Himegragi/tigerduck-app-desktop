import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import { noHardcodedCatalogLabels } from "./scripts/eslint/no-hardcoded-catalog-labels.mjs";
import { generateLocalizations } from "./scripts/localizations.mjs";
import { developmentLocale, systemFallbackLocale } from "./src/shared/localization.mts";

const ipcMessage = "Register IPC handlers through handle() in src/main/desktop-windows.ts.";
const registrations = "/^(handle|handleOnce|on|once|addListener|prependListener|prependOnceListener)$/";
const catalogs = await generateLocalizations();
function memberProperty(name) {
  return `:matches([computed=false][property.name=${name}], [computed=true][property.value=${name}],` +
    ` [computed=true][property.expressions.length=0][property.quasis.0.value.cooked=${name}])`;
}

export default defineConfig(
  globalIgnores(["artifacts/windows/", "dist/", "dist-test/", "playwright-report/", "test-results/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["src/**"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "electron", importNames: ["ipcMain"], message: ipcMessage }],
      }],
      "no-restricted-syntax": [
        "error",
        {
          selector: "Identifier[name='ipcMain']:not(ImportSpecifier > Identifier)" +
            ":not(MemberExpression > Identifier.property)",
          message: ipcMessage,
        },
        { selector: "MemberExpression" + memberProperty("'ipcMain'"), message: ipcMessage },
        {
          selector: "CallExpression > MemberExpression.callee" + memberProperty(registrations) +
            " > MemberExpression.object" + memberProperty("'ipc'"),
          message: ipcMessage,
        },
      ],
    },
  },
  {
    files: ["src/renderer/**/*.{tsx,jsx}"],
    plugins: {
      renderer: {
        rules: {
          // Use source-language labels to avoid matching incidental text from other locales.
          "no-hardcoded-catalog-labels": noHardcodedCatalogLabels([
            catalogs[developmentLocale],
            catalogs[systemFallbackLocale],
          ]),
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
