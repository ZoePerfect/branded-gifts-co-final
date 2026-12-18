import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  buildClientEmail,
  buildInternalEmail,
  escapeHtml,
  formatInHandDate,
  processQuote,
} from "../lib/quote.js";
import { handleQuote } from "../api/quote.js";
import contactHandler from "../api/contact.js";
import quoteHandler from "../api/quote.js";

const ENV = { RESEND_API_KEY: "re_test_key" };

const LEAD = {
  name: "Ada Lovelace",
  company: "Analytical Engines",
  email: "ada@example.com",
  projectType: "Gift Set Kitting",
  quantity: "250",
  budget: "$5,000 – $25,000",
  inhand: "2026-04-15",
  country: "United States",
  shipTo: "2–10 locations",
  recurringProgram: "One-time order",
  details: "Welcome kits for a spring onboarding class.\nInclude notebooks.",
};

function mockFetch(results) {
  const calls = [];
  let index = 0;
  const fetchImpl = async (url, options) => {
    const next = results[Math.min(index, results.length - 1)];
    index += 1;
    calls.push({
      url,
      options,
      payload: JSON.parse(options.body),
    });
    return {
      ok: next.ok,
      status: next.status ?? (next.ok ? 200 : 500),
      async text() {
        return next.text ?? "";
      },
      async json() {
        return next.json ?? { id: "email_test" };
      },
    };
  };
  return { fetchImpl, calls };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
}

const originalError = console.error;
const originalWarn = console.warn;
let errors = [];
let warnings = [];

function spyConsole() {
  errors = [];
  warnings = [];
  console.error = (...args) => {
    errors.push(args.map(String).join(" "));
  };
  console.warn = (...args) => {
    warnings.push(args.map(String).join(" "));
  };
}

afterEach(() => {
  console.error = originalError;
  console.warn = originalWarn;
});

describe("email content", () => {
  it("puts the client, company, quantity, and budget in the internal subject", () => {
    const message = buildInternalEmail(LEAD, {});
    assert.match(message.subject, /Ada Lovelace/);
    assert.match(message.subject, /Analytical Engines/);
    assert.match(message.subject, /Qty 250/);
    assert.match(message.subject, /\$5,000 – \$25,000/);
  });

  it("uses the default internal addresses and replies to the client", () => {
    const message = buildInternalEmail(LEAD, {});
    assert.equal(message.from, "Branded Gifts Co <hello@brandedgiftsco.com>");
    assert.deepEqual(message.to, ["hello@brandedgiftsco.com"]);
    assert.equal(message.reply_to, "ada@example.com");
  });

  it("lists every submitted field in the internal text and escaped html", () => {
    const tricky = {
      ...LEAD,
      name: 'Ada <script>alert("x")</script>',
      details: "Line one\n<img src=x onerror=alert(1)>",
    };
    const message = buildInternalEmail(tricky, {});
    for (const label of [
      "Name",
      "Company",
      "Work Email",
      "Project Type",
      "Estimated Quantity",
      "Total Budget",
      "In-Hand Date",
      "Delivery Country",
      "Ship-To Locations or Recipients",
      "Recurring or Program Order",
      "Project Details",
    ]) {
      assert.match(message.text, new RegExp(label));
      assert.match(message.html, new RegExp(label));
    }
    assert.match(message.text, /April 15, 2026/);
    assert.match(message.text, /Line one/);
    assert.equal(message.html.includes("<script>"), false);
    assert.match(message.html, /&lt;script&gt;/);
    assert.equal(message.html.includes("<img"), false);
    assert.match(message.html, /&lt;img/);
    assert.match(message.text, /Line one/);
  });

  it("builds a client confirmation with html and text, and omits a blank in-hand date", () => {
    const message = buildClientEmail({ ...LEAD, inhand: "" }, {});
    assert.equal(message.from, "Zoe at Branded Gifts Co <hello@brandedgiftsco.com>");
    assert.deepEqual(message.to, ["ada@example.com"]);
    assert.equal(message.reply_to, "zoe@brandedgiftsco.com");
    assert.match(message.html, /Hi Ada Lovelace/);
    assert.match(message.text, /Hi Ada Lovelace/);
    for (const part of [message.html, message.text]) {
      assert.match(part, /Gift Set Kitting/);
      assert.match(part, /250/);
      assert.match(part, /\$5,000 – \$25,000/);
      assert.match(part, /within 1 business day \(usually sooner\)/);
      assert.match(part, /tailored options and pricing/);
      assert.match(part, /Reply directly to this email/);
      assert.match(part, /logo, reference photos, or any extra notes/);
      assert.match(part, /Zoe/);
      assert.match(part, /Branded Gifts Co\./);
      assert.match(part, /brandedgiftsco\.com/);
    }
    assert.equal(message.text.includes("In-Hand Date"), false);
    assert.equal(message.html.includes("In-Hand Date"), false);
  });

  it("includes the in-hand date in the client recap when it was provided", () => {
    const message = buildClientEmail(LEAD, {});
    assert.match(message.text, /In-Hand Date: April 15, 2026/);
    assert.match(message.html, /In-Hand Date/);
    assert.match(message.html, /April 15, 2026/);
  });

  it("honors address overrides on both messages", () => {
    const env = {
      RESEND_FROM_EMAIL: "Quotes <quotes@brandedgiftsco.com>",
      QUOTE_TO_EMAIL: "zoe@brandedgiftsco.com, hello@brandedgiftsco.com",
      QUOTE_REPLY_TO: "studio@brandedgiftsco.com",
    };
    const internal = buildInternalEmail(LEAD, env);
    const client = buildClientEmail(LEAD, env);
    assert.equal(internal.from, "Quotes <quotes@brandedgiftsco.com>");
    assert.equal(client.from, "Quotes <quotes@brandedgiftsco.com>");
    assert.deepEqual(internal.to, ["zoe@brandedgiftsco.com", "hello@brandedgiftsco.com"]);
    assert.equal(client.reply_to, "studio@brandedgiftsco.com");
  });

  it("labels a missing budget in the subject and recap", () => {
    const internal = buildInternalEmail({ ...LEAD, budget: "" }, {});
    const client = buildClientEmail({ ...LEAD, budget: "", projectType: "" }, {});
    assert.match(internal.subject, /Budget not specified/);
    assert.match(client.text, /Project Type: Not specified/);
    assert.match(client.text, /Total Budget: Not specified/);
  });

  it("formats calendar dates and leaves unparseable dates unchanged", () => {
    assert.equal(formatInHandDate("2026-04-15"), "April 15, 2026");
    assert.equal(formatInHandDate("2026-02-31"), "2026-02-31");
    assert.equal(formatInHandDate("mid April"), "mid April");
  });

  it("escapes html", () => {
    assert.equal(escapeHtml(`a&b<c>"'`), "a&amp;b&lt;c&gt;&quot;&#039;");
  });
});

