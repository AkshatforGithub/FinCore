// Client-safe money helpers. Amounts travel as integer cents everywhere.
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatCents(cents: number): string {
  return usd.format(cents / 100);
}

export function formatSigned(cents: number): string {
  if (cents === 0) return formatCents(0);
  return `${cents < 0 ? "−" : "+"} ${formatCents(Math.abs(cents))}`;
}

/** "12.34" -> 1234. Returns null for anything that isn't a plain amount with up to 2 decimals. */
export function parseDollars(input: string): number | null {
  const s = input.trim().replaceAll(",", "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}
