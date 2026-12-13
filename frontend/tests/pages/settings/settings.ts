/**
 * Settings page object.
 *
 * Interacts with the settings page at `/settings`. Supports navigating the
 * role-gated tabs and modifying the Telegram bot settings, which the server
 * stores so a reload reads the saved values back.
 */

import { expect } from "@playwright/test";
import { BasePage } from "../base";

export class SettingsPage extends BasePage {
  readonly orgStructureTab = this.page.getByRole("tab", {
    name: /org structure/i,
  });
  readonly rbacTab = this.page.getByRole("tab", { name: /rbac/i });
  readonly userDirectoryTab = this.page.getByRole("tab", {
    name: /user directory/i,
  });
  readonly telegramTab = this.page.getByRole("tab", { name: /telegram/i });

  /** The Telegram bot panel's settings, labeled in the form they are edited in. */
  readonly botTokenInput = this.page.getByLabel(/bot token/i);
  readonly defaultModelInput = this.page.getByLabel(/default model/i);
  // Settings hosts two Telegram panels; the model field belongs to the bot panel.
  readonly saveSettingsButton = this.page
    .locator("section")
    .filter({ has: this.defaultModelInput })
    .getByRole("button", { name: /^save configuration$/i });
  /** The confirmation the panel shows once the server accepts a save. */
  readonly savedConfirmation = this.page.getByText(/configuration saved/i);

  async goto() {
    await this.gotoAndWait("/settings");
  }

  /** Wait until the settings panel's rows have rendered. */
  private async waitForTable() {
    await this.page.locator("table tbody tr").first().waitFor();
  }

  /** Switch to the organization structure tab. */
  async openOrgStructure() {
    await this.orgStructureTab.click();
    await this.waitForNetworkIdle();
  }

  /** Switch to the RBAC tab. */
  async openRBAC() {
    await this.rbacTab.click();
    await this.waitForNetworkIdle();
    // The role columns and the sections below the matrix need the roles
    // query, which settles after the permission catalog.
    await expect(this.roleHeader("Super Admin")).toBeVisible();
    await expect(
      this.page.getByRole("heading", { name: /custom roles/i }),
    ).toBeVisible();
  }

  /* ───────────────── RBAC matrix panel ───────────────── */

  /** The matrix table's permission-code rows. */
  get permissionRows() {
    return this.page.locator("table tbody tr");
  }

  /** One permission row, by its code. */
  permissionRow(code: string) {
    return this.page
      .locator("table tbody tr")
      .filter({ hasText: code })
      .first();
  }

  /**
   * The column a role sits at, read off the header row.
   *
   * The server lists roles by code, so a custom role shifts the system
   * columns; reading the header keeps the locator honest either way.
   */
  private async columnOf(roleName: string): Promise<number> {
    const headers = this.page.locator("table thead th");
    const count = await headers.count();
    for (let index = 1; index < count; index += 1) {
      const text = (await headers.nth(index).textContent()) ?? "";
      if (text.includes(roleName)) return index;
    }
    throw new Error(`No matrix column for ${roleName}`);
  }

  /** The cell holding one role's checkbox for one permission code. */
  async cell(roleName: string, code: string) {
    return this.permissionRow(code)
      .locator("td")
      .nth(await this.columnOf(roleName));
  }

  /** A column header, for the granted-count and bulk controls. */
  roleHeader(roleName: string) {
    return this.page
      .locator("table thead th")
      .filter({ hasText: roleName })
      .first();
  }

  /** The checkbox for one role × permission cell. */
  async cellCheckbox(roleName: string, code: string) {
    return (await this.cell(roleName, code)).getByRole("checkbox");
  }

  /**
   * Toggle one matrix cell and wait for the write to land.
   *
   * The write refetches the roles, which is slower than a default poll, so
   * the state is asserted after the network settles rather than by the
   * checkbox action itself.
   */
  async toggleCell(roleName: string, code: string, granted: boolean) {
    const checkbox = await this.cellCheckbox(roleName, code);
    await checkbox.click();
    await this.waitForNetworkIdle();
    await expect
      .poll(async () => (await checkbox.isChecked()) === granted, {
        timeout: 15000,
      })
      .toBe(true);
  }

