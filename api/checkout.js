// POST /api/checkout — create a Stripe Checkout session for Researcher.
// Requires a signed-in Supabase session (Bearer token). The session carries
// metadata { app: "nexus", supabase_user_id, price_id } so the webhook can
// credit the right account and the revenue dashboard can group the payment.
const {
  env,
  billingConfigured,
  supabaseConfigured,
  siteUrl,
  json,
  userFromRequest,
  getProfile,
  stripePost,
} = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  if (!billingConfigured() || !supabaseConfigured())
    return json(res, 503, { error: "billing_not_configured" });

  const user = await userFromRequest(req);
  if (!user) return json(res, 401, { error: "sign_in_required" });

  const profile = await getProfile(user.id);
  if (profile && profile.tier === "researcher")
    return json(res, 409, { error: "already_researcher" });

  const base = siteUrl(req);
  const params = {
    mode: "subscription",
    line_items: [{ price: env("STRIPE_PRICE_RESEARCHER"), quantity: 1 }],
    success_url: `${base}/research.html?checkout=success`,
    cancel_url: `${base}/research.html?checkout=cancelled`,
    client_reference_id: user.id,
    metadata: {
      app: "nexus",
      tier: "researcher",
      supabase_user_id: user.id,
      price_id: env("STRIPE_PRICE_RESEARCHER"),
    },
    subscription_data: {
      metadata: { app: "nexus", tier: "researcher", supabase_user_id: user.id },
    },
    allow_promotion_codes: true,
  };
  if (profile && profile.stripe_customer_id) params.customer = profile.stripe_customer_id;
  else if (user.email) params.customer_email = user.email;

  const { ok, data } = await stripePost(
    "checkout/sessions",
    params,
    `nexus-checkout-${user.id}-${Math.floor(Date.now() / 60000)}`
  );
  if (!ok || !data.url)
    return json(res, 502, { error: "stripe_error", detail: data.error?.message || "checkout failed" });
  return json(res, 200, { url: data.url });
};
