# Radar de insatisfação — Zoho Mail

## Fluxo

Zoho Mail (cinco webhooks individuais) → Edge Function `zoho-mail-webhook` → classificação contextual em português → `notifications` para o perfil CAFCM ativo autorizado → fila Web Push existente.

Não é um LLM nem análise semântica universal. Regras contextuais detectam manifestações de insatisfação, falta de retorno, contestação, cancelamento, escalada jurídica e relatos graves. O classificador distingue alguns casos de negação, respostas citadas e mensagens automáticas; pode produzir falsos positivos/negativos. Encaminhamentos são ignorados por padrão para evitar reenviar históricos. Revisão humana é indispensável; não há resposta ao remetente, decisão automatizada ou alteração do e-mail.

O texto/HTML é processado em memória e descartado. Nenhum corpo, assunto, remetente ou anexo é gravado pela integração ou enviado a uma API de IA. O alerta contém somente caixa institucional, categoria, horário e hash SHA-256 do ID para deduplicação. O push existente usa texto genérico na tela bloqueada. O provedor de infraestrutura pode manter metadados HTTP conforme sua própria política.

## Instalação (admin do projeto)

1. Aplicar `20261217120000_zoho_mail_monitor.sql` no projeto CAFCM onde a migração Web Push já foi aplicada. Confirmar presença de Vault, perfis ativos, gatilho de push e privilégios restritos.
2. Implantar `zoho-mail-webhook` com seus três arquivos (via Supabase CLI ou Management API). Por ser webhook de um provedor sem JWT de usuário, **somente esta nova função** usa `verify_jwt=false`; seu handler exige token aleatório de 256 bits, registro inicial autorizado e, depois, assinatura HMAC SHA-256 de Zoho. `portal-push` permanece com JWT habilitado.
3. Confirmar o destinatário previamente autorizado pela CAFCM, com conta existente e perfil CAFCM ativo. A integração não cria usuários, promove papéis ou distribui os alertas automaticamente à equipe. Se não houver destinatário, não habilitar fontes.
4. Para cada endereço real autorizado, provisionar **uma única vez** pelo SQL Editor do projeto (nunca Git ou frontend). Preencher os dois valores indicados. O resultado é um URL confidencial; não cole em chat, commits, documentos, logs ou canais públicos. O registro inicial expira em 30 minutos. Use o URL apenas no webhook da respectiva caixa.

```sql
with target as materialized (
  select p.id from public.profiles p join auth.users u on u.id=p.id
  where lower(u.email)=lower('LOGIN_AUTORIZADO') and p.is_active and p.role='cafcm_admin'
), cfg as materialized (
  select id, encode(extensions.gen_random_bytes(32),'hex') as token from target
), inserted as (
  insert into public.portal_zoho_mailboxes(mailbox,recipient_id,token_hash,enabled,enrollment_expires_at)
  select lower('CAIXA_AUTORIZADA@cafcm.org.br'),id,encode(extensions.digest(token,'sha256'),'hex'),true,now()+interval '30 minutes' from cfg
  returning recipient_id
)
select 'https://cyovnmnxzrfptyfrivdr.supabase.co/functions/v1/zoho-mail-webhook?key='||cfg.token as webhook_url
from cfg join inserted on inserted.recipient_id=cfg.id;
```

Se nenhuma linha for retornada, não existe perfil autorizado ativo. Não altere os privilégios para contornar isso. A extensão `pgcrypto` normalmente está no schema `extensions`; confirme o schema no projeto antes de executar.

5. No Zoho Mail, em cada uma das cinco caixas: Configurações → Integrações → Developer Space → Outgoing Webhooks → Add new configuration. Dê um nome, cole o URL correspondente, selecione Mail e configure para e-mails novos da caixa. Não use a opção Limited Data List/Meta Only, pois ela omite o conteúdo necessário à análise. Se desejar limitar dados com filtros, saiba que mensagens fora das condições nunca serão classificadas. Não encaminhe anexos nem mensagens históricas. Zoho envia o cabeçalho `x-hook-secret` no registro inicial e `x-hook-signature` com HMAC do corpo bruto nas chamadas seguintes. O primeiro POST só registra a chave do provedor no Vault — nunca gera alerta. Consulte [documentação oficial](https://www.zoho.com/pt-br/mail/help/dev-platform/webhook.html).
6. Verificar apenas metadados (sem consultar segredos):

```sql
select mailbox, enabled, registered_at, last_alert_at from public.portal_zoho_mailboxes order by mailbox;
```

7. No celular do destinatário, ative Web Push na central de notificações. Com autorização do destinatário, envie um e-mail sintético para uma caixa de teste (ex.: assunto “Teste interno”; texto “Estamos insatisfeitos com o atendimento, ainda sem retorno”). O alerta deve chegar ao portal e ser enviado pela fila em até aproximadamente um minuto, dependendo do dispositivo. Confirme também que uma mensagem neutra não gera alerta e que um retry não cria duplicidade. Nunca testar com conteúdo real confidencial.

## Segurança e manutenção

- Tokens e segredos não devem ser compartilhados. Para suspender, `update public.portal_zoho_mailboxes set enabled=false where mailbox='CAIXA_AUTORIZADA@cafcm.org.br'`; isso impede novas notificações sem excluir dados.
- Não permitir que `anon`/`authenticated` consultem a tabela ou os RPCs de segredo, registro e alerta. O worker usa `service_role` apenas no servidor, e não envia segredos em respostas. Caso uma configuração seja comprometida, desabilite-a e planeje a rotação/novo cadastro com o administrador.
- A migração não cria fontes ou destinatários por conta própria. O endpoint sem fontes cadastradas rejeita todas as chamadas.
- A integração aceita somente POST, corpo ≤512 KiB e eventos com horário recente. IDs numéricos longos de Zoho são preservados sem arredondamento. A unicidade de `automation_key` evita duplicação do mesmo alerta, enquanto a notificação existir.
- O plano Supabase existente continua sujeito aos limites de invocações, banco e tráfego. Nenhuma API de LLM ou mensageria paga foi adicionada. A disponibilidade de webhooks depende do plano e configuração Zoho existentes.

## Testes

`npm test` e `npm run build`. Testes de SQL em `supabase/tests/zoho_mail_monitor.test.sql` somente em homologação, com perfil sintético. O teste do HMAC usa bytes brutos; não usa webhooks ou caixas reais.