  /** The granted-count line in a role's column header. */
  grantedCount(roleName: string) {
    return this.roleHeader(roleName).getByText(/\d+ permission/);
  }

  /** The matrix's search field. */
  get searchInput() {
    return this.page.getByLabel(/search the permission matrix/i);
  }

  /**
   * The bulk "Grant" control in a role's column header.
   *
   * The header controls act on the currently visible permission rows: with
   * no search filter that is every permission, which is how the specs grant
   * a scratch role's whole set in one confirmed action.
   */
  bulkGrantButton(roleName: string) {
    return this.roleHeader(roleName).getByRole("button", { name: /^grant$/i });
  }

  /** The bulk "Revoke" control in a role's column header. */
  bulkRevokeButton(roleName: string) {
    return this.roleHeader(roleName).getByRole("button", {
      name: /^revoke$/i,
    });
  }

  /** The confirmation dialog's apply button. */
  get confirmApplyButton() {
    return this.page.getByRole("button", { name: /^apply$/i });
  }

  /** The "New custom role" button (the toolbar's, first of the section's). */
  get createRoleButton() {
    return this.page.getByRole("button", { name: /new custom role/i }).first();
  }

  /**
   * Create a custom role, removing a leftover with the same code first so
   * the spec is re-runnable against a dev database that kept earlier runs.
   */
  async createCustomRole(code: string, name: string) {
    const leftover = this.customRoleRow(code);
    if (await leftover.count()) {
      await leftover.getByRole("button", { name: /^delete$/i }).click();
      await expect(leftover).toHaveCount(0);
    }
    await this.createRoleButton.click();
    await this.page.getByLabel(/role code/i).fill(code);
    await this.page.getByLabel(/^name/i).fill(name);
    await this.page.getByRole("button", { name: /save role/i }).click();
    await expect(this.customRoleRow(code)).toBeVisible();
  }

  /** A role row inside the custom-roles section. */
  customRoleRow(code: string) {
    return this.page
      .locator("li")
      .filter({ hasText: code })
      .filter({ has: this.page.getByRole("button", { name: /^delete$/i }) })
      .first();
  }

  /** Delete one custom role from the custom-roles section. */
  async deleteCustomRole(code: string) {
    await this.customRoleRow(code)
      .getByRole("button", { name: /^delete$/i })
      .click();
    await this.waitForNetworkIdle();
  }

  /** Open a user's per-user override editor from their directory row. */
  async openUserPermissions(email: string) {
    // The directory paginates, so search first — the row is on page one.
    await this.page.locator("#dir-search").fill(email);
    await this.waitForNetworkIdle();
    await this.waitForTable();
    const row = this.page.locator("tr").filter({ hasText: email }).first();
    await row.getByRole("button", { name: /^permissions$/i }).click();
    await this.waitForNetworkIdle();
  }

  /** Toggle one code's grant or deny in the override editor. */
  async toggleOverride(code: string, effect: "grant" | "deny") {
    const row = this.page.locator("li").filter({ hasText: code }).first();
    const label = effect === "grant" ? /^grant$/i : /^deny$/i;
    await row.getByText(label, { exact: true }).click();
  }

  /** Save the override editor's working set. */
  async saveOverrides() {
    await this.page.getByRole("button", { name: /save overrides/i }).click();
    await this.waitForNetworkIdle();
  }

  /** Switch to the user directory tab. */
  async openUserDirectory() {
    await this.userDirectoryTab.click();
    await this.waitForNetworkIdle();
    await this.waitForTable();
  }

  /** Switch to the Telegram bot tab (Tech Lead and Super Admin only). */
  async openTelegram() {
    await this.telegramTab.click();
    await this.waitForNetworkIdle();
  }

  /**
   * Change the bot's default AI model and save it.
   *
   * The panel is a full-save, so a save persists every field it shows — an
   * empty secret field leaves the stored secret untouched, which is why the
   * helper writes only the model it was given.
   */
  async setDefaultModel(model: string) {
    await this.defaultModelInput.fill(model);
    await this.saveSettingsButton.click();
    await this.waitForNetworkIdle();
  }
}
