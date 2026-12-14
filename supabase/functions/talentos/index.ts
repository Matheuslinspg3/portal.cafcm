import { createClient } from "npm:@supabase/supabase-js@2.115.0";
import { attribution, MAX_PDF, SLUG, validateFields, validPdf } from "./intake.mjs";

const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secret, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const resumes = admin.storage.from("cafcm-recruitment");
const origins = new Set(["https://portal.cafcm.org.br", ...(Deno.env.get("TALENT_ORIGINS") || "").split(",").map(s => s.trim()).filter(Boolean)]);

async function readBody(request: Request, limit: number) {
  if (!request.body || Number(request.headers.get("content-length")) > limit) return null;
  const chunks: BlobPart[] = [];
  let length = 0;
  for await (const chunk of request.body) {
    length += chunk.length;
    if (length > limit) return null;
    chunks.push(chunk.slice());
  }
  return new Response(new Blob(chunks), { headers: { "Content-Type": request.headers.get("content-type")! } });
}

async function allowed(request: Request, upload: boolean) {
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const bytes = new TextEncoder().encode(secret + ":" + upload + ":" + ip);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const { data, error } = await admin.rpc("talent_rate_limit", {
    p_key: Array.from(hash, b => b.toString(16).padStart(2, "0")).join(""), p_max: upload ? 30 : 180,
  });
  if (error) throw error;
  return data;
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") || "";
  if (!origins.has(origin) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return new Response(null, { status: 403 });
  }
  const headers = {
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "apikey, content-type", "Cache-Control": "no-store", Vary: "Origin",
  };
  const reply = (status: number, body: object = {}) => Response.json(body, { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply(405);

  const type = request.headers.get("content-type") || "";
  const upload = type.startsWith("multipart/form-data;");
  if (!upload && !type.startsWith("application/json")) return reply(415);
  try {
    if (!await allowed(request, upload)) return reply(429);
    const body = await readBody(request, upload ? MAX_PDF + 16384 : 8192);
    if (!body) return reply(413);
    if (!upload) {
      const input = await body.json().catch(() => null);
      if (!input || !(input.slug === null || (typeof input.slug === "string" &&
          input.slug.length >= 2 && input.slug.length <= 80 && SLUG.test(input.slug)))) return reply(400);
      const { data, error } = await admin.rpc("talent_open", { p_slug: input.slug, p_utm: attribution(input.utm) });
      if (error) throw error;
      return data ? reply(200, data) : reply(404);
    }

    const form = await body.formData().catch(() => null);
    if (!form) return reply(400);
    const fields = validateFields(form);
    const ticket = String(form.get("viewId"));
    if (!fields || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ticket)) return reply(400);
    const file = form.get("resume");
    if (!(file instanceof File) || !await validPdf(file)) return reply(422);

    const { data: view, error: lookupError } = await admin.from("talent_views")
      .select("id,talent_registrations(view_id)").eq("id", ticket)
      .gte("viewed_at", new Date(Date.now() - 86400000).toISOString()).maybeSingle();
    if (lookupError) throw lookupError;
    if (!view) return reply(410);
    const prior = view.talent_registrations;
    if (Array.isArray(prior) ? prior.length : prior) return reply(200, { received: true });

    const path = "talentos/" + ticket + "/" + crypto.randomUUID() + ".pdf";
    const { error: uploadError } = await resumes.upload(path, file, { contentType: "application/pdf", upsert: false });
    if (uploadError) throw uploadError;
    const { data: result, error } = await admin.rpc("talent_register", {
      p_view: ticket, p_fields: fields, p_path: path, p_size: file.size,
    });
    if (error || result !== "saved") {
      // A timed-out transaction may have committed. Never remove a linked résumé.
      if (error) {
        const check = await admin.from("candidate_documents").select("id").eq("storage_path", path).maybeSingle();
        if (check.error) throw check.error;
        if (check.data) return reply(200, { received: true });
      }
      const cleanup = await resumes.remove([path]);
      if (cleanup.error) console.error("talentos: falha na remoção de upload não vinculado");
      if (error) throw error;
      if (result !== "received") return reply(410);
    }
    return reply(200, { received: true });
  } catch {
    console.error("talentos: falha ao processar solicitação");
    return reply(503);
  }
});
