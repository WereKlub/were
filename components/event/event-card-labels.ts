import { t } from "@/lib/i18n/translations";
import type { Language } from "@/lib/i18n/config";
import type { WereEventCardLabels } from "@/components/event/were-event-card";

/** Event card labels (line-up, presale, at the door) in the selected language. */
export function eventCardLabels(lang: Language): WereEventCardLabels {
  return {
    lineup: t(lang, "eventsPage.card.lineup"),
    presale: t(lang, "eventsPage.card.presale"),
    atDoor: t(lang, "eventsPage.card.atDoor"),
    bundleNote: (name, count) =>
      count ? t(lang, "eventsPage.card.bundleNote", { name, count }) : name,
  };
}
