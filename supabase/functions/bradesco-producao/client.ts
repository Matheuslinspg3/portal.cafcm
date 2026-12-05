interface BradescoConfig {
  environment: "sandbox" | "production";
  clientId: string;
  clientSecret: string;
  certificatePath?: string;
}

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

interface BolotoConsultaResponse {
  codigoSituacao: string;
  descricaoSituacao: string;
  dataVencimento?: string;
  valorBoleto?: number;
}

export class BradescoClient {
  private config: BradescoConfig;
  private accessToken: string | null = null;
  private tokenExpiresAt: number = 0;

  private readonly API_BASE = {
    sandbox:
      "https://apis.sandbox.bradesco.com.br/cobranca/api/v1",
    production:
      "https://openapi.bradesco.com.br/cobranca/api/v1",
  };

  private readonly AUTH_URL = {
    sandbox:
      "https://auth.sandbox.bradesco.com.br/oauth/token",
    production:
      "https://auth.bradesco.com.br/oauth/token",
  };

  constructor(config: BradescoConfig) {
    this.config = config;
  }

  private async obterToken(): Promise<string> {
    // Se o token ainda é válido, retorna
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    const authUrl = this.AUTH_URL[this.config.environment];
    const credentials = btoa(
      `${this.config.clientId}:${this.config.clientSecret}`
    );

    try {
      const response = await fetch(authUrl, {
        method: "POST",
        headers: {
          Authorization: `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials&scope=cobranca",
      });

      if (!response.ok) {
        throw new Error(
          `Falha ao obter token: ${response.status} ${response.statusText}`
        );
      }

      const data: TokenResponse = await response.json();
      this.accessToken = data.access_token;
      this.tokenExpiresAt = Date.now() + data.expires_in * 1000 - 60000; // 1 min de margem

      return this.accessToken;
    } catch (error) {
      console.error("Erro ao autenticar com Bradesco:", error);
      throw error;
    }
  }

  async consultarBoleto(data: {
    beneficiario: string;
    carteira: string;
    negociacao: string;
    nossoNumero: string;
  }): Promise<BolotoConsultaResponse> {
    const token = await this.obterToken();
    const apiUrl = this.API_BASE[this.config.environment];

    try {
      const url = new URL(
        `${apiUrl}/titulos/${data.beneficiario}/${data.carteira}/${data.negociacao}/${data.nossoNumero}`
      );

      const response = await fetch(url.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        if (response.status === 401) {
          // Token expirado, força renovação
          this.accessToken = null;
          return this.consultarBoleto(data);
        }
        throw new Error(
          `Consulta falhou: ${response.status} ${response.statusText}`
        );
      }

      const resultado = await response.json();

      return {
        codigoSituacao: resultado.situacao?.codigo || "00",
        descricaoSituacao:
          resultado.situacao?.descricao || "Situação desconhecida",
        dataVencimento: resultado.dataVencimento,
        valorBoleto: resultado.valor,
      };
    } catch (error) {
      console.error("Erro ao consultar boleto:", error);
      throw error;
    }
  }
}
