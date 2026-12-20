// POST /api/webhook — Stripe webhook for QAG Nexus.
// Register in Stripe: https://qag-nexus.vercel.app/api/webhook
// Events: checkout.session.completed, customer.subscription.updated,
//         customer.subscription.deleted, invoice.payment_failed
// Grants/revokes profiles.tier via the Supabase service role.
const { env, supabaseConfigured, json, updateProfile, verifyStripeSignature } = require("./_lib");

module.exports.config = { api: { bodyParser: false } };

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const raw = await readRaw(req);
  const secret = env("STRIPE_WEBHOOK_SECRET");
  if (!secret) return json(res, 503, { error: "webhook_not_configured" });
  if (!verifyStripeSignature(raw, req.headers["stripe-signature"], secret))
    return json(res, 400, { error: "bad_signature" });
  if (!supabaseConfigured()) return json(res, 503, { error: "supabase_not_configured" });

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json(res, 400, { error: "bad_json" });
  }

  const priceId = env("STRIPE_PRICE_RESEARCHER");
  const obj = event.data?.object || {};

  try {
    if (event.type === "checkout.session.completed") {
      const userId = obj.metadata?.supabase_user_id || obj.client_reference_id;
      const sessionPrice = obj.metadata?.price_id;
      if (userId && (!priceId || sessionPrice === priceId)) {
        const customer = typeof obj.customer === "string" ? obj.customer : obj.customer?.id;
        await updateProfile(
          { id: userId },
          { tier: "researcher", stripe_customer_id: customer || null }
        );
      }
    } else if (event.type === "customer.subscription.deleted") {
      const customerId = typeof obj.customer === "string" ? obj.customer : obj.customer?.id;
      if (customerId) await updateProfile({ stripe_customer_id: customerId }, { tier: "free" });
    } else if (event.type === "customer.subscription.updated") {
      const customerId = typeof obj.customer === "string" ? obj.customer : obj.customer?.id;
      const dead = ["canceled", "unpaid", "incomplete_expired"].includes(obj.status);
      if (customerId && dead)
        await updateProfile({ stripe_customer_id: customerId }, { tier: "free" });
      if (customerId && obj.status === "active" && obj.metadata?.app === "nexus")
        await updateProfile({ stripe_customer_id: customerId }, { tier: "researcher" });
    } else if (event.type === "invoice.payment_failed") {
      // Grace: Stripe retries automatically; tier drops on subscription
      // deletion/unpaid via the events above, not on first failure.
      console.error("nexus invoice payment failed", obj.id);
    }
  } catch (e) {
    console.error("nexus webhook handler error", e.message);
    return json(res, 500, { error: "handler_error" }); // Stripe will retry
  }
  return json(res, 200, { received: true });
};
