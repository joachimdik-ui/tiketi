import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const methods = new Set(["mpesa", "airtel", "orange", "afrimoney", "card"]);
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
    typeof body.method !== "string" || !methods.has(body.method) ||
    (body.phone !== null && body.phone !== undefined && typeof body.phone !== "string") ||
    (body.reference !== undefined && (typeof body.reference !== "string" || !/^TK-[0-9a-f-]{36}$/i.test(body.reference)))
  ) {
    return json({ error: "Commande ou mode de paiement invalide." }, 400);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const providerUrl = Deno.env.get("PAYMENT_PROVIDER_URL");
  const providerSecret = Deno.env.get("PAYMENT_PROVIDER_SECRET");
  const webhookSecret = Deno.env.get("PAYMENT_WEBHOOK_SECRET");
  const appOrigin = Deno.env.get("TIKETI_APP_ORIGIN");
  if (!projectUrl || !serviceRoleKey || !providerUrl || !providerSecret || !webhookSecret || !appOrigin) {
    return json({ error: "Le prestataire de paiement n'est pas configuré. Aucun montant n'a été débité." }, 503);
  }
  let trustedAppOrigin: URL;
  try {
    trustedAppOrigin = new URL(appOrigin);
    if (trustedAppOrigin.protocol !== "https:" || trustedAppOrigin.username || trustedAppOrigin.password) throw new Error("invalid origin");
  } catch {
    return json({ error: "L'adresse de retour de paiement n'est pas configurée de manière sécurisée." }, 503);
  }

  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let trustedProviderUrl: URL;
  try {
    trustedProviderUrl = new URL(providerUrl);
    if (trustedProviderUrl.protocol !== "https:" || trustedProviderUrl.username || trustedProviderUrl.password) throw new Error("invalid URL");
  } catch {
    return json({ error: "L'adresse du prestataire de paiement n'est pas configurée de manière sécurisée." }, 503);
  }
  const reference = typeof body.reference === "string" ? body.reference : `TK-${crypto.randomUUID()}`;
  const { data: attempt, error: attemptError } = await admin.rpc("start_ticket_payment", {
    p_order_id: body.order_id,
    p_method: body.method,
    p_phone: typeof body.phone === "string" ? body.phone : null,
    p_reference: reference,
  });
  if (attemptError || !attempt) {
    return json({ error: "Cette commande n'est plus payable. Vérifie son délai de réservation." }, 409);
  }

  let providerResponse: Response;
  try {
    providerResponse = await fetch(trustedProviderUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${providerSecret}`,
        "Content-Type": "application/json",
        "Idempotency-Key": reference,
      },
      body: JSON.stringify({
        reference,
        amount: attempt.amount,
        currency: attempt.currency,
        method: body.method,
        phone: attempt.phone,
        callback_url: `${projectUrl}/functions/v1/payment-webhook`,
        expires_at: attempt.expires_at,
        success_url: `${trustedAppOrigin.origin}/index.html?screen=payment-confirmation&id=${encodeURIComponent(body.order_id)}`,
        cancel_url: `${trustedAppOrigin.origin}/index.html?screen=payment&id=${encodeURIComponent(body.order_id)}`,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return json({
      reference,
      method: body.method,
      phone: attempt.phone,
      status: "pending",
      checkout_url: null,
      expires_at: attempt.expires_at,
      message: "La demande est en vérification. Patiente pendant la confirmation du prestataire.",
    }, 202);
  }

  if (!providerResponse.ok) {
    if (providerResponse.status >= 400 && providerResponse.status < 500) {
      await admin.rpc("fail_ticket_payment", { p_reference: reference });
      return json({ error: "Le prestataire a refusé la demande. Aucun montant n'a été débité." }, 402);
    }
    return json({
      reference,
      method: body.method,
      phone: attempt.phone,
      status: "pending",
      checkout_url: null,
      expires_at: attempt.expires_at,
      message: "La demande est en vérification. Patiente pendant la confirmation du prestataire.",
    }, 202);
  }

  let providerResult: Record<string, unknown>;
  try {
    providerResult = await providerResponse.json();
  } catch {
    return json({
      reference,
      method: body.method,
      phone: attempt.phone,
      status: "pending",
      checkout_url: null,
      expires_at: attempt.expires_at,
      message: "La demande est en vérification. Patiente pendant la confirmation du prestataire.",
    }, 202);
  }
  if (providerResult.status === "failed" || providerResult.status === "rejected") {
    await admin.rpc("fail_ticket_payment", { p_reference: reference });
    return json({ error: "Le prestataire a refusé la demande. Aucun montant n'a été débité." }, 402);
  }
  const checkoutUrl = typeof providerResult.checkout_url === "string" ? providerResult.checkout_url : null;
  if (body.method === "card" && !checkoutUrl) {
    return json({
      reference,
      method: body.method,
      phone: attempt.phone,
      status: "pending",
      checkout_url: null,
      expires_at: attempt.expires_at,
      message: "Le statut du paiement par carte est en vérification.",
    }, 202);
  }

  return json({
    reference,
    method: body.method,
    phone: attempt.phone,
    status: "pending",
    checkout_url: checkoutUrl,
    expires_at: attempt.expires_at,
  }, 202);
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
