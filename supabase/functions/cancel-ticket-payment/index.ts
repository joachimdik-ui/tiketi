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
  const cancelUrl = Deno.env.get("PAYMENT_PROVIDER_CANCEL_URL");
  const providerSecret = Deno.env.get("PAYMENT_PROVIDER_SECRET");
  if (!projectUrl || !serviceRoleKey || !cancelUrl || !providerSecret) {
    return json({ error: "L'annulation sécurisée de la demande n'est pas configurée." }, 503);
  }
  let trustedCancelUrl: URL;
  try {
    trustedCancelUrl = new URL(cancelUrl);
    if (trustedCancelUrl.protocol !== "https:" || trustedCancelUrl.username || trustedCancelUrl.password) throw new Error("invalid URL");
  } catch {
    return json({ error: "L'adresse d'annulation du prestataire n'est pas configurée de manière sécurisée." }, 503);
  }

  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: attempt, error: attemptError } = await admin.from("payment_attempts")
    .select("status")
    .eq("order_id", body.order_id)
    .eq("reference", body.reference)
    .maybeSingle();
  if (attemptError) return json({ error: "Impossible de vérifier la demande de paiement." }, 500);
  if (!attempt) return json({ error: "Commande ou référence de paiement introuvable." }, 404);
  if (attempt.status === "paid") return json({ status: "paid", reference: body.reference });
  if (attempt.status !== "pending") return json({ status: attempt.status, reference: body.reference });

  let providerResponse: Response;
  try {
    providerResponse = await fetch(trustedCancelUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${providerSecret}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `cancel-${body.reference}`,
      },
      body: JSON.stringify({ order_id: body.order_id, reference: body.reference }),
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return json({ error: "Impossible de vérifier l'annulation auprès du prestataire. La demande reste active." }, 502);
  }
  if (!providerResponse.ok) {
    return json({ error: "Le prestataire n'a pas confirmé l'annulation. La demande reste active." }, 409);
  }

  let providerResult: Record<string, unknown>;
  try {
    providerResult = await providerResponse.json();
  } catch {
    return json({ error: "Réponse d'annulation invalide. La demande reste active." }, 502);
  }
  if (providerResult.status !== "cancelled" || providerResult.reference !== body.reference) {
    return json({ error: "Le prestataire n'a pas confirmé l'annulation. La demande reste active." }, 409);
  }

  const { data, error } = await admin.rpc("cancel_ticket_payment", {
    p_order_id: body.order_id,
    p_reference: body.reference,
  });
  if (error || !data) return json({ error: "Impossible d'enregistrer l'annulation." }, 409);
  return json({ status: data.status, reference: body.reference });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
