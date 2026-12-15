/**
 * Planning schedule page object.
 *
 * Interacts with the Planning Schedule tab at `/planning`: ticket bars on the
 * resource rows, the scale toolbar, and the task editor dialog. Ticket bars
 * carry their category and state as data attributes, and their column/row
 * placement as inline grid styles, so the schedule's own e2e checks can assert
 * the encoding without reading computed colors.
 *
 * Navigation is client-side (nav link + tab), because the app's session lives
 * in an httpOnly cookie the browser does not re-read on a cold navigation in
 * development.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "../base";

export class SchedulePage extends BasePage {
  /** A ticket bar on the grid: a role=button carrying its category. */
  readonly ticketBars: Locator;
  readonly saveButton: Locator;
  readonly dialog: Locator;

  /** The editor's day pickers, scoped to each control's own id. */
  readonly dayOnlyInput: Locator;
  readonly startDayInput: Locator;
  readonly endDayInput: Locator;
  readonly hourDayInput: Locator;
  readonly startHourInput: Locator;
  readonly endHourInput: Locator;

  constructor(page: Page) {
    super(page);
    // The editor's dialog, scoped by slot: a date picker's popover also
    // answers role=dialog, and it stays mounted while it closes, so an
    // unscoped dialog locator resolves to both.
    this.dialog = this.page.locator('[data-slot="dialog-content"]');
    this.ticketBars = this.page.locator("[data-task-type][role=button]");
    // The category renders exactly one of these, so the id is the selector.
    this.dayOnlyInput = this.page.locator("#task-day");
    this.startDayInput = this.page.locator("#task-start-day");
    this.endDayInput = this.page.locator("#task-end-day");
    this.hourDayInput = this.page.locator("#task-hour-day");
    this.startHourInput = this.page.locator("#task-start-hour");
    this.endHourInput = this.page.locator("#task-end-hour");
    this.saveButton = this.dialog.getByRole("button", {
      name: /^(save|create task)$/i,
    });
  }

  /**
   * Open the Schedule tab through the app's own navigation.
   *
   * Sign-in already routed to the home screen client-side, so no cold
   * navigation happens here: the app's session contract does not survive one
   * in a development browser.
   */
  async goto() {
    const nav = this.page.getByRole("link", { name: /planning/i }).first();
    await nav.waitFor({ state: "visible" });
    await nav.click();
    await this.page
      .getByRole("tab", { name: /schedule/i })
      .first()
      .click();
    // The default window follows "today", which can be a week past the seeded
    // tickets: the grid renders one row per employee either way, so the wait
    // is on a row, never on a bar.
    await this.allRows().first().waitFor({ state: "attached" });
    await this.waitForGridToSettle();
  }

  /**
   * Apply a custom day range through the toolbar's calendar.
   *
   * The toolbar's typed `DD/MM/YYYY` pair was replaced by the calendar
   * DateRangePicker, so the two endpoint days are picked in its popover.
   * Applying the range is a client-side navigation
   * (`?scale=...&from=...&to=...`), so the session survives.
   */
  async openRange(fromDmy: string, toDmy: string) {
    await this.openRangeCalendar();
    const popover = this.rangePopover();
    const currentMonth = new Date(
      new Date().getFullYear(),
      new Date().getMonth(),
      1,
    );
    // The picker opens on the viewed month, so step toward the endpoint's
    // month while it is not rendered yet.
    const pickDay = async (dmy: string) => {
      const day = popover.locator(`button[data-day="${toPickerDay(dmy)}"]`);
      const target = new Date(`${toIsoDay(dmy)}T00:00:00`);
      const nav =
        new Date(target.getFullYear(), target.getMonth(), 1) < currentMonth
          ? /previous month/i
          : /next month/i;
      for (let guard = 0; guard < 24; guard += 1) {
        if ((await day.count()) > 0) break;
        await popover.getByRole("button", { name: nav }).click();
      }
      const before = this.rangeParams();
      await day.first().click();
      // Picking the day that already bounds the applied range cannot move
      // the URL params, so there is nothing to wait for; the applied-range
      // poll at the end of openRange verifies the final outcome instead.
      const [beforeFrom, beforeTo] = before.split("/");
      if (toIsoDay(dmy) === beforeFrom || toIsoDay(dmy) === beforeTo) return;
      // Each endpoint click commits through the picker's onChange, which
      // navigates the URL a beat later: waiting for the URL to move keeps
      // the second pick from racing the first pick's commit, which would
      // leave the picker holding a half-picked range it cannot complete.
      await expect
        .poll(() => this.rangeParams(), { timeout: 15_000 })
        .not.toBe(before);
    };
    await pickDay(fromDmy);
    await pickDay(toDmy);
    await this.page.keyboard.press("Escape");
    // The applied range round-trips through the URL before the grid re-reads.
    await expect
      .poll(() => this.rangeApplied(fromDmy, toDmy), { timeout: 15_000 })
      .toBe(true);
    await this.ticketBars.first().waitFor({ state: "attached" });
    await this.waitForGridToSettle();
  }

  /** The `from`/`to` range params the toolbar's navigation writes to the URL. */
  rangeParams(): string {
    const search = new URL(this.page.url()).searchParams;
    return `${search.get("from") ?? ""}/${search.get("to") ?? ""}`;
  }

  /**
   * Whether the URL carries the applied range.
   *
   * A range that is exactly a calendar month window is written as `from` plus
   * the `MONTH` scale alone — the toolbar omits `to` for a canonical window —
   * so the wanted `to` is expected absent for that shape, not any range.
   */
  rangeApplied(fromDmy: string, toDmy: string): boolean {
    const from = new Date(`${toIsoDay(fromDmy)}T00:00:00`);
    const to = new Date(`${toIsoDay(toDmy)}T00:00:00`);
    const monthEnd = new Date(from.getFullYear(), from.getMonth() + 1, 0);
    const isMonthWindow =
      from.getDate() === 1 && to.getTime() === monthEnd.getTime();
    const search = new URL(this.page.url()).searchParams;
    const urlTo = search.get("to");
    return (
      search.get("from") === toIsoDay(fromDmy) &&
      (isMonthWindow ? urlTo === null : urlTo === toIsoDay(toDmy))
    );
  }

  /**
   * Every employee row, in render order.
   *
   * The sticky column header also carries `border-b`, so it is excluded. This
   * is the same index space the app's drop arithmetic uses, which counts a
   * row without bars as one lane.
   */
  allRows(): Locator {
    return this.page.locator("div.grid.border-b:not(.sticky)");
  }

  /** An employee row that holds ticket bars (the grid rows). */
  row(index = 0): Locator {
    return this.allRows()
      .filter({
        has: this.ticketBars,
      })
      .nth(index);
  }

  /**
   * The grid's horizontal scroll host: the `overflow-x-auto` box wrapping the
   * rows, which the toolbar's dates and the drag bounds both read from.
   */
  scrollHost(): Locator {
    return this.page
      .locator("div.overflow-x-auto")
      .filter({ has: this.allRows().first() });
  }

  /** The sticky employee cell pinned at a row's left edge. */
  employeeCell(index = 0): Locator {
    return this.allRows().nth(index).locator("> div").first();
  }

  /** The popover the toolbar's date-range trigger opens. */
  rangePopover(): Locator {
    return this.page.locator("[data-slot=popover-content]");
  }

  /** Open the toolbar's date-range calendar. */
  async openRangeCalendar() {
    await this.page.locator("#schedule-range").click();
    await expect(this.rangePopover()).toBeVisible();
  }

  /**
   * The range band's rendered colors: the popover's own background, every
   * in-between day's background, and the endpoint days' fills — read as
   * computed styles so a band that matches the popover (or a lost endpoint
   * fill) shows up in either theme.
   */
  async rangeBandColors() {
    return this.rangePopover().evaluate((popover) => {
      const calendar = popover.querySelector("[data-slot=calendar]");
      const buttons = calendar
        ? Array.from(calendar.querySelectorAll("button"))
        : [];
      const middles: string[] = [];
      const endpoints: string[] = [];
      for (const button of buttons) {
        const modifiers = [
          button.getAttribute("data-range-middle"),
          button.getAttribute("data-range-start"),
          button.getAttribute("data-range-end"),
        ];
        if (!modifiers.some((value) => value === "true")) continue;
        const background = getComputedStyle(button).backgroundColor;
        if (button.getAttribute("data-range-middle") === "true") {
          middles.push(background);
        } else {
          endpoints.push(background);
        }
      }
      return {
        popoverBackground: getComputedStyle(popover).backgroundColor,
        middles,
        endpoints,
      };
    });
  }

  /**
   * Wait until the grid stops changing.
   *
   * Rows and bars arrive from two queries plus the live channel, so a fixed
   * wait races the data: a row can be measured before the tickets that grow it
   * have landed. This polls until the bar count holds steady.
   */
  async waitForGridToSettle(): Promise<number> {
    let previous = -1;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const count = await this.ticketBars.count();
      if (count > 0 && count === previous) return count;
      previous = count;
      await this.page.waitForTimeout(500);
    }
    return previous;
  }

  /** The width of one day column, read from the grid's inline template. */
  async dayColumnWidth(): Promise<number> {
    const template = await this.allRows()
      .nth(0)
      .evaluate((node) => (node as HTMLElement).style.gridTemplateColumns);
    // `224px repeat(7, 128px)` — every day column shares the repeat width.
    const match = /repeat\(\d+,\s*([\d.]+)px\)/.exec(template);
    return match ? Number.parseFloat(match[1]) : 0;
  }

  /** The scrollable form body inside the editor dialog. */
  formScroller(): Locator {
    return this.dialog.locator("div.grid.max-h-\\[65vh\\]").first();
  }

  /** Open the editor from the toolbar's New task action. */
  async openEditorFromNew() {
    await this.page.getByRole("button", { name: /new task/i }).click();
    await expect(this.dialog).toBeVisible();
  }

  /** Pick a category in the editor's category select. */
  async selectCategory(category: "DAILY" | "MULTI_DAY" | "HOURLY") {
    await this.dialog.getByRole("combobox").first().click();
    const label = {
      DAILY: /^daily$/i,
      MULTI_DAY: /^multi-day$/i,
      HOURLY: /^hourly$/i,
    }[category];
    // The listbox is portaled out of the dialog.
    await this.page.getByRole("option", { name: label }).first().click();
  }

  /** Save the editor's form and wait for the dialog to close. */
  async save() {
    await this.saveButton.click();
    // A create with auto-forking fans the ticket out to the department's
    // members on the server, which can take longer than the default 5s
    // expect timeout — the mutation finished in ~6s when this was measured.
    await expect(this.dialog).toBeHidden({ timeout: 20_000 });
  }

  /** Switch the scale through the toolbar and wait for the grid to settle. */
  async selectScale(scale: "Day" | "Week" | "Month" | "Year") {
    await this.page
      .getByRole("button", { name: new RegExp(`^${scale}$`, "i") })
      .first()
      .click();
    await this.ticketBars.first().waitFor({ state: "attached" });
    await this.waitForGridToSettle();
  }

  /**
   * Every bar in one row: its grid placement, its rendered box, and the
   * continues-before/after chevrons it carries.
   */
  async barsInRow(index = 0) {
    return this.allRows()
      .nth(index)
      .locator("[data-task-type][role=button]")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const element = node as HTMLElement;
          const box = element.getBoundingClientRect();
          return {
            code: element.querySelector(".font-mono")?.textContent ?? "",
            category: element.getAttribute("data-task-type"),
            state: element.getAttribute("data-ticket-state"),
            gridRow: element.style.gridRow,
            gridColumn: element.style.gridColumn,
            chevrons: [...element.querySelectorAll("svg[aria-label]")].map(
              (svg) => svg.getAttribute("aria-label") ?? "",
            ),
            box: {
              x: Math.round(box.x),
              y: Math.round(box.y),
              width: Math.round(box.width),
              height: Math.round(box.height),
              right: Math.round(box.right),
              bottom: Math.round(box.bottom),
            },
          };
        }),
      );
  }

  /**
   * The content boxes a continuation chevron must stay clear of.
   *
   * Reads the chevron icons and the bar's own children (the category icon and
   * the text spans) as rendered boxes, so a spacing regression shows up as a
   * box intersection rather than a pixel comparison.
   */
  async chevronClearance() {
    return this.ticketBars.evaluateAll((nodes) =>
      nodes.map((node) => {
        const element = node as HTMLElement;
        const chevrons = [
          ...element.querySelectorAll("svg[aria-label]"),
        ] as SVGSVGElement[];
        // The chevrons are themselves direct-child svgs, and the overflow-menu
        // trigger span is an affordance that shares the bar's right edge with
        // the chevron (it appears on hover), so the ticket's own content is
        // the un-labeled category icon plus the text spans without buttons.
        const contents = [
          ...element.querySelectorAll(
            ":scope > svg:not([aria-label]), :scope > span:not(:has(button))",
          ),
        ] as HTMLElement[];
        return {
          code: element.querySelector(".font-mono")?.textContent ?? "",
          chevronCount: chevrons.length,
          chevronBoxes: chevrons.map((svg) => {
            const box = svg.getBoundingClientRect();
            return {
              x: Math.round(box.x),
              right: Math.round(box.right),
              top: Math.round(box.y),
              bottom: Math.round(box.bottom),
            };
          }),
          contentBoxes: contents.map((child) => {
            const box = child.getBoundingClientRect();
            return {
              x: Math.round(box.x),
              right: Math.round(box.right),
              top: Math.round(box.y),
              bottom: Math.round(box.bottom),
              text: (child.textContent ?? "").slice(0, 30),
            };
          }),
        };
      }),
    );
  }

  /**
   * The TIME fieldset's control rows as rendered boxes.
   *
   * Reads each row's grid cells and the buttons and inputs inside them, so a
   * layout regression — a control wider than the column that owns it, or one
   * column's control landing on its neighbour's — shows up as a box
   * comparison instead of a screenshot diff. Every category's rows come back
   * in render order: a day picker with its day-shift button for `DAILY` and
   * `MULTI_DAY`, and a day picker, two hour inputs and their shift buttons
   * for `HOURLY`.
   */
  async timeControlRows() {
    return this.dialog.evaluate((dialog) => {
      const fieldset = [...dialog.querySelectorAll("fieldset")].find((node) =>
        /^time$/i.test(
          (node.querySelector("legend")?.textContent ?? "").trim(),
        ),
      );
      if (!fieldset) return [];
      const box = (node: Element) => {
        const rect = node.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        };
      };
      return [...fieldset.querySelectorAll(":scope > div")].map((row) => ({
        cells: [...row.children].map((cell) => ({
          box: box(cell),
          controls: [...cell.querySelectorAll("button, input")].map(
            (control) => ({
              label:
                control.getAttribute("aria-label") ??
                (control.textContent ?? "").trim(),
              box: box(control),
            }),
          ),
        })),
      }));
    });
  }

  /** The row's lane count and height, from its inline grid template. */
  async rowGeometry(index = 0) {
    return this.allRows()
      .nth(index)
      .evaluate((node) => {
        const element = node as HTMLElement;
        const box = element.getBoundingClientRect();
        const lanes = /repeat\((\d+)/.exec(element.style.gridTemplateRows);
        return {
          lanes: lanes ? Number(lanes[1]) : 1,
          height: Math.round(box.height),
          top: Math.round(box.top),
          bottom: Math.round(box.bottom),
        };
      });
  }

  /**
   * The lane count of every row that holds bars, in render order — the same
   * array the drop arithmetic resolves against.
   */
  async laneCounts() {
    const count = await this.allRows().count();
    const out: number[] = [];
    for (let index = 0; index < count; index += 1) {
      out.push((await this.rowGeometry(index)).lanes);
    }
    return out;
  }

  /**
   * The row holding the most bars, with its bars — the row whose lane packing
   * is worth checking.
   */
  async rowWithMostBars() {
    const count = await this.allRows().count();
    let best: { index: number; count: number; label: string } | null = null;
    for (let index = 0; index < count; index += 1) {
      const bars = await this.barsInRow(index);
      if (bars.length === 0) continue;
      if (!best || bars.length > best.count) {
        best = { index, count: bars.length, label: await this.rowLabel(index) };
      }
    }
    return best;
  }

  /** The employee cell's own text, which carries the lane count. */
  async rowLabel(index = 0) {
    return this.allRows()
      .nth(index)
      .locator("> div")
      .first()
      .evaluate((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim());
  }

  /**
   * The first row that holds more than one lane, with one of its bars, so a
   * drag can be aimed at a row whose lanes have a definite owner.
   */
  async rowWithLanes() {
    const count = await this.allRows().count();
    for (let index = 0; index < count; index += 1) {
      const geometry = await this.rowGeometry(index);
      if (geometry.lanes < 2) continue;
      const bars = await this.barsInRow(index);
      if (bars.length === 0) continue;
      return {
        rowIndex: index,
        label: await this.rowLabel(index),
        code: bars[0].code,
        geometry,
      };
    }
    return null;
  }

  /** Where a ticket's bar currently sits, by its task code. */
  async findBar(taskCode: string) {
    const bar = this.page
      .locator("[data-task-type][role=button]")
      .filter({ has: this.page.locator(`.font-mono`, { hasText: taskCode }) })
      .first();
    await bar.waitFor({ state: "attached" });
    return bar;
  }

  /**
   * Drag a bar by a pixel offset with real mouse input and return where its
   * ticket ended up, so a drop can be checked against the lane arithmetic.
   */
  async dragBar(taskCode: string, dx: number, dy: number) {
    const bar = await this.findBar(taskCode);
    // A bar in a tall row can sit below the fold; the mouse can only reach
    // what the viewport shows.
    await bar.scrollIntoViewIfNeeded();
    const box = await bar.boundingBox();
    if (!box) throw new Error(`bar ${taskCode} has no box`);
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await this.page.mouse.move(startX, startY);
    await this.page.mouse.down();
    const steps = 8;
    for (let step = 1; step <= steps; step += 1) {
      await this.page.mouse.move(
        startX + (dx * step) / steps,
        startY + (dy * step) / steps,
      );
      await this.page.waitForTimeout(20);
    }
    await this.page.mouse.up();
    // The mutation settles and the merged state re-places every bar.
    await this.page.waitForTimeout(4_000);
    return this.whereIsTicket(taskCode);
  }

  /** The employee row that currently holds a ticket's bar. */
  async whereIsTicket(taskCode: string) {
    const count = await this.allRows().count();
    for (let index = 0; index < count; index += 1) {
      const row = this.allRows().nth(index);
      const codes = await row
        .locator("[data-task-type][role=button] .font-mono")
        .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ""));
      if (codes.some((code) => code.includes(taskCode))) {
        return { index, label: await this.rowLabel(index), codes };
      }
    }
    return null;
  }
}

/** `DD/MM/YYYY` as the calendar day button's `M/D/YYYY` data attribute. */
function toPickerDay(dmy: string): string {
  const [day, month, year] = dmy.split("/");
  return `${Number(month)}/${Number(day)}/${year}`;
}

/** `DD/MM/YYYY` as the `YYYY-MM-DD` the range URL params carry. */
function toIsoDay(dmy: string): string {
  const [day, month, year] = dmy.split("/");
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}
