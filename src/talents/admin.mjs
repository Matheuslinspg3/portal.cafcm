import { makeSlug, publicLink, conversion, talentCsv } from "./helpers.mjs";
import { SLUG } from "../../supabase/functions/talentos/intake.mjs";

const PAGE = 25;
const tabs = { dashboard: "Indicadores", candidates: "Candidatos", campaigns: "Campanhas" };

async function unwrap(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

export async function renderTalentAdmin(content, {
  supabase, icon, escapeHtml: h, pageHead, metric, emptyState, showToast, formatPhone, formatDate,
  downloadTextFile, csvCell, selectOptions, candidateStatusLabels, showFormError, setBusy,
}) {
  const stages = { new: "Novo", screening: "Em análise", contacted: "Contatado", referred: "Encaminhado", contracted: "Contratado" };
  const statuses = { ...candidateStatusLabels, ...stages };
  const campaigns = new Map();
  let tab = "dashboard";
  let page = 0;
  let revision = 0;
  let filter = {};
  let currentRows = [];
  const name = id => campaigns.get(id)?.name || "Link permanente";
  const link = (item, tagged) => publicLink(location.origin, item, tagged);
  const common = () => ({ p_start: filter.start || null, p_end: filter.end || null, p_campaign: filter.campaign || null });
  const list = (offset, limit) => unwrap(supabase.rpc("talent_candidates", {
    ...common(), p_search: filter.search || null, p_status: filter.status || null, p_city: filter.city || null,
    p_duplicates: !!filter.duplicates, p_offset: offset, p_limit: limit,
  }));
  const copy = (url, label) => `<button type="button" class="btn btn-secondary btn-small" data-copy-tracked-link="${h(url)}">${icon("copy")}${label}</button>`;
  const all = () => [...campaigns.values()];
  async function loadCampaigns() {
    const items = [];
    while (true) {
      const batch = await unwrap(supabase.from("talent_campaigns").select("id,name,city,channel,slug,active")
        .order("created_at", { ascending: false }).order("id").range(items.length, items.length + 499));
      items.push(...batch);
      if (batch.length < 500) break;
    }
    campaigns.clear();
    items.forEach(item => campaigns.set(item.id, item));
  }

  content.innerHTML = `<section class="talent-admin">
    ${pageHead("Banco de Talentos", "Acompanhe os cadastros e as campanhas de divulgação.", copy(link(), "Copiar link permanente"))}
    <nav class="operations-tabs" aria-label="Banco de Talentos"></nav>
    <div class="talent-body"></div>
  </section>`;
  const root = content.querySelector(".talent-admin");
  const body = root.querySelector(".talent-body");

  function filters() {
    return `<form class="card talent-filters dialog-form" data-filter>
      <label>De<input type="date" name="start" value="${h(filter.start)}"></label>
      <label>Até<input type="date" name="end" value="${h(filter.end)}"></label>
      <label>Campanha<select name="campaign">
        <option value="">Todas</option><option value="direct" ${filter.campaign === "direct" ? "selected" : ""}>Link permanente</option>
        ${all().map(c => `<option value="${c.id}" ${filter.campaign === c.id ? "selected" : ""}>${h(c.name)} · ${h(c.slug)}</option>`).join("")}
      </select></label>
      ${tab === "candidates" ? `<label>Busca<input type="search" name="search" maxlength="160" placeholder="Nome, contato, bairro ou área" value="${h(filter.search)}"></label>
        <label>Cidade<input name="city" maxlength="120" value="${h(filter.city)}"></label>
        <label>Situação<select name="status"><option value="">Todas</option>${selectOptions(statuses, filter.status)}</select></label>
        <label class="talent-check"><input type="checkbox" name="duplicates" ${filter.duplicates ? "checked" : ""}>Possíveis duplicados</label>` : ""}
      <div class="talent-actions"><button type="submit" class="btn btn-primary">Filtrar</button>
        <button type="button" class="btn btn-quiet" data-reset>Limpar</button></div>
    </form>`;
  }

  function dashboard(report) {
    const totals = key => report.campaigns.reduce((n, row) => n + row[key], 0);
    const stats = new Map(report.campaigns.map(row => [row.id, row]));
    const rows = [...campaigns.keys(), "direct"].filter(id => !filter.campaign || filter.campaign === id)
      .map(id => stats.get(id) || { id, visits: 0, entries: 0, converted: 0 })
      .sort((a,b) => b.entries - a.entries || b.visits - a.visits);
    function breakdown(key, title) {
      const values = report.distribution.filter(v => v.category === key);
      return `<section class="card"><h2>${title}</h2><div class="talent-bars">
        ${values.map(item => `<div><span>${h(item.label)}</span><b>${item.entries}</b>
          <meter max="${values[0].entries}" value="${item.entries}" aria-label="${h(item.label)}"></meter></div>`).join("") || "<p>Sem cadastros.</p>"}
      </div></section>`;
    }
    return `<section class="metric-grid">
      ${metric("Candidatos", report.candidates, "users", "Pessoas distintas")}
      ${metric("Visualizações", totals("visits"), "eye")}
      ${metric("Cadastros", totals("entries"), "tasks", "Inclui novos envios")}
      ${metric("Conversão", conversion(totals("converted"), totals("visits")), "flag")}
    </section>
    <section class="card"><h2>Desempenho por campanha</h2>
      <div class="talent-scroll"><table>
        <thead><tr><th>Campanha</th><th>Visualizações</th><th>Cadastros</th><th>Conversão</th></tr></thead>
        <tbody>${rows.map(r => `<tr><th scope="row">${h(name(r.id))}${campaigns.has(r.id) ? `<small>/${h(campaigns.get(r.id).slug)}</small>` : ""}</th>
          <td>${r.visits}</td><td>${r.entries}</td><td>${conversion(r.converted, r.visits)}</td></tr>`).join("")}</tbody>
      </table></div>
      <p class="form-note">Conversão é a parcela das visualizações do período que resultaram em cadastro. Os cadastros contam pela data de envio, no horário de Brasília.</p>
    </section>
    <div class="talent-breakdown">${breakdown("city","Por cidade")}${breakdown("neighborhood","Por bairro")}${breakdown("channel","Por canal")}</div>`;
  }

  function campaignEditor(item = {}) {
    return `<form class="card dialog-form" data-editor="${item.id || ""}">
      <h2>${item.id ? "Editar campanha" : "Nova campanha"}</h2>
      <div class="form-grid two-columns">
        <label>Nome<input required minlength="2" maxlength="120" name="name" value="${h(item.name)}"></label>
        <label>Cidade<input required minlength="2" maxlength="120" name="city" value="${h(item.city)}"></label>
        <label>Canal de divulgação<input required minlength="2" maxlength="80" name="channel" placeholder="Ex. Instagram" value="${h(item.channel)}"></label>
        <label>Slug<input required minlength="2" maxlength="80" name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Letras minúsculas, números e hífens" value="${h(item.slug)}"></label>
      </div>
      <output class="form-note">${item.id ? h(link(item)) : "O link será gerado a partir do nome."}</output>
      ${item.id ? "<small>Se alterar o slug, o link anterior deixará de funcionar.</small>" : ""}
      <label class="talent-check"><input type="checkbox" name="active" ${item.active === false ? "" : "checked"}>Ativa</label>
      <div class="talent-actions"><button type="submit" class="btn btn-primary">Salvar campanha</button>
      <button type="button" class="btn btn-quiet" data-cancel>Cancelar</button></div>
    </form>`;
  }

  function campaignList() {
    return `<div class="talent-actions"><button class="btn btn-primary" data-edit="">${icon("plus")}Nova campanha</button>
      <a class="btn btn-quiet" target="_blank" rel="noopener" href="/talentos">Abrir formulário geral ${icon("arrow")}</a></div>
      <div class="talent-editor" hidden></div>
      ${all().map(c => `<article class="card talent-record">
        <div><h2>${h(c.name)} <small class="talent-badge ${c.active ? "" : "muted"}">${c.active ? "Ativa" : "Inativa"}</small></h2>
          <p>${h(c.city)} · ${h(c.channel)}</p><a href="${h(link(c))}" target="_blank" rel="noopener">${h(link(c))}</a>
        </div>
        <div class="talent-actions">${copy(link(c), "Link")}${copy(link(c,true), "Com UTM")}
          <button class="btn btn-quiet btn-small" data-edit="${c.id}">${icon("edit")}Editar</button>
          <button class="btn btn-secondary btn-small" data-toggle="${c.id}">${c.active ? "Desativar" : "Ativar"}</button>
        </div></article>`).join("") || emptyState("Nenhuma campanha", "Crie uma campanha para acompanhar os acessos por link.")}`;
  }

  function candidates(rows) {
    currentRows = rows;
    if (!rows.length) return emptyState("Nenhum candidato encontrado", "Confira o período e os filtros selecionados.");
    const total = rows[0].total;
    return `<div class="talent-results"><strong>${total} candidato(s)</strong>
      <button class="btn btn-secondary btn-small" data-export>${icon("download")}Exportar CSV</button></div>
      <p class="form-note">Último cadastro por pessoa nos filtros selecionados. Reenvios ou coincidências de telefone ou e-mail são sinalizados para conferência.</p>
      ${rows.map((c, index) => `<article class="card talent-record">
        <div><h2>${h(c.full_name)} ${c.duplicate ? '<small class="talent-badge warn">Possível duplicidade</small>' : ""}</h2>
          <p>${h(formatPhone(c.phone))} · ${h(c.email)}</p>
          <p>${h(c.city)} · ${h(c.neighborhood)} · ${h(c.education_level)} · ${h(c.interest_area)}</p>
          <small>${h(name(c.campaign_id))} · ${h(c.channel)} · ${formatDate(c.registered_at,true)}</small>
          ${Object.keys(c.utm).length ? `<details><summary>Parâmetros UTM</summary>${Object.entries(c.utm).map(([k,v]) => `<p>${h(k)} · ${h(v)}</p>`).join("")}</details>` : ""}
        </div>
        <div class="talent-options">
          <select aria-label="Situação de ${h(c.full_name)}" data-stage="${index}" ${["hired","archived"].includes(c.status) ? "disabled" : ""}>
            ${selectOptions({ ...stages, [c.status]: statuses[c.status] }, c.status)}</select>
          <div class="talent-actions">
            <button class="btn btn-small btn-quiet" data-edit-candidate="${c.id}">Ficha</button>
            ${c.storage_path ? `<button class="btn btn-small btn-secondary" data-preview="${index}">${icon("eye")}Ver PDF</button>
            <button class="btn btn-small btn-secondary" data-download="${index}">${icon("download")}Baixar</button>` : "PDF indisponível"}
          </div>
        </div>
      </article>`).join("")}
      <div class="talent-actions"><button class="btn btn-secondary btn-small" data-page="-1" ${page ? "" : "disabled"}>Anterior</button>
      <span>${page+1} de ${Math.ceil(total / PAGE)}</span>
      <button class="btn btn-secondary btn-small" data-page="1" ${(page+1)*PAGE >= total ? "disabled" : ""}>Próxima</button></div>`;
  }

  async function refresh() {
    const request = ++revision;
    root.querySelector("nav").innerHTML = Object.entries(tabs).map(([id, title]) =>
      `<button class="${id === tab ? "active" : ""}" aria-pressed="${id === tab}" data-tab="${id}">${title}</button>`).join("");
    body.innerHTML = '<div class="spinner" aria-label="Carregando"></div>';
    try {
      const data = tab === "dashboard" ? await unwrap(supabase.rpc("talent_dashboard", common()))
        : tab === "candidates" ? await list(page * PAGE, PAGE) : null;
      if (request !== revision) return;
      body.innerHTML = tab === "campaigns" ? campaignList() : filters() + (tab === "dashboard" ? dashboard(data) : candidates(data));
    } catch {
      if (request === revision) body.innerHTML = emptyState("Não foi possível carregar os dados", "Verifique o acesso e a conexão.",
        '<button class="btn btn-secondary" data-reload>Tentar novamente</button>');
    }
  }

  async function exportCsv() {
    const request = revision;
    const rows = [];
    do {
      const batch = await list(rows.length, 500);
      if (request !== revision || !root.isConnected) return;
      if (!batch.length) break;
      rows.push(...batch);
    } while (rows.length < rows[0].total);
    downloadTextFile("talentos.csv", talentCsv(rows, name, statuses, csvCell), "text/csv;charset=utf-8");
  }

  async function resume(candidate, preview) {
    const file = await unwrap(supabase.storage.from("cafcm-recruitment").download(candidate.storage_path));
    if (!root.isConnected) return;
    const url = URL.createObjectURL(new Blob([file], { type: "application/pdf" }));
    const anchor = document.createElement("a");
    anchor.download = "curriculo.pdf";
    anchor.href = url;
    if (!preview) {
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return;
    }
    const dialog = document.createElement("dialog");
    dialog.className = "talent-preview";
    dialog.innerHTML = `<div class="talent-results"><strong>${h(candidate.full_name)}</strong>
      <button class="btn btn-small btn-secondary">Fechar</button></div>
      <iframe title="Currículo em PDF" src="${url}"></iframe>`;
    anchor.textContent = "Baixar currículo";
    dialog.firstElementChild.append(anchor);
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.onclose = () => { URL.revokeObjectURL(url); dialog.remove(); };
    root.append(dialog);
    dialog.showModal();
  }

  root.oninput = event => {
    const form = event.target.closest("[data-editor]");
    if (!form) return;
    const slug = form.elements.slug;
    if (event.target === slug) slug.dataset.custom = "true";
    if (!form.dataset.editor && !slug.dataset.custom) slug.value = makeSlug(form.elements.name.value);
    form.querySelector("output").textContent = link({ slug: slug.value });
  };
  root.onsubmit = async event => {
    event.preventDefault();
    event.stopPropagation();
    const form = event.target;
    const values = Object.fromEntries([...new FormData(form)].map(([k,v]) => [k,v.trim()]));
    if (form.hasAttribute("data-filter")) {
      if (values.end && values.start > values.end) return showFormError(form, "A data inicial deve ser anterior ou igual à final.");
      filter = values;
      page = 0;
      return refresh();
    }
    if (!SLUG.test(values.slug) || [values.name, values.city, values.channel].some(v => v.length < 2)) {
      return showFormError(form, "Revise os campos e o slug da campanha.");
    }
    const id = form.dataset.editor;
    setBusy(form, true);
    try {
      const table = supabase.from("talent_campaigns");
      const payload = { ...values, active: !!values.active };
      const saved = await unwrap((id ? table.update(payload).eq("id", id) : table.insert(payload)).select("id").single());
      campaigns.set(saved.id, { ...payload, id: saved.id });
      showToast("Campanha salva.");
      if (form.isConnected) await refresh();
    } catch (error) {
      showFormError(form, error.code === "23505" ? "Esse slug já está em uso." : "Não foi possível salvar a campanha.");
    } finally {
      setBusy(form, false);
    }
  };
  root.onchange = async event => {
    const select = event.target.closest("[data-stage]");
    if (!select) return;
    const item = currentRows[select.dataset.stage];
    select.disabled = true;
    try {
      const saved = await unwrap(supabase.from("candidates").update({ status: select.value })
        .eq("id", item.id).eq("status", item.status).select("status").single());
      item.status = saved.status;
      showToast("Situação atualizada.");
      if (filter.status && select.isConnected) { page = 0; await refresh(); }
    } catch {
      select.value = item.status;
      showToast("Não foi possível alterar a situação. Atualize a lista.", "error");
    } finally {
      select.disabled = false;
    }
  };
  root.onclick = async event => {
    const button = event.target.closest("button");
    if (!button || button.type === "submit" && button.form) return;
    const action = button.dataset;
    if (action.tab || "reset" in action || action.page) {
      if (action.tab) tab = action.tab;
      if ("reset" in action) filter = {};
      page = action.page ? page + Number(action.page) : 0;
      await refresh();
      if (action.page) root.scrollIntoView();
      return;
    }
    if ("edit" in action || "cancel" in action) {
      const editor = root.querySelector(".talent-editor");
      editor.hidden = "cancel" in action;
      editor.innerHTML = editor.hidden ? "" : campaignEditor(campaigns.get(action.edit));
      editor.querySelector("input")?.focus();
      return;
    }
    if (!["toggle","export","preview","download"].some(k => k in action)) return;
    button.disabled = true;
    try {
      if (action.toggle) {
        const item = campaigns.get(action.toggle);
        const saved = await unwrap(supabase.from("talent_campaigns").update({ active: !item.active })
          .eq("id", item.id).select("active").single());
        item.active = saved.active;
        if (button.isConnected) await refresh();
      } else if ("export" in action) await exportCsv();
      else await resume(currentRows[action.preview ?? action.download], "preview" in action);
    } catch {
      showToast("Não foi possível concluir a ação. Verifique o acesso e tente novamente.", "error");
    } finally {
      button.disabled = false;
    }
  };

  await loadCampaigns();
  await refresh();
}
