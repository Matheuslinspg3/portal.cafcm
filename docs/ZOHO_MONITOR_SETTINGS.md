# Configuração do Radar Zoho no Portal CAFCM

A Gestão CAFCM encontra a configuração em **Notificações → Radar de e-mails — Zoho Mail**. Adicione qualquer caixa real `@cafcm.org.br`, escolha as categorias de interesse e a prioridade mínima. O cadastro não conecta a caixa: use **Conectar Zoho** para gerar um URL individual confidencial válido por 30 minutos para o cadastro inicial e copie-o diretamente para o webhook de saída da mesma conta. No Zoho: Settings → Integrations → Developer Space → Outgoing Webhooks → Mail. Escolha os e-mails novos da caixa, sem Limited Data List (Meta Only), e salve. O primeiro POST registra a chave HMAC e nunca dispara alerta. Depois, o portal recebe eventos assinados, filtra em memória e cria alertas. Somente alertas elegíveis arquivam remetente, assunto e texto sanitizado em criptografia AES-256 com chave no Vault. Não armazena anexos, HTML ativo ou mensagens sem alerta.

O acesso de administração é validado no banco pelo perfil CAFCM ativo do departamento Gestão, não apenas pela interface. Credenciais privadas jamais retornam aos clientes. O link temporário só é retornado no ato de gerar, não é persistido em claro e não é colocado em tela ou logs do aplicativo. Não compartilhe o link. Gerar outro antes do cadastro invalida o anterior. Pausar uma caixa não apaga a inscrição ou seus alertas. A configuração preserva o destinatário do push indicado pelo administrador do projeto.

## Alertas por e-mail via Zoho (opcional)

A fila de e-mails fica desabilitada até o titular da conta remetente autorizar o acesso **de envio somente**. Não há envio pelo Gmail pessoal, não há reencaminhamento do texto original, e não há resposta automática ao cliente. Cada notificação do classificador pode enfileirar um aviso genérico para o endereço previamente autorizado; não há reenvio de alertas antigos. O envio é assíncrono e não bloqueia o push. Falhas ambíguas ficam como `uncertain` para revisão humana, evitando duplicidades.

1. No console de API Zoho, crie/autorize uma integração com escopo `ZohoMail.messages.CREATE` e, se necessário somente para obter o ID da conta, `ZohoMail.accounts.READ`. Utilize o data center da conta. Não envie o refresh token, client secret ou senhas por chat. Veja [API de envio Zoho](https://www.zoho.com/mail/help/api/post-send-an-email.html).
2. Na Edge Function `zoho-alert-email`, manter JWT habilitado e cadastrar os segredos:
   - `ZOHO_ALERT_SENDER`: remetente institucional autorizado (deve pertencer à conta OAuth)
   - `ZOHO_ALERT_REGION`: `com`, `eu`, `in`, `au`, `jp`, `ca` conforme a conta
   - `ZOHO_ALERT_ACCOUNT_ID`: identificador numérico da conta remetente
   - `ZOHO_ALERT_CLIENT_ID`, `ZOHO_ALERT_CLIENT_SECRET`, `ZOHO_ALERT_REFRESH_TOKEN`
   - `ZOHO_ALERT_DISPATCH_SECRET`: segredo exclusivo aleatório de ao menos 32 caracteres.
3. No Vault, salvar o mesmo segredo de despacho como `zoho_alert_dispatch_secret`. URL e JWT anon legado do gateway são os já cadastrados para o push. Executar `supabase/zoho_email_schedule.sql` somente após verificar as credenciais e o destinatário. A rotina consulta apenas a fila e só chama a função quando há trabalho. Não usar chave service_role no cron.
4. Operador confirma no banco o endereço remetente, destino e destinatário push da configuração `public.portal_zoho_settings`; validar acesso e só então definir `email_enabled=true`. O ajuste é restrito à administração do projeto. O usuário final não pode alterar o endereço externo do aviso pelo navegador.
5. Teste sintético autorizado e verificação do recebimento real. Se revogar OAuth, desabilite `email_enabled` e pause o cron. No futuro, submeta a migração de autenticação do cron legado antes da descontinuação do JWT legado.

## WhatsApp

Não foi criada uma integração não oficial de WhatsApp nem ativado serviço pago. A API oficial precisa de número de envio, destinatário e opt-in e pode cobrar mensagens proativas fora da janela de atendimento. Como o requisito é custo adicional zero, mantenha o Web Push como canal automático e use e-mail Zoho dentro da conta atual após OAuth. Um link de compartilhamento WhatsApp pode abrir conversa com texto genérico preparado, mas exige o toque de envio humano. Não compartilhe conteúdo de e-mail institucional por esse canal.

## Histórico e retenção

Apenas e-mails que passam pelos critérios e efetivamente geram um alerta são arquivados, na mesma transação da notificação. Mensagens sem alerta ficam apenas em memória durante o processamento e são descartadas imediatamente (prazo mais restritivo do que 72 horas). Não é feita nenhuma exclusão no Zoho Mail. O histórico não é expurgado automaticamente após três dias. A Gestão CAFCM, exclusivamente na conta destinatária do alerta, pode consultar em Notificações → Radar de e-mails → Histórico de e-mails com alerta. A listagem não carrega o texto; o conteúdo é descriptografado somente ao clicar em Ver e-mail após controle de acesso no banco.

O arquivo preserva o remetente, assunto e texto recebido (ou resumo fornecido pelo Zoho), limitado a 60 mil caracteres de texto; HTML ativo, anexos e blocos de citações HTML não são arquivados. Não é uma cópia MIME integral. Nenhum conteúdo do e-mail é incluído nas notificações push ou avisos externos. O plano do Supabase tem limites de armazenamento; acompanhar uso e revisar periodicamente a necessidade de retenção do histórico. Logs técnicos do provedor têm política própria.