describe("processQuote", () => {
  it("sends the internal notification before the client confirmation", async () => {
    const { fetchImpl, calls } = mockFetch([{ ok: true }, { ok: true }]);
    const result = await processQuote({ body: LEAD, env: ENV, fetchImpl });

    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { success: true, confirmationSent: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    assert.equal(calls[1].url, "https://api.resend.com/emails");
    assert.equal(calls[0].options.headers.Authorization, "Bearer re_test_key");
    assert.deepEqual(calls[0].payload.to, ["hello@brandedgiftsco.com"]);
    assert.equal(calls[0].payload.reply_to, "ada@example.com");
    assert.match(calls[0].payload.subject, /Ada Lovelace/);
    assert.deepEqual(calls[1].payload.to, ["ada@example.com"]);
    assert.equal(calls[1].payload.reply_to, "zoe@brandedgiftsco.com");
    assert.equal(calls[1].payload.from, "Zoe at Branded Gifts Co <hello@brandedgiftsco.com>");
    assert.match(calls[1].payload.html, /Hi Ada Lovelace/);
    assert.match(calls[1].payload.text, /within 1 business day/);
  });

  it("keeps the lead when the confirmation email fails", async () => {
    spyConsole();
    const { fetchImpl, calls } = mockFetch([
      { ok: true },
      { ok: false, status: 422, text: "domain is not verified" },
    ]);
    const result = await processQuote({ body: LEAD, env: ENV, fetchImpl });

    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { success: true, confirmationSent: false });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].payload.to[0], "hello@brandedgiftsco.com");
    assert.match(errors.join("\n"), /Client confirmation email failed/);
    assert.match(errors.join("\n"), /ada@example.com/);
    assert.match(errors.join("\n"), /domain is not verified/);
  });

  it("does not send a confirmation when the internal notification fails", async () => {
    spyConsole();
    const { fetchImpl, calls } = mockFetch([
      { ok: false, status: 403, text: "invalid from" },
    ]);
    const result = await processQuote({ body: LEAD, env: ENV, fetchImpl });

    assert.equal(result.status, 502);
    assert.match(result.body.error, /hello@brandedgiftsco.com/);
    assert.equal(calls.length, 1);
    assert.match(errors.join("\n"), /Internal quote notification failed/);
  });

  it("drops honeypot submissions without calling Resend", async () => {
    spyConsole();
    const { fetchImpl, calls } = mockFetch([{ ok: true }]);
    const result = await processQuote({
      body: { ...LEAD, botcheck: "https://spam.example" },
      env: ENV,
      fetchImpl,
    });

    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(calls.length, 0);
    assert.match(warnings.join("\n"), /honeypot/i);
  });

  it("ignores a blank honeypot", async () => {
    const { fetchImpl, calls } = mockFetch([{ ok: true }, { ok: true }]);
    const result = await processQuote({
      body: { ...LEAD, botcheck: "   " },
      env: ENV,
      fetchImpl,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.confirmationSent, true);
    assert.equal(calls.length, 2);
  });

  it("rejects missing required fields and invalid emails", async () => {
    const { fetchImpl, calls } = mockFetch([{ ok: true }]);
    const missing = await processQuote({
      body: { name: "Ada", email: "ada@example.com" },
      env: ENV,
      fetchImpl,
    });
    const badEmail = await processQuote({
      body: { ...LEAD, email: "not-an-email" },
      env: ENV,
      fetchImpl,
    });

    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /name, company, work email/);
    assert.equal(badEmail.status, 400);
    assert.match(badEmail.body.error, /valid work email/);
    assert.equal(calls.length, 0);
  });

  it("strips header breaks from the subject and accepts the public field names", async () => {
    const { fetchImpl, calls } = mockFetch([{ ok: true }, { ok: true }]);
    const result = await processQuote({
      body: {
        name: "Ada\nBcc: evil@example.com",
        company: "Analytical Engines",
        email: "ada@example.com",
        "Project Type": "Custom Merchandise",
        "Estimated Quantity": "100",
        "Total Budget": "Under $5,000",
        "In-Hand Date": "2026-05-01",
        "Delivery Country": "Germany",
        "Ship-To Locations or Recipients": "1 location",
        "Recurring or Program Order": "Recurring or program order",
        "Project Details": "Hats for a trade show.",
      },
      env: ENV,
      fetchImpl,
    });

    assert.equal(result.status, 200);
    assert.equal(calls[0].payload.subject.includes("\n"), false);
    assert.match(calls[0].payload.subject, /Ada Bcc: evil@example.com/);
    assert.match(calls[0].payload.text, /Custom Merchandise/);
    assert.match(calls[0].payload.text, /Germany/);
    assert.match(calls[1].payload.text, /May 1, 2026/);
  });

  it("refuses to send when the API key is missing", async () => {
    spyConsole();
    const { fetchImpl, calls } = mockFetch([{ ok: true }]);
    const result = await processQuote({ body: LEAD, env: {}, fetchImpl });
    assert.equal(result.status, 500);
    assert.match(result.body.error, /hello@brandedgiftsco.com/);
    assert.equal(calls.length, 0);
    assert.match(errors.join("\n"), /RESEND_API_KEY is not configured/);
  });

  it("rejects a non-object payload", async () => {
    const result = await processQuote({ body: ["nope"], env: ENV, fetchImpl: async () => {} });
    assert.equal(result.status, 400);
  });

  it("notes when project details are truncated", async () => {
    const { fetchImpl, calls } = mockFetch([{ ok: true }, { ok: true }]);
    await processQuote({
      body: { ...LEAD, details: "x".repeat(9000) },
      env: ENV,
      fetchImpl,
    });
    assert.match(calls[0].payload.text, /\(truncated\)/);
    assert.ok(calls[0].payload.text.length < 12000);
  });
});

