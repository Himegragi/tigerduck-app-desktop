import { expect, test } from "./fixtures/electron";

test("五個頁面可透過側邊欄切換", async ({ page }) => {
  const sidebar = page.getByRole("navigation", { name: "主要導覽" });
  await expect(page.getByRole("heading", { name: "課表" })).toBeVisible();

  for (const name of ["作業", "行事曆", "公告", "設定", "課表"]) {
    const item = sidebar.getByRole("button", { name });
    await item.click();
    await expect(item).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
});
