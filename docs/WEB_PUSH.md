# Portal CAFCM: notificações Web Push (PWA)

## Arquitetura

```text
Zoho/IA ou alertas operacionais existentes
  -> notifications (recipient_id, status=open, priority=high|urgent)
  -> trigger enqueue_portal_push
  -> portal_push_deliveries (fila por notificação, dispositivo e gravidade)
  -> Cron/pg_net (somente quando há trabalho) -> Edge Function portal-push
  -> serviço Web Push do navegador (VAPID + payload criptografado)
  -> Service Worker /sw.js -> notificação no celular -> /notificacoes
```

A implementação usa o Supabase/Vercel existentes, sem nova plataforma de mensagens.
Web Push não tem tarifa por notificação para o portal; o projeto continua sujeito
aos limites do plano Supabase/Vercel já utilizado. A entrega depende de permissão,
conectividade, compatibilidade do navegador e políticas do sistema operacional.
No iPhone/iPad, iOS/iPadOS 16.4 ou posterior e PWA adicionada à Tela de Início.
No Android, instale o PWA ou autorize as notificações no navegador compatível.

O painel já existente mostra o conteúdo detalhado; a tela bloqueada recebe apenas
texto genérico (nenhum assunto de e-mail, nome, dado pessoal ou URL fornecida por
terceiros). Alertas novos de prioridade alta/urgente são enviados somente aos
dispositivos inscritos do destinatário ativo da equipe CAFCM; registros antigos
não são reenviados. Uma escalada de alta para urgente gera outro aviso; a atualização
horária sem alteração não duplica o envio. Dispensar/ler antes do processamento
faz a fila ignorar o alerta. As inscrições são removidas no logout deliberado e
quando o provedor sinaliza HTTP 404/410. Falhas transitórias são reprocessadas,
com até 5 tentativas e expiração em 24 horas. O estado é "sent" quando o provedor
aceita a mensagem, não comprova que o usuário a recebeu ou leu.

## Ativação (administração, uma vez por ambiente)

1. Aplicar a migração `20261216090000_portal_web_push.sql` no Supabase do portal.
2. Gerar o par VAPID localmente, mantendo a chave privada fora do Git:
   ```bash
   npx --yes --package web-push@3.6.7 web-push generate-vapid-keys --json
   openssl rand -hex 32
   ```
3. Em Supabase > Edge Functions > Secrets, cadastrar:
   - `PORTAL_PUSH_VAPID_PUBLIC_KEY`: publicKey gerada;
   - `PORTAL_PUSH_VAPID_PRIVATE_KEY`: privateKey gerada;
   - `PORTAL_PUSH_VAPID_SUBJECT`: mailto com endereço institucional de contato autorizado;
   - `PORTAL_PUSH_DISPATCH_SECRET`: segredo aleatório com 32+ caracteres (o segundo comando).
   - Opcional: `PORTAL_SITE_ORIGINS`: origens exatas adicionais, separadas por vírgula.
   Não publique nenhum segredo em logs, issues ou arquivos. Não altere a chave VAPID
   rotineiramente: trocar o par exige reinscrição dos dispositivos.
4. Publicar a função: `npx supabase functions deploy portal-push --project-ref cyovnmnxzrfptyfrivdr`.
   Mantenha a verificação JWT do gateway habilitada (não use --no-verify-jwt).
   A função também verifica o usuário e o perfil; o cron exige seu segredo exclusivo.
5. Em Supabase Vault, cadastrar `portal_push_project_url` (URL HTTPS do projeto)
   e `portal_push_dispatch_secret` (mesmo valor do segredo Edge), mais
   `portal_push_gateway_jwt` (JWT anon legado válido do projeto, não a chave
   publishable e nunca a chave service_role). O cron usa o JWT para passar pelo
   gateway e o segredo exclusivo para autorizar o processamento.
   Executar `supabase/push_schedule.sql` no SQL Editor. O cron consulta a fila a cada minuto
   e só chama a função quando necessário. O banco precisa ter pg_cron/pg_net/Vault habilitados.
6. Publicar o código frontend na Vercel, com HTTPS; o service worker e o manifest
   devem retornar seus arquivos reais e não o HTML de fallback. Verifique
   `/sw.js`, `/manifest.webmanifest` e `/icons/pwa-192.png` na produção.
7. Abrir o Portal como colaborador ativo, ir a **Notificações → Notificações no celular**
   e clicar **Ativar neste dispositivo**. Use **Enviar teste** e verifique
   a notificação com o navegador/app em segundo plano e com tela bloqueada.

Teste manual da fila: com o dispositivo ativado, crie um registro de teste
em `notifications` com o recipient_id autorizado, kind='attention', priority='high',
title='Teste interno' e status='open'. Não use dados reais. Confira a fila e
a central de notificações. O botão "Enviar teste" não gera registro de alerta.

## Integração futura com a análise de e-mail

O classificador autorizado (Zoho webhook + IA) insere na tabela de notificações
existente apenas registros para os colaboradores autorizados; usa uma
`automation_key` estável (por mensagem e destinatário), kind='attention'/'urgent',
priority='high'/'urgent', target_view='notifications'. A inserção deve ser feita
no servidor, não com a chave publicável do navegador. O mesmo gatilho ativa o
Web Push. Não há classificador de e-mail nem conexão Zoho nesta entrega:
não foram configurados os cinco webhooks nem recebido conteúdo das caixas.

## Testes

`npm ci && npm run build && npm test`. Testes de migração estão em
`supabase/tests/web_push.test.sql`; precisam de um perfil CAFCM ativo de teste.
Use ambiente de homologação. Não considere a integração publicada até que
as etapas de VAPID, deploy, Vault, cron e o teste em aparelho real sejam concluídas.
