# Função Bradesco - Produção

Função Edge para integração com API de Cobrança do Bradesco em **Produção**.

## Configuração

### Variáveis de Ambiente (Supabase Secrets)

Configure as seguintes variáveis de ambiente no Supabase:

```
BRADESCO_PRODUCAO_CLIENT_ID=CAFCM-Producao-mTLS
BRADESCO_PRODUCAO_CLIENT_SECRET=<SECRET_GERADO_PELO_BRADESCO>
BRADESCO_PRODUCAO_CERT_PATH=/path/to/certificate.pem
```

**Status:** ⏳ Aguardando aprovação da credencial mTLS no Bradesco Developers

Assim que a credencial `CAFCM-Cobranca-Producao-mTLS-Consulta` for aprovada, você receberá o `CLIENT_SECRET` gerado pelo Bradesco.

## Endpoints

### POST /functions/v1/bradesco-producao

Consultar boleto em Produção.

**Request:**
```json
{
  "action": "consultar-boleto",
  "data": {
    "beneficiario": "XXXXX",
    "carteira": "XXXXX",
    "negociacao": "XXXXX",
    "nossoNumero": "XXXXXXXXXXXXX"
  }
}
```

**Response (Sucesso):**
```json
{
  "codigoSituacao": "01",
  "descricaoSituacao": "A vencer / vencido",
  "dataVencimento": "2026-12-15",
  "valorBoleto": 1500.00
}
```

**Response (Erro):**
```json
{
  "error": "Erro ao processar requisição",
  "message": "Descrição do erro"
}
```

## Autenticação mTLS

A função usa autenticação mTLS (mutual TLS) com certificado A1 de Produção:

1. **Certificado Público**: Enviado ao Bradesco Developers
2. **Certificado Privado**: Armazenado de forma segura no servidor
3. **Client ID/Secret**: Gerados pelo Bradesco após aprovação

## Próximos Passos

1. ⏳ Aguardar aprovação da credencial no Bradesco
2. 📋 Receber Client Secret
3. 🔧 Adicionar variáveis de ambiente ao Supabase
4. ✅ Testar com boleto real de Produção
5. 🚀 Disponibilizar ao frontend

## Referências

- [Manual API Cobrança Bradesco](https://www.bradesco.com.br/portal/pdfs/developer/cobranca.pdf)
- Status da Credencial: `CAFCM-Cobranca-Producao-mTLS-Consulta` (Produção - Aguardando Aprovação)
