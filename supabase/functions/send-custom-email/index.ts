// Admin-only: send a one-off email (custom subject + message) to one customer.
// Requires the staff PIN in the request body; the PIN is checked in the database with the
// service role, so this endpoint cannot be used without it.
import { corsHeaders } from "../_shared/cors.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { Resend } from "npm:resend@2.0.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const resendApiKey = Deno.env.get("RESEND_API_KEY")!;
const fromEmail =
  Deno.env.get("FROM_EMAIL") || "notifications@updates.wereklub.com";
const logoUrl = "https://www.wereklub.com/icon.png";

const MAX_SUBJECT = 200;
const MAX_MESSAGE = 5000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function messageToHtml(message: string): string {
  return message
    .split(/\n{2,}/)
    .map(
      (para) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${escapeHtml(
          para.trim(),
        ).replace(/\n/g, "<br />")}</p>`,
    )
    .join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  let body: {
    pin?: string;
    customer_id?: string;
    subject?: string;
    message?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const pin = typeof body.pin === "string" ? body.pin : "";
  const customerId =
    typeof body.customer_id === "string" ? body.customer_id : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!pin) return json({ error: "Staff PIN is required" }, 401);
  if (!customerId) return json({ error: "Missing customer_id" }, 400);
  if (!subject || subject.length > MAX_SUBJECT) {
    return json(
      { error: `Subject is required (max ${MAX_SUBJECT} characters)` },
      400,
    );
  }
  if (!message || message.length > MAX_MESSAGE) {
    return json(
      { error: `Message is required (max ${MAX_MESSAGE} characters)` },
      400,
    );
  }

  const supabase = createClient(supabaseUrl, supabaseServiceRoleKey);

  const { data: pinOk, error: pinError } = await supabase.rpc(
    "verify_staff_pin",
    {
      p_pin: pin,
    },
  );
  if (pinError) {
    console.error("send-custom-email: PIN check failed", pinError);
    return json({ error: "Could not verify PIN" }, 500);
  }
  if (pinOk !== true) {
    return json({ error: "Invalid PIN" }, 401);
  }

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("id, name, email")
    .eq("id", customerId)
    .maybeSingle();
  if (customerError || !customer?.email) {
    return json({ error: "Customer not found" }, 404);
  }

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background-color:#f0f0f0;color:#333;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f0f0f0;">
    <tr>
      <td align="center" style="padding:24px 16px;">
        <table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:560px;max-width:100%;background-color:#ffffff;">
          <tr>
            <td style="padding:24px 24px 16px;text-align:center;">
              <img src="${logoUrl}" alt="Wêrê Klub" width="80" height="80" style="display:block;margin:0 auto;border:0;" />
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 24px;">${messageToHtml(message)}</td>
          </tr>
          <tr>
            <td style="padding:16px 24px;border-top:1px solid #eee;font-size:12px;color:#888;text-align:center;">© ${new Date().getFullYear()} Wêrê Klub</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const resend = new Resend(resendApiKey);
  const { data: sent, error: sendError } = await resend.emails.send({
    from: `Wêrê Klub <${fromEmail}>`,
    to: customer.email,
    reply_to: "contact@wereklub.com",
    subject,
    html,
    text: message,
  });

  if (sendError) {
    const msg =
      sendError instanceof Error
        ? sendError.message
        : JSON.stringify(sendError);
    console.error("send-custom-email: Resend error", msg);
    return json({ error: "Email provider rejected the message" }, 502);
  }

  console.log(`send-custom-email: sent to customer ${customer.id}`);
  return json({ ok: true, id: sent?.id ?? null });
});
