"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useTicketSales } from "@/components/event/use-ticket-sales";
import {
  getSaleState,
  remainingStock,
  type SaleState,
} from "@/lib/utils/ticket-stock";
import { cn } from "@/lib/actions/utils";

/** Fields of an admin purchase row used by the insights. */
export interface InsightPurchase {
  purchase_id: string;
  event_id: string | null;
  ticket_name: string;
  total_amount: number;
  status: string;
  created_at: string;
  is_bundle?: boolean;
}

/** Guest-list invites are complimentary rows named "Guest List". */
export const GUEST_LIST_TICKET_NAME = "Guest List";

export function isGuestListPurchase(p: { ticket_name: string }): boolean {
  return (p.ticket_name ?? "").trim() === GUEST_LIST_TICKET_NAME;
}

interface EventInsightsProps<T extends InsightPurchase> {
  eventId: string;
  /** All loaded purchases (any status); filtered to `eventId` here. */
  purchases: T[];
  getAdmissionTotal: (p: T) => number;
  getScannedCount: (p: T) => number;
  isRecoverableCheckout: (p: T) => boolean;
  isAbandonedCartRow: (p: T) => boolean;
  isRecoveryEmailActionable: (p: T) => boolean;
  /** Switch the purchases table to unfinished checkouts. */
  onShowUnfinished: () => void;
}

interface SanityOffer {
  _key: string;
  name?: string;
  price?: number;
  stock?: number | null;
  active?: boolean;
  salesStart?: string | null;
  salesEnd?: string | null;
  ticketsIncluded?: number;
}

const formatF = (n: number) =>
  `${Math.round(n || 0).toLocaleString("fr-FR")} F`;

const dayKey = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
};

const formatDay = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

