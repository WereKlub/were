"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import supabase from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Mail, RefreshCw, Search, Send } from "lucide-react";

interface CustomerInsight {
  customer_id: string;
  customer_name: string | null;
  customer_email: string;
  customer_phone: string | null;
  paid_orders: number;
  paid_events: number;
  amount_spent: number;
  currency_code: string;
  guest_invites: number;
  first_paid_at: string | null;
  last_paid_at: string | null;
  last_activity_at: string | null;
}

type Notice = { kind: "success" | "error"; text: string };

interface CustomersPanelProps {
  /** Staff PIN from login; checked again in the database for these admin-only calls. */
  pin: string;
  onPinChange: (pin: string) => void;
  onNotice: (notice: Notice) => void;
}

const MAX_SUBJECT = 200;
const MAX_MESSAGE = 5000;

function formatAmount(amount: number, currency: string): string {
  const n = Math.round(Number(amount) || 0).toLocaleString("fr-FR");
  return currency === "XOF" ? `${n} F CFA` : `${n} ${currency}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "Pays often" = more than one paid order (guest-list invites are not counted). */
function paysOften(c: CustomerInsight): boolean {
  return Number(c.paid_orders) > 1;
}

export default function CustomersPanel({
  pin,
  onPinChange,
  onNotice,
}: CustomersPanelProps) {
  const [customers, setCustomers] = useState<CustomerInsight[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [query, setQuery] = useState("");
  const [onlyFrequent, setOnlyFrequent] = useState(false);

  const [emailTarget, setEmailTarget] = useState<CustomerInsight | null>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  const load = useCallback(
    async (staffPin: string) => {
      if (!staffPin) return;
      setLoading(true);
      setLoadError("");
      const { data, error } = await supabase.rpc(
        "get_admin_customer_insights",
        { p_pin: staffPin },
      );
      setLoading(false);
      if (error) {
        console.error("Error loading customers:", error);
        if (error.message?.includes("INVALID_PIN")) {
          onPinChange("");
          setLoadError("PIN not accepted. Enter it again.");
        } else {
          setLoadError("Customers could not be loaded. Try again.");
        }
        return;
      }
      setCustomers((data as CustomerInsight[]) || []);
    },
    [onPinChange],
  );

  useEffect(() => {
    if (pin && customers === null) load(pin);
  }, [pin, customers, load]);

  const summary = useMemo(() => {
    const list = customers ?? [];
    return {
      payers: list.filter((c) => Number(c.paid_orders) > 0).length,
      frequent: list.filter(paysOften).length,
      guestOnly: list.filter(
        (c) => Number(c.paid_orders) === 0 && Number(c.guest_invites) > 0,
      ).length,
    };
  }, [customers]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (customers ?? []).filter((c) => {
      if (onlyFrequent && !paysOften(c)) return false;
      if (!q) return true;
      return (
        (c.customer_name || "").toLowerCase().includes(q) ||
        c.customer_email.toLowerCase().includes(q) ||
        (c.customer_phone || "").toLowerCase().includes(q)
      );
    });
  }, [customers, query, onlyFrequent]);

  const openCompose = (c: CustomerInsight) => {
    setEmailTarget(c);
    setSubject("");
    setMessage("");
    setSendError("");
  };

  const sendCustomEmail = async () => {
    if (!emailTarget) return;
    if (!pin) {
      setSendError("Enter the staff PIN above first.");
      return;
    }
    setSending(true);
    setSendError("");
    try {
      const { error } = await supabase.functions.invoke("send-custom-email", {
        body: {
          pin,
          customer_id: emailTarget.customer_id,
          subject: subject.trim(),
          message: message.trim(),
        },
      });
      if (error) {
        console.error("Custom email failed:", error);
        let reason = "Email was not sent. Try again.";
        const ctx = (error as { context?: unknown }).context;
        if (ctx instanceof Response) {
          try {
            const body = (await ctx.clone().json()) as { error?: string };
            if (body?.error) reason = `Email was not sent: ${body.error}`;
          } catch {
            /* keep generic reason */
          }
        }
        setSendError(reason);
        return;
      }
      onNotice({
        kind: "success",
        text: `Email sent to ${emailTarget.customer_email}.`,
      });
      setEmailTarget(null);
    } finally {
      setSending(false);
    }
  };

  if (!pin) {
    return (
      <Card className="rounded-sm border-border bg-card max-w-md">
        <CardHeader>
          <CardTitle className="text-xl text-foreground">Customers</CardTitle>
          <CardDescription className="text-muted-foreground">
            Confirm the staff PIN to view customers and send emails.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            type="password"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pinInput.trim()) {
                onPinChange(pinInput.trim());
                setCustomers(null);
              }
            }}
            placeholder="PIN"
            className="rounded-sm"
          />
          {loadError && (
            <p className="text-sm text-red-600 dark:text-red-400">
              {loadError}
            </p>
          )}
          <Button
            className="rounded-sm w-full"
            disabled={!pinInput.trim()}
            onClick={() => {
              onPinChange(pinInput.trim());
              setCustomers(null);
            }}
          >
            Continue
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <Card className="rounded-sm border-border bg-blue-100/90 dark:bg-blue-900/20">
          <CardContent className="p-2 sm:p-3">
            <div className="text-xs text-blue-800 dark:text-blue-300">
              Paying customers
            </div>
            <div className="text-xl sm:text-2xl font-bold text-blue-950 dark:text-blue-100">
              {summary.payers}
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-sm border-border bg-green-100/90 dark:bg-green-900/20">
          <CardContent className="p-2 sm:p-3">
            <div className="text-xs text-green-800 dark:text-green-300">
              Pay often (2+ orders)
            </div>
            <div className="text-xl sm:text-2xl font-bold text-green-950 dark:text-green-100">
              {summary.frequent}
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-sm border-border bg-purple-100/90 dark:bg-purple-900/20">
          <CardContent className="p-2 sm:p-3">
            <div className="text-xs text-purple-800 dark:text-purple-300">
              Guest list only
            </div>
            <div className="text-xl sm:text-2xl font-bold text-purple-950 dark:text-purple-100">
              {summary.guestOnly}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-sm border-border bg-card">
        <CardHeader>
          <CardTitle className="text-xl text-foreground">Customers</CardTitle>
          <CardDescription className="text-muted-foreground">
            Paid orders and amount spent count Lomi payments only. Guest-list
            invites are shown separately.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, email or phone"
                className="rounded-sm pl-9"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={onlyFrequent}
                onChange={(e) => setOnlyFrequent(e.target.checked)}
              />
              Pays often only
            </label>
            <Button
              variant="outline"
              size="sm"
              onClick={() => load(pin)}
              disabled={loading}
              className="rounded-sm border-border"
            >
              <RefreshCw
                className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>

          {loadError && (
            <p className="text-sm text-red-600 dark:text-red-400">
              {loadError}
            </p>
          )}

          <div className="rounded-md border border-border overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2 text-right">Paid orders</th>
                  <th className="px-3 py-2 text-right">Events</th>
                  <th className="px-3 py-2 text-right">Spent</th>
                  <th className="px-3 py-2 text-right hidden sm:table-cell">
                    Guest invites
                  </th>
                  <th className="px-3 py-2 hidden md:table-cell">Last paid</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {loading && customers === null ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      Loading…
                    </td>
                  </tr>
                ) : visible.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      No customers match.
                    </td>
                  </tr>
                ) : (
                  visible.map((c) => (
                    <tr key={c.customer_id} className="border-t border-border">
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">
                            {c.customer_name || "—"}
                          </span>
                          {paysOften(c) && (
                            <Badge className="rounded-sm bg-green-50 text-green-700 border-green-300 dark:bg-green-900/30 dark:text-green-300 dark:border-green-700 text-[10px]">
                              Pays often
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground break-all">
                          {c.customer_email}
                          {c.customer_phone ? ` · ${c.customer_phone}` : ""}
                        </div>
                        {/* Columns hidden on small screens, shown inline instead. */}
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground md:hidden">
                          <span className="sm:hidden">
                            Guest invites:{" "}
                            <span className="tabular-nums text-foreground">
                              {c.guest_invites}
                            </span>
                          </span>
                          <span>
                            Last paid:{" "}
                            <span className="text-foreground">
                              {formatDate(c.last_paid_at)}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {c.paid_orders}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {c.paid_events}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                        {formatAmount(c.amount_spent, c.currency_code)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">
                        {c.guest_invites}
                      </td>
                      <td className="px-3 py-2 hidden md:table-cell whitespace-nowrap">
                        {formatDate(c.last_paid_at)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openCompose(c)}
                          className="rounded-sm border-border"
                        >
                          <Mail className="h-4 w-4 sm:mr-2" />
                          <span className="hidden sm:inline">Email</span>
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={emailTarget !== null}
        onOpenChange={(open) => !open && setEmailTarget(null)}
      >
        <DialogContent className="rounded-sm border-border bg-card/90 backdrop-blur-sm shadow-2xl max-w-[95vw] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground text-base sm:text-lg">
              Send an email
            </DialogTitle>
            <DialogDescription className="text-muted-foreground text-xs sm:text-sm">
              To {emailTarget?.customer_name || "customer"} (
              {emailTarget?.customer_email}). Replies go to
              contact@wereklub.com.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label
                htmlFor="customSubject"
                className="text-foreground text-xs sm:text-sm"
              >
                Subject
              </Label>
              <Input
                id="customSubject"
                value={subject}
                maxLength={MAX_SUBJECT}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="rounded-sm bg-background border-border text-sm"
              />
            </div>
            <div>
              <Label
                htmlFor="customMessage"
                className="text-foreground text-xs sm:text-sm"
              >
                Message
              </Label>
              <textarea
                id="customMessage"
                value={message}
                maxLength={MAX_MESSAGE}
                onChange={(e) => setMessage(e.target.value)}
                rows={8}
                placeholder="Write your message"
                className="w-full rounded-sm border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <p className="mt-1 text-right text-[11px] text-muted-foreground tabular-nums">
                {message.length}/{MAX_MESSAGE}
              </p>
            </div>
            {sendError && (
              <p className="text-sm text-red-600 dark:text-red-400">
                {sendError}
              </p>
            )}
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setEmailTarget(null)}
                className="rounded-sm border-border text-foreground hover:bg-card/70 w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                onClick={sendCustomEmail}
                disabled={sending || !subject.trim() || !message.trim()}
                className="rounded-sm w-full sm:w-auto"
              >
                {sending ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Sending...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4 mr-2" />
                    Send email
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
