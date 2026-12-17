import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {createClient} from 'npm:@supabase/supabase-js@2.115.0';
import {refreshToken,sendAlert,authorizeSender,sendSetupTest} from './client.mjs';
const env=(k:string)=>Deno.env.get(k)||'';
const admin=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
const origin='https://portal.cafcm.org.br';
const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-supabase-api-version','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
const json=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
async function configure(req:Request){
 if(req.headers.get('origin')!==origin)return json(403,{result:'unauthorized'});
 const jwt=(req.headers.get('authorization')||'').match(/^Bearer (.+)$/i)?.[1];
 if(!jwt)return json(401,{result:'unauthorized'});
 const {data:auth,error:authError}=await admin.auth.getUser(jwt);
 if(authError||!auth.user)return json(401,{result:'unauthorized'});
 const {data:target,error}=await admin.rpc('portal_zoho_sender_setup_target',{p_user:auth.user.id});
 if(error||!target)return json(403,{result:'not_allowed_or_already_active'});
 let body:any;try{
   if(Number(req.headers.get('content-length')||0)>4096)return json(413,{result:'invalid_input'});
   const reader=req.body?.getReader();if(!reader)return json(400,{result:'invalid_input'});
   let bytes=0;const chunks:Uint8Array[]=[];
   while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>4096){await reader.cancel();return json(413,{result:'invalid_input'});}chunks.push(value);}
   const raw=new Uint8Array(bytes);let offset=0;for(const part of chunks){raw.set(part,offset);offset+=part.length;}
   body=JSON.parse(new TextDecoder().decode(raw));
 }catch{return json(400,{result:'invalid_input'});}
 if(body?.mode!=='configure')return json(400,{result:'invalid_input'});
 let authorized;try{authorized=await authorizeSender({clientId:body.clientId,clientSecret:body.clientSecret,code:body.code,sender:target.sender});}catch{return json(400,{result:'oauth_rejected'});}
 // Test using refresh flow, not the short-lived token, before enabling delivery.
 let token;try{token=await refreshToken(authorized.config);}catch{return json(400,{result:'oauth_rejected'});}
 const test=await sendSetupTest(authorized.config,token,target.recipient);
 if(test!=='sent')return json(502,{result:test==='uncertain'?'test_uncertain':'test_failed'});
 const stored=await admin.rpc('portal_zoho_activate_sender',{p_user:auth.user.id,p_config:authorized.config,p_recipient:target.recipient});
 if(stored.error||!stored.data)return json(503,{result:'test_sent_activation_failed'});
 return json(200,{result:'active'});
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return json(405,{result:'method_not_allowed'});
 const secret=req.headers.get('x-zoho-alert-secret');
 if(!secret)return await configure(req);
 if(!/^[a-f0-9]{64}$/.test(secret))return json(401,{result:'unauthorized'});
 const {data:config,error:cfgError}=await admin.rpc('portal_zoho_dispatch_config',{p_secret:secret});
 if(cfgError||!config)return json(401,{result:'unauthorized_or_not_configured'});
 let token:string;try{token=await refreshToken(config);}catch{return json(503,{result:'oauth_unavailable'});}
 const {data,error}=await admin.rpc('portal_zoho_claim_emails',{p_sender:config.sender});
 if(error)return json(503,{result:'queue_unavailable'});
 const results=await Promise.all((data||[]).map(async(job:any)=>{const status=await sendAlert(config,token,job);const result=await admin.rpc('portal_zoho_complete_email',{p_job:job.job_id,p_lease:job.lease_token,p_status:status});return result.error||!result.data?'uncertain':status;}));
 return json(200,{claimed:results.length,sent:results.filter(x=>x==='sent').length,failed:results.filter(x=>x==='failed').length,uncertain:results.filter(x=>x==='uncertain').length});
});
