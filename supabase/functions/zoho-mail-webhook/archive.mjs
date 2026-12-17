import {plainText} from './classifier.mjs';
const clean=value=>String(value??'').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g,'').replace(/[\uD800-\uDFFF]/gu,'\uFFFD');
export function archiveEvidence(event){
 const full=clean(event.html?plainText(event.html):event.summary);
 return {sender:clean(event.sender).slice(0,500),subject:clean(event.subject).slice(0,1000),body:clean(full.slice(0,60000)),body_kind:event.html?'text':'summary',truncated:Boolean(event.sourceTruncated)||full.length>60000};
}
