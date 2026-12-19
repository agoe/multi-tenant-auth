// German money format for display and input; decimal strings with a dot for the API.
const display = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "1234.5" → "1.234,50"; "" or not a number → "" or the text unchanged. */
export function formatMoney(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (!/^-?\d+(\.\d+)?$/.test(value)) return value;
  return display.format(Number(value));
}

/**
 * Typed text → decimal string: "1.234,5" → "1234.50", "12" → "12.00", "" → "".
 * null if it is not an amount with at most two decimals.
 */
export function parseMoney(text: string): string | null {
  const t = text.trim().replace(/\s|€/g, "");
  if (t === "") return "";
  // German input: dots group thousands, the comma is the decimal separator.
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) return null;
  const [whole, fraction = ""] = t.replace(/\./g, "").split(",");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}
