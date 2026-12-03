"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { motion } from "framer-motion";
import supabase from "@/lib/supabase/client";
import {
  buildPaidGuestPdfRows,
  downloadPaidGuestsPdf as downloadPaidGuestsPdfFile,
} from "@/lib/admin/export-paid-guests-pdf";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Search,
  Mail,
  AlertCircle,
  CheckCircle,
  Clock,
  X,
  RefreshCw,
  Send,
  Download,
  Filter,
  QrCode,
  ScanLine,
  UserPlus,
  MailWarning,
} from "lucide-react";
import CardioLoader from "@/components/ui/cardio-loader";
import {
  appPageContainerClass,
  appPageShellClass,
} from "@/components/layout/app-page-shell";
import { ThemeModeSwitch } from "@/components/landing/theme-mode-switch";
import { cn } from "@/lib/actions/utils";
import CustomersPanel from "./customers-panel";
import EventInsights, { isGuestListPurchase } from "./event-insights";

interface Purchase {
  purchase_id: string;
  customer_id: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  event_id: string | null;
  event_title: string | null;
  event_date_text: string;
  event_time_text: string;
  event_venue_name: string;
  ticket_name: string;
  quantity: number;
  total_amount: number;
  currency_code: string;
  status: string;
  email_dispatch_status: string;
  email_dispatch_attempts: number;
  email_dispatch_error: string;
  unique_ticket_identifier: string;
  created_at: string;
  pdf_ticket_sent_at: string | null;
  used_at: string | null;
  is_used: boolean;
  verified_by: string | null;
  scanned_count?: number;
  is_bundle?: boolean;
  tickets_per_bundle?: number;
  admission_total?: number;
  /** Set by admin SQL: another paid order exists for this event (same customer or normalized email). */
  abandonment_resolved_by_paid_order?: boolean;
  /** payment_failed row is eligible for recovery email (not resolved, plausible address). */
  recovery_email_eligible?: boolean;
  price_per_ticket?: number;
  /** Paid event ticket whose total_amount is not quantity * unit price. */
  amount_quantity_mismatch?: boolean;
}

/** Mirrors admin_normalize_email_for_recovery_match for client fallback when RPC columns are absent. */
function normalizeEmailForRecoveryMatch(
  email: string | null | undefined,
): string {
  if (email == null) return "";
  const raw = String(email).trim().toLowerCase();
  if (!raw.includes("@")) return raw;
  const at = raw.lastIndexOf("@");
  const local = raw.slice(0, at);
  const domainRaw = raw.slice(at + 1);
  const domainMap: Record<string, string> = {
    "gmail.col": "gmail.com",
    "gmail.con": "gmail.com",
    "gmail.coom": "gmail.com",
    "gmai.com": "gmail.com",
    "gamil.com": "gmail.com",
    "gmial.com": "gmail.com",
    "gnail.com": "gmail.com",
    "hotmai.com": "hotmail.com",
    "hotnail.com": "hotmail.com",
    "yahooo.com": "yahoo.com",
    "yaho.com": "yahoo.com",
    "outlok.com": "outlook.com",
    "iclod.com": "icloud.com",
  };
  const domain = domainMap[domainRaw] ?? domainRaw;
  return `${local}@${domain}`;
}

