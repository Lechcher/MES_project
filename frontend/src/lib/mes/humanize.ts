/**
 * Turn a machine code into words for display.
 *
 * Codes stay the data contract (`shoptify.order.create`, `shoptify_store`,
 * `LATE_EXPLANATION`); this helper is only for the screens that used to print
 * them raw. Known domain vocabularies (ticket states, leave codes) keep their
 * own labelled renderers and do not go through here.
 */
export function humanizeCode(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .replace(/[._/]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
