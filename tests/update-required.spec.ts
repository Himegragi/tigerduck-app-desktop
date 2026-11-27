import type { ServerResponse } from "node:http";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["en-US"] });

function respondJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

test("a retired app version asks the student to update from the TigerDuck website", async ({
  desktop, page, backendHandler,
}) => {
  backendHandler.respond = (_request, response) => respondJson(response, 410, {
    error: "app_version_retired",
    message: "This app version is no longer supported.",
  });
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      Reflect.set(shell, "testBrowserNavigation", url);
    };
  });

  await skipStartupLogin(page, "Skip for now");
  const alert = page.getByRole("alertdialog", { name: "Update Required" });
  await expect(alert).toBeVisible({ timeout: 3000 });
  await expect(alert).toContainText(
    "This version of TigerDuck can no longer connect to the server. Update to the latest version to keep syncing.",
  );
  await alert.getByRole("button", { name: "Update", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toBe("https://tigerduck.app");
  await expect(alert).toHaveCount(0);
});
