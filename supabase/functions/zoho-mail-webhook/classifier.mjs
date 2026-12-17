// Privacy-first Portuguese classifier: deterministic, contextual and explainable.
// No network calls, training data, third-party model or raw-message persistence.
const MAX_TEXT = 60_000;
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function plainText(html = '') {
  return String(html).slice(0, 250_000)
    .replace(/<(script|style|head|blockquote)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(?:br\b[^>]*|\/div|\/p|\/li)>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, x) => {
      if (!x.startsWith('#')) return entities[x.toLowerCase()] ?? ' ';
      const n = x[1].toLowerCase() === 'x' ? parseInt(x.slice(2), 16) : parseInt(x.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
    });
}
function normalize(s) {return String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}\n.!?;,-]+/gu,' ').replace(/[ \t]+/g,' ').trim();}
function currentMessage(text) {
  return text.split(/\n\s*(?:-{2,}\s*(?:mensagem original|original message|forwarded message)|(?:em|on) .{1,180} (?:escreveu|wrote):|de:\s*[^\n]+\n\s*(?:enviado|sent):|>)/i)[0].slice(0,MAX_TEXT);
}
const patterns = {
  complaint: /\b(?:reclamacao|reclamacoes|reclamar|(?:registrar|formalizar|apresentar) (?:uma )?queixa|insatisfeit[oa]s?|insatisfacao|decepcionad[oa]s?|decepcao|indignad[oa]s?|inaceitavel|lamentavel|pessim[oa]s?|descaso|desrespeito|mau atendimento|falta de respeito|nao gostei|nao estamos satisfeitos|nao estou satisfeit[oa]|nao fiquei satisfeit[oa]|atendimento ruim|experiencia ruim|deixou a desejar|muito frustrad[oa]|frustracao)\b/,
  delay: /\b(?:sem resposta|sem retorno|nao (?:recebi|recebemos|obtive) (?:resposta|retorno)|ninguem (?:responde|retorna|resolve)|ate agora (?:nada|nao)|ainda (?:nao|sem) (?:resolv\w*|respond\w*|retorn\w*|respost\w*)|ja (?:cobrei|reclamei)|pela (?:segunda|terceira|quarta) vez|novamente (?:sem|nao)|continuamos? (?:aguardando|sem)|nao foi resolvid[oa]|problema persiste|continua sem|varias vezes)\b/,
  adverse: /\b(?:problema|falha|erro|atraso|pendencia|atendimento|resposta|retorno|resolucao|solucao|cobranca|valor|pagamento|contrato|documentacao)\b/,
  remedy: /\b(?:exijo|exigimos|quero uma solucao|preciso de uma solucao|solicito (?:uma )?(?:providencia|solucao)|resolvam|providencias imediatas|cobranca (?:e )?indevida|valor (?:e )?indevido|nao cumpriu|descumprimento|nao cumpriram|perdi a paciencia|ultima tentativa|ultima chance)\b/,
  conflict: /\b(?:(?:relato|relatamos|comunico|denuncio|houve|enfrento|estou enfrentando|presenciei) (?:um |uma )?(?:conflito|desentendimento|briga) (?:com|entre|no trabalho|na equipe)|(?:conflito|desentendimento|briga) (?:com|entre) .{1,70}\b(?:intervencao|mediacao|providencias))\b/,
  cancellation: /\b(?:quero|queremos|pretendo|solicito|solicitamos|vou|iremos|vamos|decidimos)\s+(?:(?:o|a|um|uma)\s+)?(?:cancelar|cancelamento|encerrar|encerramento|rescindir|rescisao)\b|\b(?:cancelar|rescindir|encerrar)\s+(?:o|a|nosso|nossa)\s+(?:contrato|parceria|servico)\b/,
  legal: /\b(?:vou|iremos|vamos|pretendo|pretendemos|ameaco|terei que)\s+(?:acionar|processar|denunciar|procurar|recorrer|entrar com)\b.{0,70}\b(?:justica|judicial|ministerio publico|advogado|advogada|procon|mpt|processo|denuncia)\b|\b(?:notificacao extrajudicial|denuncia formal|acao judicial|medidas judiciais)\b/,
  safety: /\b(?:fui|foi|estou sendo|esta sendo) (?:agredid[oa]|ameacad[oa]|assediad[oa]|discriminad[oa])\b|\b(?:sofri|sofreu|esta sofrendo|relato de|denuncio|denunciamos|foi vitima de|estou sofrendo|fui vitima de)\s+(?:um |uma )?(?:assedio|agressao|ameaca|discriminacao|violencia|abuso|risco grave)\b/,
  urgent: /\b(?:urgente|imediat[oa]|hoje sem falta|prazo final|ultima tentativa|ultima chance|inaceitavel)\b/,
};
// Remove only the negated phrase so a separate complaint in the same message survives.
const rejected = [
  /\b(?:sem|nenhuma) (?:reclamacao|reclamacoes|queixa|conflito|insatisfacao|problemas?)\b/g,
  /\bnao (?:temos|tenho|houve|ha) (?:nenhum(?:a)? )?(?:reclamacao|reclamacoes|insatisfacao|problema|conflito|desentendimento)\b/g,
  /\bnada (?:a|do que) reclamar\b/g,
  /\bnao (?:fui|foi|estou sendo|esta sendo) (?:agredid[oa]|ameacad[oa]|assediad[oa]|discriminad[oa])\b/g,
  /\bnao (?:quero|preciso) (?:registrar|formalizar|apresentar) (?:uma )?queixa\b/g,
  /\bnao (?:estou|estamos|fiquei|ficamos) (?:insatisfeit[oa]s?|decepcionad[oa]s?)\b/g,
  /\b(?:nao se trata de uma? reclamacao|nao quero (?:cancelar|rescindir)|nao pretendemos cancelar)\b/g,
];
const systemMail = /\b(?:delivery status notification|undeliverable|mail delivery failed|out of office|resposta automatica|automatic reply|newsletter|boletim informativo)\b/;
export function classifyMail({ subject='', summary='', html='' } = {}) {
  const subjectText = normalize(subject);
  if (systemMail.test(subjectText) || /^\s*(?:fw|fwd|enc):/i.test(String(subject))) return { alert:false, category:'ignored', priority:null, score:0 };
  const body = currentMessage(html ? plainText(html) : summary);
  const text = rejected.reduce((value, pattern) => value.replace(pattern, ' '), normalize(`${subject}\n${body}`));
  const flags = Object.fromEntries(Object.entries(patterns).map(([k,v])=>[k,v.test(text)]));
  let category='neutral', score=0;
  if (flags.safety) {category='safety';score=10;}
  else if(flags.legal) {category='legal';score=10;}
  else if(flags.cancellation) {category='cancellation';score=8;}
  else if(flags.complaint) {category='complaint';score=4 + Number(flags.delay)*2 + Number(flags.remedy)*2 + Number(flags.urgent)*2;}
  else if(flags.delay && (flags.adverse || flags.remedy)) {category='unresolved';score=4+Number(flags.remedy)*2+Number(flags.urgent)*2;}
  else if(flags.conflict || (flags.remedy && flags.adverse)) {category='dispute';score=4+Number(flags.urgent)*2;}
  return {alert:score>=4, category, priority:score>=8?'urgent':score>=4?'high':null, score};
}

// On-demand explanation for the authorized portal reader only. Historical
// notifications retain their original category even if the rules have changed.
export function matchingMailPhrases({subject = '', summary = ''} = {}) {
  const {category, alert} = classifyMail({subject, summary});
  if (!alert) return [];
  const rules = {
    complaint: ['complaint', 'delay', 'remedy', 'urgent'],
    unresolved: ['delay', 'remedy', 'adverse', 'urgent'],
    dispute: ['conflict', 'remedy', 'urgent'],
    cancellation: ['cancellation'], legal: ['legal'], safety: ['safety']
  };
  // Keep original accents and case. Mask negations without shifting offsets.
  const source = `${subject}\n${currentMessage(summary)}`.normalize('NFC')
    .replace(/[^\p{L}\p{N}\n.!?;,-]+/gu, ' ').trim();
  const folded = normalize(source);
  if (source.length !== folded.length) return [];
  const text = rejected.reduce((s, rule) => s.replace(rule, m => ' '.repeat(m.length)), folded);
  const phrases = new Set();
  for (const key of rules[category]) {
    const match = patterns[key].exec(text);
    if (match) phrases.add(source.slice(match.index, match.index + match[0].length));
  }
  return [...phrases];
}
