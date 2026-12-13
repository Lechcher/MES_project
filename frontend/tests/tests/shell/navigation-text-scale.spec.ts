/**
 * Enlarged-text navigation coverage.
 *
 * The app uses rem-based layout, so the browser's 200% text scale is emulated
 * by doubling the root font size on a phone-width viewport. The shell and its
 * long Settings submenu must stay inside the visible frame in both themes.
 */

import { expect, test } from "../../fixtures";
import { ShellPage } from "../../pages/shell";
import { AppearancePage } from "../../pages/theme/appearance";

const SUPER_ADMIN = {
  email: "super.admin@mes.local",
  password: "MES-dev-seed-2026!",
};

const PHONE = { width: 360, height: 780 };

test("navigation survives enlarged text in both themes", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(SUPER_ADMIN.email, SUPER_ADMIN.password);

  const shell = new ShellPage(page);
  const appearance = new AppearancePage(page);

  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(PHONE);
    await appearance.setThemeCookie(theme);
    await page.goto("/performance?tab=audit");
    await page.waitForLoadState("networkidle");
    await page.addStyleTag({ content: "html { font-size: 200%; }" });

    await expect(shell.appSwitcherTrigger()).toBeVisible();
    await shell.openAppSwitcher();
    await shell.openModule("Settings");

    const settingsMenu = page.getByRole("menu", { name: "Settings" });
    await expect(settingsMenu).toBeVisible();
    const menuBox = await shell.appSwitcher().boundingBox();
    expect(menuBox?.x ?? 0).toBeGreaterThanOrEqual(0);
    expect((menuBox?.width ?? 0) + (menuBox?.x ?? 0)).toBeLessThanOrEqual(
      PHONE.width,
    );

    await shell.closeActiveSubmenuWithKeyboard();
    await shell.closeAppSwitcherWithKeyboard();

    // The navigation frame itself still fits; page-content panes are covered by
    // their own reflow checks.
    const header = page.locator("nav[aria-label]");
    expect(
      await header.evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(false);
  }
});
