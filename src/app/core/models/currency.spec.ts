import { describe, expect, it } from "vitest";
import { amountEntryText, normalizeTags, parseAmount } from "./currency";

describe("currency amounts", () => {
  it("uses integer minor units with currency-specific precision", () => {
    expect(parseAmount("12,34", "EUR")).toBe(1234);
    expect(parseAmount("123", "JPY")).toBe(123);
    expect(parseAmount("1.234", "KWD")).toBe(1234);
    expect(parseAmount("1.01", "JPY")).toBeNull();
    expect(parseAmount("1.234", "EUR")).toBeNull();
    expect(parseAmount("0", "EUR")).toBeNull();
    expect(parseAmount("1e3", "EUR")).toBeNull();
  });

  it("formats minor units for editing", () => {
    expect(amountEntryText(1234, "EUR")).toBe("12.34");
    expect(amountEntryText(1234, "JPY")).toBe("1234");
    expect(amountEntryText(1234, "KWD")).toBe("1.234");
  });

  it("normalizes and deduplicates whitespace-separated tags", () => {
    expect(normalizeTags(["travel Food", "food", "TRAVEL"])).toEqual(["Travel", "Food"]);
  });
});
