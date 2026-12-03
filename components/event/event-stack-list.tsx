import { WereEventCard } from "@/components/event/were-event-card";
import type {
  WereEventCard as WereEventCardModel,
  WereEventCardLabels,
} from "@/components/event/were-event-card";

export function EventStackList({
  events,
  reserveLabel,
  galleryLabel,
  labels,
}: {
  events: WereEventCardModel[];
  reserveLabel?: string;
  galleryLabel?: string;
  labels?: WereEventCardLabels;
}) {
  if (events.length === 0) return null;

  return (
    <div className="flex flex-col">
      {events.map((event) => (
        <WereEventCard
          key={event.id}
          event={event}
          reserveLabel={reserveLabel}
          galleryLabel={galleryLabel}
          labels={labels}
        />
      ))}
    </div>
  );
}
