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
    // The Department/Personal grids need the department and catalog queries,
    // which settle after the tab opens.
    await expect(this.departmentSectionTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(this.departmentCard("Engineering").first()).toBeVisible();
  }

  /* ───────────────────── RBAC grids and dialogs ───────────────────── */

  /** The two RBAC sections. */
  readonly departmentSectionTab = this.page.getByRole("tab", {
    name: /^department$/i,
  });
  readonly personalSectionTab = this.page.getByRole("tab", {
    name: /^personal$/i,
  });

  /** A department card (its name, type badge, code, and counts). */
  departmentCard(name: string) {
    return this.page
      .getByRole("button")
      .filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** A person card, matched by a name, user code, or substring of either. */
  personCard(text: string | RegExp) {
    return this.page
      .getByRole("tabpanel", { name: /personal/i })
      .getByRole("button")
      .filter({ hasText: text });
  }

  readonly departmentSearch = this.page.getByLabel(/search departments/i);
  readonly peopleSearch = this.page.getByLabel(/search people/i);

  /** Switch to the Personal section and wait for its cards. */
  async openPersonalSection() {
    await this.personalSectionTab.click();
    await this.waitForNetworkIdle();
    await expect(this.peopleSearch).toBeVisible();
  }

  /** Open one department's permission dialog. */
  async openDepartment(name: string) {
    await this.departmentCard(name).first().click();
    await this.waitForNetworkIdle();
    await expect(this.rbacDialog).toBeVisible();
  }

  /** Open one person's dialog from the Personal grid. */
  async openPerson(text: string) {
    await this.peopleSearch.fill(text);
    await this.waitForNetworkIdle();
    await this.personCard(/V\d{7}/)
      .first()
      .click();
    await this.waitForNetworkIdle();
    await expect(this.rbacDialog).toBeVisible();
  }

  /** The RBAC detail dialog currently open (department or person). */
  get rbacDialog() {
    return this.page.getByRole("dialog");
  }

  /** The dialog's Apply button. */
  get applyButton() {
    return this.rbacDialog.getByRole("button", { name: /^apply$/i });
  }

  /** One permission's checkbox in the open dialog. */
  dialogPermissionCheckbox(code: string) {
    return this.rbacDialog
      .locator("li")
      .filter({ hasText: code })
      .first()
      .getByRole("checkbox")
      .first();
  }

  /** Tick or clear one permission in a department dialog and apply. */
  async applyDepartmentPermission(code: string, granted: boolean) {
    const checkbox = this.dialogPermissionCheckbox(code);
    if ((await checkbox.isChecked()) !== granted) {
      await checkbox.click();
      await this.applyButton.click();
      await this.waitForNetworkIdle();
    } else {
      // Nothing to change: Apply stays disabled, so close without a write.
      await this.rbacDialog.getByRole("button", { name: /cancel/i }).click();
    }
    await expect(this.rbacDialog).toHaveCount(0);
  }

  /** Set one permission's state in a person dialog (allow or deny). */
  async setPersonPermission(code: string, effect: "allow" | "deny" | "clear") {
    const row = this.rbacDialog.locator("li").filter({ hasText: code }).first();
    const allow = row.getByRole("checkbox", { name: /^allow$/i });
    const deny = row.getByRole("checkbox", { name: /^deny$/i });
    if (effect === "clear") {
      if (await allow.isChecked()) await allow.click();
      if (await deny.isChecked()) await deny.click();
      return;
    }
    await (effect === "allow" ? allow : deny).click();
  }

  /** Save the open dialog's working set. */
  async applyDialog() {
    await this.applyButton.click();
    await this.waitForNetworkIdle();
    await expect(this.rbacDialog).toHaveCount(0);
  }

  /** Create a custom role from a person dialog, granting one code. */
  async createRoleFromPerson(
    code: string,
    name: string,
    permissionCode: string,
  ) {
    await this.rbacDialog
      .getByRole("button", { name: /new custom role/i })
      .click();
    const roleDialog = this.page
      .getByRole("dialog")
      .filter({ hasText: /new role/i })
      .last();
    await roleDialog.getByLabel(/role code/i).fill(code);
    await roleDialog.getByLabel(/^name$/i).fill(name);
    await roleDialog
      .locator("li")
      .filter({ hasText: permissionCode })
      .first()
      .getByRole("checkbox")
      .click();
    await roleDialog.getByRole("button", { name: /save role/i }).click();
    await this.waitForNetworkIdle();
    await expect(
      this.rbacDialog.locator("li").filter({ hasText: code }).first(),
    ).toBeVisible();
  }

  /** Remove one role from the open person dialog. */
  async removePersonRole(code: string) {
    await this.rbacDialog
      .locator("li")
      .filter({ hasText: code })
      .first()
      .getByRole("button", { name: /^remove$/i })
      .click();
  }

  /** Open a user's dialog from the user directory (the shared person editor). */
  async openUserPermissions(email: string) {
    // The directory paginates, so search first — the row is on page one.
    await this.page.locator("#dir-search").fill(email);
    await this.waitForNetworkIdle();
    await this.waitForTable();
    const row = this.page.locator("tr").filter({ hasText: email }).first();
    await row.getByRole("button", { name: /^permissions$/i }).click();
    await this.waitForNetworkIdle();
    await expect(this.rbacDialog).toBeVisible();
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
