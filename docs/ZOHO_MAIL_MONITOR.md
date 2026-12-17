# Radar de insatisfação — Zoho Mail

## Fluxo

Zoho Mail (quatro webhooks individuais) → Edge Function `zoho-mail-webhook` → classificação contextual em português → `notifications` para o perfil CAFCM ativo autorizado → fila Web Push existente.

Não é um LLM nem análise semântica universal. Regras contextuais detectam manifestações de insatisfação, falta de retorno, conflitos, contestação, cancelamento, escalada jurídica e relatos graves. O classificador distingue alguns casos de negação, respostas citadas e mensagens automáticas; pode produzir falsos positivos/negativos. Encaminhamentos são ignorados por padrão para evitar reenviar históricos. Revisão humana é indispensável; não há resposta ao remetente, decisão automatizada ou alteração do e-mail.

O classificador processa os dados em memória. Só as mensagens que geram alerta têm remetente, assunto e texto limitado arquivados com criptografia no Supabase. O push e o aviso opcional por e-mail são genéricos. Nenhuma mensagem é enviada para serviços de IA.

## Implantação e validação

1. Após a configuração do [Web Push](WEB_PUSH.md), aplicar as migrations `zoho_mail_monitor`, `zoho_monitor_settings`, `zoho_alert_archive`, `zoho_sender_oauth` e `zoho_delivery_reliability` em ordem. Conferir Vault, pgcrypto, pg_net e pg_cron. O agendamento de e-mail já faz parte das migrations.
2. Implantar `zoho-mail-webhook` com todos os módulos da sua pasta e `verify_jwt=false`. O registro usa um token aleatório individual de 256 bits. As próximas chamadas exigem também assinatura HMAC SHA-256. Manter JWT em `portal-push` e `zoho-alert-email`.
3. Confirmar que o destinatário configurado é um administrador CAFCM ativo da Gestão. Seguir a [configuração no portal](ZOHO_MONITOR_SETTINGS.md) para cada uma das quatro caixas. Não gerar novos links para caixas já conectadas. Consultar a [documentação oficial do Zoho](https://www.zoho.com/pt-br/mail/help/dev-platform/webhook.html) para configurar os webhooks de saída.
4. Verificar apenas metadados, sem consultar segredos ou registrar URLs de inscrição. Os logs de infraestrutura podem incluir parâmetros da URL. Restringir o acesso a esses logs.

```sql
select count(*) as total, count(*) filter (where enabled and registered_at is not null) as conectadas
from public.portal_zoho_mailboxes;
```

5. No celular do destinatário, ative Web Push na central de notificações. Com autorização do destinatário, envie um e-mail sintético para uma caixa de teste (ex.: assunto “Teste interno”; texto “Estamos insatisfeitos com o atendimento, ainda sem retorno”). O alerta deve chegar ao portal e ser enviado pela fila em até aproximadamente um minuto, dependendo do dispositivo. Confirme também que uma mensagem neutra não gera alerta e que um retry não cria duplicidade. Nunca testar com conteúdo real confidencial.

## Segurança e manutenção

- Tokens e segredos não devem ser compartilhados. Para suspender, `update public.portal_zoho_mailboxes set enabled=false where mailbox='CAIXA_AUTORIZADA@cafcm.org.br'`; isso impede novas notificações sem excluir dados.
- Não permitir que `anon`/`authenticated` consultem a tabela ou os RPCs de segredo, registro e alerta. O worker usa `service_role` apenas no servidor, e não envia segredos em respostas. Caso uma configuração seja comprometida, desabilite-a e planeje a rotação/novo cadastro com o administrador.
- As migrations não criam fontes ou destinatários por conta própria. O endpoint sem fontes cadastradas rejeita todas as chamadas.
- A integração aceita somente POST, corpo ≤512 KiB e eventos com horário recente. IDs numéricos longos de Zoho são preservados sem arredondamento. A unicidade de `automation_key` evita duplicação do mesmo alerta, enquanto a notificação existir.
- O plano Supabase existente continua sujeito aos limites de invocações, banco e tráfego. Nenhuma API de LLM ou mensageria paga foi adicionada. A disponibilidade de webhooks depende do plano e configuração Zoho existentes.

## Testes

`npm test` e `npm run build`. Testes de SQL em `supabase/tests/zoho_mail_monitor.test.sql` e `supabase/tests/zoho_delivery.test.sql` somente em base local isolada, com perfil sintético de Gestão. O teste do HMAC usa bytes brutos; não usa webhooks ou caixas reais.
