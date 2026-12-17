export function senderSetupMarkup(cfg){
 if(cfg.can_configure_sender!==true||cfg.email_enabled||!cfg.email_sender||!cfg.email_recipient)return '';
 return `<details style="margin:16px 0"><summary>Autorizar avisos por e-mail</summary>
   <p class="muted-note">Entre na conta remetente da presidência no <a href="https://api-console.zoho.com/" target="_blank" rel="noopener noreferrer">console oficial do Zoho</a>. Crie um Self Client e, em Generate Code, selecione os escopos <code>ZohoMail.messages.CREATE,ZohoMail.accounts.READ</code>. O código é temporário. A permissão de contas serve somente para identificar o remetente.</p>
   <form data-zoho-sender autocomplete="off">
    <label>Client ID<input name="clientId" type="password" autocomplete="off" spellcheck="false" required minlength="10" maxlength="512"></label>
    <label>Client Secret<input name="clientSecret" type="password" autocomplete="new-password" spellcheck="false" required minlength="10" maxlength="512"></label>
    <label>Grant Code<input name="code" type="password" autocomplete="off" spellcheck="false" required minlength="10" maxlength="512"></label>
    <p class="muted-note">A autorização envia um aviso de teste ao destino acima. As credenciais ficam apenas no servidor, em um cofre criptografado. Não cole senhas de e-mail neste formulário.</p>
    <button type="submit" class="btn btn-primary">Autorizar e enviar teste</button>
    <p data-zoho-sender-status role="status"></p>
   </form></details>`;
}
const resultText={
 active:'Zoho autorizou o envio de teste. Os próximos alertas elegíveis enviarão avisos automaticamente.',
 oauth_rejected:'O Zoho rejeitou a autorização. Confira a conta, os escopos e gere um código novo.',
 not_allowed_or_already_active:'Apenas o destinatário autorizado da Gestão pode configurar o remetente; verifique também se o envio já está ativo.',
 test_failed:'O teste não foi aceito pelo Zoho. O envio automático permanece desativado.',
 test_uncertain:'O resultado do teste é incerto. Verifique o destinatário antes de tentar novamente. O envio automático não foi ativado.',
 test_sent_activation_failed:'O teste foi aceito, mas a ativação não foi confirmada. Não repita o envio sem verificar a configuração.'
};
export function mountSenderSetup(root,supabase,onSuccess){
 root.addEventListener('submit',async event=>{
  const form=event.target;if(!form.matches('[data-zoho-sender]'))return;
  event.preventDefault();event.stopPropagation();
  const button=form.querySelector('button'),status=form.querySelector('[data-zoho-sender-status]');
  if(button.disabled)return;
  const fields=new FormData(form),body={mode:'configure',clientId:String(fields.get('clientId')||'').trim(),clientSecret:String(fields.get('clientSecret')||'').trim(),code:String(fields.get('code')||'').trim()};
  form.reset();button.disabled=true;status.textContent='Validando autorização e enviando o teste…';
  let result='unknown';try{
   const {data,error}=await supabase.functions.invoke('zoho-alert-email',{body});
   result=data?.result||'unknown';
   if(error?.context instanceof Response){try{result=(await error.context.json())?.result||'unknown';}catch{}}
  }catch{}finally{body.clientId=body.clientSecret=body.code='';}
  status.textContent=resultText[result]||'Não foi possível confirmar o resultado. Verifique se o teste chegou antes de tentar novamente.';
  if(result==='active'){await onSuccess(resultText.active);return;}
  button.disabled=false;
 });
}
