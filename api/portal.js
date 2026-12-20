// POST /api/portal — Stripe Customer Portal session for managing/cancelling
// the Researcher subscription. Requires signed-in session + known customer.
const {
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
  if (!profile || !profile.stripe_customer_id)
    return json(res, 409, { error: "no_billing_account" });

  const { ok, data } = await stripePost("billing_portal/sessions", {
    customer: profile.stripe_customer_id,
    return_url: `${siteUrl(req)}/research.html`,
  });
  if (!ok || !data.url)
    return json(res, 502, { error: "stripe_error", detail: data.error?.message || "portal failed" });
  return json(res, 200, { url: data.url });
};
