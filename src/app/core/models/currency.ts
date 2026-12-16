// ISO 4217 currencies supported by the browser's currency formatter.
// Keep amounts as integers in minor units; do not use floating-point rounding.
export const currencyCodes = Array.from(Intl.supportedValuesOf("currency")).sort();

export function currencyDigits(code: string): number | null {
  if (!currencyCodes.includes(code)) return null;

  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: code,
  }).resolvedOptions().maximumFractionDigits ?? null;
}

export function parseAmount(text: string, currencyCode: string): number | null {
  const digits = currencyDigits(currencyCode);
  if (digits === null) return null;

  const normalized = text.trim().replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > digits) return null;

  const amount = Number(whole + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 999_999_999_999_999
    ? amount
    : null;
}

export function amountEntryText(amount: number, currencyCode: string): string {
  const digits = currencyDigits(currencyCode);
  if (digits === null) return "";
  const value = String(amount).padStart(digits + 1, "0");
  return digits === 0 ? value : value.slice(0, -digits) + "." + value.slice(-digits);
}

export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.join(" ").trim().split(/\s+/).filter(Boolean).map(
    (tag) => tag.toLowerCase().replace(/^./u, (letter) => letter.toUpperCase()),
  ))];
}
