// POST /api/quote
// Required env: RESEND_API_KEY
// Optional: RESEND_FROM_EMAIL, QUOTE_TO_EMAIL, QUOTE_REPLY_TO

import { processQuote } from "../lib/quote.js";

const INVALID_JSON = Symbol("invalid-json");

function isAllowedOrigin(origin) {
  return (
    /^https:\/\/([a-z0-9-]+\.)?brandedgiftsco\.com$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
}

function applyHeaders(req, res) {
  const origin = req.headers?.origin || "";
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
  res.setHeader("Cache-Control", "no-store");
}

function readBody(req) {
  const body = req.body;
  if (body == null || body === "") return {};
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch {
      return INVALID_JSON;
    }
  }
  return body;
}

export async function handleQuote(req, res, deps = {}) {
  applyHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const body = readBody(req);
  if (body === INVALID_JSON) {
    res.status(400).json({ error: "Invalid JSON." });
    return;
  }

  try {
    const result = await processQuote({
      body,
      env: deps.env || process.env,
      fetchImpl: deps.fetchImpl || fetch,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error("Quote handler failed:", err);
    res.status(500).json({
      error: "Something went wrong. Please email hello@brandedgiftsco.com.",
    });
  }
}

export default function handler(req, res) {
  return handleQuote(req, res);
}
