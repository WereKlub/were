/**
 * Remaining = Sanity starting stock - paid online sales for that ticket/bundle key.
 * Empty stock means unlimited (returns null). Before the live count loads, the Sanity value is used.
 */
export function remainingStock(
  stock: number | null | undefined,
  key: string,
  sold: Record<string, number> | null,
): number | null {
  if (typeof stock !== "number") return null;
  return Math.max(0, stock - (sold?.[key] ?? 0));
}

/** True when an item can be bought right now by its active flag and sales window (stock not considered). */
export function isWithinSalesWindow(
  item: {
    active?: boolean | null;
    salesStart?: string | null;
    salesEnd?: string | null;
  },
  now: number = Date.now(),
): boolean {
  if (item.active === false) return false;
  if (item.salesStart && now < new Date(item.salesStart).getTime())
    return false;
  if (item.salesEnd && now > new Date(item.salesEnd).getTime()) return false;
  return true;
}

/** True when the item's sales window has already closed. */
export function isSalesEnded(
  item: { salesEnd?: string | null },
  now: number = Date.now(),
): boolean {
  return Boolean(item.salesEnd && now > new Date(item.salesEnd).getTime());
}
