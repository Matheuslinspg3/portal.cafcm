import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {classifyMail,plainText} from '../supabase/functions/zoho-mail-webhook/classifier.mjs';
import {validToken,sha256Hex,verifyZohoSignature,parseZohoEvent,limitedBody} from '../supabase/functions/zoho-mail-webhook/security.mjs';
const cases=[
 ['Estou muito insatisfeito com a falta de retorno.',true,'complaint'],
 ['O atendimento deixou a desejar.',true,'complaint'],
 ['Ainda estamos sem resposta sobre o contrato.',true,'unresolved'],
 ['Já solicitei o documento várias vezes, continuamos aguardando a resposta.',true,'unresolved'],
 ['Solicito uma solução para a cobrança indevida.',true,'dispute'],
 ['Queremos cancelar nosso contrato.',true,'cancellation'],
 ['Vou acionar o Procon caso não resolvam.',true,'legal'],
 ['Relato de assédio no local de trabalho.',true,'safety'],
 ['Não estou insatisfeito, obrigado pelo ótimo atendimento.',false,'neutral'],
 ['Não temos reclamações, está tudo certo.',false,'neutral'],
 ['Gostaria de agendar reunião sobre contrato e pagamento.',false,'neutral'],
 ['Segue comprovante de pagamento.',false,'neutral'],
 ['Obrigado pelo retorno!',false,'neutral'],
 ['Não quero cancelar, desejo renovar.',false,'neutral'],
];
for(const [summary,alert,category] of cases) test(`Zoho: ${summary}`,()=>{const actual=classifyMail({summary});assert.equal(actual.alert,alert);assert.equal(actual.category,category);});
test('HTML and accents, not quotes',()=>{assert.equal(classifyMail({html:'<p>Obrigado, tudo certo.</p><blockquote>Estou insatisfeito</blockquote>'}).alert,false);assert.equal(classifyMail({html:'<div>Estamos insatisfeitos &amp; sem resposta.</div>'}).alert,true);assert.equal(plainText('&#xE7; &#227;'),'ç ã');});
test('urgent escalation warrants human attention',()=>assert.equal(classifyMail({summary:'Vou acionar o Procon.'}).priority,'urgent'));
test('system and forwarded messages do not alert',()=>{assert.equal(classifyMail({subject:'Resposta automática',summary:'Estou insatisfeito'}).alert,false);assert.equal(classifyMail({subject:'ENC: reclamação',summary:'Estou insatisfeito'}).alert,false);});
test('quoted reply does not re-alert',()=>assert.equal(classifyMail({summary:'Resolvido, obrigado.\n----- Mensagem original -----\nEstou insatisfeito.'}).alert,false));
test('HMAC validates original bytes and rejects tampering',async()=>{const secret='example-only-zoho-secret';const body=new TextEncoder().encode('{"subject":"Olá"}');const sig=createHmac('sha256',secret).update(body).digest('base64');assert.equal(await verifyZohoSignature(secret,body,sig),true);assert.equal(await verifyZohoSignature(secret,new TextEncoder().encode('{}'),sig),false);assert.equal(await verifyZohoSignature('invalid-secret',body,sig),false);assert.equal(await verifyZohoSignature(secret,body,null),false);});
test('preserves 19-digit Zoho ID without rounding and rejects stale events',()=>{const received=Date.now();const body=new TextEncoder().encode(`{"messageId":1560840837125110001,"receivedTime":${received},"subject":"teste","summary":"ok"}`);assert.equal(parseZohoEvent(body).messageId,'1560840837125110001');assert.equal(parseZohoEvent(new TextEncoder().encode(`{"messageId":"1","receivedTime":${received-90000000},"subject":"teste","summary":"ok"}`)),null);});
test('invalid payload and missing body cannot trigger',()=>{assert.equal(parseZohoEvent(new TextEncoder().encode('{}')),null);assert.throws(()=>parseZohoEvent(new TextEncoder().encode('oops')));});
test('token SHA-256 and payload limit',async()=>{assert.equal(validToken('a'.repeat(64)),true);assert.equal(validToken('a'.repeat(63)),false);assert.equal((await sha256Hex('token')).length,64);assert.rejects(limitedBody(new Request('https://example.com',{method:'POST',body:'abc'}),2),/large/);});

for (const [summary, expected] of [
  ['Já enviei o contrato assinado, obrigada.', 'neutral'],
  ['Já enviei o contrato, mas ainda não recebi resposta.', 'unresolved'],
  ['Sem reclamação, obrigado pelo atendimento.', 'neutral'],
  ['Não temos reclamações.', 'neutral'],
  ['Não tenho nada a reclamar.', 'neutral'],
  ['Não tenho reclamações do curso, mas a cobrança é indevida.', 'dispute'],
  ['Quero registrar uma queixa sobre o atendimento.', 'complaint'],
  ['Relato um conflito com o supervisor e solicito intervenção da gestão.', 'dispute'],
  ['Não houve conflito entre os participantes.', 'neutral'],
  ['Material da oficina de mediação de conflitos.', 'neutral'],
  ['Fui ameaçada no trabalho.', 'safety'],
  ['Não fui ameaçada.', 'neutral'],
]) {
  test('Radar: '+summary, () => {
    const decision = classifyMail({summary});
    assert.equal(decision.category, expected);
    assert.equal(decision.alert, expected !== 'neutral');
    if (expected === 'safety') assert.equal(decision.priority, 'urgent');
  });
}
