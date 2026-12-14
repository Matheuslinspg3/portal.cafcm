import { UTM } from "../../supabase/functions/talentos/intake.mjs";

export function makeSlug(text) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-|-$/g, "");
}

export function publicLink(origin, campaign, tagged = false) {
  const link = new URL(campaign ? "/talentos/c/" + campaign.slug : "/talentos", origin);
  if (campaign && tagged) {
    link.searchParams.set("utm_source", campaign.channel);
    link.searchParams.set("utm_campaign", campaign.slug);
  }
  return link.href;
}

export function conversion(converted, visits) {
  return visits ? (converted / visits).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 }) : "—";
}

export function talentCsv(rows, campaignName, statuses, csvCell) {
  const safeCell = value => {
    const text = String(value ?? "").replace(/[\r\n\t]/g, " ");
    return csvCell(/^\s*[=+@-]/.test(text) ? "'" + text : text);
  };
  const lines = [["Nome", "Telefone", "E-mail", "Cidade", "Bairro", "Escolaridade", "Área de interesse",
    "Situação", "Possível duplicidade", "Último cadastro (UTC)", "Campanha", "Canal", ...UTM]];
  for (const row of rows) {
    lines.push([row.full_name, row.phone, row.email, row.city, row.neighborhood, row.education_level, row.interest_area,
      statuses[row.status], row.duplicate ? "Sim" : "Não", new Date(row.registered_at).toISOString(),
      campaignName(row.campaign_id), row.channel, ...UTM.map(key => row.utm?.[key])]);
  }
  return "\uFEFF" + lines.map(line => line.map(safeCell).join(";")).join("\r\n") + "\r\n";
}
