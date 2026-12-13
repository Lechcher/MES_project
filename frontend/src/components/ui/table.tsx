"use client";

import { cn } from "cn";
import * as React from "react";
import { computeHeaderShift, parseTranslateY } from "./table-header-park";
import { deriveColumnLabels } from "./table-labels";

/**
 * The id a table's caption carries, and the way the caption reports that it
 * rendered.
 *
 * The caption is a child of the table, so the wrapper learns of it from the
 * child's mount rather than guessing from the children tree: a caption that
 * renders takes the context's id, and the wrapper re-renders naming the
 * overflow region and the table after it.
 */
const TableLabelContext = React.createContext<{
  labelId: string;
  registerCaption: () => void;
} | null>(null);

/**
 * Where the shell's sticky navigation ends, so a parked column header rests
 * below it instead of underneath. The navigation measures 49px; 48px parks the
 * header a hair under its border. The parking itself is driven in JS (see the
 * effect in `Table`) because CSS `position: sticky` on a `<thead>` parks in
 * Chromium and WebKit but not in Firefox.
 */
const SHELL_NAV_TOP_PX = 48;

function cellSpans(cell: Element): boolean {
  const span = Number(cell.getAttribute("colspan") ?? "1");
  const rowSpan = Number(cell.getAttribute("rowspan") ?? "1");
  return span > 1 || rowSpan > 1;
}

function Table({ className, ...props }: React.ComponentProps<"table">) {
  const wrapperRef = React.useRef<HTMLElement | null>(null);
  const labelId = React.useId();
  const [hasCaption, setHasCaption] = React.useState(false);
  // The stacked layout waits for its labels: until the derivation has run, the
  // table stays in scroll mode, so a screen without script never shows
  // unlabelled cells.
  const [labelsReady, setLabelsReady] = React.useState(false);

  React.useEffect(() => {
    const wrapper = wrapperRef.current;
    const table = wrapper?.querySelector<HTMLTableElement>(
      'table[data-slot="table"]',
    );
    if (!table) return;

    const labels = deriveColumnLabels({
      header: Array.from(table.querySelectorAll("thead th")).map((cell) => ({
        text: cell.textContent ?? "",
        spans: cellSpans(cell),
      })),
      rows: Array.from(table.querySelectorAll("tbody tr")).map((row) => ({
        spans: Array.from(row.children).some(cellSpans),
      })),
    });
    if (labels === null) {
      setLabelsReady(false);
      return;
    }

    for (const row of table.querySelectorAll("tbody tr")) {
      Array.from(row.querySelectorAll(":scope > td")).forEach((cell, index) => {
        const label = labels[index];
        if (label) cell.setAttribute("data-label", label);
      });
    }
    setLabelsReady(true);
  });

  // Park the column header while the page scrolls through a long table.
  //
  // The shift is computed per frame instead of relying on CSS `sticky`:
  // Chromium and WebKit park a sticky `<thead>`, Firefox applies the sticky
  // offset as an immediate shift — the header lands on the first data row and
  // never parks — so one explicit mechanism serves every browser identically.
  React.useEffect(() => {
    const wrapper = wrapperRef.current;
    const table = wrapper?.querySelector<HTMLTableElement>(
      'table[data-slot="table"]',
    );
    const header = table?.querySelector<HTMLElement>(
      'thead[data-slot="table-header"]',
    );
    if (!table || !header) return;

    let frame = 0;
    const park = () => {
      frame = 0;
      // A hidden header (the stacked layout) and a header with no layout box
      // have nothing to park.
      if (!header.offsetParent) return;
      const scrollY = window.scrollY;
      const headerRect = header.getBoundingClientRect();
      // The rendered top includes the shift a previous frame applied, so the
      // natural document position is recovered by subtracting it back out.
      const current = parseTranslateY(header.style.transform);
      const shift = computeHeaderShift({
        parkOffsetPx: SHELL_NAV_TOP_PX,
        headerTop: headerRect.top + scrollY - current,
        headerHeight: headerRect.height,
        tableBottom: table.getBoundingClientRect().bottom + scrollY,
        scrollY,
      });
      if (shift !== current) {
        header.style.transform = shift === 0 ? "" : `translateY(${shift}px)`;
      }
    };
    // One coalesced frame per burst of scroll events; scroll is passive so
    // the listener never delays the browser's own scrolling.
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(park);
    };

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    park();
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      header.style.transform = "";
    };
  });

  const labelledBy = hasCaption ? labelId : undefined;

  return (
    <TableLabelContext.Provider
      value={{
        labelId,
        registerCaption: () => setHasCaption(true),
      }}
    >
      <section
        ref={wrapperRef}
        data-slot="table-container"
        data-labels={labelsReady ? "ready" : undefined}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the overflow region is keyboard-reachable for scrolling wide tables.
        tabIndex={0}
        aria-labelledby={labelledBy}
        // `overflow-x-auto` alone would normalize `overflow-y` to `auto`, which
        // makes this wrapper the scrollport and traps a sticky header inside
        // it; `overflow-y-clip` keeps the wrapper scrolling horizontally only,
        // so the header parks below the shell navigation as the page scrolls.
        className="group/table relative w-full overflow-x-auto overflow-y-clip @container"
      >
        <table
          data-slot="table"
          aria-labelledby={labelledBy}
          className={cn(
            "w-full caption-bottom text-sm",
            // A narrow container stacks each row into a labelled card — but
            // only once the labels have been derived onto the cells, so a
            // script-less render keeps the scrollable table instead.
            "@max-[600px]:group-data-[labels=ready]/table:block",
            className,
          )}
          {...props}
        />
      </section>
    </TableLabelContext.Provider>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-b",
        // The header row stays visible while the page scrolls through a long
        // table, parked below the shell's sticky navigation by the effect in
        // `Table`; `z-1` keeps it above the rows that scroll beneath it, and
        // the header cells carry an opaque background so rows do not show
        // through.
        "z-1",
        "@max-[600px]:group-data-[labels=ready]/table:hidden",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn(
        "[&_tr:last-child]:border-0",
        "@max-[600px]:group-data-[labels=ready]/table:block",
        // The base rule strips the last row's border for the multi-column
        // layout; the stacked cards each need theirs.
        "@max-[600px]:group-data-[labels=ready]/table:[&>tr:last-child]:border",
        className,
      )}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        "@max-[600px]:group-data-[labels=ready]/table:mb-4 @max-[600px]:group-data-[labels=ready]/table:block @max-[600px]:group-data-[labels=ready]/table:border @max-[600px]:group-data-[labels=ready]/table:border-border",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 bg-background px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        // Stacked mode shows each cell's column header as a visible label; the
        // header row itself is hidden, so the label is what carries the
        // association a sighted user would otherwise read off the column.
        "@max-[600px]:group-data-[labels=ready]/table:block @max-[600px]:group-data-[labels=ready]/table:before:mr-1 @max-[600px]:group-data-[labels=ready]/table:before:font-medium @max-[600px]:group-data-[labels=ready]/table:before:text-muted-foreground @max-[600px]:group-data-[labels=ready]/table:before:content-[attr(data-label)]",
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  const context = React.useContext(TableLabelContext);
  React.useEffect(() => {
    context?.registerCaption();
  }, [context]);

  return (
    <caption
      id={context?.labelId}
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
};
