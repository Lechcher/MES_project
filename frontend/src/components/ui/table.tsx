"use client";

import { cn } from "cn";
import * as React from "react";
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
 * Where the shell's sticky navigation ends, so a sticky column header parks
 * below it instead of underneath. The navigation measures 49px; 48px parks the
 * header a hair under its border.
 */
const SHELL_NAV_TOP = "top-12";

function cellSpans(cell: Element): boolean {
  const span = Number(cell.getAttribute("colspan") ?? "1");
  const rowSpan = Number(cell.getAttribute("rowspan") ?? "1");
  return span > 1 || rowSpan > 1;
}

function Table({ className, ...props }: React.ComponentProps<"table">) {
  const wrapperRef = React.useRef<HTMLDivElement | null>(null);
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

  const labelledBy = hasCaption ? labelId : undefined;

  return (
    <TableLabelContext.Provider
      value={{
        labelId,
        registerCaption: () => setHasCaption(true),
      }}
    >
      <div
        ref={wrapperRef}
        data-slot="table-container"
        data-labels={labelsReady ? "ready" : undefined}
        role="region"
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
      </div>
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
        // table, parked below the shell's sticky navigation; the header cells
        // carry an opaque background so rows do not show through.
        `sticky ${SHELL_NAV_TOP} z-1`,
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
