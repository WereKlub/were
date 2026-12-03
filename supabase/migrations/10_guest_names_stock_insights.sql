-- 10: Guest names per invitation, live ticket sales counts, admin customer insights.
--
-- Why: issue_guest_ticket (04) and upsert_customer (02) look a customer up by email and
-- overwrite customers.name. Every reader joined customers for the name, so inviting a new
-- guest with an email already used (for example the club address) renamed every earlier
-- invite on that email. This migration stores the name and phone typed for each order on
-- the purchase row itself and makes every reader use that first.
--
-- Safe to run once on production. It does not restore names that were already overwritten
-- (those were never stored); see the backfill note below.

-- ---------------------------------------------------------------------------
-- 1. Per-order attendee name / phone
-- ---------------------------------------------------------------------------
ALTER TABLE public.purchases
    ADD COLUMN IF NOT EXISTS attendee_name TEXT,
    ADD COLUMN IF NOT EXISTS attendee_phone TEXT;

COMMENT ON COLUMN public.purchases.attendee_name IS
  'Name entered for this order or guest invitation. Shown on the ticket, guest list and scanner instead of customers.name, so reusing an email never renames earlier orders.';
COMMENT ON COLUMN public.purchases.attendee_phone IS
  'Phone entered for this order or guest invitation. Readers use it whenever attendee_name is set (no fallback to customers.phone).';

-- Snapshot the customer's current name/phone when a purchase row is created without an
-- explicit attendee. Checkout calls upsert_customer right before create_purchase, so the
-- snapshot is the name typed for that checkout, and later checkouts cannot change it.
CREATE OR REPLACE FUNCTION public.purchases_snapshot_attendee()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_explicit_attendee BOOLEAN := NEW.attendee_name IS NOT NULL AND BTRIM(NEW.attendee_name) <> '';
BEGIN
    IF NOT v_explicit_attendee THEN
        SELECT c.name INTO NEW.attendee_name FROM public.customers c WHERE c.id = NEW.customer_id;
    END IF;
    -- Only copy the customer phone when this row did not already carry its own attendee.
    -- A guest invite that left the phone blank must stay blank, not inherit another guest's phone.
    IF NOT v_explicit_attendee AND (NEW.attendee_phone IS NULL OR BTRIM(NEW.attendee_phone) = '') THEN
        SELECT c.phone INTO NEW.attendee_phone FROM public.customers c WHERE c.id = NEW.customer_id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS purchases_snapshot_attendee ON public.purchases;
CREATE TRIGGER purchases_snapshot_attendee
BEFORE INSERT ON public.purchases
FOR EACH ROW
EXECUTE FUNCTION public.purchases_snapshot_attendee();

-- Backfill: freeze the name/phone each existing order shows today so later orders on the
-- same email can no longer change it. Names that were already overwritten before this
-- migration (e.g. the guest invites sent to the club email) stay as they are today; they can
-- be corrected one by one from the admin "Edit / resend" dialog.
UPDATE public.purchases p
SET attendee_name = c.name
FROM public.customers c
WHERE p.customer_id = c.id
  AND p.attendee_name IS NULL;

