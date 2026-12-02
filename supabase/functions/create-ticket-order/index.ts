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
    typeof body.event_id !== "string" || !uuidPattern.test(body.event_id) ||
    typeof body.category_id !== "string" || !uuidPattern.test(body.category_id) ||
    typeof body.quantity !== "number" || !Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > 10 ||
    typeof body.email !== "string" || typeof body.phone !== "string"
  ) {
    return json({ error: "Événement, catégorie, quantité ou coordonnées invalides." }, 400);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!projectUrl || !serviceRoleKey) {
    return json({ error: "Le service de réservation n'est pas configuré." }, 503);
  }

  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await admin.rpc("create_ticket_order", {
    p_event_id: body.event_id,
    p_category_id: body.category_id,
    p_quantity: body.quantity,
    p_email: body.email,
    p_phone: body.phone,
  });
  if (error) {
    const messages: Record<string, string> = {
      INVALID_QUANTITY: "La quantité doit être comprise entre 1 et 10.",
      INVALID_EMAIL: "Adresse e-mail invalide.",
      INVALID_PHONE: "Numéro de téléphone invalide.",
      CATEGORY_NOT_FOUND: "Cette catégorie de billet est introuvable.",
      EVENT_NOT_AVAILABLE: "Cet événement n'est pas disponible à la vente.",
      INSUFFICIENT_STOCK: "Le stock de cette catégorie est insuffisant.",
    };
    const safeMessage = messages[error.message] || "Impossible de réserver ces billets pour le moment.";
    return json({ error: safeMessage }, error.code === "22023" ? 400 : 500);
  }

  return json({ order: data }, 201);
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
