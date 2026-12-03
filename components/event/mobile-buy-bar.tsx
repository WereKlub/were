"use client";

import { useEffect, useState } from "react";
import { Ticket, Package } from "lucide-react";

interface MobileBuyBarProps {
  /** Element id of the buyable card to scroll to. */
  targetId: string;
  /** Element id of the tickets section; the bar hides while it is on screen. */
  sectionId: string;
  eyebrow: string;
  name: string;
  priceText: string;
  ctaLabel: string;
  isBundle: boolean;
}

/**
 * Mobile-only bottom bar pointing at one offer that can be bought right now.
 * The parent only renders it when such an offer exists. It sits below the purchase modal
 * (z-40 vs the modal's z-60/z-70 portal) and slides away while the tickets section is visible.
 */
export function MobileBuyBar({
  targetId,
  sectionId,
  eyebrow,
  name,
  priceText,
  ctaLabel,
  isBundle,
}: MobileBuyBarProps) {
  const [sectionVisible, setSectionVisible] = useState(true);

  useEffect(() => {
    const el = document.getElementById(sectionId);
    if (!el || typeof IntersectionObserver === "undefined") {
      setSectionVisible(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setSectionVisible(entry.isIntersecting),
      { rootMargin: "0px 0px -15% 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [sectionId]);

  const scrollToOffer = () => {
    const target =
      document.getElementById(targetId) ?? document.getElementById(sectionId);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <div
      inert={sectionVisible}
      aria-hidden={sectionVisible}
      className={`md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] transition-transform duration-300 ${
        sectionVisible ? "translate-y-full" : "translate-y-0"
      }`}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-green-600 dark:text-green-400">
            {eyebrow}
          </p>
          <p className="truncate text-sm font-bold uppercase leading-tight text-foreground">
            {name}
          </p>
          <p className="text-sm font-semibold tabular-nums text-primary">
            {priceText}
          </p>
        </div>
        <button
          type="button"
          onClick={scrollToOffer}
          className="inline-flex h-11 shrink-0 items-center justify-center rounded-md bg-green-600 px-5 text-sm font-medium uppercase text-white transition-colors hover:bg-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isBundle ? (
            <Package className="mr-2 h-4 w-4" />
          ) : (
            <Ticket className="mr-2 h-4 w-4" />
          )}
          {ctaLabel}
        </button>
      </div>
    </div>
  );
}
