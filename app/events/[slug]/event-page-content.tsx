"use client";

import Image from "next/image";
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
import { isSalesEnded, remainingStock } from "@/lib/utils/ticket-stock";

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
        <p key={index} className="mb-1 font-medium text-red-600 dark:text-red-400">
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

  /** Live "N left" label: only once sales are loaded, for limited stock still on sale or upcoming. */
  const remainingLabel = (item: {
    _key: string;
    stock?: number | null;
    active: boolean;
    salesEnd?: string | null;
  }) => {
    if (soldByKey === null) return null;
    const remaining = remainingStock(item.stock, item._key, soldByKey);
    if (remaining === null || remaining <= 0) return null;
    if (item.active === false || isSalesEnded(item)) return null;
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
            <div className="relative h-[min(85vh,44rem)] w-full overflow-hidden rounded-md border border-border/50 bg-muted shadow-lg lg:col-span-2 lg:h-[min(38rem,calc(100svh-8rem))]">
              <Image
                src={event.flyer?.url || "/banner.webp"}
                alt={event.title}
                priority
                fill
                className="object-cover object-center"
                sizes="(max-width: 1024px) 100vw, 420px"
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
                      {/* List Ticket Types */}
                      {hasDefinedTickets && (
                        <div className="space-y-3">
                          {event.ticketTypes?.map((ticket) => (
                            <Card
                              key={ticket._key}
                              className="border-border bg-background shadow-lg rounded-md overflow-hidden flex flex-col"
                            >
                              <div className="size-full bg-repeat p-1 bg-size-[20px_20px]">
                                <div className="size-full bg-linear-to-br from-background/95 via-background/85 to-background/70 rounded-md pt-1 pb-1 px-3 flex flex-col grow">
                                  <CardContent className="p-0 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 grow w-full">
                                    <div className="grow">
                                      <div className="flex flex-wrap items-baseline mb-3">
                                        <h4 className="text-foreground font-bold text-lg uppercase leading-tight">
                                          {ticket.name.replace(
                                            /\s*\(\d+(\s*\w+)?\)$/,
                                            "",
                                          )}
                                        </h4>
                                        <span className="mx-2 text-muted-foreground text-lg">
                                          |
                                        </span>
                                        <p className="text-primary font-semibold text-xl whitespace-nowrap">
                                          {formatPrice(ticket.price)}
                                          {t(
                                            currentLanguage,
                                            "eventSlugPage.tickets.currencySuffix",
                                          )}
                                        </p>
                                      </div>
                                      {remainingLabel(ticket) && (
                                        <p className="-mt-2 mb-2 text-xs font-medium uppercase tracking-wide tabular-nums text-amber-600 dark:text-amber-400">
                                          {remainingLabel(ticket)}
                                        </p>
                                      )}
                                      {ticket.description && (
                                        <div className="text-sm mb-1 space-y-1">
                                          {ticket.description
                                            .split("\n")
                                            .map((line, index) => {
                                              const trimmedLine = line.trim();
                                              if (trimmedLine === "") {
                                                return <br key={index} />;
                                              }
                                              if (
                                                trimmedLine.startsWith("⚠️")
                                              ) {
                                                return (
                                                  <p
                                                    key={index}
                                                    className="text-amber-400 font-medium"
                                                  >
                                                    {trimmedLine}
                                                  </p>
                                                );
                                              }
                                              return (
                                                <p
                                                  key={index}
                                                  className="text-muted-foreground leading-relaxed"
                                                >
                                                  {trimmedLine}
                                                </p>
                                              );
                                            })}
                                        </div>
                                      )}
                                      {ticket.details && (
                                        <div className="text-xs text-muted-foreground/80 my-2 space-y-1">
                                          {ticket.details
                                            .split("\n")
                                            .map((line, idx) => {
                                              const trimmedLine = line.trim();
                                              if (trimmedLine === "") {
                                                return <br key={idx} />;
                                              }
                                              const match =
                                                trimmedLine.match(
                                                  /^(✅|✔|•|-|\*)\s*(.*)/,
                                                );
                                              if (match && match[2]) {
                                                return (
                                                  <div
                                                    key={idx}
                                                    className="flex items-start pl-5"
                                                  >
                                                    <Check className="mr-1.5 h-3.5 w-3.5 text-green-500 shrink-0 mt-px" />
                                                    <span className="leading-snug">
                                                      {match[2]}
                                                    </span>
                                                  </div>
                                                );
                                              }
                                              return (
                                                <p
                                                  key={idx}
                                                  className="leading-snug ml-5"
                                                >
                                                  {" "}
                                                  {/* Indent non-list items slightly if preferred or remove ml for full width */}
                                                  {trimmedLine}
                                                </p>
                                              );
                                            })}
                                        </div>
                                      )}
                                    </div>
                                    <div className="shrink-0 w-full sm:w-auto mt-3 sm:mt-0 flex justify-end">
                                      <CheckoutButton
                                        item={{
                                          id: ticket._key,
                                          name: ticket.name,
                                          price: ticket.price,
                                          isBundle: false,
                                          maxPerOrder: ticket.maxPerOrder,
                                          stock: remainingStock(
                                            ticket.stock,
                                            ticket._key,
                                            soldByKey,
                                          ),
                                          paymentLink: ticket.paymentLink,
                                          active: ticket.active,
                                          salesStart: ticket.salesStart,
                                          salesEnd: ticket.salesEnd,
                                          priceId: ticket.priceId,
                                        }}
                                        eventDetails={{
                                          id: event._id,
                                          title: event.title,
                                          slug: event.slug.current,
                                          dateText: formattedDate,
                                          timeText: formattedTime,
                                          venueName: event.location?.venueName,
                                        }}
                                        globallyTicketsOnSale={
                                          globallyTicketsOnSale
                                        }
                                        currentLanguage={currentLanguage}
                                      />
                                    </div>
                                  </CardContent>
                                </div>
                              </div>
                            </Card>
                          ))}
                        </div>
                      )}

                      {/* List Bundles */}
                      {hasDefinedBundles && (
                        <div className="space-y-3">
                          <p className="text-xs tracking-[0.25em] uppercase text-muted-foreground">
                            {t(currentLanguage, "eventSlugPage.bundles.title")}
                          </p>
                          {event.bundles?.map((bundle) => (
                            <Card
                              key={bundle._key}
                              className="border-border bg-background shadow-lg rounded-md overflow-hidden flex flex-col"
                            >
                              <div className="size-full bg-repeat p-1 bg-size-[20px_20px]">
                                <div className="size-full bg-linear-to-br from-background/95 via-background/85 to-background/70 rounded-md pt-1 pb-1 px-3 flex flex-col grow">
                                  <CardContent className="p-0 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 grow w-full">
                                    <div className="grow">
                                      <div className="flex flex-wrap items-baseline mb-3">
                                        <h4 className="text-foreground font-bold text-lg uppercase leading-tight">
                                          {bundle.name.replace(
                                            /\s*\(\d+(\s*\w+)?\)$/,
                                            "",
                                          )}
                                        </h4>
                                        <span className="mx-2 text-muted-foreground text-lg">
                                          |
                                        </span>
                                        <p className="text-primary font-semibold text-xl whitespace-nowrap">
                                          {formatPrice(bundle.price)}
                                          {t(
                                            currentLanguage,
                                            "eventSlugPage.tickets.currencySuffix",
                                          )}
                                        </p>
                                      </div>
                                      {remainingLabel(bundle) && (
                                        <p className="-mt-2 mb-2 text-xs font-medium uppercase tracking-wide tabular-nums text-amber-600 dark:text-amber-400">
                                          {remainingLabel(bundle)}
                                        </p>
                                      )}
                                      {bundle.description && (
                                        <div className="text-sm mb-1 space-y-1">
                                          {bundle.description
                                            .split("\n")
                                            .map((line, index) => {
                                              const trimmedLine = line.trim();
                                              if (trimmedLine === "") {
                                                return <br key={index} />;
                                              }
                                              if (
                                                trimmedLine.startsWith("⚠️")
                                              ) {
                                                return (
                                                  <p
                                                    key={index}
                                                    className="text-amber-400 font-medium"
                                                  >
                                                    {trimmedLine}
                                                  </p>
                                                );
                                              }
                                              return (
                                                <p
                                                  key={index}
                                                  className="text-muted-foreground leading-relaxed"
                                                >
                                                  {trimmedLine}
                                                </p>
                                              );
                                            })}
                                        </div>
                                      )}
                                      {bundle.details && (
                                        <div className="text-xs text-muted-foreground/80 my-2 space-y-1">
                                          {bundle.details
                                            .split("\n")
                                            .map((line, idx) => {
                                              const trimmedLine = line.trim();
                                              if (trimmedLine === "") {
                                                return <br key={idx} />;
                                              }
                                              const match =
                                                trimmedLine.match(
                                                  /^(✅|✔|•|-|\*)\s*(.*)/,
                                                );
                                              if (match && match[2]) {
                                                return (
                                                  <div
                                                    key={idx}
                                                    className="flex items-start pl-5"
                                                  >
                                                    <Check className="mr-1.5 h-3.5 w-3.5 text-green-500 shrink-0 mt-px" />
                                                    <span className="leading-snug">
                                                      {match[2]}
                                                    </span>
                                                  </div>
                                                );
                                              }
                                              return (
                                                <p
                                                  key={idx}
                                                  className="leading-snug ml-5"
                                                >
                                                  {" "}
                                                  {/* Indent non-list items slightly */}
                                                  {trimmedLine}
                                                </p>
                                              );
                                            })}
                                        </div>
                                      )}
                                    </div>
                                    <div className="shrink-0 w-full sm:w-auto mt-3 sm:mt-0 flex justify-end">
                                      <CheckoutButton
                                        item={{
                                          id: bundle._key,
                                          name: bundle.name,
                                          price: bundle.price,
                                          isBundle: true,
                                          maxPerOrder: bundle.maxPerOrder,
                                          stock: remainingStock(
                                            bundle.stock,
                                            bundle._key,
                                            soldByKey,
                                          ),
                                          paymentLink: bundle.paymentLink,
                                          active: bundle.active,
                                          salesStart: bundle.salesStart,
                                          salesEnd: bundle.salesEnd,
                                          priceId: bundle.priceId,
                                          ticketsIncluded:
                                            bundle.ticketsIncluded,
                                        }}
                                        eventDetails={{
                                          id: event._id,
                                          title: event.title,
                                          slug: event.slug.current,
                                          dateText: formattedDate,
                                          timeText: formattedTime,
                                          venueName: event.location?.venueName,
                                        }}
                                        globallyTicketsOnSale={
                                          globallyTicketsOnSale
                                        }
                                        currentLanguage={currentLanguage}
                                      />
                                    </div>
                                  </CardContent>
                                </div>
                              </div>
                            </Card>
                          ))}
                        </div>
                      )}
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
    </AppPageShell>
  );
}
