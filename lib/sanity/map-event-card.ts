import type { WereEventCard } from "@/components/event/were-event-card";
import type { SanityEventCardSource } from "@/lib/sanity/queries";
import { resolveEventCardColors } from "@/lib/sanity/event-card-colors";
import { isSalesEnded, isWithinSalesWindow } from "@/lib/utils/ticket-stock";

function formatEventDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d
    .toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    })
    .toUpperCase();
}

function formatEventTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d
    .toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    .replace(":", "H")}`;
}

function formatPriceXof(n: number): string {
  return Math.round(n).toLocaleString("fr-FR");
}

/**
 * Lowest price someone can still pay online: tickets on sale now first, then upcoming ones.
 * Tickets whose sales window has closed (e.g. a finished Early bird) are skipped. Falls back to
 * every active ticket only when all sales have ended, so past events still show a price.
 */
function cheapestTicketPrice(
  raw: SanityEventCardSource["ticketTypes"],
): number | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const active = raw.filter((t) => t.active !== false && t.price != null);
  if (active.length === 0) return undefined;
  const onSaleNow = active.filter((t) => isWithinSalesWindow(t));
  const notEnded = active.filter((t) => !isSalesEnded(t));
  const pool =
    onSaleNow.length > 0 ? onSaleNow : notEnded.length > 0 ? notEnded : active;
  return Math.min(...pool.map((t) => t.price!));
}

function highestTicketPrice(
  raw: SanityEventCardSource["ticketTypes"],
): number | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const active = raw.filter((t) => t.active !== false && t.price != null);
  if (active.length === 0) return undefined;
  return Math.max(...active.map((t) => t.price!));
}

function hasExplicitSurPlace(
  cardPricing: SanityEventCardSource["cardPricing"],
): boolean {
  return Boolean(
    cardPricing?.surPlaceLabel?.trim() ||
    cardPricing?.surPlaceAmount != null ||
    (cardPricing?.surPlaceConsos != null && cardPricing.surPlaceConsos > 0),
  );
}

function formatSurPlaceLabel(
  cardPricing: SanityEventCardSource["cardPricing"],
  fallbackPrice?: number,
): string | undefined {
  const custom = cardPricing?.surPlaceLabel?.trim();
  if (custom) return custom;

  const amount = cardPricing?.surPlaceAmount ?? fallbackPrice;
  if (amount == null) return undefined;

  const formatted = `${formatPriceXof(amount)} F`;
  const consos = cardPricing?.surPlaceConsos;
  if (consos == null || consos <= 0) return formatted;

  const drinkLabel = consos === 1 ? "1 conso" : `${consos} consos`;
  return `${formatted} + ${drinkLabel}`;
}

/**
 * Cheapest bundle on sale right now (active, inside its sales window), if any.
 * Used only when no single ticket is on sale, so the card advertises something buyable.
 */
function cheapestBundleOnSaleNow(
  raw: SanityEventCardSource["bundles"],
): { price: number; name?: string; ticketsIncluded?: number } | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const onSale = raw.filter(
    (b) => b.active !== false && b.price != null && isWithinSalesWindow(b),
  );
  if (onSale.length === 0) return undefined;
  const cheapest = onSale.reduce((a, b) => (b.price! < a.price! ? b : a));
  return {
    price: cheapest.price!,
    name: cheapest.name?.trim() || undefined,
    ticketsIncluded: cheapest.ticketsIncluded,
  };
}

function doorPriceAmount(
  cardPricing: SanityEventCardSource["cardPricing"],
): number | undefined {
  if (cardPricing?.surPlaceAmount != null) return cardPricing.surPlaceAmount;
  const custom = cardPricing?.surPlaceLabel?.trim();
  if (!custom) return undefined;
  const match = custom.replace(/\s/g, "").match(/\d+/);
  if (!match) return undefined;
  const amount = Number(match[0]);
  return Number.isFinite(amount) ? amount : undefined;
}

/**
 * Single tickets on sale right now that are presales, not the door price.
 * Sorted cheapest first. An explicit cardPricing.preventeAmount is handled by the caller.
 */
function presaleTiersOnSaleNow(
  raw: SanityEventCardSource["ticketTypes"],
  doorAmount: number | undefined,
): { name?: string; price: number }[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const seen = new Set<string>();
  const tiers: { name?: string; price: number }[] = [];
  for (const ticket of raw) {
    if (ticket.active === false || ticket.price == null) continue;
    if (!isWithinSalesWindow(ticket)) continue;
    if (doorAmount != null && ticket.price === doorAmount) continue;
    const name = ticket.name?.trim() || undefined;
    const key = `${name ?? ""}|${ticket.price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tiers.push({ name, price: ticket.price });
  }
  tiers.sort((a, b) => a.price - b.price);
  return tiers;
}

