"use client";

import { useEffect, useState } from "react";
import supabase from "@/lib/supabase/client";

/** Paid (non-complimentary) units sold per ticket/bundle key, or null until loaded. */
export function useTicketSales(
  eventId: string | undefined,
): Record<string, number> | null {
  const [sold, setSold] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc("get_event_ticket_sales", {
        p_event_id: eventId,
      });
      if (cancelled) return;
      if (error) {
        // Keep the Sanity stock as-is if the live count is unavailable.
        console.warn("Could not load live ticket sales:", error.message);
        return;
      }
      const map: Record<string, number> = {};
      for (const row of (data ?? []) as {
        ticket_type_id: string;
        sold_units: number;
      }[]) {
        map[row.ticket_type_id] = Number(row.sold_units) || 0;
      }
      setSold(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  return sold;
}
