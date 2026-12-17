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
export async function sendAlert(config,token,job,fetcher=fetch){
 if(job.sender!==config.sender||!regionHosts[config.region]||!/^\d{1,30}$/.test(config.accountId))return 'failed';
 try{const response=await fetcher(`https://${regionHosts[config.region][1]}/api/accounts/${config.accountId}/messages`,{method:'POST',headers:{'Authorization':`Zoho-oauthtoken ${token}`,'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(alertMessage(job.sender,job.recipient,job.priority)),redirect:'error',signal:AbortSignal.timeout(12000)});let result;try{result=await response.json();}catch{return 'uncertain';}if(response.ok&&Number(result?.status?.code)===200)return 'sent';return response.status>=500?'uncertain':'failed';}catch{return 'uncertain';}
}
