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

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!projectUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "La gestion des versements n'est pas configurée." }, 503);
  }

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Connexion administrateur requise." }, 401);
  const authClient = createClient(projectUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Session administrateur invalide." }, 401);
  if (authData.user.app_metadata?.role !== "admin") {
    return json({ error: "Accès réservé à l’administration." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Corps de requête invalide." }, 400);
  }

  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  if (body.action === "list") {
    const [earningsResult, payoutsResult] = await Promise.all([
      admin.from("event_earnings").select("*").order("event_title"),
      admin.from("payouts").select("*").order("created_at", { ascending: false }),
    ]);
    if (earningsResult.error || payoutsResult.error) {
      return json({ error: "Impossible de charger les versements." }, 500);
    }
    return json({ earnings: earningsResult.data || [], payouts: payoutsResult.data || [] });
  }

  if (body.action === "create") {
    if (typeof body.event_id !== "string" || !uuidPattern.test(body.event_id)) {
      return json({ error: "Événement invalide." }, 400);
    }
    const { data, error } = await admin.rpc("create_event_payout", { p_event_id: body.event_id });
    if (error) return json({ error: error.message }, 409);
    return json({ payout_id: data });
  }

  if (body.action === "start") {
    if (
      typeof body.payout_id !== "string" || !uuidPattern.test(body.payout_id) ||
      typeof body.method !== "string" || !body.method.trim() || body.method.length > 64 ||
      typeof body.reference !== "string" || !body.reference.trim() || body.reference.length > 200 ||
      (body.phone !== undefined && body.phone !== null && typeof body.phone !== "string")
    ) {
      return json({ error: "Méthode, numéro ou référence de versement invalide." }, 400);
    }
    const { error } = await admin.rpc("start_event_payout", {
      p_payout_id: body.payout_id,
      p_method: body.method,
      p_phone: typeof body.phone === "string" ? body.phone : null,
      p_reference: body.reference,
    });
    if (error) return json({ error: error.message }, 409);
    return json({ status: "in_progress" });
  }

  return json({ error: "Action de versement inconnue." }, 400);
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
