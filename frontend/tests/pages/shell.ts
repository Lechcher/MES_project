/**
 * Shell navigation page object.
 *
 * Drives the authenticated shell's top navigation at both layouts — the inline
 * row from the medium breakpoint up and the drawer below it — and reads back
 * the state the specs pin: which apps the drawer offers, which screen is
 * current, that the panel dismisses, and that the header fits a phone.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base";

/** The drawer's side panel, as the Sheet primitive marks it. */
const DRAWER = '[data-slot="sheet-content"]';

export class ShellPage extends BasePage {
  constructor(page: Page) {
    super(page);
  }

  /** The collapsed-navigation trigger, addressed by its accessible name. */
  mobileNavTrigger(locale: "en" | "vi" = "en") {
    return this.page.getByLabel(locale === "en" ? "Menu" : "Trình đơn");
  }

  /** The drawer panel, once open. */
  drawer(): Locator {
    return this.page.locator(DRAWER);
  }

  /** Open the collapsed navigation drawer. */
  async openMobileNav() {
    await this.mobileNavTrigger().click();
    await expect(this.drawer()).toBeVisible();
  }

  /** Close the drawer with the keyboard. */
  async closeMobileNavWithKeyboard() {
    await this.page.keyboard.press("Escape");
    await expect(this.drawer()).toBeHidden();
  }

  /** Every link the drawer offers, as visible names. */
  async drawerLinkNames(): Promise<string[]> {
    const links = this.drawer().getByRole("link");
    return (await links.allTextContents()).map((text) => text.trim());
  }

  /** Choose an app from the drawer and wait for its screen to open. */
  async openAppFromDrawer(name: string) {
    await this.drawer().getByRole("link", { name }).click();
    await this.page.waitForLoadState("networkidle");
  }

  /** The link the navigation marks as the current screen, if any. */
  currentNavLink(): Locator {
    return this.page
      .locator("nav[aria-label]")
      .locator('a[aria-current="page"]');
  }

  /** The skip link that precedes the navigation. */
  skipLink(): Locator {
    return this.page.getByRole("link", { name: /skip to main content/i });
  }

  /** Whether the document scrolls horizontally at the current viewport. */
  async pageScrollsHorizontally(): Promise<boolean> {
    return this.page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
  }
}
