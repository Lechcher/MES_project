/**
 * Responsive shell navigation and header coverage.
 *
 * Exercises one app switcher across desktop, tablet, and a 360px phone in both
 * themes, with the technical-role Settings submenu open. Pins that no header
 * control is lost, that the long submenu remains scrollable, that a phone header
 * never overflows horizontally, and that navigation produces no console error or
 * uncaught page error.
 */

import { expect, test } from "../../fixtures";
import { ShellPage } from "../../pages/shell";
import { AppearancePage } from "../../pages/theme/appearance";

const SUPER_ADMIN = {
  email: "super.admin@mes.local",
  password: "MES-dev-seed-2026!",
};

const VIEWPORTS = [
  { device: "desktop", width: 1440, height: 900 },
  { device: "tablet", width: 768, height: 1024 },
  { device: "phone", width: 360, height: 780 },
] as const;

const SETTINGS_MENUS = [
  "User Directory",
  "Org Structure",
  "RBAC",
  "Telegram Webhook",
  "System Audit Logs",
  "Account",
] as const;

test("the header and app switcher work at every viewport and theme", async ({
  page,
  loginPage,
}) => {
  test.setTimeout(120_000);

  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  await loginPage.goto();
  await loginPage.login(SUPER_ADMIN.email, SUPER_ADMIN.password);

  const shell = new ShellPage(page);
  const appearance = new AppearancePage(page);

  for (const viewport of VIEWPORTS) {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await appearance.setThemeCookie(theme);
      await page.goto("/performance?tab=audit");
      await page.waitForLoadState("networkidle");
      await expect.poll(() => appearance.appliedTheme()).toBe(theme);
      await expect(shell.appSwitcherTrigger()).toBeVisible();
      await expect(shell.skipLink()).toBeAttached();

      await shell.openAppSwitcher();
      await shell.openModule("Settings");
      const settingsMenu = page.getByRole("menu", { name: "Settings" });
      await expect(settingsMenu).toBeVisible();
      for (const menu of SETTINGS_MENUS) {
        const destination = shell.navLink(menu);
        await expect(destination).toHaveCount(1);
        await destination.scrollIntoViewIfNeeded();
        await expect(destination).toBeVisible();
      }

      await shell.closeActiveSubmenuWithKeyboard();
      await shell.closeAppSwitcherWithKeyboard();

      await expect(
        page.getByRole("button", { name: "Notifications" }),
      ).toBeVisible();
      await expect(page.getByLabel("Language")).toBeVisible();
      await expect(page.getByLabel("Theme")).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Mina Park|super admin/i }),
      ).toBeVisible();
      expect(await shell.pageScrollsHorizontally()).toBe(false);
    }
  }

  expect(consoleErrors).toEqual([]);
});
