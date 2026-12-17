import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.115.0';
import { classifyMail } from './classifier.mjs';
import { archiveEvidence } from './archive.mjs';
import { validToken, sha256Hex, verifyZohoSignature, limitedBody, parseZohoEvent } from './security.mjs';
const server = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {auth:{persistSession:false,autoRefreshToken:false}});
const reply = (status:number, result:string) => new Response(JSON.stringify({result}), {status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
Deno.serve(async (req:Request)=>{
  if(req.method!=='POST') return reply(405,'method_not_allowed');
  const token = new URL(req.url).searchParams.get('key');
  if(!validToken(token)) return reply(401,'unauthorized');
  try {
    const tokenHash=await sha256Hex(token!);
    const {data:source,error} = await server.rpc('portal_zoho_webhook_source',{p_token_hash:tokenHash});
    if(error) return reply(503,'temporarily_unavailable');
    if(!source?.length) return reply(401,'unauthorized');
    const row=source[0];
    let bytes:Uint8Array;
    try {bytes=await limitedBody(req);} catch {return reply(413,'payload_too_large');}
    const signature=req.headers.get('x-hook-signature');
    if(!row.hook_secret){
      // Initial verified-by-token Zoho registration. It cannot generate an alert or overwrite an enrolled secret.
      const hookSecret=req.headers.get('x-hook-secret');
      if(!hookSecret||hookSecret.length<8||hookSecret.length>512||!row.can_register) return reply(401,'unauthorized');
      if(signature && !await verifyZohoSignature(hookSecret,bytes,signature)) return reply(401,'unauthorized');
      const {data:registered,error:registerError}=await server.rpc('portal_zoho_register',{p_token_hash:tokenHash,p_hook_secret:hookSecret});
      if(registerError) return reply(503,'temporarily_unavailable');
      return registered?reply(200,'registered'):reply(409,'already_registered');
    }
    if(!await verifyZohoSignature(row.hook_secret,bytes,signature)) return reply(401,'unauthorized');
    // Non-alert mail stays in memory only. Only qualifying alerts archive bounded text.
    let event;try{event=parseZohoEvent(bytes);}catch{return reply(400,'invalid_payload');}
    if(!event) return reply(200,'ignored');
    const decision=classifyMail(event);
    if(!decision.alert) return reply(200,'ignored');
    const {data,error:alertError}=await server.rpc('portal_zoho_record_alert_archive',{p_token_hash:tokenHash,p_message_hash:await sha256Hex(event.messageId),p_category:decision.category,p_priority:decision.priority,p_received_at:event.receivedAt,p_evidence:archiveEvidence(event)});
    if(alertError) return reply(503,'temporarily_unavailable');
    return reply(200,data?'alert_created':'ignored');
  }catch{return reply(503,'temporarily_unavailable');}
});
