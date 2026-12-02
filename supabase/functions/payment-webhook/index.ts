import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-provider-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const webhookSecret = Deno.env.get("PAYMENT_WEBHOOK_SECRET");
  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!webhookSecret || !projectUrl || !serviceRoleKey) {
    return json({ error: "Webhook de paiement non configuré." }, 503);
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-provider-signature") || "";
  if (!(await verifySignature(rawBody, signature, webhookSecret))) {
    return json({ error: "Signature invalide." }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: "Corps de requête invalide." }, 400);
  }
  if (
    typeof payload.reference !== "string" ||
    typeof payload.status !== "string" ||
    !["paid", "failed", "expired"].includes(payload.status)
  ) {
    return json({ error: "Notification de paiement invalide." }, 400);
  }

  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let status = payload.status;
  let result: Record<string, unknown> | null = null;
  let paymentFee: string | null = null;
  if (status === "paid") {
    if (
      (typeof payload.amount !== "string" && typeof payload.amount !== "number") ||
      typeof payload.currency !== "string" ||
      typeof payload.transaction_id !== "string" || payload.transaction_id.length > 200
    ) {
      return json({ error: "Données de paiement incomplètes." }, 400);
    }
    if (payload.payment_fee !== undefined && payload.payment_fee !== null) {
      if (
        (typeof payload.payment_fee !== "string" && typeof payload.payment_fee !== "number") ||
        !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(String(payload.payment_fee))
      ) {
        return json({ error: "Frais de paiement invalides." }, 400);
      }
      paymentFee = String(payload.payment_fee);
    }
    const { data, error } = await admin.rpc("confirm_ticket_payment", {
      p_reference: payload.reference,
      p_amount: String(payload.amount),
      p_currency: payload.currency,
      p_provider_transaction_id: payload.transaction_id,
    });
    if (error) return json({ error: "La confirmation n'a pas pu être appliquée." }, 409);
    result = data as Record<string, unknown>;
    if (paymentFee !== null) {
      const { error: feeError } = await admin.rpc("record_payment_fee", {
        p_reference: payload.reference,
        p_payment_fee: paymentFee,
      });
      if (feeError) return json({ error: "Les frais du paiement n'ont pas pu être enregistrés." }, 409);
    }
  } else {
    const { data, error } = await admin.rpc("fail_ticket_payment", { p_reference: payload.reference });
    if (error) return json({ error: "La mise à jour du paiement a échoué." }, 409);
    result = data as Record<string, unknown>;
    if (result.status === "paid") status = "paid";
  }

  const orderId = typeof result?.order_id === "string" ? result.order_id : null;
  if (!orderId) return json({ error: "Commande de paiement introuvable." }, 404);
  const { data: order, error: orderError } = await admin
    .from("ticket_orders")
    .select("event_id")
    .eq("id", orderId)
    .single();
  if (orderError || !order?.event_id) return json({ error: "Événement de paiement introuvable." }, 404);
  const broadcast = (topic: string, event: string, broadcastPayload: Record<string, unknown>) =>
    new Promise<void>((resolve) => {
      const channel = admin.channel(topic, { config: { broadcast: { self: false } } });
      let completed = false;
      let timeout: ReturnType<typeof setTimeout>;
      const finish = async () => {
        if (completed) return;
        completed = true;
        clearTimeout(timeout);
        try {
          await admin.removeChannel(channel);
        } catch (error) {
          console.warn(`Realtime channel cleanup failed for ${topic}.`, error);
        }
        resolve();
      };
      timeout = setTimeout(() => void finish(), 4000);
      channel.subscribe(async (state) => {
        if (state !== "SUBSCRIBED" || completed) return;
        try {
          const sendStatus = await channel.send({
            type: "broadcast",
            event,
            payload: broadcastPayload,
          });
          if (sendStatus !== "ok") console.warn(`Realtime broadcast failed for ${topic}.`);
        } catch (error) {
          console.warn(`Realtime broadcast failed for ${topic}.`, error);
        } finally {
          await finish();
        }
      });
    });
  const broadcasts = [
    broadcast(`order:${orderId}`, "payment-status", { status, reference: payload.reference }),
  ];
  if (status === "paid") {
    broadcasts.push(broadcast(`event-earnings:${order.event_id}`, "earnings-updated", { event_id: order.event_id }));
  }
  await Promise.all(broadcasts);
  return json({ received: true });
});

async function verifySignature(body: string, signature: string, secret: string) {
  const normalized = signature.replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(normalized.match(/.{2}/g) || [], (pair) => parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(body));
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
