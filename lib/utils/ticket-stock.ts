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

export type SaleState = "buyable" | "upcoming" | "closed";

/**
 * Same rules and order as CheckoutButton's availability check:
 * inactive -> closed, remaining stock 0 -> closed (sold out), before salesStart -> upcoming,
 * after salesEnd -> closed, otherwise buyable now. Pass the live remaining stock (remainingStock()).
 */
export function getSaleState(
  item: {
    active?: boolean | null;
    salesStart?: string | null;
    salesEnd?: string | null;
  },
  remaining: number | null | undefined,
  now: number = Date.now(),
): SaleState {
  if (item.active === false) return "closed";
  if (typeof remaining === "number" && remaining <= 0) return "closed";
  if (item.salesStart && now < new Date(item.salesStart).getTime())
    return "upcoming";
  if (item.salesEnd && now > new Date(item.salesEnd).getTime()) return "closed";
  return "buyable";
}

const SALE_STATE_RANK: Record<SaleState, number> = {
  buyable: 0,
  upcoming: 1,
  closed: 2,
};

/**
 * Stable sort: buyable now first, then upcoming (soonest first), then ended / sold out / inactive.
 * Items keep their Sanity order inside each state.
 */
export function sortBySaleState<
  T extends { state: SaleState; salesStart?: string | null },
>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const rank =
        SALE_STATE_RANK[a.item.state] - SALE_STATE_RANK[b.item.state];
      if (rank !== 0) return rank;
      if (a.item.state === "upcoming") {
        const aStart = a.item.salesStart
          ? new Date(a.item.salesStart).getTime()
          : 0;
        const bStart = b.item.salesStart
          ? new Date(b.item.salesStart).getTime()
          : 0;
        if (aStart !== bStart) return aStart - bStart;
      }
      return a.index - b.index;
    })
    .map(({ item }) => item);
}
