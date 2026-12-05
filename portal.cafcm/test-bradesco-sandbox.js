// Test script for Bradesco Sandbox API
// Usage: node test-bradesco-sandbox.js

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://cyovnmnxzrfptyfrivdr.supabase.co";
const SUPABASE_KEY = "sb_publishable_otxl6dKO3VJ4G3qsNkfyoA_cP_EY6Lg";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function testBradescoSandbox() {
  console.log("🧪 Testing Bradesco Sandbox Integration...\n");

  try {
    // Test data - from Bradesco Sandbox collection
    const testData = {
      action: "consultar-boleto",
      data: {
        beneficiario: "000001",
        carteira: "26",
        negociacao: "0000001",
        nossoNumero: "00000000000001",
      },
    };

    console.log("📤 Calling edge function...");
    console.log("Request:", JSON.stringify(testData, null, 2));

    const { data, error } = await supabase.functions.invoke(
      "bradesco-sandbox",
      {
        body: testData,
      }
    );

    if (error) {
      console.error("❌ Error:", error);
      return;
    }

    console.log("✅ Success!");
    console.log("Response:", JSON.stringify(data, null, 2));

    // Verify response structure
    if (data.codigoSituacao) {
      console.log(`\n📊 Boleto Status: ${data.descricaoSituacao}`);
      console.log(`   Code: ${data.codigoSituacao}`);
      if (data.dataVencimento) {
        console.log(`   Due Date: ${data.dataVencimento}`);
      }
      if (data.valorBoleto) {
        console.log(`   Value: R$ ${data.valorBoleto.toFixed(2)}`);
      }
    }
  } catch (error) {
    console.error("💥 Test failed:", error.message);
    process.exit(1);
  }
}

testBradescoSandbox();
