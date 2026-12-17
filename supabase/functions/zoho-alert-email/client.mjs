export const validMail = value => typeof value==='string' && value.length<=254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value);
export const regionHosts = Object.freeze({com:['accounts.zoho.com','mail.zoho.com'],eu:['accounts.zoho.eu','mail.zoho.eu'],in:['accounts.zoho.in','mail.zoho.in'],au:['accounts.zoho.com.au','mail.zoho.com.au'],jp:['accounts.zoho.jp','mail.zoho.jp'],ca:['accounts.zohocloud.ca','mail.zohocloud.ca']});
export function alertMessage(sender,recipient,priority){
 if(!validMail(sender)||!validMail(recipient)||!['high','urgent'].includes(priority))throw new Error('invalid config');
 return {fromAddress:sender,toAddress:recipient,subject:priority==='urgent'?'CAFCM — alerta urgente de e-mail':'CAFCM — novo alerta de e-mail',content:'O Radar CAFCM identificou uma mensagem que requer atenção. Acesse https://portal.cafcm.org.br/notificacoes para consultar o alerta e confirmar o contexto. Nenhum conteúdo da mensagem original foi encaminhado.',mailFormat:'plaintext'};
}
export async function refreshToken(config,fetcher=fetch){
 const hosts=regionHosts[config.region];if(!hosts)throw new Error('invalid region');
 const response=await fetcher(`https://${hosts[0]}/oauth/v2/token`,{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',client_id:config.clientId,client_secret:config.clientSecret,refresh_token:config.refreshToken}),redirect:'error',signal:AbortSignal.timeout(12000)});const body=await response.json();
 if(!response.ok||typeof body.access_token!=='string'||body.access_token.length<10)throw new Error('oauth not available');return body.access_token;
}
async function sendMessage(config,token,message,fetcher=fetch){
 if(message.fromAddress!==config.sender||!regionHosts[config.region]||!/^\d{1,30}$/.test(config.accountId))return 'failed';
 try{
   const response=await fetcher(`https://${regionHosts[config.region][1]}/api/accounts/${config.accountId}/messages`,{
     method:'POST',headers:{Authorization:`Zoho-oauthtoken ${token}`,'Content-Type':'application/json',Accept:'application/json'},
     body:JSON.stringify(message),redirect:'error',signal:AbortSignal.timeout(12000)
   });
   if(response.status===429){
     const delay=response.headers.get('retry-after')||'';
     const seconds=/^\d+$/.test(delay)?Number(delay):Math.ceil((Date.parse(delay)-Date.now())/1000);
     await response.body?.cancel();
     return {retryAfter:Math.min(86400,Math.max(0,seconds||0))};
   }
   const result=await response.json();
   if(response.ok&&Number(result?.status?.code)===200)return 'sent';
   return response.status>=500||response.status===408||response.ok?'uncertain':'failed';
 }catch{return 'uncertain';}
}

export async function sendAlert(config,token,job,fetcher=fetch){
 try{return await sendMessage(config,token,alertMessage(job.sender,job.recipient,job.priority),fetcher);}catch{return 'failed';}
}
export async function authorizeSender({clientId,clientSecret,code,sender},fetcher=fetch){
 if(!validMail(sender)||!sender.endsWith('@cafcm.org.br')||
 ![clientId,clientSecret,code].every(v=>typeof v==='string'&&v.length>=10&&v.length<=512))throw new Error('invalid credentials');
 const region='com',hosts=regionHosts[region];
 const response=await fetcher(`https://${hosts[0]}/oauth/v2/token`,{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:clientId,client_secret:clientSecret,code}),redirect:'error',signal:AbortSignal.timeout(12000)});
 const body=await response.json();
 if(!response.ok||typeof body.access_token!=='string'||body.access_token.length<10||typeof body.refresh_token!=='string'||body.refresh_token.length<10)throw new Error('authorization failed');
 const accounts=await fetcher(`https://${hosts[1]}/api/accounts`,{headers:{Authorization:`Zoho-oauthtoken ${body.access_token}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
 const data=await accounts.json();
 const match=Array.isArray(data.data)?data.data.find(a=>a.primaryEmailAddress===sender&&typeof a.accountId==='string'&&/^\d{1,30}$/.test(a.accountId)):null;
 if(!accounts.ok||!match)throw new Error('sender mismatch');
 return {config:{region,sender,clientId,clientSecret,refreshToken:body.refresh_token,accountId:match.accountId},token:body.access_token};
}
export async function sendSetupTest(config,token,recipient,fetcher=fetch){
 if(!validMail(config.sender)||!validMail(recipient))return 'failed';
 return sendMessage(config,token,{fromAddress:config.sender,toAddress:recipient,subject:'CAFCM — TESTE TÉCNICO DO RADAR',content:'Este é apenas um teste autorizado da integração de alertas do Portal CAFCM. Nenhum e-mail institucional foi encaminhado e nenhuma reclamação foi detectada neste teste.',mailFormat:'plaintext'},fetcher);
}
