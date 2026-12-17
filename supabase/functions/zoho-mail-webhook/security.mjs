const enc = new TextEncoder();
export const validToken = t => /^[a-f0-9]{64}$/.test(t || '');
export async function sha256Hex(data) {return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof data==='string'?enc.encode(data):data)), b=>b.toString(16).padStart(2,'0')).join('');}
export async function verifyZohoSignature(secret, bytes, signature) {
  if (typeof secret !== 'string' || secret.length < 8 || secret.length > 512 || !/^[A-Za-z0-9+/]{43}=$/.test(signature || '')) return false;
  try {const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);const sig=Uint8Array.from(atob(signature),c=>c.charCodeAt(0));return await crypto.subtle.verify('HMAC',key,sig,bytes);} catch {return false;}
}
export async function limitedBody(req, max=512*1024) {
  const length=Number(req.headers.get('content-length')||0); if(length>max) throw new Error('large');
  if(!req.body) return new Uint8Array(); const reader=req.body.getReader();const chunks=[];let size=0;
  try {for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new Error('large');}chunks.push(value);}} finally {reader.releaseLock();}
  const result=new Uint8Array(size);let cursor=0;for(const c of chunks){result.set(c,cursor);cursor+=c.byteLength;}return result;
}
export function parseZohoEvent(bytes) {
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);const payload=JSON.parse(raw);
  if (!payload || typeof payload!=='object' || Array.isArray(payload)) return null;
  // Zoho messageId is often > MAX_SAFE_INTEGER: preserve its original decimal representation.
  // A trusted, signed provider payload supplies exactly one top-level messageId.
  const matches=[...raw.matchAll(/"messageId"\s*:\s*(?:"([0-9]{1,24})"|([0-9]{1,24})(?![0-9.]))/g)];
  if (matches.length!==1 || !['string','number'].includes(typeof payload.messageId)) return null;
  const messageId=matches[0][1]||matches[0][2];
  const received=Number(payload.receivedTime??payload.sentDateInGMT);
  if (!Number.isFinite(received)||received<0||received>Date.now()+300000||received<Date.now()-86400000) return null;
  if (typeof payload.subject!=='string' || (typeof payload.summary!=='string'&&typeof payload.html!=='string')) return null;
  return { sender:typeof payload.fromAddress==='string'?payload.fromAddress.slice(0,500):'', sourceTruncated: (typeof payload.html==='string'&&payload.html.length>250000)||(typeof payload.summary==='string'&&payload.summary.length>60000)||payload.subject.length>1000, messageId, receivedAt:new Date(received).toISOString(), subject:payload.subject.slice(0,1000), summary:typeof payload.summary==='string'?payload.summary.slice(0,60000):'', html:typeof payload.html==='string'?payload.html.slice(0,250000):'' };
}
