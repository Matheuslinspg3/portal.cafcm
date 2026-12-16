import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.115.0";
import webpush from "npm:web-push@3.6.7";
import { validPushEndpoint, validSubscription, pushPayload } from "./validation.mjs";

const SITE = "https://portal.cafcm.org.br";
const origins = new Set([SITE, ...(Deno.env.get("PORTAL_SITE_ORIGINS") || "").split(",").map(s => s.trim()).filter(Boolean)]);
const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const publicKey = Deno.env.get("PORTAL_PUSH_VAPID_PUBLIC_KEY") || "";
const privateKey = Deno.env.get("PORTAL_PUSH_VAPID_PRIVATE_KEY") || "";
const subject = Deno.env.get("PORTAL_PUSH_VAPID_SUBJECT") || "";
const dispatchSecret = Deno.env.get("PORTAL_PUSH_DISPATCH_SECRET") || "";
const configured = Boolean(publicKey && privateKey && subject && dispatchSecret.length >= 32);

function response(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origins.has(req.headers.get("origin") || "") ? req.headers.get("origin")! : SITE,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      Vary: "Origin",
    },
  });
}

async function secureEqual(actual: string, expected: string) {
  if (!expected || !actual || actual.length > 512) return false;
  const encode = new TextEncoder();
  const [a,b] = await Promise.all([crypto.subtle.digest("SHA-256",encode.encode(actual)), crypto.subtle.digest("SHA-256",encode.encode(expected))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let difference = 0; for (let i=0;i<x.length;i++) difference |= x[i]^y[i];
  return difference === 0;
}

async function requireStaff(req: Request) {
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!bearer) return null;
  const { data: { user }, error } = await admin.auth.getUser(bearer);
  if (error || !user) return null;
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("id,role,is_active").eq("id", user.id).maybeSingle();
  return !profileError && profile?.role === "cafcm_admin" && profile.is_active ? user.id : null;
}

type Subscription = { endpoint: string; p256dh: string; auth_key: string; id?: string };
async function deliver(sub: Subscription, type: "alert" | "test", urgency: string, tag: string) {
  if (!validPushEndpoint(sub.endpoint)) return 400;
  // Use web-push to encrypt/sign the payload, but native fetch to forbid redirects.
  const details = webpush.generateRequestDetails({
    endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key },
  }, pushPayload({ type, level: urgency, tag }), {
    vapidDetails: { subject, publicKey, privateKey }, TTL: 3600,
    urgency: urgency === "urgent" ? "high" : "normal",
    contentEncoding: "aes128gcm",
  });
  const headers = new Headers();
  for (const [key,value] of Object.entries(details.headers)) {
    if (key.toLowerCase() !== "content-length") headers.set(key, String(value));
  }
  const result = await fetch(details.endpoint, {
    method: "POST", headers, body: details.body ? new Uint8Array(details.body) : undefined,
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  await result.body?.cancel();
  return result.status;
}

type Job = Subscription & { job_id: string; lease: string; subscription_id: string; urgency: string; attempt: number };
async function dispatch(req: Request) {
  if (!configured) return response(req, { error: "Push não configurado." }, 503);
  if (!await secureEqual(req.headers.get("x-push-dispatch-secret") || "", dispatchSecret)) return response(req, { error: "Não autorizado." }, 401);
  const { data, error } = await admin.rpc("claim_portal_push_deliveries", { batch_size: 10 });
  if (error) return response(req, { error: "Não foi possível consultar a fila." }, 503);
  const jobs = (data || []) as Job[];
  const results = await Promise.all(jobs.map(async job => {
    let code = 0;
    try { code = await deliver(job, "alert", job.urgency, job.job_id); } catch { /* retry without logging subscription or payload */ }
    const accepted = code >= 200 && code < 300;
    if (code === 404 || code === 410) {
      const { error } = await admin.from("portal_push_subscriptions").delete().eq("id", job.subscription_id);
      if (error) return "error";
      return "expired";
    }
    const retry = !accepted && (code === 0 || code === 429 || code >= 500) && job.attempt < 5;
    const { error: updateError } = await admin.from("portal_push_deliveries").update({
      status: accepted ? "sent" : retry ? "queued" : "failed",
      available_at: new Date(Date.now() + Math.min(3600,60 * 2 ** job.attempt)*1000).toISOString(),
      last_error: accepted ? null : code ? `HTTP ${code}` : "network",
      sent_at: accepted ? new Date().toISOString() : null,
      lease_token: null,
    }).eq("id",job.job_id).eq("lease_token",job.lease);
    if (updateError) return "error";
    return accepted ? "accepted" : retry ? "retry" : "failed";
  }));
  return response(req,{ claimed: jobs.length, accepted: results.filter(x=>x === "accepted").length, retried: results.filter(x=>x === "retry").length, failed: results.filter(x=>x === "failed" || x === "error").length });
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return response(req, {});
  if (req.method !== "POST") return response(req, { error: "Método inválido." }, 405);
  try {
    if (Number(req.headers.get("content-length") || 0) > 16384) return response(req,{ error: "Requisição muito grande." },413);
    const raw = await req.text();
    if (raw.length > 16384) return response(req,{ error: "Requisição muito grande." },413);
    let input;
    try { input = JSON.parse(raw); } catch { return response(req,{ error: "JSON inválido." },400); }
    if (!input || typeof input !== "object") return response(req,{ error: "Requisição inválida." },400);
    if (input.action === "dispatch") return await dispatch(req);
    const suppliedOrigin = req.headers.get("origin");
    if (suppliedOrigin && !origins.has(suppliedOrigin)) return response(req,{error:"Origem não permitida."},403);
    const userId = await requireStaff(req);
    if (!userId) return response(req,{ error:"Acesso restrito à equipe CAFCM ativa." },403);

    if (input.action === "config") return response(req,{ enabled:configured, publicKey:configured ? publicKey : null });
    if (input.action === "subscribe") {
      if (!configured) return response(req,{ error:"Push ainda não configurado." },503);
      const sub = input.subscription;
      if (!validSubscription(sub)) return response(req,{ error:"Inscrição de dispositivo inválida." },400);
      // Ignore any client-supplied user ID. Never transfer an endpoint to another account.
      const { data: existing, error: readError } = await admin.from("portal_push_subscriptions").select("id,user_id").eq("endpoint",sub.endpoint).maybeSingle();
      if (readError) return response(req,{ error:"Não foi possível cadastrar o dispositivo." },503);
      if (existing && existing.user_id !== userId) return response(req,{ error:"Dispositivo vinculado a outro usuário; reative após sair da conta anterior." },409);
      const record = { user_id:userId, endpoint:sub.endpoint, p256dh:sub.keys.p256dh, auth_key:sub.keys.auth, updated_at:new Date().toISOString() };
      const write = existing ? await admin.from("portal_push_subscriptions").update(record).eq("id",existing.id).eq("user_id",userId)
        : await admin.from("portal_push_subscriptions").insert(record);
      if (write.error) return response(req,{ error:"Não foi possível cadastrar o dispositivo." },503);
      return response(req,{ subscribed:true });
    }
    if (!["status","unsubscribe","test"].includes(input.action) || !validPushEndpoint(input.endpoint)) return response(req,{ error:"Ação ou dispositivo inválido." },400);
    const query = admin.from("portal_push_subscriptions");
    if (input.action === "unsubscribe") {
      const { error } = await query.delete().eq("user_id",userId).eq("endpoint",input.endpoint);
      return error ? response(req,{ error:"Não foi possível remover o dispositivo." },503) : response(req,{ subscribed:false });
    }
    const { data: own, error } = await query.select("id,endpoint,p256dh,auth_key").eq("user_id",userId).eq("endpoint",input.endpoint).maybeSingle();
    if (error) return response(req,{ error:"Não foi possível consultar o dispositivo." },503);
    if (input.action === "status") return response(req,{ subscribed:Boolean(own) });
    if (!own || !configured) return response(req,{ error:"Ative as notificações primeiro." },409);
    const now = new Date();
    const { data: allowed, error: limitError } = await admin.from("portal_push_subscriptions").update({last_test_at:now.toISOString()})
      .eq("id",own.id).eq("user_id",userId).or(`last_test_at.is.null,last_test_at.lt.${new Date(now.getTime()-60000).toISOString()}`).select("id").maybeSingle();
    if (limitError) return response(req,{ error:"Não foi possível enviar o teste." },503);
    if (!allowed) return response(req,{ error:"Aguarde um minuto para enviar outro teste." },429);
    let code=0; try { code = await deliver(own,"test","high","cafcm-test"); } catch { /* generic failure */ }
    if ([404,410].includes(code)) await admin.from("portal_push_subscriptions").delete().eq("id",own.id).eq("user_id",userId);
    return code >= 200 && code < 300 ? response(req,{ accepted:true }) : response(req,{ error:"O serviço de push não aceitou o teste. Reative o dispositivo e tente novamente." },502);
  } catch {
    return response(req,{ error:"Serviço de notificações temporariamente indisponível." },503);
  }
});
