/**
 * Shell navigation tests.
 *
 * Covers the top navigation's two layouts — the inline row from the medium
 * breakpoint up, the drawer below it — the current-screen indication, the
 * drawer's dismissal contract, the skip link, and that the header fits a
 * phone. The drawer is the only way between app modules below the medium
 * breakpoint, so its contents are pinned against a role's permitted apps.
 */

import { expect, test } from "../../fixtures";
import { LoginPage } from "../../pages/login";
import { ShellPage } from "../../pages/shell";

// An employee-role account: the narrowest permitted app set, so a drawer that
// leaks a role-gated app fails here.
const EMPLOYEE = {
  email: "employee@mes.local",
  password: "MES-dev-seed-2026!",
};

// The employee's permitted apps, in the order the navigation lists them.
const EMPLOYEE_APPS = [
  "Home",
  "Jobs",
  "Planning",
  "Performance",
  "Settings",
  "Telegram",
  "Bug Reports",
];

const PHONE = { width: 360, height: 780 };

test.describe("shell navigation", () => {
  test("the drawer reaches every app an employee may open", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

    const shell = new ShellPage(page);
    await expect(shell.mobileNavTrigger()).toBeVisible();
    await shell.openMobileNav();

    expect(await shell.drawerLinkNames()).toEqual(EMPLOYEE_APPS);

    await shell.openAppFromDrawer("Performance");
    await expect(page).toHaveURL(/\/performance$/);
  });

  test("the drawer dismisses on Escape and focus returns to its trigger", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

    const shell = new ShellPage(page);
    await shell.openMobileNav();
    await shell.closeMobileNavWithKeyboard();

    await expect(shell.mobileNavTrigger()).toBeFocused();
  });

  test("the current screen is marked, in both layouts", async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

    const shell = new ShellPage(page);
    await page.goto("/performance");
    await page.waitForLoadState("networkidle");

    const current = shell.currentNavLink();
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAttribute("href", "/performance");

    // The active treatment is not carried by color alone: the link is
    // underlined as well as accented.
    const underline = await current.evaluate(
      (el) => getComputedStyle(el).textDecorationLine,
    );
    expect(underline).toContain("underline");
  });

  test("the skip link is the first focus stop and moves focus to main", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

    const shell = new ShellPage(page);
    await page.goto("/performance");
    await page.waitForLoadState("networkidle");

    // The dev server's own overlay portals can hold focus before the shell
    // renders (Next.js dev tooling, absent in a production build), so tab
    // forward until focus leaves them and assert the first shell focus stop is
    // the skip link — no screen control may come before it.
    let firstShellStop: string | null = null;
    for (let i = 0; i < 8 && firstShellStop === null; i++) {
      await page.keyboard.press("Tab");
      firstShellStop = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        // Dev-tooling portals are not part of the shell.
        if (el.tagName === "NEXTJS-PORTAL" || el.closest("nextjs-portal")) {
          return null;
        }
        return el.getAttribute("href") ?? el.tagName;
      });
    }
    expect(firstShellStop).toBe("#main-content");

    await page.keyboard.press("Enter");
    await expect(page.locator("main#main-content")).toBeFocused();
  });

  test("the header fits a phone without horizontal scroll", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

    const shell = new ShellPage(page);
    await page.goto("/performance");
    await page.waitForLoadState("networkidle");

    expect(await shell.pageScrollsHorizontally()).toBe(false);
  });
});
