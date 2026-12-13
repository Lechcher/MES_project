/**
 * Shell navigation page object.
 *
 * Drives the authenticated shell's single app-name dropdown: its trigger, the
 * direct destination items, the module submenus, and the state the specs pin —
 * which apps a role is offered, which destination is current, that the menu
 * dismisses, and that the header fits a phone.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base";

export class ShellPage extends BasePage {
  constructor(page: Page) {
    super(page);
  }

  /** The app switcher trigger, addressed by its localized accessible name. */
  appSwitcherTrigger(locale: "en" | "vi" = "en") {
    return this.page.getByLabel(locale === "en" ? "Menu" : "Trình đơn");
  }

  /** The open app switcher's top-level content. */
  appSwitcher(): Locator {
    return this.page.locator('[data-slot="dropdown-menu-content"]').first();
  }

  /** Open the app switcher with a pointer. */
  async openAppSwitcher(locale: "en" | "vi" = "en") {
    await this.appSwitcherTrigger(locale).click();
    await expect(this.appSwitcher()).toBeVisible();
  }

  /** Close the app switcher with the keyboard. */
  async closeAppSwitcherWithKeyboard() {
    await this.page.keyboard.press("Escape");
    await expect(this.appSwitcher()).toBeHidden();
  }

  /** Close only the open submenu, leaving the app switcher itself open. */
  async closeActiveSubmenuWithKeyboard() {
    await this.page.keyboard.press("Escape");
    await expect(this.appSwitcher()).toBeVisible();
    // The closed submenu stays mounted through its exit animation, and while
    // it collapses, the root menu's items keep moving — a hover sent at the
    // next trigger retries against a box that has not settled and can even
    // hit the remounted item. Waiting for the submenu to leave the DOM is
    // what lets the walk's next step see one stable menu.
    await expect(this.openSubmenu()).toHaveCount(0);
  }

  /** A module submenu's content, while one is open or closing. */
  openSubmenu(): Locator {
    return this.page.locator('[data-slot="dropdown-menu-sub-content"]');
  }

  /** A destination item in the app switcher or one of its submenus. */
  navLink(name: string): Locator {
    return this.page.getByRole("menuitem", { name, exact: true });
  }

  /** A module submenu trigger inside the app switcher. */
  moduleTrigger(name: string): Locator {
    return this.page.getByRole("menuitem", { name, exact: true });
  }

  /** Open a module's submenu by pointer hover, as Base UI previews it. */
  async openModule(name: string) {
    await this.moduleTrigger(name).hover();
    await expect(this.navLink(name).or(this.moduleTrigger(name))).toBeVisible();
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
