export const MAX_PDF = 5 * 1024 * 1024;
export const NOTICE = "2026-12-14";
export const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
export const EDUCATION = [
  "Ensino fundamental incompleto", "Ensino fundamental completo",
  "Ensino médio em andamento", "Ensino médio incompleto", "Ensino médio completo",
  "Ensino técnico em andamento", "Ensino técnico completo",
  "Ensino superior em andamento", "Ensino superior completo", "Outra",
];
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function attribution(input) {
  return Object.fromEntries(UTM.flatMap(key => {
    const value = input?.[key];
    if (typeof value !== "string") return [];
    const clean = value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
    return clean ? [[key, clean]] : [];
  }));
}

export function validateFields(form) {
  const fields = {};
  for (const [key, max] of Object.entries({ name: 160, phone: 25, email: 254, city: 120, neighborhood: 120, interest: 120, education: 80 })) {
    const raw = form.get(key);
    if (typeof raw !== "string" || /[\u0000-\u001f\u007f]/.test(raw)) return null;
    const value = raw.trim().replace(/\s+/g, " ");
    if (value.length < 2 || value.length > max) return null;
    fields[key] = value;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email) || !EDUCATION.includes(fields.education)) return null;
  if (!/^[+()\d .-]+$/.test(fields.phone)) return null;
  fields.phone = fields.phone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (!/^[1-9]\d[2-9]\d{7,8}$/.test(fields.phone) || form.get("consent") !== NOTICE) return null;
  return { ...fields, email: fields.email.toLowerCase(), consent: NOTICE };
}

export async function validPdf(file) {
  if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || file.type !== "application/pdf" ||
      file.size < 32 || file.size > MAX_PDF) return false;
  const pdf = new TextDecoder("latin1").decode(await file.arrayBuffer());
  if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(pdf) || !/\b\d{1,10}\s+\d{1,5}\s+obj\b/.test(pdf)) return false;
  const end = /startxref\s+(\d{1,10})\s+%%EOF\s*$/.exec(pdf.slice(-2048));
  if (!end || !/^(xref\b|\d{1,10}\s+\d{1,5}\s+obj\b)/.test(pdf.slice(Number(end[1])))) return false;
  return !/\/(?:JavaScript|JS|Launch|EmbeddedFile|RichMedia)\b/.test(
    pdf.replace(/#([a-f\d]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  );
}
