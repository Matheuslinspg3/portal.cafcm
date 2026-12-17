import { matchingMailPhrases } from '../../supabase/functions/zoho-mail-webhook/classifier.mjs';

const readError = 'Não foi possível abrir o e-mail. Verifique sua conexão e seu acesso.';

// Read one message only on demand. The RPC checks the active management profile
// and the notification recipient before decrypting the archive.
export async function readZohoMessage(supabase, notificationId) {
  const { data, error } = await supabase.rpc('portal_zoho_archive_read', { p_notification_id: notificationId });
  if (error) throw new Error(readError);
  return data;
}

export function canViewZohoMessage(item, profile) {
  return item.entity_type === 'zoho_mail' && !!item.id && !!profile?.id &&
    item.recipient_id === profile.id && profile.role === 'cafcm_admin' &&
    profile.department === 'management' && profile.is_active === true;
}

export function fillZohoMessage(root, data) {
  root.querySelector('[data-subject]').textContent = data.subject || '(Sem assunto)';
  root.querySelector('[data-sender]').textContent = 'Remetente: ' + (data.sender || 'não informado');
  root.querySelector('[data-source]').textContent = (data.body_kind === 'summary'
    ? 'Resumo disponibilizado pelo Zoho.'
    : 'Texto disponibilizado pelo Zoho, sem anexos ou HTML ativo.') +
    (data.truncated ? ' Conteúdo limitado pelo tamanho.' : '');
  root.querySelector('[data-body]').textContent = data.body || 'O Zoho não forneceu o texto desta mensagem.';
}

export function mountZohoNotificationReader(list, supabase, notifications, profile) {
  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-zoho-read]');
    if (!button) return;
    event.stopPropagation();
    const item = notifications.find(n => n.id === button.dataset.zohoRead);
    if (!item || !canViewZohoMessage(item, profile) || list.querySelector('dialog[open]')) return;

    const dialog = document.createElement('dialog');
    dialog.className = 'zoho-message';
    dialog.setAttribute('aria-label', 'E-mail do Radar');
    dialog.innerHTML = `
      <header><strong>Radar de e-mails</strong>
        <button type="button" class="btn btn-small btn-secondary" autofocus>Fechar</button>
      </header>
      <div class="zoho-message-content">
        <p role="status">Carregando e-mail…</p>
        <section hidden>
          <aside><strong>Motivo do alerta</strong><p data-reason></p><p data-signals hidden></p></aside>
          <h3 data-subject></h3><p data-sender></p>
          <div data-body dir="auto"></div>
          <p data-source></p>
        </section>
      </div>`;
    dialog.querySelector('button').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      dialog.replaceChildren();
      dialog.remove();
    }, {once:true});
    list.append(dialog);
    dialog.showModal();
    const status = dialog.querySelector('[role="status"]');
    try {
      const data = await readZohoMessage(supabase, item.id);
      if (!dialog.isConnected || !dialog.open) return;
      if (!data) {
        status.textContent = 'E-mail indisponível para esta conta ou sem conteúdo arquivado.';
        return;
      }
      const reason = item.title.replace(/^.*?Radar de e-mail:\s*/i, '');
      const priority = item.priority === 'urgent' ? 'urgente' : 'alta';
      dialog.querySelector('[data-reason]').textContent = reason.charAt(0).toUpperCase() + reason.slice(1) + ' · Prioridade ' + priority;
      fillZohoMessage(dialog, data);
      const phrases = matchingMailPhrases({ subject: data.subject, summary: data.body });
      if (phrases.length) {
        const signals = dialog.querySelector('[data-signals]');
        signals.textContent = 'As regras atuais identificam ' + phrases.map(p => `“${p}”`).join(', ') + '.';
        signals.hidden = false;
      }
      status.hidden = true;
      dialog.querySelector('section').hidden = false;
    } catch {
      status.textContent = readError;
    }
  });
}
