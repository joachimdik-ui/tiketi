import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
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
  if (!projectUrl || !serviceRoleKey) return json({ error: "Service de billets non configuré." }, 503);
  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: attempt, error: attemptError } = await admin.from("payment_attempts")
    .select("status,ticket_orders!inner(id,status)")
    .eq("reference", body.reference)
    .eq("order_id", body.order_id)
    .maybeSingle();
  if (attemptError) return json({ error: "Impossible de vérifier le paiement." }, 500);
  if (!attempt) return json({ error: "Commande ou référence introuvable." }, 404);
  const order = Array.isArray(attempt.ticket_orders) ? attempt.ticket_orders[0] : attempt.ticket_orders;
  if (attempt.status !== "paid" || order.status !== "paid") {
    return json({ error: "Les billets seront disponibles après confirmation du paiement." }, 409);
  }

  const { data: rows, error: ticketsError } = await admin.from("tickets")
    .select("ticket_code,category_name,currency,paid_amount,events!inner(title,event_date,venue)")
    .eq("order_id", body.order_id)
    .order("created_at", { ascending: true });
  if (ticketsError) return json({ error: "Impossible de charger les billets." }, 500);
  const tickets = rows.map((row) => {
    const event = Array.isArray(row.events) ? row.events[0] : row.events;
    return {
      ticket_code: row.ticket_code,
      category_name: row.category_name,
      currency: row.currency,
      paid_amount: row.paid_amount,
      event_title: event.title,
      event_date: event.event_date,
      venue: event.venue,
    };
  });
  return json({ tickets });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