describe("handleQuote", () => {
  it("answers preflight and rejects other methods", async () => {
    const preflight = mockRes();
    await handleQuote(
      { method: "OPTIONS", headers: { origin: "http://localhost:3000" } },
      preflight
    );
    assert.equal(preflight.statusCode, 204);
    assert.equal(preflight.ended, true);
    assert.equal(preflight.headers["Access-Control-Allow-Origin"], "http://localhost:3000");

    const get = mockRes();
    await handleQuote({ method: "GET", headers: { origin: "https://evil.example" } }, get);
    assert.equal(get.statusCode, 405);
    assert.deepEqual(get.body, { error: "Method not allowed" });
    assert.equal(get.headers["Access-Control-Allow-Origin"], undefined);
  });

  it("parses a JSON string body and returns the mailer result", async () => {
    const { fetchImpl, calls } = mockFetch([{ ok: true }, { ok: true }]);
    const res = mockRes();
    await handleQuote(
      {
        method: "POST",
        headers: { origin: "https://branded-gifts-co.vercel.app" },
        body: JSON.stringify(LEAD),
      },
      res,
      { env: ENV, fetchImpl }
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true, confirmationSent: true });
    assert.equal(calls.length, 2);
    assert.equal(res.headers["Access-Control-Allow-Origin"], "https://branded-gifts-co.vercel.app");
    assert.equal(res.headers["Cache-Control"], "no-store");
  });

  it("returns 400 for invalid JSON", async () => {
    const res = mockRes();
    await handleQuote({ method: "POST", headers: {}, body: "{not json" }, res, { env: ENV });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { error: "Invalid JSON." });
  });

  it("shares the quote handler with /api/contact", () => {
    assert.equal(contactHandler, quoteHandler);
  });
});
