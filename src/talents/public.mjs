import { NOTICE, EDUCATION, attribution, SLUG, validateFields, MAX_PDF } from "../../supabase/functions/talentos/intake.mjs";

export function talentRoute(path) {
  if (!/^\/talentos(?:\/|$)/.test(path)) return undefined;
  if (/^\/talentos\/?$/.test(path)) return null;
  const slug = /^\/talentos\/c\/([^/]+)\/?$/.exec(path)?.[1];
  return slug && slug.length >= 2 && slug.length <= 80 && SLUG.test(slug) ? slug : false;
}

export async function renderPublicTalent(app, slug, { endpoint, key, brand, icon, escapeHtml: html, setBusy, showFormError }) {
  document.title = "Banco de Talentos | CAFCM";
  app.innerHTML = `<main class="talent-public"><div class="talent-sheet">
    <header class="talent-intro">
      ${brand(true)}
      <div><h1>Banco de <span>Talentos</span></h1>
        <p>Cadastre seu currículo para participar dos processos seletivos da CAFCM.</p>
        <div class="talent-origin" hidden></div>
      </div>
      <svg class="talent-art" viewBox="0 0 360 220" fill="none" aria-hidden="true">
        <path d="M0 200h78v-43h77v-46h77V65h128" stroke="#93e8ff" stroke-width="2"/>
        <path d="M0 200h78v-43h77v-46h77V65h128v155H0Z" fill="#fff" opacity=".08"/>
        <g stroke="white" stroke-width="3" stroke-linejoin="round"><path d="M47 115 261 12l-78 81-6-24z" fill="#0968e8"/>
          <path d="m47 115 79 3 135-106M126 118l9 32 20-44" fill="#19cbd3"/>
          <path d="M135 150 261 12l-83 118-23-24Z" fill="#fff"/>
        </g><path d="M-5 176q70 7 103-47" stroke="#fff" stroke-dasharray="6 6" stroke-width="2"/>
      </svg>
    </header>
    <section class="talent-form"><div class="spinner" aria-label="Carregando"></div></section>
  </div></main>`;
  const panel = app.querySelector(".talent-form");
  const unavailable = () => {
    panel.innerHTML = `<h2>Campanha indisponível</h2><p>Este link não está ativo. Você ainda pode se cadastrar pelo formulário geral.</p>
      <a class="btn btn-primary" href="/talentos">Abrir formulário geral ${icon("arrow")}</a>`;
  };
  if (slug === false) return unavailable();

  async function send(body) {
    const headers = { apikey: key };
    if (typeof body === "string") headers["Content-Type"] = "application/json";
    const response = await fetch(endpoint, { method: "POST", headers, body, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }
  const utm = attribution(Object.fromEntries(new URLSearchParams(location.search)));
  let visit;
  try {
    visit = await send(JSON.stringify({ slug, utm }));
    if (!visit?.viewId) throw new Error();
  } catch (error) {
    if (slug && error.message === "404") return unavailable();
    panel.innerHTML = `<h2>Não foi possível abrir o formulário.</h2><p>${error.message === "429" ? "Aguarde alguns minutos." : "Confira sua conexão e tente novamente."}</p><a class="btn btn-secondary" href="">Tentar novamente</a>`;
    return;
  }
  if (visit.name) {
    const origin = app.querySelector(".talent-origin");
    origin.hidden = false;
    origin.innerHTML = `${icon("flag")} <span>${html(visit.name)} · ${html(visit.city)}</span>`;
  }
  panel.innerHTML = `<h2>Seu cadastro</h2><p>Todos os campos são obrigatórios.</p>
    <form class="dialog-form" method="post" enctype="multipart/form-data">
      <label>Nome completo<input name="name" autocomplete="name" required minlength="2" maxlength="160"></label>
      <div class="form-grid two-columns">
        <label>Telefone com DDD<input name="phone" type="tel" autocomplete="tel" placeholder="(13) 99999-9999" required maxlength="25"></label>
        <label>E-mail<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
        <label>Cidade<input name="city" autocomplete="address-level2" required minlength="2" maxlength="120" value="${html(visit.city)}"></label>
        <label>Bairro<input name="neighborhood" autocomplete="address-level3" required minlength="2" maxlength="120"></label>
        <label>Escolaridade<select name="education" required><option value="">Selecione</option>${EDUCATION.map(v => `<option>${v}</option>`).join("")}</select></label>
        <label>Área de interesse<input name="interest" placeholder="Ex. Administração" required minlength="2" maxlength="120"></label>
      </div>
      <label>Currículo em PDF (até 5 MB)<input type="file" name="resume" accept=".pdf,application/pdf" required></label>
      <details class="privacy-note"><summary>${icon("shield")} Aviso de privacidade · LGPD</summary>
        <p>A CAFCM é responsável pelos seus dados. Usamos seu cadastro e currículo para avaliar seu perfil e entrar em contato sobre oportunidades enquanto você participar do banco. Só a equipe autorizada tem acesso. Este formulário não envia seu currículo diretamente a empresas.</p>
        <p>Registramos a visita e a origem do link para medir as campanhas. Não inclua documentos pessoais nem informações de saúde no currículo. Se você for menor de idade, leia este aviso com seu responsável.</p>
        <p>A participação é voluntária. Sem autorização não podemos incluir você no banco. Para consultar, corrigir ou excluir seus dados ou retirar seu consentimento gratuitamente, escreva para <a href="mailto:rh@cafcm.org.br">rh@cafcm.org.br</a>.</p>
      </details>
      <label class="talent-check"><input type="checkbox" name="consent" value="${NOTICE}" required>
        <span>Li o aviso e autorizo a CAFCM a usar meus dados e currículo para seleção e contato sobre vagas.</span></label>
      <button type="submit" class="btn btn-primary">Enviar cadastro ${icon("arrow")}</button>
    </form>`;
  const form = panel.querySelector("form");
  form.onsubmit = async event => {
    event.preventDefault();
    event.stopPropagation();
    if (form.querySelector("button").disabled) return;
    const body = new FormData(form);
    const fail = message => {
      showFormError(form, message);
      form.querySelector(".form-error").scrollIntoView({ block: "center" });
    };
    if (!validateFields(body)) return fail("Confira os campos, o e-mail e o telefone com DDD.");
    const file = body.get("resume");
    if (file.type !== "application/pdf" || !/\.pdf$/i.test(file.name) || !file.size || file.size > MAX_PDF) {
      return fail("Anexe um currículo em PDF de até 5 MB.");
    }
    body.set("viewId", visit.viewId);
    setBusy(form, true, "Enviando...");
    try {
      const result = await send(body);
      if (!result.received) throw new Error();
      panel.innerHTML = `<div class="talent-success">${icon("check")}</div><h2 tabindex="-1">Cadastro recebido!</h2><p>Seu currículo foi enviado à CAFCM. Se surgir uma oportunidade compatível com o seu perfil, nossa equipe entrará em contato.</p>`;
      panel.querySelector("h2").focus();
    } catch (error) {
      const messages = {
        400: "Confira os campos e tente novamente.", 410: "O formulário expirou ou a campanha foi encerrada. Reabra o link.",
        413: "O arquivo deve ter no máximo 5 MB.", 422: "PDF inválido ou com conteúdo ativo. Salve o currículo como PDF novamente.",
        429: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
      };
      fail(messages[error.message] || "Não foi possível confirmar o envio. Verifique sua conexão e tente novamente.");
    } finally {
      setBusy(form, false);
    }
  };
}
