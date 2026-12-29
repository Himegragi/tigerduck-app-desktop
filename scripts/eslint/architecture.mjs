import tseslint from "typescript-eslint";

const ipcMessage = "Register IPC handlers through handle() in src/main/desktop-windows.ts.";
const registrations = "/^(handle|handleOnce|on|once|addListener|prependListener|prependOnceListener)$/";
function memberProperty(name) {
  return `:matches([computed=false][property.name=${name}], [computed=true][property.value=${name}],` +
    ` [computed=true][property.expressions.length=0][property.quasis.0.value.cooked=${name}])`;
}

export default [
  {
    files: ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    languageOptions: { parser: tseslint.parser },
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
    files: ["src/{renderer,shared}/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["electron", "electron/*", "node:*", "**/main/**", "**/preload/**"],
          message: "Use the shared desktop API instead of importing privileged code.",
        }],
      }],
    },
  },
];
