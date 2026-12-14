import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { routeMap, viewToUrl } from "../src/router/routes.mjs";
import { talentRoute } from "../src/talents/public.mjs";
import { conversion, makeSlug, publicLink, talentCsv } from "../src/talents/helpers.mjs";
import { attribution, NOTICE, MAX_PDF, validateFields, validPdf } from "../supabase/functions/talentos/intake.mjs";

test("links públicos e rota administrativa são distintos, inclusive em acesso direto", () => {
  assert.equal(talentRoute("/talentos"), null);
  assert.equal(talentRoute("/talentos/c/feira-1/"), "feira-1");
  assert.equal(talentRoute("/talentos/c/"), false);
  assert.equal(talentRoute("/talentos/c/a%20b"), false);
  assert.equal(talentRoute("/talentos/c/a/b"), false);
  assert.equal(talentRoute(viewToUrl.talents), undefined);
  assert.equal(routeMap["/vagas/talentos"].view, "talents");
  const html = readFileSync(new URL("../dist/index.html",import.meta.url),"utf8");
  assert.match(html, /src="\/app.js"/);
  assert.match(html, /href="\/styles.css"/);
});

test("slug, links compartilháveis, UTM e conversão", () => {
  const campaign = { slug: makeSlug(" São Vicente · 2026! "), channel: "Mídia & TV" };
  assert.equal(campaign.slug, "sao-vicente-2026");
  const url = new URL(publicLink("https://example.org",campaign,true));
  assert.equal(url.pathname,"/talentos/c/sao-vicente-2026");
  assert.equal(url.searchParams.get("utm_source"),campaign.channel);
  assert.deepEqual(attribution({ utm_content: " a\nb ", utm_term: false, email: "ignore" }), { utm_content: "ab" });
  assert.equal(attribution({utm_campaign:"a".repeat(500)}).utm_campaign.length,120);
  assert.equal(conversion(1,4),"25%");
  assert.equal(conversion(0,0),"—");
});

test("validação de campos, consentimento e contatos brasileiros", () => {
  const values = new URLSearchParams({
    name: " Ana  Silva ", phone: "+55 (13) 99888-7777", email: "Ana@Example.ORG",
    city: "Santos", neighborhood: "Centro", education: "Ensino médio completo", interest: "Gestão", consent: NOTICE,
  });
  assert.equal(validateFields(values).phone,"13998887777");
  assert.equal(validateFields(values).email,"ana@example.org");
  assert.equal(validateFields(values).name,"Ana Silva");
  for (const [field,value] of [["phone","123"],["email","sem@dominio"],["name"," "],["education","-"],["consent",""],["interest","x".repeat(121)]]) {
    const invalid = new URLSearchParams(values);
    invalid.set(field,value);
    assert.equal(validateFields(invalid),null);
  }
});

test("o servidor rejeita arquivos disfarçados, ativos, truncados ou grandes", async () => {
  const file = (body, name="cv.pdf", type="application/pdf") => new File([body],name,{type});
  const pdf = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n45\n%%EOF";
  assert.equal(await validPdf(file(pdf)),true);
  for (const invalid of [file(pdf,"cv.html"), file(pdf,"cv.pdf","text/html"), file("<html>"), file(pdf.slice(0,-6)),
    file(pdf.replace("Catalog","J#53    ")), file(new Uint8Array(MAX_PDF + 1))]) {
    assert.equal(await validPdf(invalid),false);
  }
});

test("CSV não expõe o caminho privado e neutraliza fórmulas", () => {
  const row = { full_name: "  =2+2", interest_area: "\t@TEST", status: "new", registered_at: "2026-12-14", storage_path: "nao-divulgar.pdf", utm:{utm_source:"+1"} };
  const csv = talentCsv([row],()=>"Geral",{new:"Novo"},x=>x);
  assert.ok(csv.includes("'  =2+2") && csv.includes("' @TEST") && csv.includes("'+1"));
  assert.ok(!csv.includes("nao-divulgar"));
});
