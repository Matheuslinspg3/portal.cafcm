import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { BradescoClient } from "./client.ts";

const bradescoClient = new BradescoClient({
  environment: "production",
  clientId: Deno.env.get("BRADESCO_PRODUCAO_CLIENT_ID") || "",
  clientSecret: Deno.env.get("BRADESCO_PRODUCAO_CLIENT_SECRET") || "",
  certificatePath: Deno.env.get("BRADESCO_PRODUCAO_CERT_PATH"),
});

serve(async (req) => {
  // CORS headers
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  try {
    const { action, data } = await req.json();

    if (action === "consultar-boleto") {
      // Consultar boleto em Produção
      const resultado = await bradescoClient.consultarBoleto(data);
      return new Response(JSON.stringify(resultado), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
        status: 200,
      });
    }

    return new Response(
      JSON.stringify({
        error: "Ação não reconhecida",
        message: `Action '${action}' não é suportada`,
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
        status: 400,
      }
    );
  } catch (error) {
    console.error("Erro na função de Produção:", error);
    return new Response(
      JSON.stringify({
        error: "Erro ao processar requisição",
        message: error instanceof Error ? error.message : "Erro desconhecido",
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
        status: 500,
      }
    );
  }
});
