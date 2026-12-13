/**
 * Shell navigation tests.
 *
 * Covers the single app-name dropdown: the destinations each role may open,
 * direct nested navigation, current-screen indication, keyboard and pointer
 * dismissal, the skip link, and that the header fits a phone. The dropdown is
 * the only way between app modules below the medium breakpoint, so its contents
 * are pinned against a role's permitted apps.
 */

import { expect, test } from "../../fixtures";
import { ShellPage } from "../../pages/shell";

// An employee-role account: the narrowest permitted app set, so a submenu that
// leaks a role-gated destination fails here.
const EMPLOYEE = {
  email: "employee@mes.local",
  password: "MES-dev-seed-2026!",
};

// A manager-role account: it sees the Approval Board and may open it directly.
const PLANNER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

const PHONE = { width: 360, height: 780 };

test("the app switcher reaches every destination an employee may open", async ({
  page,
  loginPage,
}) => {
  // Four module submenus opened and closed in one walk, each assertion
  // waiting on the menu's next state — under a full suite's load the menu's
  // commits land seconds apart, so the default per-test budget is too small
  // for the whole sweep.
  test.setTimeout(120_000);
  await page.setViewportSize(PHONE);
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const shell = new ShellPage(page);
  await shell.openAppSwitcher();

  await expect(shell.navLink("Home")).toBeVisible();
  await expect(shell.moduleTrigger("Jobs")).toBeVisible();
  await expect(shell.moduleTrigger("Planning")).toBeVisible();
  await expect(shell.moduleTrigger("Performance")).toBeVisible();
  await expect(shell.moduleTrigger("Settings")).toBeVisible();
  await expect(shell.navLink("Telegram")).toBeVisible();
  await expect(shell.moduleTrigger("Bug Reports")).toBeVisible();

  // A hidden app never renders a destination, and a forbidden action stays
  // unreachable even when its own module submenu is opened.
  await expect(shell.navLink("Audit Log")).toHaveCount(0);
  await expect(shell.navLink("Shopify Stores")).toHaveCount(0);

  await shell.openModule("Jobs");
  await expect(shell.navLink("Jobs Overview")).toBeVisible();
  await expect(shell.navLink("Create New Ticket")).toHaveCount(0);
  await shell.closeActiveSubmenuWithKeyboard();

  await shell.openModule("Planning");
  await expect(shell.navLink("Schedule")).toBeVisible();
  await expect(shell.navLink("Attendance & Balances")).toBeVisible();
  await expect(shell.navLink("Create Leave Request")).toBeVisible();
  await expect(shell.navLink("Approval Board")).toHaveCount(0);
  await shell.closeActiveSubmenuWithKeyboard();

  await shell.openModule("Settings");
  await expect(shell.navLink("Account")).toBeVisible();
  await expect(shell.navLink("User Directory")).toHaveCount(0);
  await shell.closeActiveSubmenuWithKeyboard();

  await shell.openModule("Bug Reports");
  await expect(shell.navLink("Report an error")).toBeVisible();
  await expect(shell.navLink("My reports")).toBeVisible();
  await expect(shell.navLink("Review history")).toHaveCount(0);
});

test("the app switcher opens a module destination directly", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const shell = new ShellPage(page);
  await page.goto("/planning");
  await shell.openAppSwitcher();
  await shell.openModule("Planning");

  await shell.navLink("Approval Board").click();
  await expect(page).toHaveURL(/\/planning\?tab=board$/);
  await expect(
    page.getByRole("tab", { name: /approval board/i }),
  ).toHaveAttribute("aria-selected", "true");
});

test("the current destination and its parent module are indicated", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const shell = new ShellPage(page);
  await page.goto("/performance?tab=audit");
  await page.waitForLoadState("networkidle");
  await shell.openAppSwitcher();
  await shell.openModule("Performance");

  const current = shell.navLink("Audit chart and table");
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toHaveAttribute("href", "/performance?tab=audit");

  // The active treatment is not carried by color alone: the destination and
  // its parent module are underlined as well as accented.
  const underline = await current.evaluate(
    (el) => getComputedStyle(el).textDecorationLine,
  );
  expect(underline).toContain("underline");
  const parent = shell.moduleTrigger("Performance");
  await expect(parent).toHaveAttribute("data-current", "true");
  const parentUnderline = await parent.evaluate(
    (el) => getComputedStyle(el).textDecorationLine,
  );
  expect(parentUnderline).toContain("underline");
});

test("the app switcher opens and closes by keyboard with focus restored", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const shell = new ShellPage(page);
  await shell.appSwitcherTrigger().focus();
  await page.keyboard.press("ArrowDown");
  await expect(shell.appSwitcher()).toBeVisible();
  await expect(shell.navLink("Home")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(shell.appSwitcher()).toBeHidden();
  await expect(shell.appSwitcherTrigger()).toBeFocused();
});

test("the app switcher dismisses on outside activation", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const shell = new ShellPage(page);
  await shell.openAppSwitcher();
  await page.mouse.click(20, 80);
  await expect(shell.appSwitcher()).toBeHidden();
});

test("the skip link is the first focus stop and moves focus to main", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const shell = new ShellPage(page);
  await page.goto("/performance?tab=audit");
  await page.waitForLoadState("networkidle");
  await expect(shell.skipLink()).toBeAttached();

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
  loginPage,
}) => {
  await page.setViewportSize(PHONE);
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const shell = new ShellPage(page);
  await page.goto("/performance?tab=audit");
  await page.waitForLoadState("networkidle");

  expect(await shell.pageScrollsHorizontally()).toBe(false);
});
