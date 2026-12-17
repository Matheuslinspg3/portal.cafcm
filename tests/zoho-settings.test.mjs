import {test} from 'node:test';import assert from 'node:assert/strict';import {institutionalEmail,mailboxStatus,zohoSettingsMarkup} from '../src/zoho/settings.mjs';
test('only CAFCM institutional addresses',()=>{assert.equal(institutionalEmail(' RH@cafcm.org.br '),true);assert.equal(institutionalEmail('rh@cafcm.org.br.evil.net'),false);assert.equal(institutionalEmail('rebadri@gmail.com'),false);});
test('mailbox state distinguishes pending, paired and paused',()=>{assert.equal(mailboxStatus({enabled:false}),'Não conectada');assert.equal(mailboxStatus({enabled:true,enrollment_expires_at:'2030-01-01T00:00:00Z'},0),'Aguardando Zoho');assert.equal(mailboxStatus({enabled:true,registered_at:'2026-12-17'}),'Conectada');assert.equal(mailboxStatus({enabled:false,registered_at:'2026-12-17'}),'Pausada');});
test('admin section is accessible and contains no secrets',()=>{assert.match(zohoSettingsMarkup(),/data-zoho-settings/);assert.doesNotMatch(zohoSettingsMarkup(),/token_hash|hook_secret/);});
import {alertMessage,sendAlert,refreshToken} from '../supabase/functions/zoho-alert-email/client.mjs';
test('email alert contains no original content, precise recipient only',()=>{const x=alertMessage('sender@cafcm.org.br','approved@example.org','urgent');assert.equal(x.toAddress,'approved@example.org');assert.match(x.subject,/urgente/);assert.match(x.content,/portal.cafcm.org.br/);assert.throws(()=>alertMessage('sender@cafcm.org.br','a@example.org,b@example.org','urgent'));});
test('provider sends only from configured account; ambiguous failures not retried',async()=>{const cfg={sender:'sender@cafcm.org.br',region:'com',accountId:'1234'};let attempted=0;const job={sender:cfg.sender,recipient:'approved@example.org',priority:'high'};assert.equal(await sendAlert(cfg,'fake',job,async()=>{attempted++;return new Response(JSON.stringify({status:{code:200}}),{status:200});}),'sent');assert.equal(attempted,1);assert.equal(await sendAlert(cfg,'fake',{...job,sender:'other@cafcm.org.br'},async()=>{throw Error('must not call');}),'failed');assert.equal(await sendAlert(cfg,'fake',job,async()=>{throw Error('timeout');}),'uncertain');});
test('OAuth uses only fixed regional hosts and refresh parameters',async()=>{const cfg={region:'com',clientId:'test',clientSecret:'test',refreshToken:'test'};assert.equal(await refreshToken(cfg,async(u,o)=>{assert.equal(u,'https://accounts.zoho.com/oauth/v2/token');assert.equal(o.body.get('grant_type'),'refresh_token');return new Response(JSON.stringify({access_token:'synthetic-test-token'}),{status:200});}),'synthetic-test-token');await assert.rejects(refreshToken({...cfg,region:'evil.net'},async()=>{throw Error('must not call');}));});
import {authorizeSender,sendSetupTest} from '../supabase/functions/zoho-alert-email/client.mjs';
import {senderSetupMarkup} from '../src/zoho/sender.mjs';
test('sender authorization confirms exact primary mailbox and restricted fixed endpoints',async()=>{
 const input={clientId:'synthetic-client-id',clientSecret:'synthetic-secret',code:'synthetic-code',sender:'presidente@cafcm.org.br'};
 const fake=async(url,opts)=>{
  if(url==='https://accounts.zoho.com/oauth/v2/token'){assert.equal(opts.body.get('grant_type'),'authorization_code');assert.equal(opts.body.get('code'),input.code);return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh'});}
  assert.equal(url,'https://mail.zoho.com/api/accounts');return Response.json({data:[{primaryEmailAddress:input.sender,accountId:'123456789123456789'}]});
 };
 const {config}=await authorizeSender(input,fake);assert.equal(config.accountId,'123456789123456789');
 await assert.rejects(authorizeSender({...input,sender:'other@cafcm.org.br'},fake));
 await assert.rejects(authorizeSender({...input,sender:'outside@example.org'},fake));
});
test('setup test is labeled and sends no original mail',async()=>{
 const config={region:'com',sender:'presidente@cafcm.org.br',accountId:'123'};
 assert.equal(await sendSetupTest(config,'synthetic-access','recipient@example.org',async(url,opts)=>{const msg=JSON.parse(opts.body);assert.match(msg.subject,/TESTE TÉCNICO/);assert.match(msg.content,/apenas um teste/);assert.equal(msg.toAddress,'recipient@example.org');return Response.json({status:{code:200}});}), 'sent');
});
test('sender setup hides configured state and masks credentials',()=>{
 const cfg={can_configure_sender:true,email_sender:'presidente@cafcm.org.br',email_recipient:'recipient@example.org',email_enabled:false};
 assert.equal(senderSetupMarkup({...cfg,can_configure_sender:false}),'');
 assert.equal(senderSetupMarkup({...cfg,can_configure_sender:undefined}),'');
 assert.match(senderSetupMarkup(cfg),/type="password"/);assert.match(senderSetupMarkup(cfg),/ZohoMail.messages.CREATE,ZohoMail.accounts.READ/);assert.equal(senderSetupMarkup({...cfg,email_enabled:true}),'');
});

import {dispatchEmails} from '../supabase/functions/zoho-alert-email/dispatch.mjs';
const senderConfig={sender:'test@cafcm.org.br',region:'com',accountId:'123'};
const pendingJob={job_id:'job',lease_token:'lease',sender:senderConfig.sender,recipient:'test@example.org',priority:'high'};
function queue(jobs=[pendingJob],retryStatus='queued'){
 const calls=[];
 return {calls,async rpc(name,args){
   calls.push({name,args});
   if(name==='portal_zoho_claim_emails')return {data:jobs};
   if(name==='portal_zoho_retry_email')return {data:retryStatus};
   return {data:name==='portal_zoho_complete_email'};
 }};
}
test('idle queue does not consume an OAuth refresh',async()=>{
 const db=queue([]);let calls=0;
 assert.equal((await dispatchEmails(db,senderConfig,async()=>{calls++;})).claimed,0);
 assert.equal(calls,0);
});
test('failed refresh retries without submitting mail and respects the database cap',async()=>{
 const db=queue([pendingJob],'failed');let calls=0;
 const stats=await dispatchEmails(db,senderConfig,async()=>{calls++;throw Error('offline');});
 assert.equal(calls,1);assert.equal(stats.failed,1);
 assert.deepEqual(db.calls[1],{name:'portal_zoho_retry_email',args:{p_job:'job',p_lease:'lease',p_wait_seconds:0}});
});
for(const [status,expected] of [[429,'queued'],[500,'uncertain'],[408,'uncertain'],[403,'failed'],[200,'sent']]){
 test('Zoho dispatch HTTP '+status,async()=>{
   const db=queue();let sends=0;
   const stats=await dispatchEmails(db,senderConfig,async url=>{
     if(url.endsWith('/token'))return Response.json({access_token:'synthetic-token'});
     sends++;
     return Response.json({status:{code:status}},{status,headers:{'Retry-After':'777'}});
   });
   assert.equal(sends,1);assert.equal(stats[expected],1);
   assert.equal(db.calls.length,2);
   if(status===429)assert.equal(db.calls[1].args.p_wait_seconds,777);
   else assert.equal(db.calls[1].args.p_status,expected);
 });
}
test('uncertain completion is never resubmitted',async()=>{
 const db=queue();const rpc=db.rpc.bind(db);
 db.rpc=(name,args)=>name==='portal_zoho_complete_email'?Promise.reject(Error('offline')):rpc(name,args);
 const stats=await dispatchEmails(db,senderConfig,async url=>Response.json(url.endsWith('/token')?{access_token:'synthetic-token'}:{status:{code:200}}));
 assert.equal(stats.uncertain,1);assert.equal(db.calls.length,1);
});
