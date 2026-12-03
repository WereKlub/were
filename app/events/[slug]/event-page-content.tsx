"use client";

import { CalendarDays, Clock, MapPin, Users, Check } from "lucide-react";
import Header from "@/components/landing/header";
import Footer from "@/components/landing/footer";
import { Separator } from "@/components/ui/separator";
import { EventShareButton } from "@/components/event/event-share-button";
import { YangoButton } from "@/components/event/YangoButton";
import { Card, CardContent } from "@/components/ui/card";
import { t } from "@/lib/i18n/translations";
import CheckoutButton from "@/components/event/CheckoutButton";
import ArtistCard from "@/components/event/ArtistCard";
import { EventGallery } from "@/components/event/event-gallery";
import { useTranslation } from "@/lib/contexts/TranslationContext";
import { trackViewContent } from "@/components/ui/FacebookPixel";
import { useEffect } from "react";
import {
  AppPageContainer,
  AppPageShell,
} from "@/components/layout/app-page-shell";
import { PageIntro } from "@/components/layout/page-intro";
import { PageContentBelowIntro } from "@/components/layout/page-content-below-intro";
import { DetailSectionHeader } from "@/components/layout/detail-section-header";
import { useTicketSales } from "@/components/event/use-ticket-sales";
import {
  getSaleState,
  remainingStock,
  sortBySaleState,
  type SaleState,
} from "@/lib/utils/ticket-stock";
import { useNow } from "@/components/event/use-now";
import { MobileBuyBar } from "@/components/event/mobile-buy-bar";

interface TicketTypeData {
  _key: string;
  name: string;
  price: number;
  description?: string;
  details?: string;
  stock?: number | null;
  maxPerOrder?: number;
  salesStart?: string | null;
  salesEnd?: string | null;
  paymentLink?: string;
  active: boolean;
  priceId?: string;
}

interface BundleData {
  _key: string;
  name: string;
  price: number;
  description?: string;
  details?: string;
  stock?: number | null;
  paymentLink?: string;
  active: boolean;
  salesStart?: string | null;
  salesEnd?: string | null;
  maxPerOrder?: number;
  priceId?: string;
  ticketsIncluded?: number;
}

type EventData = {
  _id: string;
  title: string;
  subtitle?: string;
  slug: { current: string };
  date: string;
  location?: {
    venueName?: string;
    address?: string;
    googleMapsUrl?: string;
    yangoUrl?: string;
  };
  flyer?: { url: string };
  description?: string;
  venueDetails?: string;
  hostedBy?: string;
  ticketsAvailable?: boolean;
  ticketTypes?: TicketTypeData[];
  bundles?: BundleData[];
  lineup?: {
    _id: string;
    name: string;
    bio?: string;
    image?: string;
    socialLink?: string;
    isResident?: boolean;
  }[];
  gallery?: {
    _key: string;
    url: string;
    caption?: string;
    width?: number;
    height?: number;
  }[];
};

/** A ticket type or bundle with its live remaining stock and current sale state. */
type OfferItem = TicketTypeData & {
  ticketsIncluded?: number;
  isBundle: boolean;
  remaining: number | null;
  state: SaleState;
};

interface EventPageContentProps {
  event: EventData;
}

const formatPrice = (price: number): string => {
  return price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0");
};

function isEventPast(isoDate: string | undefined): boolean {
  if (!isoDate) return false;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return new Date(isoDate).getTime() < start.getTime();
}

const cleanOfferName = (name: string) =>
  name.replace(/\s*\(\d+(\s*\w+)?\)$/, "").trim();

const renderOfferDescription = (text: string) => (
  <div className="text-sm mb-1 space-y-1">
    {text.split("\n").map((line, index) => {
      const trimmedLine = line.trim();
      if (trimmedLine === "") return <br key={index} />;
      if (trimmedLine.startsWith("⚠️")) {
        return (
          <p key={index} className="text-amber-400 font-medium">
            {trimmedLine}
          </p>
        );
      }
      return (
        <p key={index} className="text-muted-foreground leading-relaxed">
          {trimmedLine}
        </p>
      );
    })}
  </div>
);

