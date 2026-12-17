import {senderSetupMarkup,mountSenderSetup} from './sender.mjs';
import {zohoArchiveMarkup,mountZohoArchive} from './archive.mjs';
const categories = [['complaint','Insatisfação e reclamações'],['unresolved','Falta de retorno ou problema não resolvido'],['dispute','Contestação e cobrança indevida'],['cancellation','Intenção de cancelar'],['legal','Escalada jurídica'],['safety','Relato grave']];
const escape = s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const institutionalEmail = value => /^[a-z0-9._%+-]+@cafcm\.org\.br$/i.test(String(value).trim()) && String(value).trim().length<=254;
export function mailboxStatus(row, now=Date.now()) {
  if(row.registered_at) return row.enabled?'Conectada':'Pausada';
  if(row.enabled && Date.parse(row.enrollment_expires_at)>now) return 'Aguardando Zoho';
  return 'Não conectada';
}
export function zohoSettingsMarkup(){return `<section class="card" data-zoho-settings style="margin-bottom:16px"><div class="section-head"><h2>Radar de e-mails — Zoho Mail</h2></div><p class="muted-note" data-zoho-message role="status">Carregando configuração…</p><div data-zoho-panel></div>${zohoArchiveMarkup()}</section>`;}
export async function mountZohoSettings(root,supabase){
 if(!root)return;
 mountZohoArchive(root.querySelector('[data-zoho-archive]'),supabase);
 const panel=root.querySelector('[data-zoho-panel]'), status=root.querySelector('[data-zoho-message]');
 const rpc=async(name,args={})=>{const {data,error}=await supabase.rpc(name,args);if(error)throw new Error(error.message||'Não foi possível concluir.');return data;};
 let temporaryUrl=null,busy=false;
 function say(message){status.textContent=message;}
 async function refresh(){
  const cfg=await rpc('portal_zoho_admin_summary');
  if(!cfg)throw new Error('Configuração não disponível.');
  const boxes=Array.isArray(cfg.mailboxes)?cfg.mailboxes:[];
  panel.innerHTML=`<p><strong>${boxes.filter(x=>x.enabled&&x.registered_at).length} de ${boxes.length} caixas conectadas</strong></p><p class="muted-note">Push: ${escape(cfg.push_recipient||'A definir')}<br>E-mail: ${escape(cfg.email_recipient||'A definir')} · ${cfg.email_enabled?'Ativo':'Aguardando autorização Zoho'}<br>Remetente: ${escape(cfg.email_sender||'A definir')}</p>
   ${senderSetupMarkup(cfg)}
   <form data-zoho-add style="display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin:12px 0"><label style="flex:1;min-width:230px">E-mail institucional<input name="mailbox" type="email" maxlength="254" required placeholder="setor@cafcm.org.br" style="width:100%"></label><button type="submit" class="btn btn-primary">Adicionar caixa</button></form>
   <div class="people-list">${boxes.map(b=>`<div class="notification-row"><div><strong>${escape(b.mailbox)}</strong><p class="muted-note">${mailboxStatus(b)}${b.last_alert_at?' · Último alerta '+escape(new Date(b.last_alert_at).toLocaleString('pt-BR')):''}</p></div><div class="notification-actions">${b.registered_at?`<button class="btn btn-secondary btn-small" type="button" data-zoho-pause="${escape(b.id)}" data-enabled="${!b.enabled}">${b.enabled?'Pausar':'Reativar'}</button>`:`<button class="btn btn-secondary btn-small" type="button" data-zoho-prepare="${escape(b.id)}">${b.enabled?'Gerar novo link':'Conectar Zoho'}</button>`}</div></div>`).join('')}</div>
   <div data-zoho-link-panel hidden><p class="muted-note">Link confidencial, válido por 30 minutos para o primeiro cadastro. Cole em Zoho Mail → Configurações → Integrações → Developer Space → Webhooks de saída. Não compartilhe o link.</p><button type="button" class="btn btn-primary" data-zoho-copy>Copiar link de conexão</button> <a href="https://mail.zoho.com" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">Abrir Zoho Mail</a></div>
   <form data-zoho-preferences style="margin-top:20px"><h3>Quando gerar alertas</h3><label>Prioridade<select name="min_priority"><option value="high" ${cfg.min_priority==='high'?'selected':''}>Altos e urgentes</option><option value="urgent" ${cfg.min_priority==='urgent'?'selected':''}>Somente urgentes</option></select></label><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin:12px 0">${categories.map(([key,label])=>`<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="categories" value="${key}" ${cfg.categories?.includes(key)?'checked':''}>${escape(label)}</label>`).join('')}</div><button type="submit" class="btn btn-primary">Salvar critérios</button></form><p class="muted-note">Os alertas são sinais automáticos, sujeitos a revisão humana. Apenas mensagens que geram alertas ficam arquivadas em texto protegido, sem anexos. As demais não são armazenadas.</p>`;
 }
 async function run(action){if(busy)return;busy=true;try{await action();}catch(e){say(e.message||'Falha na operação.');}finally{busy=false;}}
 root.addEventListener('submit',event=>{const form=event.target;if(!form.matches('[data-zoho-add],[data-zoho-preferences]'))return;event.preventDefault();event.stopPropagation();const data=new FormData(form);run(async()=>{if(form.matches('[data-zoho-add]')){const email=String(data.get('mailbox')||'').trim().toLowerCase();if(!institutionalEmail(email))throw new Error('Digite um endereço @cafcm.org.br válido.');await rpc('portal_zoho_admin_add',{p_mailbox:email});await refresh();say('Caixa cadastrada. Conecte seu webhook no Zoho.');}else{await rpc('portal_zoho_admin_preferences',{p_min_priority:data.get('min_priority'),p_categories:data.getAll('categories')});await refresh();say('Critérios salvos. Eles se aplicam aos próximos e-mails.');}});});
 root.addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;if(button.hasAttribute('data-zoho-prepare')){event.stopPropagation();run(async()=>{if(button.textContent.includes('novo')&&!window.confirm('Gerar novo link invalida a ligação ainda não registrada. Continuar?'))return;temporaryUrl=await rpc('portal_zoho_admin_prepare',{p_id:button.dataset.zohoPrepare});await refresh();panel.querySelector('[data-zoho-link-panel]').hidden=false;say('Link de conexão criado. Copie e configure no Zoho.');});}else if(button.hasAttribute('data-zoho-pause')){event.stopPropagation();run(async()=>{const ok=await rpc('portal_zoho_admin_pause',{p_id:button.dataset.zohoPause,p_enabled:button.dataset.enabled==='true'});if(!ok)throw new Error('Não foi possível atualizar a caixa.');await refresh();say('Estado atualizado.');});}else if(button.hasAttribute('data-zoho-copy')){event.stopPropagation();run(async()=>{if(!temporaryUrl)throw new Error('Gere um link novo.');await navigator.clipboard.writeText(temporaryUrl);say('Link copiado. Cole somente no Zoho Mail.');});}});
 mountSenderSetup(root,supabase,message=>run(async()=>{await refresh();say(message);}));
 try{await refresh();say('Cadastre caixas, conecte os webhooks e ajuste os critérios de alerta.');}catch(e){say('Radar indisponível: '+e.message);}
}