/** Mirrors admin_email_is_valid_for_recovery (blocked typo domains). */
function isPlausibleRecoveryEmail(email: string | null | undefined): boolean {
  if (email == null || !String(email).trim()) return false;
  const t = String(email).trim();
  if (!/^[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/i.test(t))
    return false;
  const lo = t.toLowerCase();
  if (/@gmail\.col$/i.test(lo)) return false;
  if (/@gmai\.com$/i.test(lo)) return false;
  if (/@gamil\./i.test(lo)) return false;
  if (/@gmial\./i.test(lo)) return false;
  if (/@gnail\./i.test(lo)) return false;
  if (/@hotnail\./i.test(lo)) return false;
  if (/@yahooo\./i.test(lo)) return false;
  if (/@yaho\.com$/i.test(lo)) return false;
  if (/@outlok\./i.test(lo)) return false;
  if (/@iclod\./i.test(lo)) return false;
  return true;
}

function getAdmissionTotal(p: Purchase): number {
  if (typeof p.admission_total === "number" && p.admission_total > 0) {
    return p.admission_total;
  }
  if (p.is_bundle) {
    return Math.max(1, p.quantity * (p.tickets_per_bundle ?? 1));
  }
  return Math.max(1, p.quantity);
}

function getScannedCount(p: Purchase): number {
  if (p.scanned_count !== undefined && p.scanned_count !== null) {
    return Number(p.scanned_count);
  }
  return p.is_used ? getAdmissionTotal(p) : 0;
}

type AdmissionScanState = "none" | "partial" | "full";

function getAdmissionScanState(p: Purchase): AdmissionScanState {
  const total = getAdmissionTotal(p);
  const scanned = getScannedCount(p);
  if (scanned <= 0) return "none";
  if (scanned >= total) return "full";
  return "partial";
}

/** Event ticket / pack rows only (excludes merch and other non-event sales). */
function isEventTicketPurchase(p: Purchase): boolean {
  return p.event_id != null && String(p.event_id).trim() !== "";
}

/** True when paid amount does not match recorded ticket quantity. */
function isAmountQuantityMismatch(p: Purchase): boolean {
  if (typeof p.amount_quantity_mismatch === "boolean") {
    return p.amount_quantity_mismatch;
  }
  if (p.status !== "paid" || !isEventTicketPurchase(p)) return false;
  const unit = Number(p.price_per_ticket);
  const qty = Number(p.quantity);
  const total = Number(p.total_amount);
  if (!unit || unit <= 0 || !qty || qty <= 0) return false;
  return qty * unit !== total;
}

/** Stable id for filter dropdown: distinguishes bundle vs ticket with same title. */
function offeringLineKey(p: Purchase): string {
  const raw = (p.ticket_name ?? "").trim();
  const name = raw || "—";
  return p.is_bundle ? `bundle:${name}` : `ticket:${name}`;
}

function offeringLineLabel(p: Purchase): string {
  const raw = (p.ticket_name ?? "").trim();
  const name = raw || "Untitled";
  return p.is_bundle ? `${name} (pack)` : name;
}

/**
 * Extra logs (auto-select, filter snapshot). Fetch logs are always printed via
 * console.info("[admin-purchases] …") so you see them without localStorage.
 */
function logAdminPurchasesVerbose(...args: unknown[]) {
  if (typeof window === "undefined") return;
  if (window.localStorage.getItem("admin_debug_purchases") !== "1") return;
  console.info("[admin-purchases]", ...args);
}

interface EventInfo {
  event_id: string;
  event_title: string;
  event_date_text: string;
  total_purchases: number;
  total_tickets: number;
  scanned_tickets: number;
  last_purchase_date: string;
}

interface ScanLog {
  id: string;
  ticket_identifier: string;
  event_id: string;
  event_title: string;
  customer_name: string;
  customer_email: string;
  attempt_timestamp: string;
  success: boolean;
  error_code: string | null;
  error_message: string | null;
  scanner_email: string | null;
}

export default function AdminClient() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [pin, setPin] = useState("");
  const [authError, setAuthError] = useState("");
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPurchase, setSelectedPurchase] = useState<Purchase | null>(
    null,
  );
  const [isEmailDialogOpen, setIsEmailDialogOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [emailActionLoading, setEmailActionLoading] = useState(false);
  const [emailActionError, setEmailActionError] = useState("");

  // Event filtering state
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>("paid");
  const [admissionFilter, setAdmissionFilter] = useState<string>("all"); // 'all', 'scanned' (fully or partially admitted), 'unscanned' (no scans yet)
  /** 'all' or offeringLineKey — options rebuilt from loaded purchases */
  const [offeringFilter, setOfferingFilter] = useState<string>("all");
  const [showFilters, setShowFilters] = useState(false);

  // Guest invitation state
  const [isInviteDialogOpen, setIsInviteDialogOpen] = useState(false);
  const [inviteGuestName, setInviteGuestName] = useState("");
  const [inviteGuestEmail, setInviteGuestEmail] = useState("");
  const [inviteGuestPhone, setInviteGuestPhone] = useState("");
  const [inviteTicketCount, setInviteTicketCount] = useState(1);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState("");
  /** Short success / warning message shown above the tabs. */
  const [notice, setNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Scanner Tab State
  const [activeTab, setActiveTab] = useState("purchases");
  const [scanLogs, setScanLogs] = useState<ScanLog[]>([]);

  /** Detect overlapping loadPurchases() calls (e.g. mount + selectedEvent auto-select). */
  const loadPurchasesGeneration = useRef(0);

  /** Legacy: match abandoned resolution by paid rows (customer_id or typo-normalized email). */
  const paidLegacyKeys = useMemo(() => {
    const s = new Set<string>();
    for (const p of purchases) {
      if (p.status !== "paid") continue;
      const ev = String(p.event_id ?? "");
      s.add(`id:${p.customer_id}::${ev}`);
      s.add(`em:${normalizeEmailForRecoveryMatch(p.customer_email)}::${ev}`);
    }
    return s;
  }, [purchases]);

  const isAbandonmentResolvedByPaidOrder = useCallback(
    (purchase: Purchase) => {
      if (typeof purchase.abandonment_resolved_by_paid_order === "boolean") {
        return purchase.abandonment_resolved_by_paid_order;
      }
      if (purchase.status !== "payment_failed") return false;
      const ev = String(purchase.event_id ?? "");
      const ne = normalizeEmailForRecoveryMatch(purchase.customer_email);
      return (
        paidLegacyKeys.has(`id:${purchase.customer_id}::${ev}`) ||
        paidLegacyKeys.has(`em:${ne}::${ev}`)
      );
    },
    [paidLegacyKeys],
  );

  /** Checkout started, then left unpaid long enough to offer a recovery email. */
  const isStalePendingCheckout = useCallback((purchase: Purchase) => {
    if (purchase.status !== "pending_payment") return false;
    const created = new Date(purchase.created_at).getTime();
    if (Number.isNaN(created)) return false;
    return Date.now() - created >= 15 * 60 * 1000;
  }, []);

  const isRecoverableCheckout = useCallback(
    (purchase: Purchase) =>
      purchase.status === "payment_failed" || isStalePendingCheckout(purchase),
    [isStalePendingCheckout],
  );

  /** Failed checkout with no later paid order for this event / identity (may still be non-actionable if email is a typo). */
  const isAbandonedCartRow = useCallback(
    (purchase: Purchase) =>
      isRecoverableCheckout(purchase) &&
      !isAbandonmentResolvedByPaidOrder(purchase),
    [isAbandonmentResolvedByPaidOrder, isRecoverableCheckout],
  );

  /** Show recovery email UI only when SQL (or legacy) says the address is usable. */
  const isRecoveryEmailActionable = useCallback(
    (purchase: Purchase) => {
      if (!isRecoverableCheckout(purchase)) return false;
      if (typeof purchase.recovery_email_eligible === "boolean") {
        return purchase.recovery_email_eligible;
      }
      return (
        !isAbandonmentResolvedByPaidOrder(purchase) &&
        isPlausibleRecoveryEmail(purchase.customer_email)
      );
    },
    [isAbandonmentResolvedByPaidOrder, isRecoverableCheckout],
  );

  // Helper function to format relative time
  const formatRelativeTime = (timestamp: string | null) => {
    if (!timestamp) return "-";
    const now = new Date();
    const date = new Date(timestamp);
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  };

  const paidGuestRowsForPdf = useMemo(
    () => buildPaidGuestPdfRows(purchases, selectedEvent),
    [purchases, selectedEvent],
  );

  const downloadPaidGuestsPdf = useCallback(() => {
    if (!selectedEvent || paidGuestRowsForPdf.length === 0) return;
    const eventTitle =
      events.find((e) => e.event_id === selectedEvent)?.event_title ?? "Event";
    downloadPaidGuestsPdfFile({
      purchases,
      selectedEvent,
      eventTitle,
      bodyRows: paidGuestRowsForPdf,
    });
  }, [selectedEvent, paidGuestRowsForPdf, purchases, events]);

  const loadScanLogs = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc(
        "get_admin_verification_logs",
        {
          p_event_id: selectedEvent,
          p_limit: 50,
        },
      );
      if (error) {
        console.error("Error loading scan logs:", error);
      } else {
        setScanLogs(data || []);
      }
    } catch (error) {
      console.error("Error loading scan logs:", error);
    }
  }, [selectedEvent]);

  const loadPurchases = useCallback(async () => {
    const gen = ++loadPurchasesGeneration.current;
    const eventAtRequestStart = selectedEvent;
    const rpcName = eventAtRequestStart
      ? "get_admin_purchases_by_event"
      : "get_admin_purchases";
    console.info("[admin-purchases] load start", {
      gen,
      eventAtRequestStart,
      rpcName,
    });
    setLoading(true);
    try {
      // Abandoned checkouts stay pending_payment until this runs. The Failed
      // filter only lists payment_failed, so expire stale rows before reading.
      const { error: expireError } = await supabase.rpc(
        "update_expired_pending_payments",
      );
      if (expireError) {
        console.error("Error expiring pending payments:", expireError);
      }

      if (eventAtRequestStart) {
        const { data, error } = await supabase.rpc(
          "get_admin_purchases_by_event",
          {
            p_event_id: eventAtRequestStart,
          },
        );
        const rowCount = data?.length ?? 0;
        const stale = gen !== loadPurchasesGeneration.current;
        if (error) {
          console.error("Error loading purchases:", error);
        } else if (stale) {
          console.info("[admin-purchases] load end (stale, ignored)", {
            gen,
            rpcName,
            rowCount,
            latestGen: loadPurchasesGeneration.current,
          });
        } else {
          console.info("[admin-purchases] load end", {
            gen,
            rpcName,
            eventAtRequestStart,
            rowCount,
          });
          setPurchases(data || []);
        }
      } else {
        const { data, error } = await supabase.rpc("get_admin_purchases");
        const rowCount = data?.length ?? 0;
        const stale = gen !== loadPurchasesGeneration.current;
        if (error) {
          console.error("Error loading purchases:", error);
        } else if (stale) {
          console.info("[admin-purchases] load end (stale, ignored)", {
            gen,
            rpcName,
            rowCount,
            latestGen: loadPurchasesGeneration.current,
          });
        } else {
          console.info("[admin-purchases] load end", {
            gen,
            rpcName,
            rowCount,
          });
          setPurchases(data || []);
        }
      }
    } catch (error) {
      console.info("[admin-purchases] load threw", {
        gen,
        error: String(error),
        latestGen: loadPurchasesGeneration.current,
      });
      console.error("Error loading purchases:", error);
    } finally {
      if (gen === loadPurchasesGeneration.current) {
        setLoading(false);
      }
    }
  }, [selectedEvent]);

  const loadEvents = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("get_admin_events_list", {
        p_status_filter: "all",
      });
      if (error) {
        console.error("Error loading events:", error);
      } else {
        const validEvents = (data || []).filter(
          (e: EventInfo) => e.event_id && String(e.event_id).trim() !== "",
        );
        setEvents(validEvents);
      }
    } catch (error) {
      console.error("Error loading events:", error);
    }
  }, []);

  // Check authentication on mount
  useEffect(() => {
    const authStatus = localStorage.getItem("admin_authenticated");
    if (authStatus === "true") {
      setIsAuthenticated(true);
      loadEvents();
      // loadPurchases: deferred to the [selectedEvent, isAuthenticated] effect so we
      // do not race get_admin_purchases (100 cap) against get_admin_purchases_by_event.
    }
  }, [loadEvents]);

  // Auto-select the most recent event when events are loaded
  useEffect(() => {
    if (events.length > 0 && !selectedEvent) {
      logAdminPurchasesVerbose("auto-select event", {
        event_id: events[0].event_id,
        event_title: events[0].event_title,
      });
      setSelectedEvent(events[0].event_id);
    }
  }, [events, selectedEvent]);

  // Reload when event scope or auth changes — not statusFilter (that is client-only).
  useEffect(() => {
    if (isAuthenticated) {
      console.info("[admin-purchases] effect reload", {
        selectedEvent,
      });
      loadEvents();
      loadPurchases();
      loadScanLogs();
    }
  }, [selectedEvent, isAuthenticated, loadEvents, loadPurchases, loadScanLogs]);

  // Load logs when tab changes to scans
  useEffect(() => {
    if (isAuthenticated && activeTab === "scans") {
      loadScanLogs();
    }
  }, [activeTab, selectedEvent, isAuthenticated, loadScanLogs]);

  const handleAuth = async () => {
    setAuthError("");
    try {
      const { data, error } = await supabase.rpc("verify_staff_pin", {
        p_pin: pin,
      });

      if (error) {
        setAuthError("Authentication failed. Please try again.");
        return;
      }

      if (data === true) {
        setIsAuthenticated(true);
        localStorage.setItem("admin_authenticated", "true");
        loadEvents();
        loadScanLogs();
        // loadPurchases runs from [selectedEvent, isAuthenticated] effect
      } else {
        setAuthError("Invalid PIN. Please try again.");
      }
    } catch {
      setAuthError("Authentication failed. Please try again.");
    }
  };

  const handleLogout = () => {
    setIsAuthenticated(false);
    localStorage.removeItem("admin_authenticated");
    setPin("");
    setPurchases([]);
  };

  const resetInviteForm = () => {
    setInviteGuestName("");
    setInviteGuestEmail("");
    setInviteGuestPhone("");
    setInviteTicketCount(1);
    setInviteError("");
  };

  const handleInviteGuest = async () => {
    if (!selectedEvent || !inviteGuestEmail.trim() || !inviteGuestName.trim()) {
      setInviteError("Guest name and email are required.");
      return;
    }

    const selectedEventData = events.find((e) => e.event_id === selectedEvent);
    if (!selectedEventData) {
      setInviteError("Select an event first.");
      return;
    }

    const guestName = inviteGuestName.trim();
    setInviteError("");
    setInviteLoading(true);
    try {
      // The name and phone are saved on this invitation only. An existing customer with the
      // same email keeps their name, so earlier guests on that email are not renamed.
      const { data, error } = await supabase.rpc("issue_guest_ticket", {
        p_event_id: selectedEvent,
        p_event_title: selectedEventData.event_title,
        p_event_date_text: selectedEventData.event_date_text || "TBA",
        p_event_time_text: "TBA",
        p_event_venue_name: "TBA",
        p_guest_name: guestName,
        p_guest_email: inviteGuestEmail.trim(),
        p_guest_phone: inviteGuestPhone.trim() || null,
        p_ticket_type_name: "Guest List",
        p_quantity: inviteTicketCount,
        p_notes: "Invited via admin panel",
      });

      if (error) {
        console.error("Error creating guest ticket:", error);
        const msg = error.message || "";
        setInviteError(
          msg.includes("customer_email_valid")
            ? "That email address is not valid."
            : msg.includes("INVALID_QUANTITY")
              ? "Number of tickets must be between 1 and 10."
              : msg.includes("GUEST_NAME_REQUIRED") ||
                  msg.includes("GUEST_EMAIL_REQUIRED")
                ? "Guest name and email are required."
                : "The guest ticket was not created. Try again.",
        );
        return;
      }

      if (!data || data.length === 0) {
        setInviteError("The guest ticket was not created. Try again.");
        return;
      }

      const result = data[0];

      const { error: emailError } = await supabase.functions.invoke(
        "send-ticket-email",
        {
          body: { purchase_id: result.purchase_id },
        },
      );

      setIsInviteDialogOpen(false);
      resetInviteForm();
      loadPurchases();

      if (emailError) {
        console.error("Ticket created but email failed to send:", emailError);
        setNotice({
          kind: "error",
          text: `Ticket created for ${guestName}, but the email did not send. Use Resend on their row.`,
        });
      } else {
        setNotice({ kind: "success", text: `Ticket sent to ${guestName}.` });
      }
    } catch (error) {
      console.error("Error inviting guest:", error);
      setInviteError("The guest ticket was not created. Try again.");
    } finally {
      setInviteLoading(false);
    }
  };

  const searchPurchases = async () => {
    if (!searchQuery.trim()) {
      loadPurchases();
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("search_admin_purchases", {
        p_search_query: searchQuery.trim(),
      });
      if (error) {
        console.error("Error searching purchases:", error);
      } else {
        setPurchases(data || []);
      }
    } catch (error) {
      console.error("Error searching purchases:", error);
    } finally {
      setLoading(false);
    }
  };

  const contactChanged = (purchase: Purchase) =>
    newName.trim() !== (purchase.customer_name || "").trim() ||
    newEmail.trim() !== (purchase.customer_email || "").trim() ||
    newPhone.trim() !== (purchase.customer_phone || "").trim();

  /** Returns false (and shows the reason) when the update failed. */
  const saveSelectedPurchaseContact = async (): Promise<boolean> => {
    if (!selectedPurchase || !contactChanged(selectedPurchase)) return true;
    const { error: updateError } = await supabase.rpc(
      "admin_update_purchase_contact",
      {
        p_purchase_id: selectedPurchase.purchase_id,
        p_name: newName.trim() || selectedPurchase.customer_name,
        p_email: newEmail.trim() || selectedPurchase.customer_email,
        p_phone: newPhone.trim(),
      },
    );
    if (updateError) {
      console.error("Error updating contact details:", updateError);
      setEmailActionError(
        updateError.message?.includes("customer_email_valid")
          ? "Invalid email format."
          : "Contact details were not saved. Try again.",
      );
      return false;
    }
    return true;
  };

  const handleSaveContactOnly = async () => {
    if (!selectedPurchase) return;
    setEmailActionError("");
    setEmailActionLoading(true);
    try {
      if (await saveSelectedPurchaseContact()) {
        setIsEmailDialogOpen(false);
        setSelectedPurchase(null);
        setNotice({ kind: "success", text: "Contact details saved." });
        loadPurchases();
      }
    } finally {
      setEmailActionLoading(false);
    }
  };

  const handleEmailAction = async () => {
    if (!selectedPurchase) return;
    setEmailActionError("");
    if (
      selectedPurchase.status !== "paid" &&
      !isRecoveryEmailActionable(selectedPurchase)
    ) {
      return;
    }

    setEmailActionLoading(true);
    try {
      // Save the name/phone/email on this order only (other orders on the same email keep theirs).
      if (!(await saveSelectedPurchaseContact())) {
        return;
      }

      // Reset email dispatch status to allow sending/resending
      const { error: resetError } = await supabase.rpc(
        "reset_email_dispatch_status",
        {
          p_purchase_id: selectedPurchase.purchase_id,
        },
      );

      if (resetError) {
        console.error("Error resetting email status:", resetError);
        setEmailActionError("Email was not sent. Try again.");
        return;
      }

      const isRecoverySend = isRecoveryEmailActionable(selectedPurchase);

      const { error: emailError } = await supabase.functions.invoke(
        isRecoverySend ? "send-recovery-email" : "send-ticket-email",
        {
          body: { purchase_id: selectedPurchase.purchase_id },
        },
      );

      if (emailError) {
        console.error(
          isRecoverySend
            ? "Failed to send recovery email"
            : "Failed to send email",
          emailError,
        );
        setEmailActionError(
          isRecoverySend
            ? "Recovery email was not sent. Try again."
            : "Ticket email was not sent. Try again.",
        );
        return;
      }

      const isFirstTime =
        selectedPurchase.email_dispatch_status === "NOT_INITIATED" ||
        selectedPurchase.email_dispatch_attempts === 0;
      setNotice({
        kind: "success",
        text: isRecoverySend
          ? "Recovery email sent."
          : isFirstTime
            ? "Ticket email sent."
            : "Ticket email resent.",
      });
      setIsEmailDialogOpen(false);
      setSelectedPurchase(null);
      setNewEmail("");
      setNewName("");
      setNewPhone("");
      loadPurchases(); // Refresh the list
    } catch (error) {
      console.error("Error sending email:", error);
      setEmailActionError("Email was not sent. Try again.");
    } finally {
      setEmailActionLoading(false);
    }
  };

  const openEmailDialog = (purchase: Purchase) => {
    setEmailActionError("");
    setSelectedPurchase(purchase);
    setNewEmail(purchase.customer_email);
    setNewName(purchase.customer_name);
    setNewPhone(purchase.customer_phone || "");
    setIsEmailDialogOpen(true);
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "SENT_SUCCESSFULLY":
        return (
          <Badge className="bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-300 dark:border-green-700 rounded-sm min-w-[80px] justify-center text-xs">
            <CheckCircle className="h-3 w-3 mr-1" />
            Sent
          </Badge>
        );
      case "DISPATCH_FAILED":
        return (
          <Badge className="bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-300 dark:border-red-700 rounded-sm min-w-[80px] justify-center text-xs">
            <AlertCircle className="h-3 w-3 mr-1" />
            Failed
          </Badge>
        );
      case "DISPATCH_IN_PROGRESS":
        return (
          <Badge className="bg-orange-50 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-700 rounded-sm min-w-[80px] justify-center text-xs">
            <Clock className="h-3 w-3 mr-1" />
            In Progress
          </Badge>
        );
      case "PENDING_DISPATCH":
        return (
          <Badge className="bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-700 rounded-sm min-w-[80px] justify-center text-xs">
            <Clock className="h-3 w-3 mr-1" />
            Pending
          </Badge>
        );
      case "NOT_INITIATED":
        return (
          <Badge className="bg-muted text-muted-foreground border-border rounded-sm min-w-[80px] justify-center text-xs">
            Not Initiated
          </Badge>
        );
      default:
        return (
          <Badge className="bg-muted text-muted-foreground border-border rounded-sm min-w-[80px] justify-center text-xs">
            Unknown
          </Badge>
        );
    }
  };

  const getPaymentStatusBadge = (status: string) => {
    switch (status) {
      case "paid":
        return (
          <Badge className="bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-300 dark:border-green-700 rounded-sm text-xs">
            Paid
          </Badge>
        );
      case "pending_payment":
        return (
          <Badge className="bg-orange-50 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-700 rounded-sm text-xs">
            Pending
          </Badge>
        );
      case "payment_failed":
        return (
          <Badge className="bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-300 dark:border-red-700 rounded-sm text-xs">
            Failed
          </Badge>
        );
      default:
        return (
          <Badge className="bg-muted text-foreground border-border rounded-sm text-xs">
            {status}
          </Badge>
        );
    }
  };

  const canSendEmail = (purchase: Purchase) => {
    return purchase.status === "paid" || isRecoveryEmailActionable(purchase);
  };

  /** Recovery emails are one-shot from admin: show Sent badge but no action after success. */
  const canShowEmailActionButton = (purchase: Purchase) => {
    if (!canSendEmail(purchase)) return false;
    if (
      isRecoveryEmailActionable(purchase) &&
      purchase.email_dispatch_status === "SENT_SUCCESSFULLY"
    )
      return false;
    return true;
  };

  const getEmailButtonText = (purchase: Purchase) => {
    const isFirstTime =
      purchase.email_dispatch_status === "NOT_INITIATED" ||
      purchase.email_dispatch_attempts === 0;
    if (isRecoveryEmailActionable(purchase)) {
      return isFirstTime ? "Recovery Email" : "Retry Recovery";
    }
    return isFirstTime ? "Send Email" : "Resend Email";
  };

  const getEmailButtonIcon = (purchase: Purchase) => {
    if (isRecoveryEmailActionable(purchase)) return MailWarning;
    const isFirstTime =
      purchase.email_dispatch_status === "NOT_INITIATED" ||
      purchase.email_dispatch_attempts === 0;
    return isFirstTime ? Send : Mail;
  };

  // Filter purchases by status only (for table display)
  const statusFilteredPurchases = purchases.filter((purchase) => {
    if (statusFilter === "paid" && purchase.status !== "paid") return false;
    if (statusFilter === "all") return true;
    if (
      statusFilter === "pending" &&
      (purchase.status !== "pending_payment" ||
        isStalePendingCheckout(purchase))
    )
      return false;
    if (statusFilter === "failed" && !isRecoverableCheckout(purchase))
      return false;
    return true;
  });

  // Item names from data (ticket_name from Sanity / checkout) — scoped by status + event
  const offeringOptions = useMemo(() => {
    const statusFiltered = purchases.filter((purchase) => {
      if (statusFilter === "paid" && purchase.status !== "paid") return false;
      if (statusFilter === "all") return true;
      if (
        statusFilter === "pending" &&
        (purchase.status !== "pending_payment" ||
          isStalePendingCheckout(purchase))
      )
        return false;
      if (statusFilter === "failed" && !isRecoverableCheckout(purchase))
        return false;
      return true;
    });
    const scoped = statusFiltered
      .filter(isEventTicketPurchase)
      .filter(
        (p) =>
          !selectedEvent ||
          (p.event_id != null && String(p.event_id) === selectedEvent),
      );
    const map = new Map<string, string>();
    for (const p of scoped) {
      const key = offeringLineKey(p);
      if (!map.has(key)) map.set(key, offeringLineLabel(p));
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) =>
        a.label.localeCompare(b.label, undefined, { sensitivity: "base" }),
      );
  }, [
    purchases,
    statusFilter,
    selectedEvent,
    isStalePendingCheckout,
    isRecoverableCheckout,
  ]);

  useEffect(() => {
    if (offeringFilter === "all") return;
    if (!offeringOptions.some((o) => o.value === offeringFilter)) {
      setOfferingFilter("all");
    }
  }, [offeringFilter, offeringOptions]);

  // Filter purchases by status AND search (for table display)
  const filteredPurchases = statusFilteredPurchases.filter((purchase) => {
    if (!isEventTicketPurchase(purchase)) return false;

    // Event filter: when an event is selected, only show its purchases
    // (defense-in-depth: backend should filter, but search/race conditions can mix data)
    if (selectedEvent && purchase.event_id !== selectedEvent) return false;

    // Admission filter (aligned with scanned_count / multi-ticket rows)
    const admissionScan = getAdmissionScanState(purchase);
    if (admissionFilter === "scanned" && admissionScan === "none") return false;
    if (admissionFilter === "unscanned" && admissionScan !== "none")
      return false;

    if (
      offeringFilter !== "all" &&
      offeringLineKey(purchase) !== offeringFilter
    ) {
      return false;
    }

    if (!searchQuery.trim()) return true;

    const query = searchQuery.toLowerCase();
    return (
      purchase.customer_name?.toLowerCase().includes(query) ||
      purchase.customer_email?.toLowerCase().includes(query) ||
      purchase.event_title?.toLowerCase().includes(query) ||
      purchase.ticket_name?.toLowerCase().includes(query) ||
      purchase.purchase_id.toLowerCase().includes(query)
    );
  });

  // Calculate current event stats from PAID purchases only (always show real business metrics)
  const currentEventStats = selectedEvent
    ? (() => {
        const paidPurchases = purchases.filter(
          (p) => p.event_id === selectedEvent && p.status === "paid",
        );
        const totalPurchases = paidPurchases.length;
        const totalTickets = paidPurchases.reduce(
          (sum, p) => sum + getAdmissionTotal(p),
          0,
        );
        const scannedTickets = paidPurchases.reduce(
          (sum, p) => sum + getScannedCount(p),
          0,
        );
        // Guest list = complimentary invites; everything else paid is an online sale.
        const guestPurchases = paidPurchases.filter(isGuestListPurchase);
        const guestTickets = guestPurchases.reduce(
          (sum, p) => sum + getAdmissionTotal(p),
          0,
        );

        return {
          total_purchases: totalPurchases,
          total_tickets: totalTickets,
          scanned_tickets: scannedTickets,
          guest_purchases: guestPurchases.length,
          guest_tickets: guestTickets,
          paid_online_purchases: totalPurchases - guestPurchases.length,
          paid_online_tickets: totalTickets - guestTickets,
          event_id: selectedEvent,
        };
      })()
    : null;

  const purchaseStatusCounts = useMemo(() => {
    const scoped = purchases.filter((purchase) => {
      if (!isEventTicketPurchase(purchase)) return false;
      if (selectedEvent && purchase.event_id !== selectedEvent) return false;
      return true;
    });
    return {
      all: scoped.length,
      paid: scoped.filter((purchase) => purchase.status === "paid").length,
      pending: scoped.filter(
        (purchase) =>
          purchase.status === "pending_payment" &&
          !isStalePendingCheckout(purchase),
      ).length,
      failed: scoped.filter((purchase) => isRecoverableCheckout(purchase))
        .length,
    };
  }, [purchases, selectedEvent, isStalePendingCheckout, isRecoverableCheckout]);

  useEffect(() => {
    const byStatus = (s: string) =>
      purchases.filter((p) => {
        if (s === "paid") return p.status === "paid";
        if (s === "all") return true;
        if (s === "pending")
          return p.status === "pending_payment" && !isStalePendingCheckout(p);
        if (s === "failed") return isRecoverableCheckout(p);
        return true;
      }).length;
    logAdminPurchasesVerbose("ui row counts", {
      raw_purchases: purchases.length,
      after_status_filter: statusFilteredPurchases.length,
      table_rows_filteredPurchases: filteredPurchases.length,
      statusFilter,
      paid_rows_in_buffer: byStatus("paid"),
      card_total_purchases_paid_only:
        currentEventStats?.total_purchases ?? null,
      selectedEvent,
      admissionFilter,
      offeringFilter,
      search_nonempty: Boolean(searchQuery.trim()),
    });
  }, [
    purchases,
    statusFilteredPurchases.length,
    filteredPurchases.length,
    statusFilter,
    selectedEvent,
    admissionFilter,
    offeringFilter,
    searchQuery,
    currentEventStats?.total_purchases,
  ]);

  if (!isAuthenticated) {
    return (
      <div className={cn(appPageShellClass, "items-center justify-center p-4")}>
        <Card className="w-full max-w-md rounded-sm border-border bg-card">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl font-display text-foreground">
              Admin Access
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Enter your PIN to access the admin panel
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="pin" className="text-foreground">
                PIN
              </Label>
              <Input
                id="pin"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                onKeyPress={(e) => e.key === "Enter" && handleAuth()}
                placeholder="Enter PIN"
                className="rounded-sm"
              />
            </div>
            {authError && (
              <div className="rounded-sm border border-destructive/40 bg-destructive/10 p-3 text-destructive text-sm">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4" />
                  <span>{authError}</span>
                </div>
              </div>
            )}
            <Button
              onClick={handleAuth}
              className="w-full rounded-sm"
              disabled={!pin.trim()}
            >
              Login
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className={cn(appPageShellClass)}>
      <div className={cn(appPageContainerClass, "py-6 md:py-12 pb-16")}>
        {/* Header - Mobile Optimized */}
        <div className="pt-4 sm:pt-12 mb-6 sm:mb-12">
          <div className="flex flex-col sm:flex-row justify-between items-start gap-4 mb-4 sm:mb-6">
            <div className="flex-1 max-w-4xl">
              <h1 className="text-3xl sm:text-5xl md:text-7xl tracking-tight font-display text-foreground mb-3 sm:mb-6">
                Admin panel
              </h1>
              <p className="text-muted-foreground text-sm sm:text-base md:text-xl leading-relaxed tracking-tight max-w-3xl">
                Manage purchases, track email dispatch status, and oversee
                ticket sales for Wêrê Klub events.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-3 shrink-0 w-full sm:w-auto">
              <ThemeModeSwitch className="justify-center sm:justify-end" />
              <Button
                onClick={handleLogout}
                variant="outline"
                size="sm"
                className="rounded-sm border-border shrink-0 w-full sm:w-auto"
              >
                <X className="h-4 w-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </div>

        {/* Event Filter */}
        <div className="mb-4 sm:mb-6">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div className="flex-1 max-w-md">
              <Label className="text-foreground font-medium text-xs sm:text-sm uppercase tracking-wider mb-3 sm:mb-4 block">
                Event Filter
              </Label>
              <select
                value={selectedEvent || ""}
                onChange={(e) => setSelectedEvent(e.target.value || null)}
                className="rounded-sm bg-card border border-border text-foreground h-10 sm:h-12 px-3 pr-8 text-sm sm:text-base w-full appearance-none"
                style={{
                  backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%236b7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='m6 8 4 4 4-4'/%3e%3c/svg%3e")`,
                  backgroundPosition: "right 0.5rem center",
                  backgroundRepeat: "no-repeat",
                  backgroundSize: "1.5em 1.5em",
                  paddingRight: "2.5rem",
                }}
              >
                <option value="">All Events</option>
                {events.map((event) => (
                  <option key={event.event_id} value={event.event_id}>
                    {event.event_title}
                  </option>
                ))}
              </select>
            </div>

            {/* Invite Guest Button */}
            {selectedEvent && (
              <div className="shrink-0">
                <Button
                  onClick={() => setIsInviteDialogOpen(true)}
                  className="rounded-sm bg-blue-600 hover:bg-blue-700 text-white w-full sm:w-auto"
                >
                  <UserPlus className="h-4 w-4 mr-2" />
                  Invite Guest
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Stats Cards - Below Event Filter */}
        {currentEventStats && (
          <div className="mb-6 sm:mb-8">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              <Card className="rounded-sm border-border bg-purple-100/90 dark:bg-purple-900/20">
                <CardContent className="p-2 sm:p-3">
                  <div className="text-xs text-purple-800 dark:text-purple-300">
                    Purchases
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-purple-950 dark:text-purple-100">
                    {currentEventStats.total_purchases}
                  </div>
                  <div className="text-[11px] leading-tight text-purple-800/80 dark:text-purple-300/80 tabular-nums">
                    {currentEventStats.paid_online_purchases} online ·{" "}
                    {currentEventStats.guest_purchases} guest
                  </div>
                </CardContent>
              </Card>
              <Card className="rounded-sm border-border bg-blue-100/90 dark:bg-blue-900/20">
                <CardContent className="p-2 sm:p-3">
                  <div className="text-xs text-blue-800 dark:text-blue-300">
                    Total Tickets
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-blue-950 dark:text-blue-100">
                    {currentEventStats.total_tickets}
                  </div>
                  <div className="text-[11px] leading-tight text-blue-800/80 dark:text-blue-300/80 tabular-nums">
                    {currentEventStats.paid_online_tickets} paid online ·{" "}
                    {currentEventStats.guest_tickets} guest list
                  </div>
                </CardContent>
              </Card>
              <Card className="rounded-sm border-border bg-green-100/90 dark:bg-green-900/20">
                <CardContent className="p-2 sm:p-3">
                  <div className="text-xs text-green-800 dark:text-green-300">
                    Scanned
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-green-950 dark:text-green-100">
                    {currentEventStats.scanned_tickets}
                  </div>
                </CardContent>
              </Card>
              <Card className="rounded-sm border-border bg-orange-100/90 dark:bg-orange-900/20">
                <CardContent className="p-2 sm:p-3">
                  <div className="text-xs text-orange-800 dark:text-orange-300">
                    Not scanned yet
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-orange-950 dark:text-orange-100">
                    {(currentEventStats.total_tickets || 0) -
                      (currentEventStats.scanned_tickets || 0)}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {selectedEvent && (
          <EventInsights
            eventId={selectedEvent}
            purchases={purchases}
            getAdmissionTotal={getAdmissionTotal}
            getScannedCount={getScannedCount}
            isRecoverableCheckout={isRecoverableCheckout}
            isAbandonedCartRow={isAbandonedCartRow}
            isRecoveryEmailActionable={isRecoveryEmailActionable}
            onShowUnfinished={() => {
              setActiveTab("purchases");
              setStatusFilter("failed");
            }}
          />
        )}

        <div className="w-full space-y-6">
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setActiveTab("purchases")}
              className={`rounded-sm text-xs sm:text-sm ${
                activeTab === "purchases"
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              Purchases
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setActiveTab("scans")}
              className={`rounded-sm text-xs sm:text-sm ${
                activeTab === "scans"
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              Logs
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setActiveTab("customers")}
              className={`rounded-sm text-xs sm:text-sm ${
                activeTab === "customers"
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              Customers
            </Button>
          </div>

          {notice && (
            <div
              className={cn(
                "flex items-start justify-between gap-3 rounded-sm border p-3 text-sm",
                notice.kind === "success"
                  ? "border-green-300 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-300"
                  : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300",
              )}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss"
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {activeTab === "customers" && (
            <CustomersPanel
              pin={pin}
              onPinChange={setPin}
              onNotice={setNotice}
            />
          )}

          {activeTab === "purchases" && (
            <div className="space-y-6">
              {/* Filters and Search - Mobile Optimized */}
              <div className="mb-6 sm:mb-12">
                <div className="flex flex-col gap-4">
                  {/* Mobile Filter Toggle */}
                  <div className="flex items-center justify-between">
                    <Label className="text-foreground font-medium text-xs sm:text-sm uppercase tracking-wider">
                      Purchases ({filteredPurchases.length})
                    </Label>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowFilters(!showFilters)}
                      className="rounded-sm border-border text-foreground hover:bg-card/70 sm:hidden"
                    >
                      <Filter className="h-4 w-4 mr-2" />
                      Filters
                    </Button>
                  </div>

                  {/* Filters - Collapsible on mobile */}
                  <div
                    className={`space-y-3 ${showFilters ? "block" : "hidden sm:block"}`}
                  >
                    {/* Status Filter */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setStatusFilter("paid")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          statusFilter === "paid"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <CheckCircle className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                        Paid ({purchaseStatusCounts.paid})
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setStatusFilter("all")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          statusFilter === "all"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        All ({purchaseStatusCounts.all})
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setStatusFilter("pending")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          statusFilter === "pending"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <Clock className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                        Pending ({purchaseStatusCounts.pending})
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setStatusFilter("failed")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          statusFilter === "failed"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <X className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                        Failed ({purchaseStatusCounts.failed})
                      </Button>
                    </div>

                    {/* Admission Filter */}
                    <div className="grid grid-cols-3 gap-2 mt-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setAdmissionFilter("all")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          admissionFilter === "all"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        All Admission
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setAdmissionFilter("scanned")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          admissionFilter === "scanned"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <QrCode className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                        Scanned
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setAdmissionFilter("unscanned")}
                        className={`rounded-sm text-xs sm:text-sm ${
                          admissionFilter === "unscanned"
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <AlertCircle className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                        Not Scanned
                      </Button>
                    </div>

                    {/* Search, product type, and actions */}
                    <div className="mt-2 flex flex-col gap-2 lg:flex-row lg:items-stretch lg:gap-3">
                      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-stretch">
                        <div className="flex min-w-0 flex-1 gap-2">
                          <Input
                            id="search"
                            placeholder="Search..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="h-8 flex-1 rounded-sm border-border bg-background text-sm text-foreground placeholder:text-muted-foreground backdrop-blur-sm sm:h-10 sm:text-base"
                          />
                          <Button
                            onClick={searchPurchases}
                            variant="outline"
                            size="sm"
                            className="h-8 w-8 shrink-0 touch-manipulation rounded-sm border-border p-0 text-foreground hover:bg-card/70 sm:h-10 sm:w-10"
                            disabled={loading}
                            aria-label="Search purchases"
                          >
                            <Search className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="w-full shrink-0 sm:w-[min(100%,20rem)]">
                          <Label htmlFor="offering-filter" className="sr-only">
                            Ticket or pack
                          </Label>
                          <Select
                            value={offeringFilter}
                            onValueChange={setOfferingFilter}
                          >
                            <SelectTrigger
                              id="offering-filter"
                              className="h-8 w-full max-w-full touch-manipulation rounded-sm border-border bg-background text-foreground backdrop-blur-sm focus-visible:ring-ring sm:h-10 [&>svg]:text-muted-foreground"
                              aria-label="Filter by item"
                            >
                              <SelectValue placeholder="Item" />
                            </SelectTrigger>
                            <SelectContent className="max-h-[min(24rem,70vh)] border-border bg-popover text-popover-foreground">
                              <SelectItem value="all">All items</SelectItem>
                              {offeringOptions.map(({ value, label }) => (
                                <SelectItem key={value} value={value}>
                                  <span className="line-clamp-2 text-left">
                                    {label}
                                  </span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="flex gap-2 lg:shrink-0">
                        <Button
                          onClick={loadPurchases}
                          variant="outline"
                          size="sm"
                          className="h-8 w-8 touch-manipulation rounded-sm border-border p-0 text-foreground hover:bg-card/70 sm:h-10 sm:w-10"
                          disabled={loading}
                          aria-label="Refresh purchases"
                        >
                          <RefreshCw
                            className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                          />
                          <span className="ml-2 sm:hidden">Refresh</span>
                        </Button>
                        <Button
                          onClick={downloadPaidGuestsPdf}
                          variant="outline"
                          size="sm"
                          className="h-8 w-8 touch-manipulation rounded-sm border-border p-0 text-foreground hover:bg-card/70 sm:h-10 sm:w-10"
                          disabled={
                            loading ||
                            !selectedEvent ||
                            paidGuestRowsForPdf.length === 0
                          }
                          title={
                            !selectedEvent
                              ? "Select an event to export a PDF guest list"
                              : "Download paid guest list as PDF (includes Purchases & Total tickets)"
                          }
                          aria-label="Export paid guests as PDF"
                        >
                          <Download className="h-4 w-4" />
                          <span className="ml-2 sm:hidden">PDF</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Purchases Table - Mobile-Friendly */}
              <Card className="rounded-sm border-border bg-card backdrop-blur-sm">
                <CardContent className="p-0">
                  {loading ? (
                    <CardioLoader variant="compact" />
                  ) : filteredPurchases.length === 0 ? (
                    <motion.div
                      className="text-center py-12 sm:py-20"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.5 }}
                    >
                      <h2 className="text-xl sm:text-2xl font-semibold mb-4 text-foreground">
                        No purchases found
                      </h2>
                      <p className="text-muted-foreground mb-6 text-sm sm:text-base">
                        Try adjusting your filters or search query
                      </p>
                    </motion.div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-left w-[18%]">
                            Customer
                          </TableHead>
                          {!selectedEvent && (
                            <TableHead className="text-left hidden sm:table-cell w-[11%]">
                              Event
                            </TableHead>
                          )}
                          <TableHead
                            className={`text-left hidden sm:table-cell ${
                              selectedEvent ? "w-[22%]" : "w-[11%]"
                            }`}
                          >
                            Item
                          </TableHead>
                          <TableHead className="text-center w-[10%]">
                            Tickets
                          </TableHead>
                          <TableHead className="text-center w-[12%]">
                            Admission
                          </TableHead>
                          <TableHead className="text-center w-[12%]">
                            Payment
                          </TableHead>
                          <TableHead className="text-center w-[14%]">
                            Email
                          </TableHead>
                          <TableHead className="text-center w-[14%]">
                            Actions
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredPurchases.map((purchase) => {
                          const EmailIcon = getEmailButtonIcon(purchase);
                          const recoveryRow =
                            isRecoveryEmailActionable(purchase);
                          const admissionScan = getAdmissionScanState(purchase);
                          return (
                            <TableRow key={purchase.purchase_id}>
                              {/* Customer Info */}
                              <TableCell className="w-[18%]">
                                <div className="min-w-0">
                                  <div className="font-medium text-foreground truncate max-w-[120px] sm:max-w-none">
                                    {purchase.customer_name}
                                  </div>
                                  <div className="text-xs text-muted-foreground truncate max-w-[120px] sm:max-w-none">
                                    {purchase.customer_email}
                                  </div>
                                  <div className="mt-1.5 space-y-0.5 sm:hidden text-xs text-muted-foreground">
                                    <div
                                      className="truncate"
                                      title={purchase.event_title ?? undefined}
                                    >
                                      {purchase.event_title || "—"}
                                    </div>
                                    <div className="truncate text-muted-foreground">
                                      {purchase.is_bundle ? (
                                        <>
                                          <span className="text-muted-foreground">
                                            {purchase.ticket_name || "—"}
                                          </span>
                                          <span>
                                            {" "}
                                            × {purchase.quantity} pack ·{" "}
                                            {getAdmissionTotal(purchase)}{" "}
                                            tickets
                                          </span>
                                        </>
                                      ) : (
                                        <>
                                          {purchase.ticket_name || "—"} ×{" "}
                                          {purchase.quantity}
                                        </>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </TableCell>

                              {!selectedEvent && (
                                <TableCell className="hidden sm:table-cell w-[11%]">
                                  <div
                                    className="text-sm text-foreground truncate max-w-[140px]"
                                    title={purchase.event_title ?? undefined}
                                  >
                                    {purchase.event_title || "—"}
                                  </div>
                                </TableCell>
                              )}

                              <TableCell
                                className={`hidden sm:table-cell ${
                                  selectedEvent ? "w-[22%]" : "w-[11%]"
                                }`}
                              >
                                <div
                                  className={`text-xs text-muted-foreground truncate ${
                                    selectedEvent
                                      ? "max-w-[240px]"
                                      : "max-w-[140px]"
                                  }`}
                                >
                                  {purchase.is_bundle ? (
                                    <>
                                      <div
                                        className="text-sm text-foreground truncate"
                                        title={purchase.ticket_name}
                                      >
                                        {purchase.ticket_name || "—"}
                                      </div>
                                      <span>
                                        × {purchase.quantity} pack ·{" "}
                                        {getAdmissionTotal(purchase)} tickets
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <span
                                        className="text-sm text-foreground"
                                        title={purchase.ticket_name}
                                      >
                                        {purchase.ticket_name || "—"}
                                      </span>{" "}
                                      × {purchase.quantity}
                                    </>
                                  )}
                                </div>
                              </TableCell>

                              {/* Tickets & Amount */}
                              <TableCell className="text-center w-[10%]">
                                <div className="text-sm font-medium text-foreground">
                                  <span className="text-green-600 dark:text-green-400">
                                    {getScannedCount(purchase)}
                                  </span>
                                  <span className="text-muted-foreground mx-1">
                                    /
                                  </span>
                                  {getAdmissionTotal(purchase)}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {purchase.total_amount}{" "}
                                  {purchase.currency_code}
                                </div>
                                {isAmountQuantityMismatch(purchase) && (
                                  <Badge className="mt-1 bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700 rounded-sm text-[10px]">
                                    <AlertCircle className="h-3 w-3 mr-1" />
                                    Qty vs paid
                                  </Badge>
                                )}
                              </TableCell>

                              {/* Admission Status */}
                              <TableCell className="text-center w-[12%]">
                                {admissionScan === "full" ? (
                                  <Badge className="bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-300 dark:border-green-700 rounded-sm text-xs">
                                    <QrCode className="h-3 w-3 mr-1" />
                                    Scanned
                                  </Badge>
                                ) : admissionScan === "partial" ? (
                                  <Badge className="bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700 rounded-sm text-xs">
                                    <ScanLine className="h-3 w-3 mr-1" />
                                    Partially scanned
                                  </Badge>
                                ) : (
                                  <Badge className="bg-muted text-muted-foreground border-border rounded-sm text-xs">
                                    Not Scanned
                                  </Badge>
                                )}
                              </TableCell>

                              {/* Payment Status */}
                              <TableCell className="text-center w-[12%]">
                                <div className="flex flex-col items-center gap-1">
                                  {isAbandonedCartRow(purchase) ? (
                                    <Badge className="bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700 rounded-sm text-xs max-w-[100px] sm:max-w-none whitespace-normal sm:whitespace-nowrap">
                                      Abandoned Cart
                                    </Badge>
                                  ) : (
                                    getPaymentStatusBadge(purchase.status)
                                  )}
                                </div>
                              </TableCell>

                              {/* Email Status */}
                              <TableCell className="text-center w-[14%]">
                                <div className="flex flex-col items-center gap-1">
                                  {canSendEmail(purchase) ? (
                                    getStatusBadge(
                                      purchase.email_dispatch_status,
                                    )
                                  ) : (
                                    <span className="text-xs text-muted-foreground">
                                      —
                                    </span>
                                  )}
                                  {purchase.pdf_ticket_sent_at && (
                                    <span className="text-xs text-muted-foreground">
                                      {formatRelativeTime(
                                        purchase.pdf_ticket_sent_at,
                                      )}
                                    </span>
                                  )}
                                </div>
                              </TableCell>

                              {/* Actions */}
                              <TableCell className="text-center w-[14%]">
                                {canShowEmailActionButton(purchase) ? (
                                  <Button
                                    size="sm"
                                    onClick={() => openEmailDialog(purchase)}
                                    className={`rounded-sm text-white text-xs ${
                                      recoveryRow
                                        ? "bg-amber-600 hover:bg-amber-700"
                                        : "bg-blue-600 hover:bg-blue-700"
                                    }`}
                                  >
                                    <EmailIcon className="h-3 w-3 mr-1" />
                                    <span className="hidden sm:inline ml-1">
                                      {getEmailButtonText(purchase)}
                                    </span>
                                    <span className="sm:hidden">
                                      {recoveryRow ? "Recovery" : "Email"}
                                    </span>
                                  </Button>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    —
                                  </span>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === "scans" && (
            <div className="space-y-6">
              {/* Scan Logs */}
              <Card className="rounded-sm border-border bg-card backdrop-blur-sm">
                <CardHeader>
                  <CardTitle className="text-xl text-foreground">
                    Scan history
                  </CardTitle>
                  <CardDescription className="text-muted-foreground">
                    Recent verification attempts help identify issues with
                    scanning.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border border-border overflow-hidden">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs text-muted-foreground uppercase bg-muted/70 dark:bg-muted/40">
                        <tr>
                          <th className="px-4 py-3">Time</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Customer</th>
                          <th className="px-4 py-3">Event</th>
                          <th className="px-4 py-3">Scanner</th>
                          <th className="px-4 py-3">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {scanLogs.length === 0 ? (
                          <tr>
                            <td
                              colSpan={6}
                              className="px-4 py-8 text-center text-muted-foreground"
                            >
                              No scan logs found
                            </td>
                          </tr>
                        ) : (
                          scanLogs.map((log) => (
                            <tr
                              key={log.id}
                              className="bg-muted/30 hover:bg-muted/50 dark:bg-muted/20 dark:hover:bg-muted/35"
                            >
                              <td className="px-4 py-3 text-foreground whitespace-nowrap">
                                {formatRelativeTime(log.attempt_timestamp)}
                                <div className="text-xs text-muted-foreground">
                                  {new Date(
                                    log.attempt_timestamp,
                                  ).toLocaleTimeString()}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                {log.success ? (
                                  <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
                                    SUCCESS
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">
                                    FAILED
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-foreground">
                                <div
                                  className="truncate max-w-[150px]"
                                  title={log.customer_name}
                                >
                                  {log.customer_name || "Unknown"}
                                </div>
                                <div className="text-xs text-muted-foreground truncate">
                                  {log.customer_email}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-foreground">
                                <div
                                  className="truncate max-w-[150px]"
                                  title={log.event_title}
                                >
                                  {log.event_title || "Unknown Event"}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-foreground">
                                <div className="text-xs text-muted-foreground truncate max-w-[120px]">
                                  {log.scanner_email || "System"}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-foreground">
                                {log.success ? (
                                  <div className="text-green-700 dark:text-green-400 text-xs">
                                    {log.error_message ||
                                      "Verified successfully"}
                                  </div>
                                ) : log.error_message ? (
                                  <div className="text-red-700 dark:text-red-400 text-xs">
                                    {log.error_message}
                                  </div>
                                ) : (
                                  <div className="text-muted-foreground text-xs">
                                    Verification failed
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        {/* Email Dialog */}
        <Dialog open={isEmailDialogOpen} onOpenChange={setIsEmailDialogOpen}>
          <DialogContent className="rounded-sm border-border bg-card/90 backdrop-blur-sm shadow-2xl max-w-[95vw] sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-foreground text-base sm:text-lg">
                {selectedPurchase &&
                  (() => {
                    const recovery =
                      isRecoveryEmailActionable(selectedPurchase);
                    const first =
                      selectedPurchase.email_dispatch_status ===
                        "NOT_INITIATED" ||
                      selectedPurchase.email_dispatch_attempts === 0;
                    if (recovery) {
                      return "Send Recovery Email";
                    }
                    return first ? "Send Ticket Email" : "Resend Ticket Email";
                  })()}
              </DialogTitle>
              <DialogDescription className="text-muted-foreground text-xs sm:text-sm">
                {selectedPurchase && isRecoveryEmailActionable(selectedPurchase)
                  ? "Update contact details if needed, then send the abandoned checkout recovery message."
                  : "Changes apply to this order only. Other orders on the same email keep their names."}
              </DialogDescription>
            </DialogHeader>
            {selectedPurchase && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div>
                    <Label
                      htmlFor="newName"
                      className="text-foreground text-xs sm:text-sm"
                    >
                      Name on this ticket
                    </Label>
                    <Input
                      id="newName"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Enter correct name"
                      className="rounded-sm bg-background border-border text-foreground placeholder:text-muted-foreground text-sm"
                    />
                  </div>
                  <div>
                    <Label
                      htmlFor="newPhone"
                      className="text-foreground text-xs sm:text-sm"
                    >
                      Phone Number
                    </Label>
                    <Input
                      id="newPhone"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="Enter correct phone"
                      className="rounded-sm bg-background border-border text-foreground placeholder:text-muted-foreground text-sm"
                    />
                  </div>
                </div>
                <div>
                  <Label
                    htmlFor="newEmail"
                    className="text-foreground text-xs sm:text-sm"
                  >
                    Email Address
                  </Label>
                  <Input
                    id="newEmail"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Enter correct email"
                    className="rounded-sm bg-background border-border text-foreground placeholder:text-muted-foreground text-sm"
                  />
                </div>
                <div className="bg-card/50 backdrop-blur-sm p-3 rounded-sm border border-border">
                  <h4 className="font-medium mb-2 text-foreground text-sm">
                    Purchase Details
                  </h4>
                  <div className="text-xs sm:text-sm space-y-1 text-muted-foreground">
                    <div className="truncate">
                      Event: {selectedPurchase.event_title}
                    </div>
                    <div>
                      Ticket: {selectedPurchase.ticket_name}
                      {selectedPurchase.is_bundle ? (
                        <span>
                          {" "}
                          — {selectedPurchase.quantity} pack (
                          {getAdmissionTotal(selectedPurchase)} tickets)
                        </span>
                      ) : (
                        <span> × {selectedPurchase.quantity}</span>
                      )}
                    </div>
                    <div>
                      Amount: {selectedPurchase.total_amount}{" "}
                      {selectedPurchase.currency_code}
                    </div>
                    {isAmountQuantityMismatch(selectedPurchase) && (
                      <div className="text-amber-400">
                        Paid amount does not match ticket quantity. Check Lomi
                        vs recorded qty before sending.
                      </div>
                    )}
                  </div>
                </div>
                {emailActionError ? (
                  <p className="text-sm text-red-600 dark:text-red-400">
                    {emailActionError}
                  </p>
                ) : null}
                <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setIsEmailDialogOpen(false)}
                    className="rounded-sm border-border text-foreground hover:bg-card/70 w-full sm:w-auto"
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="outline"
                    onClick={handleSaveContactOnly}
                    disabled={
                      emailActionLoading ||
                      !newEmail.trim() ||
                      !contactChanged(selectedPurchase)
                    }
                    className="rounded-sm border-border text-foreground hover:bg-card/70 w-full sm:w-auto"
                  >
                    Save without sending
                  </Button>
                  <Button
                    onClick={handleEmailAction}
                    disabled={emailActionLoading || !newEmail.trim()}
                    className="rounded-sm w-full sm:w-auto"
                  >
                    {emailActionLoading ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Sending...
                      </>
                    ) : isRecoveryEmailActionable(selectedPurchase) ? (
                      <>
                        <MailWarning className="h-4 w-4 mr-2" />
                        Send Recovery Email
                      </>
                    ) : (
                      <>
                        {selectedPurchase.email_dispatch_status ===
                          "NOT_INITIATED" ||
                        selectedPurchase.email_dispatch_attempts === 0 ? (
                          <>
                            <Send className="h-4 w-4 mr-2" />
                            Send Email
                          </>
                        ) : (
                          <>
                            <Mail className="h-4 w-4 mr-2" />
                            Resend Email
                          </>
                        )}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Invite Guest Dialog */}
        <Dialog open={isInviteDialogOpen} onOpenChange={setIsInviteDialogOpen}>
          <DialogContent className="rounded-sm border-border bg-card/90 backdrop-blur-sm shadow-2xl max-w-[95vw] sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-foreground text-base sm:text-lg">
                Invite Guest
              </DialogTitle>
              <DialogDescription className="text-muted-foreground text-xs sm:text-sm">
                Create a ticket for a guest and send them an email with their QR
                code.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <Label
                    htmlFor="inviteGuestName"
                    className="text-foreground text-xs sm:text-sm"
                  >
                    Guest Name *
                  </Label>
                  <Input
                    id="inviteGuestName"
                    value={inviteGuestName}
                    onChange={(e) => setInviteGuestName(e.target.value)}
                    placeholder="Enter guest name"
                    className="rounded-sm bg-background border-border text-foreground placeholder:text-muted-foreground text-sm"
                  />
                </div>
                <div>
                  <Label
                    htmlFor="inviteGuestPhone"
                    className="text-foreground text-xs sm:text-sm"
                  >
                    Phone Number
                  </Label>
                  <Input
                    id="inviteGuestPhone"
                    value={inviteGuestPhone}
                    onChange={(e) => setInviteGuestPhone(e.target.value)}
                    placeholder="Optional"
                    className="rounded-sm bg-background border-border text-foreground placeholder:text-muted-foreground text-sm"
                  />
                </div>
              </div>
              <div>
                <Label
                  htmlFor="inviteGuestEmail"
                  className="text-foreground text-xs sm:text-sm"
                >
                  Email Address *
                </Label>
                <Input
                  id="inviteGuestEmail"
                  type="email"
                  value={inviteGuestEmail}
                  onChange={(e) => setInviteGuestEmail(e.target.value)}
                  placeholder="guest@example.com"
                  className="rounded-sm bg-background border-border text-foreground placeholder:text-muted-foreground text-sm"
                />
              </div>
              <div>
                <Label
                  htmlFor="inviteTicketCount"
                  className="text-foreground text-xs sm:text-sm"
                >
                  Number of Tickets
                </Label>
                <Input
                  id="inviteTicketCount"
                  type="number"
                  min={1}
                  max={10}
                  value={inviteTicketCount}
                  onChange={(e) =>
                    setInviteTicketCount(
                      Math.max(1, Math.min(10, parseInt(e.target.value) || 1)),
                    )
                  }
                  className="rounded-sm bg-background border-border text-foreground text-sm w-24"
                />
                {inviteTicketCount > 1 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    All {inviteTicketCount} tickets are issued under this
                    guest&apos;s name.
                  </p>
                )}
              </div>
              {selectedEvent && (
                <div className="bg-purple-100/90 dark:bg-purple-900/30 p-3 rounded-sm border border-purple-200 dark:border-purple-700">
                  <h4 className="font-medium mb-2 text-purple-950 dark:text-purple-100 text-sm">
                    Event
                  </h4>
                  <div className="text-xs sm:text-sm text-purple-900 dark:text-purple-200">
                    {events.find((e) => e.event_id === selectedEvent)
                      ?.event_title || "Selected Event"}
                  </div>
                </div>
              )}
              {inviteError ? (
                <p className="text-sm text-red-600 dark:text-red-400">
                  {inviteError}
                </p>
              ) : null}
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsInviteDialogOpen(false);
                    resetInviteForm();
                  }}
                  className="rounded-sm border-border text-foreground hover:bg-card/70 w-full sm:w-auto"
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleInviteGuest}
                  disabled={
                    inviteLoading ||
                    !inviteGuestEmail.trim() ||
                    !inviteGuestName.trim()
                  }
                  className="rounded-sm bg-blue-600 hover:bg-blue-700 text-white w-full sm:w-auto"
                >
                  {inviteLoading ? (
                    <>
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                      Creating...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4 mr-2" />
                      Send ticket
                    </>
                  )}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