const renderOfferDetails = (text: string) => (
  <div className="text-xs text-muted-foreground/80 my-2 space-y-1">
    {text.split("\n").map((line, idx) => {
      const trimmedLine = line.trim();
      if (trimmedLine === "") return <br key={idx} />;
      const match = trimmedLine.match(/^(✅|✔|•|-|\*)\s*(.*)/);
      if (match && match[2]) {
        return (
          <div key={idx} className="flex items-start pl-5">
            <Check className="mr-1.5 h-3.5 w-3.5 text-green-500 shrink-0 mt-px" />
            <span className="leading-snug">{match[2]}</span>
          </div>
        );
      }
      return (
        <p key={idx} className="leading-snug ml-5">
          {trimmedLine}
        </p>
      );
    })}
  </div>
);

const renderFormattedText = (text: string) => {
  return text.split("\n").map((line, index, array) => {
    const trimmedLine = line.trim();

    // Handle empty lines with better spacing
    if (trimmedLine === "") {
      const nextLine = array[index + 1];
      if (nextLine && nextLine.trim() === "") {
        return <div key={index} className="h-4" />; // Larger spacing for multiple breaks
      }
      return <div key={index} className="h-2" />; // Smaller spacing for single breaks
    }

    // Detect headings (all caps, short lines, or lines ending with :)
    const isHeading =
      trimmedLine.length < 60 &&
      (trimmedLine === trimmedLine.toUpperCase() ||
        trimmedLine.endsWith(":") ||
        trimmedLine.match(/^[A-Z][A-Z\s&-]{3,}$/));

    // Detect list items
    const isListItem =
      trimmedLine.match(/^[-•*→]\s/) || trimmedLine.match(/^\d+\.\s/);

    // Detect emphasis (special characters, quotes, warnings)
    const hasEmphasis =
      trimmedLine.includes("**") ||
      trimmedLine.includes("*") ||
      trimmedLine.startsWith('"') ||
      trimmedLine.startsWith("⚠️") ||
      trimmedLine.startsWith("✨") ||
      trimmedLine.startsWith("🎵") ||
      trimmedLine.startsWith("💫") ||
      trimmedLine.startsWith("🔥");

    // Detect important venue info
    const isImportant =
      trimmedLine.startsWith("⚠️") ||
      trimmedLine.startsWith("🅿️") ||
      trimmedLine.startsWith("♿") ||
      trimmedLine.startsWith("📍") ||
      trimmedLine.toLowerCase().includes("parking") ||
      trimmedLine.toLowerCase().includes("entrance") ||
      trimmedLine.toLowerCase().includes("access");

    if (isHeading) {
      return (
        <h4
          key={index}
          className="text-foreground font-semibold text-base mt-4 mb-2 tracking-wide"
        >
          {trimmedLine.replace(/[:]*$/, "")}
        </h4>
      );
    }

    if (isListItem) {
      return (
        <p key={index} className="mb-1 ml-4 relative">
          <span className="absolute -ml-4 text-primary">•</span>
          {trimmedLine.replace(/^[-•*→]\s/, "").replace(/^\d+\.\s/, "")}
        </p>
      );
    }

    if (isImportant) {
      return (
        <p
          key={index}
          className="mb-1 font-medium text-red-600 dark:text-red-400"
        >
          {trimmedLine}
        </p>
      );
    }

    if (hasEmphasis) {
      return (
        <p key={index} className="mb-1 font-medium text-foreground">
          {trimmedLine}
        </p>
      );
    }

    return (
      <p key={index} className="mb-1 text-muted-foreground">
        {trimmedLine}
      </p>
    );
  });
};

