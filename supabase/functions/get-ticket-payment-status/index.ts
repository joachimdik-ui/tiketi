import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Corps de requête invalide." }, 400);
  }
  if (
    typeof body.order_id !== "string" || !uuidPattern.test(body.order_id) ||
    typeof body.reference !== "string" || !/^TK-[0-9a-f-]{36}$/i.test(body.reference)
  ) {
    return json({ error: "Commande ou référence invalide." }, 400);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!projectUrl || !serviceRoleKey) return json({ error: "Service de paiement non configuré." }, 503);

  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await admin.from("payment_attempts")
    .select("reference,method,status,ticket_orders!inner(id,status,currency,total,expires_at)")
    .eq("reference", body.reference)
    .eq("order_id", body.order_id)
    .maybeSingle();
  if (error) return json({ error: "Impossible de vérifier le paiement." }, 500);
  if (!data) return json({ error: "Commande ou référence de paiement introuvable." }, 404);

  const order = Array.isArray(data.ticket_orders) ? data.ticket_orders[0] : data.ticket_orders;
  const status = data.status === "paid" ? "paid"
    : data.status === "failed" ? "failed"
    : order.status === "paid" ? "paid"
    : order.status === "failed" || order.status === "expired" ? order.status
    : "pending";
  return json({
    order_id: body.order_id,
    reference: data.reference,
    method: data.method,
    status,
    currency: order.currency,
    amount: order.total,
    expires_at: order.expires_at,
  });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