UPDATE public.purchases p
SET attendee_phone = c.phone
FROM public.customers c
WHERE p.customer_id = c.id
  AND p.attendee_phone IS NULL
  AND c.phone IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Guest invites: keep the typed name on the invitation, never rename the customer
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_guest_ticket(
    p_event_id TEXT,
    p_event_title TEXT,
    p_event_date_text TEXT,
    p_event_time_text TEXT,
    p_event_venue_name TEXT,
    p_guest_name TEXT,
    p_guest_email TEXT,
    p_guest_phone TEXT,
    p_ticket_type_name TEXT DEFAULT 'Guest List',
    p_quantity INTEGER DEFAULT 1,
    p_notes TEXT DEFAULT NULL
)
RETURNS TABLE(
    purchase_id UUID,
    customer_id UUID,
    ticket_identifiers TEXT[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_customer_id UUID;
    v_purchase_id UUID;
    v_ticket_id TEXT;
    v_ticket_identifiers TEXT[] := ARRAY[]::TEXT[];
    v_name TEXT := NULLIF(BTRIM(p_guest_name), '');
    v_email TEXT := NULLIF(BTRIM(p_guest_email), '');
    v_phone TEXT := NULLIF(BTRIM(p_guest_phone), '');
    i INTEGER;
BEGIN
    IF v_name IS NULL THEN
        RAISE EXCEPTION 'GUEST_NAME_REQUIRED: Guest name is required';
    END IF;
    IF v_email IS NULL THEN
        RAISE EXCEPTION 'GUEST_EMAIL_REQUIRED: Guest email is required';
    END IF;
    IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 10 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: Number of tickets must be between 1 and 10';
    END IF;
    IF COALESCE(BTRIM(p_event_id), '') = '' THEN
        RAISE EXCEPTION 'EVENT_REQUIRED: Event is required';
    END IF;

    SELECT c.id INTO v_customer_id
    FROM public.customers c
    WHERE lower(c.email) = lower(v_email)
    ORDER BY (c.email = v_email) DESC, c.created_at
    LIMIT 1;

    IF v_customer_id IS NULL THEN
        INSERT INTO public.customers (name, email, phone)
        VALUES (v_name, v_email, v_phone)
        RETURNING id INTO v_customer_id;
    ELSE
        -- Do not rename an existing customer or change their phone: other invites/orders may
        -- share this email. Only give a nameless customer a name.
        UPDATE public.customers c
        SET name = v_name,
            updated_at = NOW()
        WHERE c.id = v_customer_id
          AND NULLIF(BTRIM(c.name), '') IS NULL;
    END IF;

    v_ticket_id := 'GUEST-' || substring(md5(random()::text || clock_timestamp()::text) FROM 1 FOR 16);

    INSERT INTO public.purchases (
        customer_id,
        attendee_name,
        attendee_phone,
        event_id,
        event_title,
        event_date_text,
        event_time_text,
        event_venue_name,
        ticket_type_id,
        ticket_name,
        quantity,
        price_per_ticket,
        total_amount,
        currency_code,
        status,
        unique_ticket_identifier,
        email_dispatch_status,
        payment_method,
        notes
    ) VALUES (
        v_customer_id,
        v_name,
        v_phone,
        p_event_id,
        p_event_title,
        p_event_date_text,
        p_event_time_text,
        p_event_venue_name,
        'guest-comp',
        p_ticket_type_name,
        p_quantity,
        0.00,
        0.00,
        'XOF',
        'paid',
        v_ticket_id,
        'NOT_INITIATED',
        'complimentary',
        p_notes
    ) RETURNING id INTO v_purchase_id;

    FOR i IN 1..p_quantity LOOP
        INSERT INTO public.individual_tickets (purchase_id, ticket_identifier, status)
        VALUES (v_purchase_id, v_ticket_id || '-' || i::TEXT, 'valid');
        v_ticket_identifiers := array_append(v_ticket_identifiers, v_ticket_id || '-' || i::TEXT);
    END LOOP;

    UPDATE public.purchases
    SET individual_tickets_generated = TRUE
    WHERE id = v_purchase_id;

    RETURN QUERY SELECT v_purchase_id, v_customer_id, v_ticket_identifiers;
END;
$$;

COMMENT ON FUNCTION public.issue_guest_ticket(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT)
IS 'Creates a complimentary ticket. The guest name/phone are stored on the invitation; an existing customer with the same email is never renamed.';

-- ---------------------------------------------------------------------------
-- 3. Admin: edit one order's contact details without touching other orders
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_purchase_contact(
    p_purchase_id UUID,
    p_name TEXT,
    p_email TEXT,
    p_phone TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_purchase RECORD;
    v_current_email TEXT;
    v_target_customer UUID;
    v_name TEXT := NULLIF(BTRIM(p_name), '');
    v_email TEXT := NULLIF(BTRIM(p_email), '');
    v_phone TEXT := NULLIF(BTRIM(p_phone), '');
BEGIN
    SELECT p.id, p.customer_id INTO v_purchase
    FROM public.purchases p
    WHERE p.id = p_purchase_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'PURCHASE_NOT_FOUND: Purchase % not found', p_purchase_id;
    END IF;

    SELECT c.email INTO v_current_email FROM public.customers c WHERE c.id = v_purchase.customer_id;
    v_target_customer := v_purchase.customer_id;

    IF v_email IS NOT NULL AND lower(v_email) <> lower(COALESCE(v_current_email, '')) THEN
        -- Move only this order to the new email (other orders keep theirs).
        SELECT c.id INTO v_target_customer
        FROM public.customers c
        WHERE lower(c.email) = lower(v_email)
        ORDER BY (c.email = v_email) DESC, c.created_at
        LIMIT 1;

        IF v_target_customer IS NULL THEN
            INSERT INTO public.customers (name, email, phone)
            VALUES (v_name, v_email, v_phone)
            RETURNING id INTO v_target_customer;
        END IF;
    END IF;

    UPDATE public.purchases p
    SET customer_id = v_target_customer,
        attendee_name = COALESCE(v_name, p.attendee_name),
        attendee_phone = CASE WHEN p_phone IS NULL THEN p.attendee_phone ELSE v_phone END,
        updated_at = NOW()
    WHERE p.id = p_purchase_id;

    RETURN v_target_customer;
END;
$$;

COMMENT ON FUNCTION public.admin_update_purchase_contact(UUID, TEXT, TEXT, TEXT)
IS 'Admin: set the name/phone/email for one order only. Changing the email moves just this order to that email''s customer.';

-- ---------------------------------------------------------------------------
-- 4. Readers: ticket email, scanner, admin lists, guest list, CSV, scan logs
--    (same signatures; only the name/phone source changes)
-- ---------------------------------------------------------------------------
-- prepare_purchase_for_email_dispatch: copied from 02_commerce.sql; name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.prepare_purchase_for_email_dispatch(
    p_purchase_id UUID
)
RETURNS TABLE(
    purchase_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_id TEXT,
    event_title TEXT,
    event_date_text TEXT,
    event_time_text TEXT,
    event_venue_name TEXT,
    ticket_type_id TEXT,
    ticket_name TEXT,
    quantity INTEGER,
    price_per_ticket NUMERIC,
    total_amount NUMERIC,
    currency_code TEXT,
    unique_ticket_identifier TEXT,
    qr_code_data TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_current_status TEXT;
    v_dispatch_status TEXT;
BEGIN
    SELECT status, email_dispatch_status
    INTO v_current_status, v_dispatch_status
    FROM public.purchases
    WHERE id = p_purchase_id;

    IF NOT FOUND THEN
        RAISE WARNING 'Purchase ID % not found during prepare_purchase_for_email_dispatch', p_purchase_id;
        RETURN;
    END IF;

    IF v_dispatch_status IN ('SENT_SUCCESSFULLY', 'DISPATCH_IN_PROGRESS') THEN
        RAISE NOTICE 'Purchase % email dispatch already % , skipping duplicate preparation', p_purchase_id, v_dispatch_status;
        RETURN;
    END IF;

    IF v_current_status != 'paid' THEN
        RAISE WARNING 'Purchase % is not paid (status: %), skipping email dispatch preparation', p_purchase_id, v_current_status;
        RETURN;
    END IF;

    UPDATE public.purchases
    SET
        email_dispatch_status = 'PENDING_DISPATCH',
        email_dispatch_attempts = COALESCE(email_dispatch_attempts, 0) + 1,
        updated_at = NOW()
    WHERE id = p_purchase_id;

    RETURN QUERY
    SELECT
        p.id AS purchase_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name,
        c.email AS customer_email,
        (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone,
        p.event_id,
        p.event_title,
        p.event_date_text,
        p.event_time_text,
        p.event_venue_name,
        p.ticket_type_id,
        p.ticket_name,
        p.quantity,
        p.price_per_ticket,
        p.total_amount,
        p.currency_code,
        p.unique_ticket_identifier,
        p.unique_ticket_identifier AS qr_code_data
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    WHERE p.id = p_purchase_id
    AND p.status = 'paid';
END;
$$;

-- get_purchase_for_email_dispatch: copied from 02_commerce.sql; name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.get_purchase_for_email_dispatch(
    p_purchase_id UUID
)
RETURNS TABLE(
    purchase_id UUID,
    customer_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_id TEXT,
    event_title TEXT,
    event_date_text TEXT,
    event_time_text TEXT,
    event_venue_name TEXT,
    ticket_type_id TEXT,
    ticket_name TEXT,
    quantity INTEGER,
    price_per_ticket NUMERIC,
    total_amount NUMERIC,
    currency_code TEXT,
    status TEXT,
    email_dispatch_status TEXT,
    email_dispatch_attempts INTEGER,
    unique_ticket_identifier TEXT,
    is_bundle BOOLEAN,
    tickets_per_bundle INTEGER,
    individual_tickets_generated BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id AS purchase_id,
        p.customer_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name,
        c.email AS customer_email,
        (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone,
        p.event_id,
        p.event_title,
        p.event_date_text,
        p.event_time_text,
        p.event_venue_name,
        p.ticket_type_id,
        p.ticket_name,
        p.quantity,
        p.price_per_ticket,
        p.total_amount,
        p.currency_code,
        p.status,
        p.email_dispatch_status,
        p.email_dispatch_attempts,
        p.unique_ticket_identifier,
        p.is_bundle,
        p.tickets_per_bundle,
        p.individual_tickets_generated
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    WHERE p.id = p_purchase_id;
END;
$$;

-- verify_ticket: copied from 03_verification.sql; name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.verify_ticket(
    p_ticket_identifier TEXT,
    p_scanner_email TEXT DEFAULT NULL
)
RETURNS TABLE(
    purchase_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_id TEXT,
    event_title TEXT,
    event_date_text TEXT,
    event_time_text TEXT,
    event_venue_name TEXT,
    ticket_type_id TEXT,
    ticket_name TEXT,
    quantity INTEGER,
    price_per_ticket NUMERIC,
    total_amount NUMERIC,
    currency_code TEXT,
    status TEXT,
    is_used BOOLEAN,
    used_at TIMESTAMPTZ,
    verified_by TEXT,
    use_count INTEGER,
    total_quantity INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    individual_ticket RECORD;
    purchase_record RECORD;
    v_used INTEGER;
    v_total INTEGER;
BEGIN
    IF p_ticket_identifier IS NULL OR TRIM(p_ticket_identifier) = '' THEN
        RAISE EXCEPTION 'INVALID_TICKET_ID: Ticket identifier cannot be empty';
    END IF;

    SELECT it.* INTO individual_ticket FROM public.individual_tickets it WHERE it.ticket_identifier = p_ticket_identifier;

    IF FOUND THEN
        SELECT p.*, COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name, c.email AS customer_email, (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone
        INTO purchase_record
        FROM public.purchases p
        INNER JOIN public.customers c ON p.customer_id = c.id
        WHERE p.id = individual_ticket.purchase_id;

        IF NOT FOUND THEN
            PERFORM public.log_verification_attempt(
                p_ticket_identifier, NULL, NULL, FALSE, 'ORPHANED_TICKET', 'Individual ticket found but associated purchase not found', p_scanner_email
            );
            RAISE EXCEPTION 'ORPHANED_TICKET: Ticket found but purchase record missing';
        END IF;

        IF purchase_record.status != 'paid' THEN
            PERFORM public.log_verification_attempt(
                p_ticket_identifier, purchase_record.event_id, purchase_record.event_title, FALSE, 'UNPAID_TICKET', 'Ticket belongs to unpaid purchase', p_scanner_email
            );
            RAISE EXCEPTION 'UNPAID_TICKET: This ticket has not been paid for';
        END IF;

        SELECT
            COUNT(*) FILTER (WHERE ita.is_used)::INTEGER,
            COUNT(*)::INTEGER
        INTO v_used, v_total
        FROM public.individual_tickets ita
        WHERE ita.purchase_id = purchase_record.id;

        v_used := GREATEST(v_used, LEAST(purchase_record.use_count, v_total));

        RETURN QUERY SELECT
            purchase_record.id, purchase_record.customer_name, purchase_record.customer_email, purchase_record.customer_phone,
            purchase_record.event_id, purchase_record.event_title, purchase_record.event_date_text, purchase_record.event_time_text,
            purchase_record.event_venue_name, purchase_record.ticket_type_id, purchase_record.ticket_name,
            1, purchase_record.price_per_ticket, purchase_record.total_amount, purchase_record.currency_code,
            individual_ticket.status, individual_ticket.is_used, individual_ticket.used_at, individual_ticket.verified_by,
            v_used,
            v_total;
        RETURN;
    END IF;

    SELECT p.*, COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name, c.email AS customer_email, (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone
    INTO purchase_record
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    WHERE p.unique_ticket_identifier = p_ticket_identifier;

    IF FOUND THEN
        IF purchase_record.status != 'paid' THEN
            PERFORM public.log_verification_attempt(
                p_ticket_identifier, purchase_record.event_id, purchase_record.event_title, FALSE, 'UNPAID_TICKET', 'Ticket belongs to unpaid purchase', p_scanner_email
            );
            RAISE EXCEPTION 'UNPAID_TICKET: This ticket has not been paid for';
        END IF;

        IF EXISTS (SELECT 1 FROM public.individual_tickets it0 WHERE it0.purchase_id = purchase_record.id) THEN
            SELECT
                COUNT(*) FILTER (WHERE ita.is_used)::INTEGER,
                COUNT(*)::INTEGER
            INTO v_used, v_total
            FROM public.individual_tickets ita
            WHERE ita.purchase_id = purchase_record.id;

            v_used := GREATEST(v_used, LEAST(purchase_record.use_count, v_total));

            RETURN QUERY SELECT
                purchase_record.id, purchase_record.customer_name, purchase_record.customer_email, purchase_record.customer_phone,
                purchase_record.event_id, purchase_record.event_title, purchase_record.event_date_text, purchase_record.event_time_text,
                purchase_record.event_venue_name, purchase_record.ticket_type_id, purchase_record.ticket_name,
                1, purchase_record.price_per_ticket, purchase_record.total_amount, purchase_record.currency_code,
                CASE WHEN v_used >= v_total THEN 'used' ELSE 'valid' END::TEXT,
                (v_used >= v_total),
                (SELECT MAX(itm.used_at) FROM public.individual_tickets itm WHERE itm.purchase_id = purchase_record.id),
                NULL::TEXT,
                v_used,
                v_total;
            RETURN;
        END IF;

        RETURN QUERY SELECT
            purchase_record.id, purchase_record.customer_name, purchase_record.customer_email, purchase_record.customer_phone,
            purchase_record.event_id, purchase_record.event_title, purchase_record.event_date_text, purchase_record.event_time_text,
            purchase_record.event_venue_name, purchase_record.ticket_type_id, purchase_record.ticket_name,
            purchase_record.quantity, purchase_record.price_per_ticket, purchase_record.total_amount, purchase_record.currency_code,
            purchase_record.status, (purchase_record.use_count >= purchase_record.quantity), purchase_record.used_at, purchase_record.verified_by,
            purchase_record.use_count, purchase_record.quantity;
        RETURN;
    END IF;

    PERFORM public.log_verification_attempt(
        p_ticket_identifier, NULL, NULL, FALSE, 'TICKET_NOT_FOUND', 'No ticket found with this identifier', p_scanner_email
    );
    RAISE EXCEPTION 'TICKET_NOT_FOUND: Ticket not found in system';
END;
$$;

-- get_admin_purchases: copied from production (07 plus the 09 pending-checkout recovery rule); name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.get_admin_purchases()
RETURNS TABLE(
    purchase_id UUID,
    customer_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_id TEXT,
    event_title TEXT,
    event_date_text TEXT,
    event_time_text TEXT,
    event_venue_name TEXT,
    ticket_type_id TEXT,
    ticket_name TEXT,
    quantity INTEGER,
    price_per_ticket NUMERIC,
    total_amount NUMERIC,
    currency_code TEXT,
    status TEXT,
    email_dispatch_status TEXT,
    email_dispatch_attempts INTEGER,
    email_dispatch_error TEXT,
    unique_ticket_identifier TEXT,
    created_at TIMESTAMPTZ,
    pdf_ticket_sent_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    is_used BOOLEAN,
    verified_by TEXT,
    scanned_count BIGINT,
    is_bundle BOOLEAN,
    tickets_per_bundle INTEGER,
    admission_total INTEGER,
    abandonment_resolved_by_paid_order BOOLEAN,
    recovery_email_eligible BOOLEAN,
    amount_quantity_mismatch BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id AS purchase_id,
        p.customer_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name,
        c.email AS customer_email,
        (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone,
        p.event_id,
        p.event_title,
        p.event_date_text,
        p.event_time_text,
        p.event_venue_name,
        p.ticket_type_id,
        p.ticket_name,
        p.quantity,
        p.price_per_ticket,
        p.total_amount,
        p.currency_code,
        p.status,
        p.email_dispatch_status,
        p.email_dispatch_attempts,
        p.email_dispatch_error,
        p.unique_ticket_identifier,
        p.created_at,
        p.pdf_ticket_sent_at,
        p.used_at,
        p.is_used,
        p.verified_by,
        (
            CASE
                WHEN EXISTS (
                    SELECT 1 FROM public.individual_tickets it0 WHERE it0.purchase_id = p.id
                ) THEN
                    (
                        SELECT COUNT(*)::BIGINT
                        FROM public.individual_tickets it
                        WHERE it.purchase_id = p.id AND it.is_used = TRUE
                    )
                ELSE
                    p.use_count::BIGINT
            END
        ) AS scanned_count,
        COALESCE(p.is_bundle, FALSE) AS is_bundle,
        COALESCE(NULLIF(p.tickets_per_bundle, 0), 1) AS tickets_per_bundle,
        (
            CASE
                WHEN COALESCE(p.is_bundle, FALSE) THEN
                    p.quantity * GREATEST(COALESCE(NULLIF(p.tickets_per_bundle, 0), 1), 1)
                ELSE
                    GREATEST(p.quantity, 1)
            END
        )::INTEGER AS admission_total,
        public.admin_purchase_has_paid_counterpart(p.id, p.event_id, p.customer_id, c.email)
          AS abandonment_resolved_by_paid_order,
        (
          (
            p.status = 'payment_failed'
            OR (
              p.status = 'pending_payment'
              AND p.lomi_session_id IS NOT NULL
              AND p.created_at < NOW() - INTERVAL '15 minutes'
            )
          )
          AND NOT public.admin_purchase_has_paid_counterpart(p.id, p.event_id, p.customer_id, c.email)
          AND public.admin_email_is_valid_for_recovery(c.email)
        ) AS recovery_email_eligible,
        public.admin_purchase_amount_quantity_mismatch(
            p.status, p.event_id, p.quantity, p.price_per_ticket, p.total_amount
        ) AS amount_quantity_mismatch
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    ORDER BY p.created_at DESC
    LIMIT 100;
END;
$$;

-- search_admin_purchases: copied from production (07 plus the 09 pending-checkout recovery rule); name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.search_admin_purchases(
    p_search_query TEXT
)
RETURNS TABLE(
    purchase_id UUID,
    customer_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_id TEXT,
    event_title TEXT,
    event_date_text TEXT,
    event_time_text TEXT,
    event_venue_name TEXT,
    ticket_type_id TEXT,
    ticket_name TEXT,
    quantity INTEGER,
    price_per_ticket NUMERIC,
    total_amount NUMERIC,
    currency_code TEXT,
    status TEXT,
    email_dispatch_status TEXT,
    email_dispatch_attempts INTEGER,
    email_dispatch_error TEXT,
    unique_ticket_identifier TEXT,
    created_at TIMESTAMPTZ,
    pdf_ticket_sent_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    is_used BOOLEAN,
    verified_by TEXT,
    scanned_count BIGINT,
    is_bundle BOOLEAN,
    tickets_per_bundle INTEGER,
    admission_total INTEGER,
    abandonment_resolved_by_paid_order BOOLEAN,
    recovery_email_eligible BOOLEAN,
    amount_quantity_mismatch BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id AS purchase_id,
        p.customer_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name,
        c.email AS customer_email,
        (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone,
        p.event_id,
        p.event_title,
        p.event_date_text,
        p.event_time_text,
        p.event_venue_name,
        p.ticket_type_id,
        p.ticket_name,
        p.quantity,
        p.price_per_ticket,
        p.total_amount,
        p.currency_code,
        p.status,
        p.email_dispatch_status,
        p.email_dispatch_attempts,
        p.email_dispatch_error,
        p.unique_ticket_identifier,
        p.created_at,
        p.pdf_ticket_sent_at,
        p.used_at,
        p.is_used,
        p.verified_by,
        (
            CASE
                WHEN EXISTS (
                    SELECT 1 FROM public.individual_tickets it0 WHERE it0.purchase_id = p.id
                ) THEN
                    (
                        SELECT COUNT(*)::BIGINT
                        FROM public.individual_tickets it
                        WHERE it.purchase_id = p.id AND it.is_used = TRUE
                    )
                ELSE
                    p.use_count::BIGINT
            END
        ) AS scanned_count,
        COALESCE(p.is_bundle, FALSE) AS is_bundle,
        COALESCE(NULLIF(p.tickets_per_bundle, 0), 1) AS tickets_per_bundle,
        (
            CASE
                WHEN COALESCE(p.is_bundle, FALSE) THEN
                    p.quantity * GREATEST(COALESCE(NULLIF(p.tickets_per_bundle, 0), 1), 1)
                ELSE
                    GREATEST(p.quantity, 1)
            END
        )::INTEGER AS admission_total,
        public.admin_purchase_has_paid_counterpart(p.id, p.event_id, p.customer_id, c.email)
          AS abandonment_resolved_by_paid_order,
        (
          (
            p.status = 'payment_failed'
            OR (
              p.status = 'pending_payment'
              AND p.lomi_session_id IS NOT NULL
              AND p.created_at < NOW() - INTERVAL '15 minutes'
            )
          )
          AND NOT public.admin_purchase_has_paid_counterpart(p.id, p.event_id, p.customer_id, c.email)
          AND public.admin_email_is_valid_for_recovery(c.email)
        ) AS recovery_email_eligible,
        public.admin_purchase_amount_quantity_mismatch(
            p.status, p.event_id, p.quantity, p.price_per_ticket, p.total_amount
        ) AS amount_quantity_mismatch
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    WHERE
        LOWER(c.name) LIKE LOWER('%' || p_search_query || '%') OR
        LOWER(COALESCE(p.attendee_name, '')) LIKE LOWER('%' || p_search_query || '%') OR
        LOWER(c.email) LIKE LOWER('%' || p_search_query || '%') OR
        LOWER(p.event_title) LIKE LOWER('%' || p_search_query || '%') OR
        LOWER(p.id::text) LIKE LOWER('%' || p_search_query || '%') OR
        LOWER(p.unique_ticket_identifier) LIKE LOWER('%' || p_search_query || '%')
    ORDER BY p.created_at DESC
    LIMIT 50;
END;
$$;

-- get_admin_purchases_by_event: copied from production (07 plus the 09 pending-checkout recovery rule); name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.get_admin_purchases_by_event(
    p_event_id TEXT
)
RETURNS TABLE(
    purchase_id UUID,
    customer_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_id TEXT,
    event_title TEXT,
    event_date_text TEXT,
    event_time_text TEXT,
    event_venue_name TEXT,
    ticket_type_id TEXT,
    ticket_name TEXT,
    quantity INTEGER,
    price_per_ticket NUMERIC,
    total_amount NUMERIC,
    currency_code TEXT,
    status TEXT,
    email_dispatch_status TEXT,
    email_dispatch_attempts INTEGER,
    email_dispatch_error TEXT,
    unique_ticket_identifier TEXT,
    created_at TIMESTAMPTZ,
    pdf_ticket_sent_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    is_used BOOLEAN,
    verified_by TEXT,
    scanned_count BIGINT,
    is_bundle BOOLEAN,
    tickets_per_bundle INTEGER,
    admission_total INTEGER,
    abandonment_resolved_by_paid_order BOOLEAN,
    recovery_email_eligible BOOLEAN,
    amount_quantity_mismatch BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id AS purchase_id,
        p.customer_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name,
        c.email AS customer_email,
        (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS customer_phone,
        p.event_id,
        p.event_title,
        p.event_date_text,
        p.event_time_text,
        p.event_venue_name,
        p.ticket_type_id,
        p.ticket_name,
        p.quantity,
        p.price_per_ticket,
        p.total_amount,
        p.currency_code,
        p.status,
        p.email_dispatch_status,
        p.email_dispatch_attempts,
        p.email_dispatch_error,
        p.unique_ticket_identifier,
        p.created_at,
        p.pdf_ticket_sent_at,
        p.used_at,
        p.is_used,
        p.verified_by,
        (
            CASE
                WHEN EXISTS (
                    SELECT 1 FROM public.individual_tickets it0 WHERE it0.purchase_id = p.id
                ) THEN
                    (
                        SELECT COUNT(*)::BIGINT
                        FROM public.individual_tickets it
                        WHERE it.purchase_id = p.id AND it.is_used = TRUE
                    )
                ELSE
                    p.use_count::BIGINT
            END
        ) AS scanned_count,
        COALESCE(p.is_bundle, FALSE) AS is_bundle,
        COALESCE(NULLIF(p.tickets_per_bundle, 0), 1) AS tickets_per_bundle,
        (
            CASE
                WHEN COALESCE(p.is_bundle, FALSE) THEN
                    p.quantity * GREATEST(COALESCE(NULLIF(p.tickets_per_bundle, 0), 1), 1)
                ELSE
                    GREATEST(p.quantity, 1)
            END
        )::INTEGER AS admission_total,
        public.admin_purchase_has_paid_counterpart(p.id, p.event_id, p.customer_id, c.email)
          AS abandonment_resolved_by_paid_order,
        (
          (
            p.status = 'payment_failed'
            OR (
              p.status = 'pending_payment'
              AND p.lomi_session_id IS NOT NULL
              AND p.created_at < NOW() - INTERVAL '15 minutes'
            )
          )
          AND NOT public.admin_purchase_has_paid_counterpart(p.id, p.event_id, p.customer_id, c.email)
          AND public.admin_email_is_valid_for_recovery(c.email)
        ) AS recovery_email_eligible,
        public.admin_purchase_amount_quantity_mismatch(
            p.status, p.event_id, p.quantity, p.price_per_ticket, p.total_amount
        ) AS amount_quantity_mismatch
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    WHERE p.event_id = p_event_id
    ORDER BY p.created_at DESC;
END;
$$;

-- export_admin_purchases_csv: copied from 04_admin.sql; name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.export_admin_purchases_csv()
RETURNS TABLE(
    purchase_id TEXT,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    event_title TEXT,
    ticket_name TEXT,
    quantity TEXT,
    total_amount TEXT,
    currency_code TEXT,
    status TEXT,
    email_dispatch_status TEXT,
    email_sent_at TEXT,
    ticket_scanned_at TEXT,
    purchase_date TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id::TEXT AS purchase_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS customer_name,
        c.email AS customer_email,
        COALESCE((CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END), '') AS customer_phone,
        p.event_title,
        p.ticket_name,
        p.quantity::TEXT,
        p.total_amount::TEXT,
        p.currency_code,
        p.status,
        p.email_dispatch_status,
        COALESCE(p.pdf_ticket_sent_at::TEXT, '') AS email_sent_at,
        COALESCE(p.used_at::TEXT, '') AS ticket_scanned_at,
        p.created_at::TEXT AS purchase_date
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    ORDER BY p.created_at DESC;
END;
$$;

-- get_admin_verification_logs: copied from 04_admin.sql; name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.get_admin_verification_logs(
    p_event_id TEXT DEFAULT NULL,
    p_limit INTEGER DEFAULT 50,
    p_offset INTEGER DEFAULT 0
)
RETURNS TABLE(
    id UUID,
    ticket_identifier TEXT,
    event_id TEXT,
    event_title TEXT,
    customer_name TEXT,
    customer_email TEXT,
    attempt_timestamp TIMESTAMPTZ,
    success BOOLEAN,
    error_code TEXT,
    error_message TEXT,
    scanner_email TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    RETURN QUERY
    SELECT
        va.id,
        va.ticket_identifier,
        va.event_id,
        va.event_title,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name, 'Unknown Customer') AS customer_name,
        COALESCE(c.email, '') AS customer_email,
        va.attempt_timestamp,
        va.success,
        va.error_code,
        va.error_message,
        va.scanner_email
    FROM public.verification_attempts va
    LEFT JOIN public.individual_tickets it ON va.ticket_identifier = it.ticket_identifier
    LEFT JOIN public.purchases p ON (
        (it.purchase_id IS NOT NULL AND p.id = it.purchase_id)
        OR (it.purchase_id IS NULL AND va.ticket_identifier = p.unique_ticket_identifier)
    )
    LEFT JOIN public.customers c ON p.customer_id = c.id
    WHERE (p_event_id IS NULL OR va.event_id = p_event_id)
    ORDER BY va.attempt_timestamp DESC
    LIMIT p_limit
    OFFSET p_offset;
END;
$$;

-- get_event_guest_list: copied from 04_admin.sql; name/phone now read from the purchase first.
CREATE OR REPLACE FUNCTION public.get_event_guest_list(p_event_id TEXT)
RETURNS TABLE(
    purchase_id UUID,
    guest_name TEXT,
    guest_email TEXT,
    guest_phone TEXT,
    ticket_count INTEGER,
    is_used BOOLEAN,
    used_at TIMESTAMPTZ,
    ticket_identifier TEXT,
    created_at TIMESTAMPTZ,
    notes TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    RETURN QUERY
    SELECT
        p.id AS purchase_id,
        COALESCE(NULLIF(BTRIM(p.attendee_name), ''), c.name) AS guest_name,
        c.email AS guest_email,
        (CASE WHEN p.attendee_name IS NOT NULL THEN NULLIF(BTRIM(p.attendee_phone), '') ELSE c.phone END) AS guest_phone,
        p.quantity AS ticket_count,
        p.is_used,
        p.used_at,
        p.unique_ticket_identifier AS ticket_identifier,
        p.created_at,
        p.notes
    FROM public.purchases p
    INNER JOIN public.customers c ON p.customer_id = c.id
    WHERE p.event_id = p_event_id
    AND p.payment_method = 'complimentary'
    ORDER BY p.created_at DESC;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Live ticket sales per ticket type (for the public stock count)
-- ---------------------------------------------------------------------------
-- Returns only aggregate counts. Complimentary guest-list tickets are excluded so they do
-- not consume online stock. sold_units is in the same unit as Sanity "stock": tickets for a
-- ticket type, packs for a bundle (purchases.quantity).
CREATE OR REPLACE FUNCTION public.get_event_ticket_sales(p_event_id TEXT)
RETURNS TABLE(
    ticket_type_id TEXT,
    sold_units BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.ticket_type_id, COALESCE(SUM(p.quantity), 0)::BIGINT AS sold_units
    FROM public.purchases p
    WHERE p.event_id = p_event_id
      AND p.status = 'paid'
      AND COALESCE(p.payment_method, '') <> 'complimentary'
      AND COALESCE(p.ticket_type_id, '') NOT IN ('', 'guest-comp')
    GROUP BY p.ticket_type_id;
$$;

COMMENT ON FUNCTION public.get_event_ticket_sales(TEXT)
IS 'Paid (non-complimentary) units sold per ticket type / bundle key for an event. Used to show remaining stock = Sanity stock - sold_units.';

-- ---------------------------------------------------------------------------
-- 6. Admin customer insights (PIN checked in the database)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_customer_insights(p_pin TEXT)
RETURNS TABLE(
    customer_id UUID,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    paid_orders BIGINT,
    paid_events BIGINT,
    amount_spent NUMERIC,
    currency_code TEXT,
    guest_invites BIGINT,
    first_paid_at TIMESTAMPTZ,
    last_paid_at TIMESTAMPTZ,
    last_activity_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT COALESCE(public.verify_staff_pin(p_pin), FALSE) THEN
        RAISE EXCEPTION 'INVALID_PIN: Staff PIN is required';
    END IF;

    RETURN QUERY
    SELECT
        c.id,
        c.name,
        c.email,
        c.phone,
        COUNT(DISTINCT COALESCE(p.lomi_session_id, p.id::TEXT))
            FILTER (WHERE p.status = 'paid' AND COALESCE(p.payment_method, '') <> 'complimentary')::BIGINT,
        COUNT(DISTINCT p.event_id)
            FILTER (WHERE p.status = 'paid' AND COALESCE(p.payment_method, '') <> 'complimentary'
                    AND COALESCE(BTRIM(p.event_id), '') <> '')::BIGINT,
        COALESCE(SUM(p.total_amount)
            FILTER (WHERE p.status = 'paid' AND COALESCE(p.payment_method, '') <> 'complimentary'), 0)::NUMERIC,
        COALESCE(MAX(p.currency_code) FILTER (WHERE p.status = 'paid'), 'XOF')::TEXT,
        COUNT(*) FILTER (WHERE COALESCE(p.payment_method, '') = 'complimentary')::BIGINT,
        MIN(p.created_at) FILTER (WHERE p.status = 'paid' AND COALESCE(p.payment_method, '') <> 'complimentary'),
        MAX(p.created_at) FILTER (WHERE p.status = 'paid' AND COALESCE(p.payment_method, '') <> 'complimentary'),
        MAX(p.created_at)
    FROM public.customers c
    LEFT JOIN public.purchases p ON p.customer_id = c.id
    GROUP BY c.id, c.name, c.email, c.phone
    HAVING COUNT(p.id) FILTER (WHERE p.status = 'paid') > 0
    ORDER BY 5 DESC, 7 DESC, 12 DESC NULLS LAST;
END;
$$;

COMMENT ON FUNCTION public.get_admin_customer_insights(TEXT)
IS 'Admin: one row per customer with paid orders, events, amount spent and guest invites. Requires the staff PIN.';

-- ---------------------------------------------------------------------------
-- Grants (admin runs in the browser with the anon key behind the staff PIN, same as 04)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.purchases_snapshot_attendee() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_update_purchase_contact(UUID, TEXT, TEXT, TEXT) TO service_role, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.get_event_ticket_sales(TEXT) TO service_role, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_customer_insights(TEXT) TO service_role, authenticated, anon;