export default function EventPageContent({ event }: EventPageContentProps) {
  const { currentLanguage } = useTranslation();
  const soldByKey = useTicketSales(event._id);

  /** Live "N left" label: once sales are loaded, for limited stock, including tickets whose sales window has closed. */
  const remainingLabel = (item: {
    _key: string;
    stock?: number | null;
    active: boolean;
    salesEnd?: string | null;
  }) => {
    if (soldByKey === null) return null;
    const remaining = remainingStock(item.stock, item._key, soldByKey);
    if (remaining === null || remaining <= 0) return null;
    if (item.active === false) return null;
    return t(currentLanguage, "eventSlugPage.tickets.remaining", {
      count: remaining,
    });
  };

  // Track event page view
  useEffect(() => {
    trackViewContent("event", [event._id]);
  }, [event._id]);

  let mapEmbedSrc = null;
  if (event.location && (event.location.venueName || event.location.address)) {
    const queryParts = [];
    // Only add non-empty, meaningful location data
    if (
      event.location.venueName &&
      event.location.venueName.trim().length > 2
    ) {
      queryParts.push(event.location.venueName.trim());
    }
    if (event.location.address && event.location.address.trim().length > 2) {
      queryParts.push(event.location.address.trim());
    }

    const Sanequery = queryParts.join(", ");
    // Only create map embed if we have meaningful location data (more than just a few characters)
    if (Sanequery && Sanequery.length > 2) {
      const encodedQuery = encodeURIComponent(Sanequery);
      mapEmbedSrc = `https://www.google.com/maps?q=${encodedQuery}&output=embed`;
    }
  }

  // Format Date and Time
  const eventDate = event.date ? new Date(event.date) : null;
  const dateLocale = currentLanguage === "fr" ? "fr-FR" : "en-GB";
  const timeLocale = currentLanguage === "fr" ? "fr-FR" : "en-US";
  const formattedDate =
    eventDate?.toLocaleDateString(dateLocale, {
      day: "numeric",
      month: "long",
      year: "numeric",
    }) || t(currentLanguage, "eventSlugPage.dateTBC");
  const formattedTime =
    eventDate?.toLocaleTimeString(timeLocale, {
      hour: "numeric",
      minute: "2-digit",
      hour12: currentLanguage !== "fr",
    }) || t(currentLanguage, "eventSlugPage.timeTBC");

  // Simplified availability check for the main "Get Tickets" section
  const globallyTicketsOnSale =
    event.ticketsAvailable === undefined || event.ticketsAvailable === true;
  const hasDefinedTickets = (event.ticketTypes?.length ?? 0) > 0;
  const hasDefinedBundles = (event.bundles?.length ?? 0) > 0;
  const hasAnyDefinedItems = hasDefinedTickets || hasDefinedBundles;
  const isPastEvent = isEventPast(event.date);

  // Order offers by what can be bought right now, using the same rules as CheckoutButton
  // (active flag, live remaining stock, sales window).
  const now = useNow();
  const toOffers = (
    items: (TicketTypeData & { ticketsIncluded?: number })[] | undefined,
    isBundle: boolean,
  ): OfferItem[] =>
    sortBySaleState(
      (items ?? []).map((item) => {
        const remaining = remainingStock(item.stock, item._key, soldByKey);
        return {
          ...item,
          isBundle,
          remaining,
          state: getSaleState(item, remaining, now),
        };
      }),
    );
  const ticketOffers = toOffers(event.ticketTypes, false);
  const bundleOffers = toOffers(event.bundles, true);
  /** Buyable now and wired to a checkout (priceId or payment link), i.e. CheckoutButton shows a buy button. */
  const canCheckoutNow = (item: OfferItem) =>
    item.state === "buyable" && Boolean(item.priceId || item.paymentLink);
  const ticketsBuyable = ticketOffers.some(canCheckoutNow);
  const bundlesBuyable = bundleOffers.some(canCheckoutNow);
  const ticketGroup = { kind: "tickets" as const, items: ticketOffers };
  const bundleGroup = { kind: "bundles" as const, items: bundleOffers };
  const offerGroups = (
    bundlesBuyable && !ticketsBuyable
      ? [bundleGroup, ticketGroup]
      : [ticketGroup, bundleGroup]
  ).filter((group) => group.items.length > 0);
  const featuredOffer =
    !isPastEvent && globallyTicketsOnSale
      ? offerGroups.flatMap((group) => group.items).find(canCheckoutNow)
      : undefined;
  const currencySuffix = t(
    currentLanguage,
    "eventSlugPage.tickets.currencySuffix",
  );

  const renderOfferCard = (item: OfferItem) => {
    const remaining = remainingLabel(item);
    const onSaleNow = globallyTicketsOnSale && canCheckoutNow(item);
    return (
      <Card
        key={item._key}
        id={`offer-${item._key}`}
        className={`scroll-mt-24 border-border bg-background shadow-lg rounded-md overflow-hidden flex flex-col transition-opacity ${
          item.state === "closed" ? "opacity-75" : ""
        } ${onSaleNow ? "ring-1 ring-green-600/40" : ""}`}
      >
        <div className="size-full bg-repeat p-1 bg-size-[20px_20px]">
          <div className="size-full bg-linear-to-br from-background/95 via-background/85 to-background/70 rounded-md py-2 px-3 flex flex-col grow">
            <CardContent className="p-0 flex flex-col sm:flex-row justify-between items-stretch sm:items-end gap-4 grow w-full">
              <div className="grow min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h4 className="text-foreground font-bold text-lg uppercase leading-tight">
                    {cleanOfferName(item.name)}
                  </h4>
                  {onSaleNow ? (
                    <span className="inline-flex items-center rounded-full border border-green-600/40 bg-green-600/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-green-700 dark:text-green-400">
                      {t(currentLanguage, "eventSlugPage.tickets.onSaleNow")}
                    </span>
                  ) : null}
                </div>
                {item.isBundle && item.ticketsIncluded ? (
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t(
                      currentLanguage,
                      "eventSlugPage.tickets.ticketsIncluded",
                      {
                        count: item.ticketsIncluded,
                      },
                    )}
                  </p>
                ) : null}
                {remaining ? (
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide tabular-nums text-amber-600 dark:text-amber-400">
                    {remaining}
                  </p>
                ) : null}
                {item.description
                  ? renderOfferDescription(item.description)
                  : null}
                {item.details ? renderOfferDetails(item.details) : null}
              </div>
              <div className="flex w-full shrink-0 flex-col gap-2 sm:w-52 sm:items-stretch">
                <p className="flex items-baseline gap-1.5 whitespace-nowrap tabular-nums sm:justify-end">
                  <span
                    className={`text-2xl font-bold leading-none ${
                      item.state === "closed"
                        ? "text-muted-foreground"
                        : "text-primary"
                    }`}
                  >
                    {formatPrice(item.price)}
                  </span>
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {currencySuffix.trim()}
                  </span>
                </p>
                <CheckoutButton
                  item={{
                    id: item._key,
                    name: item.name,
                    price: item.price,
                    isBundle: item.isBundle,
                    maxPerOrder: item.maxPerOrder,
                    stock: item.remaining,
                    paymentLink: item.paymentLink,
                    active: item.active,
                    salesStart: item.salesStart,
                    salesEnd: item.salesEnd,
                    priceId: item.priceId,
                    ticketsIncluded: item.isBundle
                      ? item.ticketsIncluded
                      : undefined,
                  }}
                  eventDetails={{
                    id: event._id,
                    title: event.title,
                    slug: event.slug.current,
                    dateText: formattedDate,
                    timeText: formattedTime,
                    venueName: event.location?.venueName,
                  }}
                  globallyTicketsOnSale={globallyTicketsOnSale}
                  currentLanguage={currentLanguage}
                />
              </div>
            </CardContent>
          </div>
        </div>
      </Card>
    );
  };

  return (
    <AppPageShell>
      <Header />

      <PageIntro
        title={event.title}
        subtitle={event.subtitle}
        compact
        backHref="/events"
        backLabel={t(currentLanguage, "eventsPage.backToEvents")}
        bodyClassName="max-w-2xl md:max-w-3xl"
      />

      <PageContentBelowIntro className="border-t-0">
        <AppPageContainer className="pb-20 pt-2 md:pt-4">
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-5 lg:gap-12">
            <div className="relative w-full overflow-hidden rounded-md border border-border/50 bg-muted shadow-lg lg:col-span-2 lg:h-[min(38rem,calc(100svh-8rem))]">
              {/* Plain img so the flyer keeps its own proportions on mobile. A fixed tall frame with object-cover was cropping square and portrait flyers on the sides. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={event.flyer?.url || "/banner.webp"}
                alt={event.title}
                className="block h-auto w-full lg:absolute lg:inset-0 lg:h-full lg:w-full lg:object-cover lg:object-center"
              />
            </div>

            <div className="lg:col-span-3">
              <div className="mb-8 flex flex-col gap-4 border-b border-border pb-8">
                <div className="flex items-start gap-3">
                  <CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                  <span className="text-base tracking-wide text-foreground uppercase md:text-lg">
                    {formattedDate}
                  </span>
                </div>
                <div className="flex items-start gap-3">
                  <Clock className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                  <span className="text-base tracking-wide text-foreground uppercase md:text-lg">
                    {formattedTime}
                  </span>
                </div>
                {event.location?.venueName ? (
                  <div className="flex items-start gap-3">
                    <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                    <div className="flex flex-1 flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 text-base tracking-wide uppercase md:text-lg">
                        {event.location.googleMapsUrl ? (
                          <a
                            href={event.location.googleMapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-foreground transition-colors hover:text-primary"
                          >
                            {event.location.venueName}
                          </a>
                        ) : (
                          <span className="font-semibold text-foreground">
                            {event.location.venueName}
                          </span>
                        )}
                        {event.location.address ? (
                          <p className="text-sm normal-case tracking-normal text-muted-foreground">
                            {event.location.address}
                          </p>
                        ) : null}
                      </div>
                      {event.location.yangoUrl ? (
                        <YangoButton href={event.location.yangoUrl} />
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {event.hostedBy ? (
                  <div className="flex items-start gap-3">
                    <Users className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                    <span className="text-base tracking-wide text-foreground md:text-lg">
                      {t(currentLanguage, "eventSlugPage.hostedBy", {
                        name: event.hostedBy,
                      })}
                    </span>
                  </div>
                ) : null}
              </div>

              {/* Tickets/Bundles Section */}
              <div id="event-tickets" className="py-2 scroll-mt-24">
                {isPastEvent ? (
                  <div className="mb-6 rounded-md border border-border bg-muted/50 p-4 text-foreground">
                    <p className="font-medium leading-relaxed">
                      {t(currentLanguage, "eventSlugPage.tickets.eventPassed")}
                    </p>
                  </div>
                ) : !globallyTicketsOnSale ? (
                  <div className="mb-6 rounded-md bg-secondary p-4 text-secondary-foreground">
                    <p className="font-medium">
                      {t(
                        currentLanguage,
                        "eventSlugPage.tickets.salesClosedGlobal",
                      )}
                    </p>
                  </div>
                ) : !hasAnyDefinedItems ? (
                  <div className="rounded-md bg-secondary p-4 text-secondary-foreground">
                    <p className="font-medium">
                      {t(
                        currentLanguage,
                        "eventSlugPage.tickets.noItemsListed",
                      )}
                    </p>
                  </div>
                ) : (
                  <>
                    <DetailSectionHeader
                      title={t(currentLanguage, "eventSlugPage.tickets.title")}
                    />
                    <div className="mt-2 space-y-6">
                      {offerGroups.map((group) => (
                        <div key={group.kind} className="space-y-3">
                          {group.kind === "bundles" ||
                          offerGroups.length > 1 ? (
                            <p className="text-xs tracking-[0.25em] uppercase text-muted-foreground">
                              {group.kind === "bundles"
                                ? t(
                                    currentLanguage,
                                    "eventSlugPage.bundles.title",
                                  )
                                : t(
                                    currentLanguage,
                                    "eventSlugPage.tickets.ticketTypesTitle",
                                  )}
                            </p>
                          ) : null}
                          {group.items.map((item) => renderOfferCard(item))}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <Separator className="my-10" />

              {event.description ? (
                <div className="mb-10">
                  <DetailSectionHeader
                    title={t(
                      currentLanguage,
                      "eventSlugPage.detailsSection.title",
                    )}
                  />
                  <div className="prose prose-sm sm:prose dark:prose-invert max-w-none leading-relaxed text-muted-foreground">
                    {renderFormattedText(event.description)}
                  </div>
                </div>
              ) : null}

              {event.lineup && event.lineup.length > 0 ? (
                <div className="mb-10">
                  <DetailSectionHeader
                    title={t(
                      currentLanguage,
                      "eventSlugPage.lineupSection.title",
                    )}
                  />
                  <div className="flex flex-col gap-4">
                    {event.lineup.map((artist) => (
                      <ArtistCard
                        key={artist._id}
                        artist={artist}
                        currentLanguage={currentLanguage}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {event.gallery && event.gallery.length > 0 ? (
                <div id="event-gallery" className="mb-10 scroll-mt-28">
                  <DetailSectionHeader
                    title={t(
                      currentLanguage,
                      "eventSlugPage.gallerySection.title",
                    )}
                    description={t(
                      currentLanguage,
                      "eventSlugPage.gallerySection.description",
                    )}
                  />
                  <EventGallery
                    images={event.gallery}
                    eventTitle={event.title}
                  />
                </div>
              ) : null}

              {event.location?.venueName ||
              event.location?.address ||
              event.venueDetails ? (
                <div className="mb-10">
                  <DetailSectionHeader
                    title={t(
                      currentLanguage,
                      "eventSlugPage.venueSection.title",
                    )}
                  />
                  {event.location?.venueName && (
                    <p className="font-semibold text-foreground text-lg mt-2 mb-1">
                      {event.location.venueName}
                    </p>
                  )}
                  {event.location?.address && (
                    <p className="text-muted-foreground mb-4">
                      {event.location.address}
                    </p>
                  )}
                  {/* Embedded Map ADDED HERE */}
                  {mapEmbedSrc ? (
                    <div className="relative my-6 h-[300px] w-full overflow-hidden rounded-md border border-border bg-muted shadow-lg">
                      <iframe
                        src={mapEmbedSrc}
                        width="100%"
                        height="100%"
                        style={{ border: 0 }}
                        allowFullScreen={false}
                        loading="lazy"
                        referrerPolicy="no-referrer-when-downgrade"
                        title={(() => {
                          const locationNameForMap =
                            event.location?.venueName ||
                            event.location?.address;
                          return locationNameForMap
                            ? t(
                                currentLanguage,
                                "eventSlugPage.venueSection.mapTitleNamed",
                                { locationName: locationNameForMap },
                              )
                            : t(
                                currentLanguage,
                                "eventSlugPage.venueSection.mapTitleDefault",
                              );
                        })()}
                        className="absolute top-0 left-0 w-full h-full"
                      ></iframe>
                    </div>
                  ) : null}
                  {event.venueDetails ? (
                    <div className="prose prose-sm sm:prose dark:prose-invert max-w-none leading-relaxed text-muted-foreground">
                      {renderFormattedText(event.venueDetails)}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {event.description ||
              (event.lineup && event.lineup.length > 0) ||
              (event.gallery && event.gallery.length > 0) ||
              event.location?.venueName ||
              event.location?.address ||
              event.venueDetails ? (
                <Separator className="my-10" />
              ) : null}
              <div className="flex items-center justify-end pt-2">
                <EventShareButton
                  eventTitle={event.title}
                  eventSlug={event.slug.current}
                />
              </div>
            </div>
          </div>
        </AppPageContainer>
      </PageContentBelowIntro>
      <Footer />
      {featuredOffer ? (
        <>
          {/* Room so the mobile buy bar never covers the footer. */}
          <div className="h-24 md:hidden" aria-hidden />
          <MobileBuyBar
            targetId={`offer-${featuredOffer._key}`}
            sectionId="event-tickets"
            eyebrow={t(currentLanguage, "eventSlugPage.tickets.onSaleNow")}
            name={cleanOfferName(featuredOffer.name)}
            priceText={`${formatPrice(featuredOffer.price)}${currencySuffix}`}
            ctaLabel={t(currentLanguage, "eventSlugPage.tickets.stickyCta")}
            isBundle={featuredOffer.isBundle}
          />
        </>
      ) : null}
    </AppPageShell>
  );
}
