import test from 'node:test';
import assert from 'node:assert/strict';
import { canViewZohoMessage, readZohoMessage, fillZohoMessage } from '../src/zoho/message.mjs';
import { matchingMailPhrases } from '../supabase/functions/zoho-mail-webhook/classifier.mjs';

const profile = {id:'owner', role:'cafcm_admin', department:'management', is_active:true};
const notification = {id:'notification', entity_type:'zoho_mail', recipient_id:profile.id};

test('Only the active management recipient sees the email action on Radar notifications', () => {
  assert.ok(canViewZohoMessage(notification, profile));
  assert.ok(canViewZohoMessage({...notification, is_read:true, status:'dismissed'}, profile));
  for (const change of [{id:'other'}, {role:'apprentice'}, {department:'finance'}, {is_active:false}]) {
    assert.equal(canViewZohoMessage(notification, {...profile, ...change}), false);
  }
  assert.equal(canViewZohoMessage({...notification, entity_type:'task'}, profile), false);
  assert.equal(canViewZohoMessage(notification, null), false);
});

test('The reader only requests the selected archive record without updating notification state', async () => {
  const calls = [];
  const supabase = {rpc: async (...args) => {calls.push(args);return {data:{body:'fixture'}};}};
  const data = await readZohoMessage(supabase, notification.id);
  assert.equal(data.body, 'fixture');
  assert.deepEqual(calls, [['portal_zoho_archive_read', {p_notification_id:'notification'}]]);
});

test('Missing or forbidden content cannot leak an RPC error or an old message', async () => {
  assert.equal(await readZohoMessage({rpc:async()=>({data:null})}, 'missing'), null);
  const forbidden = {rpc:async()=>({data:{body:'private'},error:{message:'private'}})};
  await assert.rejects(readZohoMessage(forbidden,'denied'), error =>
    error.message.includes('acesso') && !error.message.includes('private'));
});

test('The same text-only renderer handles summaries, truncation and untrusted markup', () => {
  const nodes = {};
  const root = {querySelector: key => nodes[key] ??= {}};
  const body = '<img src=x onerror=alert(1)>';
  fillZohoMessage(root,{body, subject:'<svg>', sender:'<script>', body_kind:'summary', truncated:true});
  assert.equal(nodes['[data-body]'].textContent,body);
  assert.equal(nodes['[data-subject]'].textContent,'<svg>');
  assert.match(nodes['[data-sender]'].textContent,/<script>/);
  assert.match(nodes['[data-source]'].textContent,/Resumo.*limitado/);
  fillZohoMessage(root,{body:'',subject:'',sender:'',body_kind:'text'});
  assert.doesNotMatch(nodes['[data-body]'].textContent,/img/);
  assert.match(nodes['[data-subject]'].textContent,/Sem assunto/);
});

test('Signals keep accents and case and use the sender’s own words', () => {
  assert.deepEqual(matchingMailPhrases({subject:'Reclamação',summary:'Sem resposta. Quero uma solução!'}),
    ['Reclamação','Sem resposta','Quero uma solução']);
  assert.deepEqual(matchingMailPhrases({summary:'Não estou insatisfeita. A cobrança é indevida.'}),
    ['cobrança é indevida']);
  assert.deepEqual(matchingMailPhrases({summary:'Fui ameaçada no trabalho.'}), ['Fui ameaçada']);
  assert.deepEqual(matchingMailPhrases({summary:'Estou insatisfeito e isso é inaceitável.'}), ['insatisfeito','inaceitável']);
  assert.deepEqual(matchingMailPhrases({summary:'É inaceitável.'}), ['inaceitável']);
});

test('No new signals are invented for neutral, negated, forwarded or quoted text', () => {
  for (const message of [
    {summary:'Não tenho reclamações.'}, {summary:'Bom dia.'},
    {subject:'ENC: reclamação',summary:'Estou insatisfeita.'},
    {summary:'Resolvido.\n----- Mensagem original -----\nEstou insatisfeito.'}
  ]) assert.deepEqual(matchingMailPhrases(message),[]);
});