function pickPrices(raw: SanityEventCardSource): WereEventCard["prices"] {
  const cardPricing = raw.cardPricing;
  const ticketTypes = raw.ticketTypes;

  const cheapest = cheapestTicketPrice(ticketTypes);
  const highest = highestTicketPrice(ticketTypes);
  const doorAmount = doorPriceAmount(cardPricing);
  const presaleTiers =
    cardPricing?.preventeAmount == null
      ? presaleTiersOnSaleNow(ticketTypes, doorAmount)
      : [];

  // When no presale ticket is on sale right now but a bundle is, advertise the bundle.
  // This also covers the case where the only single ticket on sale is the door price.
  // An explicit cardPricing.preventeAmount set in Sanity always wins.
  const bundle =
    cardPricing?.preventeAmount == null && presaleTiers.length === 0
      ? cheapestBundleOnSaleNow(raw.bundles)
      : undefined;

  const preventeAmount =
    cardPricing?.preventeAmount ??
    presaleTiers[0]?.price ??
    bundle?.price ??
    cheapest;

  const surplaceFallback =
    hasExplicitSurPlace(cardPricing) || highest == null || highest === cheapest
      ? undefined
      : highest;

  const surplaceDisplay = formatSurPlaceLabel(cardPricing, surplaceFallback);

  if (preventeAmount == null && !surplaceDisplay) return undefined;

  return {
    prevente: preventeAmount != null ? formatPriceXof(preventeAmount) : "—",
    preventeTiers:
      presaleTiers.length > 1
        ? presaleTiers.map((tier) => ({
            name: tier.name,
            amount: formatPriceXof(tier.price),
          }))
        : undefined,
    surplace: surplaceDisplay,
    preventeBundle: bundle?.name
      ? { name: bundle.name, ticketsIncluded: bundle.ticketsIncluded }
      : undefined,
  };
}

export function mapSanityEventToWereCard(
  raw: SanityEventCardSource,
  listIndex: number,
  options?: { isPast?: boolean },
): WereEventCard | null {
  if (!raw.slug) return null;

  const isPast = options?.isPast === true;

  const venue = raw.location?.venueName?.trim() || "";
  const address = raw.location?.address?.trim() || "";

  const lineup = (raw.lineup ?? [])
    .map((a) => a?.name?.trim())
    .filter((name): name is string => Boolean(name));

  const { bgColor, textColor } = resolveEventCardColors(raw, listIndex);

  const timeStr = formatEventTime(raw.date);
  const dateStr = formatEventDate(raw.date);
  const timeAndDate =
    timeStr && dateStr ? `${timeStr} • ${dateStr}` : dateStr || timeStr;

  const galleryCount = raw.galleryCount ?? 0;

  return {
    id: raw._id,
    slug: raw.slug,
    title: raw.title,
    subtitle: raw.subtitle,
    date: dateStr,
    time: timeStr,
    timeAndDate,
    venue: venue || "—",
    address: address || "—",
    lineup: lineup.length ? lineup : ["—"],
    features: undefined,
    prices: isPast ? undefined : pickPrices(raw),
    hasGallery: galleryCount > 0,
    isPast,
    ticketsAvailable: raw.ticketsAvailable !== false,
    image: raw.flyerUrl || "/banner.webp",
    bgColor,
    textColor,
  };
}
