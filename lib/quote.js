// Quote submission mailer used by the /api/quote Vercel function.
// Sends the internal notification first, then the client confirmation.
// A failed confirmation is logged and does not fail the request once Zoe has the lead.

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_TO = "hello@brandedgiftsco.com";
const DEFAULT_REPLY_TO = "zoe@brandedgiftsco.com";
const DEFAULT_INTERNAL_FROM = "Branded Gifts Co <hello@brandedgiftsco.com>";
const DEFAULT_CLIENT_FROM = "Zoe at Branded Gifts Co <hello@brandedgiftsco.com>";

const LIMITS = {
  name: 120,
  company: 160,
  email: 254,
  projectType: 100,
  quantity: 120,
  budget: 120,
  inhand: 40,
  country: 160,
  shipTo: 120,
  recurringProgram: 80,
  details: 8000,
};

const FIELD_ALIASES = {
  name: ["name"],
  company: ["company"],
  email: ["email"],
  projectType: ["projectType", "project-type", "Project Type"],
  quantity: ["quantity", "Estimated Quantity"],
  budget: ["budget", "Total Budget"],
  inhand: ["inhand", "inHand", "In-Hand Date"],
  country: ["country", "Delivery Country"],
  shipTo: ["shipTo", "ship-to", "Ship-To Locations or Recipients"],
  recurringProgram: ["recurringProgram", "recurring", "Recurring or Program Order"],
  details: ["details", "Project Details"],
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function cleanLine(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanBlock(value, max) {
  const normalized = String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (normalized.length <= max) return { text: normalized, truncated: false };
  return { text: normalized.slice(0, max).trimEnd(), truncated: true };
}

function firstValue(body, keys) {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function isValidEmail(email) {
  if (!email || email.length > LIMITS.email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function formatInHandDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return value;
  }
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function display(value) {
  return value ? value : "Not specified";
}

function recipientList(value, fallback) {
  const source = typeof value === "string" && value.trim() ? value : fallback;
  const list = source
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return list.length ? list : [fallback];
}

function limitSubject(subject) {
  const clean = subject.replace(/\s+/g, " ").trim();
  if (clean.length <= 180) return clean;
  return `${clean.slice(0, 177)}...`;
}

function htmlBreaks(value) {
  return escapeHtml(value).replace(/\n/g, "<br>");
}

export function fieldRows(lead) {
  const details = lead.detailsTruncated ? `${lead.details}\n(truncated)` : lead.details;
  return [
    { label: "Name", value: lead.name },
    { label: "Company", value: lead.company },
    { label: "Work Email", value: lead.email },
    { label: "Project Type", value: display(lead.projectType) },
    { label: "Estimated Quantity", value: lead.quantity },
    { label: "Total Budget", value: display(lead.budget) },
    { label: "In-Hand Date", value: lead.inhand ? formatInHandDate(lead.inhand) : "Not specified" },
    { label: "Delivery Country", value: display(lead.country) },
    { label: "Ship-To Locations or Recipients", value: display(lead.shipTo) },
    { label: "Recurring or Program Order", value: display(lead.recurringProgram) },
    { label: "Project Details", value: details },
  ];
}

function parseLead(body) {
  const detailsBlock = cleanBlock(firstValue(body, FIELD_ALIASES.details), LIMITS.details);
  const lead = {
    name: cleanLine(firstValue(body, FIELD_ALIASES.name), LIMITS.name),
    company: cleanLine(firstValue(body, FIELD_ALIASES.company), LIMITS.company),
    email: cleanLine(firstValue(body, FIELD_ALIASES.email), LIMITS.email),
    projectType: cleanLine(firstValue(body, FIELD_ALIASES.projectType), LIMITS.projectType),
    quantity: cleanLine(firstValue(body, FIELD_ALIASES.quantity), LIMITS.quantity),
    budget: cleanLine(firstValue(body, FIELD_ALIASES.budget), LIMITS.budget),
    inhand: cleanLine(firstValue(body, FIELD_ALIASES.inhand), LIMITS.inhand),
    country: cleanLine(firstValue(body, FIELD_ALIASES.country), LIMITS.country),
    shipTo: cleanLine(firstValue(body, FIELD_ALIASES.shipTo), LIMITS.shipTo),
    recurringProgram: cleanLine(
      firstValue(body, FIELD_ALIASES.recurringProgram),
      LIMITS.recurringProgram
    ),
    details: detailsBlock.text,
    detailsTruncated: detailsBlock.truncated,
  };

  if (!lead.name || !lead.company || !lead.email || !lead.quantity || !lead.details) {
    return {
      ok: false,
      error:
        "Please include your name, company, work email, estimated quantity, and project details.",
    };
  }
  if (!isValidEmail(lead.email)) {
    return { ok: false, error: "Please enter a valid work email." };
  }
  return { ok: true, lead };
}

export function buildInternalEmail(lead, env = {}) {
  const from = cleanLine(env.RESEND_FROM_EMAIL, 200) || DEFAULT_INTERNAL_FROM;
  const rows = fieldRows(lead);
  const budgetLabel = lead.budget || "Budget not specified";
  const subject = limitSubject(
    `New quote: ${lead.name}, ${lead.company} — Qty ${lead.quantity} — ${budgetLabel}`
  );
  const text = [
    "New program quote inquiry",
    "",
    "Reply to this email to reach the client directly.",
    "",
    ...rows.map((row) => `${row.label}: ${row.value}`),
  ].join("\n");
  const htmlRows = rows
    .map(
      (row) =>
        `<tr><td style="padding:8px 12px 8px 0;vertical-align:top;color:#5c5854;font-size:13px;white-space:nowrap;">${escapeHtml(row.label)}</td><td style="padding:8px 0;vertical-align:top;color:#1a1a1a;font-size:14px;">${htmlBreaks(row.value)}</td></tr>`
    )
    .join("");
  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#f4f1ec;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ec;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e6e1d8;">
        <tr><td style="padding:22px 28px;border-bottom:2px solid #C8A96A;font-family:Georgia,serif;letter-spacing:0.14em;font-size:12px;color:#A88A50;">BRANDED GIFTS CO</td></tr>
        <tr><td style="padding:24px 28px 8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1a1a1a;">
          <h1 style="margin:0 0 8px;font-size:22px;font-weight:500;">New program quote inquiry</h1>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#5c5854;">Reply to this email to reach the client directly.</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${htmlRows}</table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return {
    from,
    to: recipientList(env.QUOTE_TO_EMAIL, DEFAULT_TO),
    reply_to: lead.email,
    subject,
    html,
    text,
  };
}

export function buildClientEmail(lead, env = {}) {
  const from = cleanLine(env.RESEND_FROM_EMAIL, 200) || DEFAULT_CLIENT_FROM;
  const replyTo = cleanLine(env.QUOTE_REPLY_TO, 200) || DEFAULT_REPLY_TO;
  const recap = [
    { label: "Project Type", value: display(lead.projectType) },
    { label: "Estimated Quantity", value: lead.quantity },
    { label: "Total Budget", value: display(lead.budget) },
  ];
  if (lead.inhand) {
    recap.push({ label: "In-Hand Date", value: formatInHandDate(lead.inhand) });
  }

  const textLines = [
    `Hi ${lead.name},`,
    "",
    "Thank you for contacting Branded Gifts Co. We've received your program inquiry.",
    "",
    ...recap.map((row) => `${row.label}: ${row.value}`),
    "",
    "We're reviewing your project and will follow up within 1 business day (usually sooner) with tailored options and pricing.",
    "",
    "Reply directly to this email with your logo, reference photos, or any extra notes.",
    "",
    "Zoe",
    "Branded Gifts Co.",
    "brandedgiftsco.com",
  ];

  const htmlRows = recap
    .map(
      (row) =>
        `<tr><td style="padding:7px 14px 7px 0;color:#5c5854;font-size:13px;white-space:nowrap;vertical-align:top;">${escapeHtml(row.label)}</td><td style="padding:7px 0;color:#1a1a1a;font-size:14px;vertical-align:top;">${escapeHtml(row.value)}</td></tr>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#f4f1ec;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ec;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e6e1d8;">
        <tr><td style="padding:26px 32px 18px;border-bottom:2px solid #C8A96A;font-family:Georgia,serif;letter-spacing:0.16em;font-size:12px;color:#A88A50;">BRANDED GIFTS CO</td></tr>
        <tr><td style="padding:28px 32px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1a1a1a;font-size:16px;line-height:1.6;">
          <p style="margin:0 0 16px;">Hi ${escapeHtml(lead.name)},</p>
          <p style="margin:0 0 16px;">Thank you for contacting Branded Gifts Co. We've received your program inquiry.</p>
          <p style="margin:0 0 8px;">Here's a quick recap:</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;">${htmlRows}</table>
          <p style="margin:0 0 16px;">We're reviewing your project and will follow up within 1 business day (usually sooner) with tailored options and pricing.</p>
          <p style="margin:0 0 20px;">Reply directly to this email with your logo, reference photos, or any extra notes.</p>
          <p style="margin:0;">Zoe<br>Branded Gifts Co.<br><a href="https://www.brandedgiftsco.com" style="color:#8a7040;text-decoration:none;">brandedgiftsco.com</a></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return {
    from,
    to: [lead.email],
    reply_to: replyTo,
    subject: "We've received your program inquiry",
    html,
    text: textLines.join("\n"),
  };
}

export async function sendResendEmail({ apiKey, payload, fetchImpl = fetch }) {
  const response = await fetchImpl(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    let detail = "";
    try {
      detail = await response.text();
    } catch {
      detail = "";
    }
    const error = new Error(
      `Resend request failed (${response.status})${detail ? `: ${detail}` : ""}`
    );
    error.status = response.status;
    throw error;
  }
  return true;
}

export async function processQuote({ body, env = process.env, fetchImpl = fetch } = {}) {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { status: 400, body: { error: "Invalid submission." } };
  }

  const trap = cleanLine(firstValue(body, ["botcheck", "bot-check"]), 200);
  if (trap) {
    console.warn("Quote honeypot triggered; submission was not emailed.");
    return { status: 200, body: { success: true, confirmationSent: true } };
  }

  const parsed = parseLead(body);
  if (!parsed.ok) {
    return { status: 400, body: { error: parsed.error } };
  }

  const apiKey = typeof env.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  if (!apiKey) {
    console.error("RESEND_API_KEY is not configured.");
    return {
      status: 500,
      body: {
        error: "Email service is not configured. Please email hello@brandedgiftsco.com.",
      },
    };
  }

  const { lead } = parsed;
  try {
    await sendResendEmail({
      apiKey,
      payload: buildInternalEmail(lead, env),
      fetchImpl,
    });
  } catch (err) {
    console.error("Internal quote notification failed:", err);
    return {
      status: 502,
      body: {
        error:
          "We couldn't send your inquiry. Please try again or email hello@brandedgiftsco.com.",
      },
    };
  }

  try {
    await sendResendEmail({
      apiKey,
      payload: buildClientEmail(lead, env),
      fetchImpl,
    });
  } catch (err) {
    console.error(
      `Client confirmation email failed after the internal notification was sent (to ${lead.email}):`,
      err
    );
    return { status: 200, body: { success: true, confirmationSent: false } };
  }

  return { status: 200, body: { success: true, confirmationSent: true } };
}
