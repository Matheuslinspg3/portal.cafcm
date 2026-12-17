# Configuração do Radar Zoho no Portal CAFCM

A Gestão CAFCM encontra a configuração em **Notificações → Radar de e-mails — Zoho Mail**. Adicione qualquer caixa real `@cafcm.org.br`, escolha as categorias de interesse e a prioridade mínima. O cadastro não conecta a caixa: use **Conectar Zoho** para gerar um URL individual confidencial válido por 30 minutos para o cadastro inicial e copie-o diretamente para o webhook de saída da mesma conta. No Zoho: Settings → Integrations → Developer Space → Outgoing Webhooks → Mail. Escolha os e-mails novos da caixa, sem Limited Data List (Meta Only), e salve. O primeiro POST registra a chave HMAC e nunca dispara alerta. Depois, o portal recebe eventos assinados, filtra em memória e cria alertas. Somente alertas elegíveis arquivam remetente, assunto e texto sanitizado em criptografia AES-256 com chave no Vault. Não armazena anexos, HTML ativo ou mensagens sem alerta.

O acesso de administração é validado no banco pelo perfil CAFCM ativo do departamento Gestão, não apenas pela interface. Credenciais privadas jamais retornam aos clientes. O link temporário só é retornado no ato de gerar, não é persistido em claro e não é colocado em tela ou logs do aplicativo. Não compartilhe o link. Gerar outro antes do cadastro invalida o anterior. Pausar uma caixa não apaga a inscrição ou seus alertas. A configuração preserva o destinatário do push indicado pelo administrador do projeto.

## Alertas por e-mail via Zoho (opcional)

A fila de e-mails fica desabilitada até o titular da conta remetente autorizar o acesso **de envio somente**. Não há envio pelo Gmail pessoal, não há reencaminhamento do texto original, e não há resposta automática ao cliente. Cada notificação do classificador pode enfileirar um aviso genérico para o endereço previamente autorizado; não há reenvio de alertas antigos. O envio é assíncrono e não bloqueia o push. Falhas ambíguas ficam como `uncertain` para revisão humana, evitando duplicidades.

1. Entre no [console de API Zoho](https://api-console.zoho.com/) como a conta institucional remetente autorizada e crie um **Self Client**. No data center americano (com), gere um código com escopos `ZohoMail.messages.CREATE,ZohoMail.accounts.READ`. A leitura de metadados de conta serve exclusivamente para conferir a identidade; não autoriza ler mensagens.
2. Entre no Portal CAFCM como o destinatário autorizado do push, no perfil ativo de Gestão. Em Notificações → Radar de e-mails → Autorizar avisos por e-mail, preencha o Client ID, Client Secret e código temporário. Não compartilhe esses dados por chat.
3. O servidor troca o código, confirma a conta por e-mail principal, testa o refresh e envia um aviso explicitamente identificado como teste ao endereço já autorizado. Só então grava as credenciais no Vault e habilita o envio. O navegador não recebe os tokens. A rotina do cron verifica a fila a cada minuto, sem usar chave service_role.
4. Confirme a chegada do teste na caixa destinatária. O recebimento real não é garantido pela resposta HTTP de aceitação do Zoho. Nenhum alerta anterior à ativação é reenviado.
5. Se revogar OAuth, desabilite `email_enabled` pelo administrador do projeto. A rotina deixa de enviar e-mails. Não reative sem testar uma nova autorização.

## WhatsApp

Não foi criada uma integração não oficial de WhatsApp nem ativado serviço pago. A API oficial precisa de número de envio, destinatário e opt-in e pode cobrar mensagens proativas fora da janela de atendimento. Como o requisito é custo adicional zero, mantenha o Web Push como canal automático e use e-mail Zoho dentro da conta atual após OAuth. Um link de compartilhamento WhatsApp pode abrir conversa com texto genérico preparado, mas exige o toque de envio humano. Não compartilhe conteúdo de e-mail institucional por esse canal.

## Histórico e retenção

Apenas e-mails que passam pelos critérios e efetivamente geram um alerta são arquivados, na mesma transação da notificação. Mensagens sem alerta ficam apenas em memória durante o processamento e são descartadas imediatamente (prazo mais restritivo do que 72 horas). Não é feita nenhuma exclusão no Zoho Mail. O histórico não é expurgado automaticamente após três dias. A Gestão CAFCM, exclusivamente na conta destinatária do alerta, pode consultar em Notificações → Radar de e-mails → Histórico de e-mails com alerta. A listagem não carrega o texto; o conteúdo é descriptografado somente ao clicar em Ver e-mail após controle de acesso no banco.

O arquivo preserva o remetente, assunto e texto recebido (ou resumo fornecido pelo Zoho), limitado a 60 mil caracteres de texto; HTML ativo, anexos e blocos de citações HTML não são arquivados. Não é uma cópia MIME integral. Nenhum conteúdo do e-mail é incluído nas notificações push ou avisos externos. O plano do Supabase tem limites de armazenamento; acompanhar uso e revisar periodicamente a necessidade de retenção do histórico. Logs técnicos do provedor têm política própria.
