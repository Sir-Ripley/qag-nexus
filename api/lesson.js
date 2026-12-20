// GET /api/lesson?id=31 — gated lesson sections (2-5) for Researcher tier.
// Content lives in api/_lessons/*.json, which Vercel does not serve as
// static files; it is only returned after JWT + tier verification.
const fs = require("fs");
const path = require("path");
const { supabaseConfigured, json, userFromRequest, getProfile } = require("./_lib");

const ALLOWED = new Set(["11", "12", "13", "21", "22", "23", "31", "33", "34", "41"]);

module.exports = async (req, res) => {
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
  const id = String((req.query && req.query.id) || "");
  if (!ALLOWED.has(id)) return json(res, 404, { error: "unknown_lesson" });
  if (!supabaseConfigured()) return json(res, 503, { error: "not_configured" });

  const user = await userFromRequest(req);
  if (!user) return json(res, 401, { error: "sign_in_required" });

  const profile = await getProfile(user.id);
  if (!profile || profile.tier !== "researcher")
    return json(res, 403, { error: "researcher_required" });

  try {
    const file = path.join(__dirname, "_lessons", `${id}.json`);
    const content = JSON.parse(fs.readFileSync(file, "utf8"));
    return json(res, 200, content);
  } catch {
    return json(res, 404, { error: "content_missing" });
  }
};