function Bar({
  value,
  max,
  className,
}: {
  value: number;
  max: number;
  className?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn("h-full rounded-full", className ?? "bg-primary")}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function Row({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="min-w-0 truncate text-foreground" title={label}>
        {label}
      </span>
      <span className="shrink-0 text-right tabular-nums text-foreground">
        <span className="font-semibold">{value}</span>
        {sub ? (
          <span className="ml-1.5 text-muted-foreground">{sub}</span>
        ) : null}
      </span>
    </div>
  );
}

function Panel({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("rounded-sm border-border bg-card", className)}>
      <CardContent className="space-y-3 p-3 sm:p-4">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
            {title}
          </h3>
          {hint ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
          ) : null}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

const STATE_LABEL: Record<SaleState, string> = {
  buyable: "On sale",
  upcoming: "Upcoming",
  closed: "Closed",
};

const STATE_CLASS: Record<SaleState, string> = {
  buyable: "text-green-700 dark:text-green-400",
  upcoming: "text-amber-700 dark:text-amber-400",
  closed: "text-muted-foreground",
};

/** Reads ticket/bundle stock for one event through the read-only Sanity proxy (no secret, no writes). */
function useSanityOffers(eventId: string) {
  const [offers, setOffers] = useState<{
    tickets: SanityOffer[];
    bundles: SanityOffer[];
  } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setOffers(null);
    setFailed(false);
    (async () => {
      try {
        const res = await fetch("/api/sanity-proxy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: `*[_type == "event" && _id == $id][0]{
              "tickets": ticketTypes[]{_key, name, price, stock, active, salesStart, salesEnd},
              "bundles": bundles[]{_key, name, price, stock, active, salesStart, salesEnd, ticketsIncluded}
            }`,
            params: { id: eventId },
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as {
          result?: { tickets?: SanityOffer[]; bundles?: SanityOffer[] } | null;
        };
        if (cancelled) return;
        setOffers({
          tickets: json.result?.tickets ?? [],
          bundles: json.result?.bundles ?? [],
        });
      } catch (error) {
        console.warn("Could not load Sanity stock for insights:", error);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  return { offers, failed };
}

export default function EventInsights<T extends InsightPurchase>({
  eventId,
  purchases,
  getAdmissionTotal,
  getScannedCount,
  isRecoverableCheckout,
  isAbandonedCartRow,
  isRecoveryEmailActionable,
  onShowUnfinished,
}: EventInsightsProps<T>) {
  const [open, setOpen] = useState(true);
  const soldByKey = useTicketSales(eventId);
  const { offers, failed: offersFailed } = useSanityOffers(eventId);

  const stats = useMemo(() => {
    const rows = purchases.filter((p) => p.event_id === eventId);
    const paid = rows.filter((p) => p.status === "paid");
    const paidOnline = paid.filter((p) => !isGuestListPurchase(p));
    const guest = paid.filter(isGuestListPurchase);

    const sum = (list: T[], fn: (p: T) => number) =>
      list.reduce((acc, p) => acc + (Number(fn(p)) || 0), 0);

    // Sales per day (paid online only).
    const byDay = new Map<string, { tickets: number; amount: number }>();
    for (const p of paidOnline) {
      const key = dayKey(p.created_at);
      if (!key) continue;
      const cur = byDay.get(key) ?? { tickets: 0, amount: 0 };
      cur.tickets += getAdmissionTotal(p);
      cur.amount += Number(p.total_amount) || 0;
      byDay.set(key, cur);
    }
    const days: { key: string; tickets: number; amount: number }[] = [];
    if (byDay.size > 0) {
      const keys = Array.from(byDay.keys()).sort();
      const first = new Date(`${keys[0]}T00:00:00Z`).getTime();
      const last = new Date(`${keys[keys.length - 1]}T00:00:00Z`).getTime();
      // Continuous range so quiet days show as empty bars; cap to the last 21 days of sales.
      const start = Math.max(first, last - 20 * 86_400_000);
      for (let t = start; t <= last; t += 86_400_000) {
        const key = new Date(t).toISOString().slice(0, 10);
        const v = byDay.get(key) ?? { tickets: 0, amount: 0 };
        days.push({ key, ...v });
      }
    }

    // Ticket mix (paid online).
    const mix = new Map<
      string,
      { label: string; tickets: number; orders: number; amount: number }
    >();
    for (const p of paidOnline) {
      const name = (p.ticket_name ?? "").trim() || "Untitled";
      const label = p.is_bundle ? `${name} (pack)` : name;
      const cur = mix.get(label) ?? { label, tickets: 0, orders: 0, amount: 0 };
      cur.tickets += getAdmissionTotal(p);
      cur.orders += 1;
      cur.amount += Number(p.total_amount) || 0;
      mix.set(label, cur);
    }

    const recoverable = rows.filter(isRecoverableCheckout);
    const unfinished = rows.filter(isAbandonedCartRow);
    const actionable = unfinished.filter(isRecoveryEmailActionable);
    const pendingNow = rows.filter(
      (p) => p.status === "pending_payment" && !isRecoverableCheckout(p),
    );

    return {
      paidOnlineOrders: paidOnline.length,
      paidOnlineTickets: sum(paidOnline, getAdmissionTotal),
      paidOnlineScanned: sum(paidOnline, getScannedCount),
      revenue: sum(paidOnline, (p) => Number(p.total_amount) || 0),
      guestOrders: guest.length,
      guestTickets: sum(guest, getAdmissionTotal),
      guestScanned: sum(guest, getScannedCount),
      days,
      mix: Array.from(mix.values()).sort((a, b) => b.tickets - a.tickets),
      recoverableOrders: recoverable.length,
      recoverableAmount: sum(recoverable, (p) => Number(p.total_amount) || 0),
      unfinishedOrders: unfinished.length,
      unfinishedAmount: sum(unfinished, (p) => Number(p.total_amount) || 0),
      actionableOrders: actionable.length,
      pendingNow: pendingNow.length,
    };
  }, [
    purchases,
    eventId,
    getAdmissionTotal,
    getScannedCount,
    isRecoverableCheckout,
    isAbandonedCartRow,
    isRecoveryEmailActionable,
  ]);

  const placesLeft = useMemo(() => {
    if (!offers) return null;
    const now = Date.now();
    const toRow = (o: SanityOffer, isBundle: boolean) => {
      const sold = soldByKey?.[o._key] ?? 0;
      const remaining = remainingStock(o.stock, o._key, soldByKey);
      return {
        key: o._key,
        name: `${(o.name ?? "Untitled").trim()}${isBundle ? " (pack)" : ""}`,
        stock: typeof o.stock === "number" ? o.stock : null,
        sold,
        remaining,
        state: getSaleState(o, remaining, now),
        ticketsIncluded: isBundle ? (o.ticketsIncluded ?? 1) : 1,
      };
    };
    return [
      ...offers.tickets.map((o) => toRow(o, false)),
      ...offers.bundles.map((o) => toRow(o, true)),
    ];
  }, [offers, soldByKey]);

  const maxDayTickets = Math.max(1, ...stats.days.map((d) => d.tickets));
  const maxMix = Math.max(1, ...stats.mix.map((m) => m.tickets));
  const checkoutTotal = stats.paidOnlineOrders + stats.recoverableOrders;
  const conversion =
    checkoutTotal > 0
      ? Math.round((stats.paidOnlineOrders / checkoutTotal) * 100)
      : null;

  return (
    <div className="mb-6 sm:mb-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground sm:text-sm">
          Sales insights
        </h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setOpen((v) => !v)}
          className="h-8 rounded-sm text-xs"
        >
          {open ? (
            <>
              Hide <ChevronUp className="ml-1 h-3.5 w-3.5" />
            </>
          ) : (
            <>
              Show <ChevronDown className="ml-1 h-3.5 w-3.5" />
            </>
          )}
        </Button>
      </div>

      {open ? (
        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
          <Panel
            title="Tickets: paid online vs guest list"
            hint="Paid orders only. Guest list = complimentary invites."
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-sm border border-border p-2">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Paid online
                </div>
                <div className="text-xl font-bold tabular-nums">
                  {stats.paidOnlineTickets}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {stats.paidOnlineOrders} orders · {formatF(stats.revenue)}
                </div>
              </div>
              <div className="rounded-sm border border-border p-2">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Guest list
                </div>
                <div className="text-xl font-bold tabular-nums">
                  {stats.guestTickets}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {stats.guestOrders} invites
                </div>
              </div>
            </div>
            <div className="space-y-2 pt-1">
              <Row
                label="Paid online scanned"
                value={`${stats.paidOnlineScanned} / ${stats.paidOnlineTickets}`}
                sub={`${Math.max(0, stats.paidOnlineTickets - stats.paidOnlineScanned)} not yet`}
              />
              <Bar
                value={stats.paidOnlineScanned}
                max={stats.paidOnlineTickets}
                className="bg-green-600"
              />
              <Row
                label="Guest list scanned"
                value={`${stats.guestScanned} / ${stats.guestTickets}`}
                sub={`${Math.max(0, stats.guestTickets - stats.guestScanned)} not yet`}
              />
              <Bar
                value={stats.guestScanned}
                max={stats.guestTickets}
                className="bg-purple-600"
              />
            </div>
          </Panel>

          <Panel
            title="Checkouts"
            hint="Paid online orders vs checkouts that were started and not paid."
          >
            <div className="space-y-2">
              <Row
                label="Paid"
                value={String(stats.paidOnlineOrders)}
                sub={formatF(stats.revenue)}
              />
              <Bar
                value={stats.paidOnlineOrders}
                max={checkoutTotal}
                className="bg-green-600"
              />
              <Row
                label="Failed / abandoned"
                value={String(stats.recoverableOrders)}
                sub={formatF(stats.recoverableAmount)}
              />
              <Bar
                value={stats.recoverableOrders}
                max={checkoutTotal}
                className="bg-red-500"
              />
              {stats.pendingNow > 0 ? (
                <Row
                  label="In progress (< 15 min)"
                  value={String(stats.pendingNow)}
                />
              ) : null}
              {conversion !== null ? (
                <p className="text-[11px] text-muted-foreground">
                  {conversion}% of finished checkouts were paid.
                </p>
              ) : null}
            </div>
            {stats.unfinishedOrders > 0 ? (
              <div className="rounded-sm border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                <p>
                  <span className="font-semibold tabular-nums">
                    {stats.unfinishedOrders}
                  </span>{" "}
                  unfinished checkout{stats.unfinishedOrders === 1 ? "" : "s"}{" "}
                  with no later paid order ({formatF(stats.unfinishedAmount)}).{" "}
                  <span className="tabular-nums">{stats.actionableOrders}</span>{" "}
                  have a usable email for follow-up.
                </p>
                <button
                  type="button"
                  onClick={onShowUnfinished}
                  className="mt-1 font-semibold underline underline-offset-2"
                >
                  Show them in the list
                </button>
              </div>
            ) : null}
          </Panel>

          <Panel
            title="Sales per day"
            hint="Paid online tickets per day (UTC), with F CFA collected."
          >
            {stats.days.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No paid online sales yet.
              </p>
            ) : (
              <div className="space-y-2">
                {stats.days.map((d) => (
                  <div key={d.key} className="space-y-1">
                    <Row
                      label={formatDay(d.key)}
                      value={`${d.tickets} tix`}
                      sub={d.amount > 0 ? formatF(d.amount) : undefined}
                    />
                    <Bar
                      value={d.tickets}
                      max={maxDayTickets}
                      className="bg-blue-600"
                    />
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Ticket mix" hint="Paid online tickets by ticket name.">
            {stats.mix.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No paid online sales yet.
              </p>
            ) : (
              <div className="space-y-2">
                {stats.mix.map((m) => (
                  <div key={m.label} className="space-y-1">
                    <Row
                      label={m.label}
                      value={`${m.tickets} tix`}
                      sub={`${m.orders} orders · ${formatF(m.amount)}`}
                    />
                    <Bar
                      value={m.tickets}
                      max={maxMix}
                      className="bg-indigo-600"
                    />
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {!offersFailed ? (
            <Panel
              title="Places left to sell"
              hint="Sanity stock minus paid online sales per ticket / pack. Packs count in packs, not people."
              className="lg:col-span-2"
            >
              {placesLeft === null ? (
                <p className="text-xs text-muted-foreground">Loading stock…</p>
              ) : placesLeft.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No tickets defined in Sanity for this event.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
                  {placesLeft.map((o) => (
                    <div key={o.key} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="min-w-0 truncate" title={o.name}>
                          {o.name}{" "}
                          <span
                            className={cn(
                              "ml-1 text-[10px] font-semibold uppercase tracking-wide",
                              STATE_CLASS[o.state],
                            )}
                          >
                            {o.remaining === 0
                              ? "Sold out"
                              : STATE_LABEL[o.state]}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {o.stock === null ? (
                            <span className="text-muted-foreground">
                              {o.sold} sold · no limit
                            </span>
                          ) : (
                            <>
                              <span className="font-semibold">
                                {o.remaining} left
                              </span>
                              <span className="ml-1.5 text-muted-foreground">
                                {o.sold}/{o.stock} sold
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                      {o.stock !== null ? (
                        <Bar
                          value={o.sold}
                          max={o.stock}
                          className={
                            o.remaining === 0 ? "bg-red-500" : "bg-amber-500"
                          }
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
              {soldByKey === null && placesLeft !== null ? (
                <p className="text-[11px] text-muted-foreground">
                  Live sales count unavailable; showing Sanity stock.
                </p>
              ) : null}
            </Panel>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
