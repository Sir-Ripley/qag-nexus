// QAG Nexus — shared helpers for Vercel API routes (no dependencies).
// Env (Vercel project qag-nexus):
//   STRIPE_SECRET_KEY          Stripe secret (test first, then live)
//   STRIPE_PRICE_RESEARCHER    $30/mo Researcher price id
//   STRIPE_WEBHOOK_SECRET      signing secret for /api/webhook
//   SUPABASE_URL               https://klneswylibiihgdewznx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  service-role key (server only, never shipped)
//   SUPABASE_ANON_KEY          anon key (for JWT verification calls)
//   NEXUS_SITE_URL             optional, defaults to request origin

const crypto = require("crypto");

function env(name) {
  return process.env[name] || "";
}

function billingConfigured() {
  return Boolean(env("STRIPE_SECRET_KEY") && env("STRIPE_PRICE_RESEARCHER"));
}

function supabaseConfigured() {
  return Boolean(env("SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY"));
}

function siteUrl(req) {
  if (env("NEXUS_SITE_URL")) return env("NEXUS_SITE_URL").replace(/\/$/, "");
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const proto = req.headers["x-forwarded-proto"] || "https";
  return `${proto}://${host}`;
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

// Verify a Supabase access token, return the user or null.
async function userFromRequest(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !env("SUPABASE_URL")) return null;
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: env("SUPABASE_ANON_KEY") || env("SUPABASE_SERVICE_ROLE_KEY"),
    },
  });
  if (!r.ok) return null;
  return r.json();
}

// Read a profile row with the service role (bypasses RLS).
async function getProfile(userId) {
  const r = await fetch(
    `${env("SUPABASE_URL")}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,tier,stripe_customer_id`,
    {
      headers: {
        Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
        apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
      },
    }
  );
  if (!r.ok) return null;
  const rows = await r.json();
  return rows[0] || null;
}

async function updateProfile(match, patch) {
  const qs = Object.entries(match)
    .map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`)
    .join("&");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/profiles?${qs}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
      apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(patch),
  });
  return r.ok;
}

// Stripe REST call with form encoding (nested keys like metadata[app]).
async function stripePost(path, params, idempotencyKey) {
  const body = new URLSearchParams();
  const add = (key, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => add(`${key}[${i}]`, v));
    else if (typeof value === "object")
      Object.entries(value).forEach(([k, v]) => add(`${key}[${k}]`, v));
    else body.append(key, String(value));
  };
  Object.entries(params).forEach(([k, v]) => add(k, v));
  const headers = {
    Authorization: `Bearer ${env("STRIPE_SECRET_KEY")}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers,
    body: body.toString(),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

// Verify Stripe-Signature over the raw body (5-minute replay window).
function verifyStripeSignature(rawBody, header, secret) {
  if (!header || !secret) return false;
  const parts = {};
  for (const kv of header.split(",")) {
    const i = kv.indexOf("=");
    if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  }
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${t}.${rawBody}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  env,
  billingConfigured,
  supabaseConfigured,
  siteUrl,
  json,
  userFromRequest,
  getProfile,
  updateProfile,
  stripePost,
  verifyStripeSignature,
};
