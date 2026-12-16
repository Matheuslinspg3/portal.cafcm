const supported = () => typeof window !== "undefined" && window.isSecureContext &&
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function decodeVapidKey(key) {
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]+$/.test(key)) throw new Error("Chave pública inválida.");
  const padded = key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(padded), ch => ch.charCodeAt(0));
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("Chave pública inválida.");
  return bytes;
}

export async function registerPushWorker() {
  if (!supported()) return null;
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  if (registration.active) return registration;
  // Do not wait forever if hosting or worker installation is misconfigured.
  let timer;
  try {
    return await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("O serviço de notificações não iniciou.")), 10000);
    })]);
  } finally { clearTimeout(timer); }
}

export function createPushApi(supabase, endpoint, key) {
  return async (action, body = {}) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session?.access_token) throw new Error("Entre novamente no portal.");
    const result = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify({ action, ...body }),
    });
    const value = await result.json().catch(() => ({}));
    if (!result.ok) throw new Error(value.error || "Serviço de notificações indisponível.");
    return value;
  };
}

export function pushSettingsMarkup() {
  return '<section class="card" data-push-settings><div class="card-head"><div><h2>Notificações no celular</h2><p class="muted-note">Receba novos alertas importantes mesmo com o portal fechado.</p></div></div><p data-push-status role="status" aria-live="polite">Verificando este dispositivo…</p><div class="push-actions" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" type="button" data-push-enable disabled>Ativar neste dispositivo</button><button class="btn btn-secondary" type="button" data-push-test disabled>Enviar teste</button><button class="btn btn-quiet" type="button" data-push-disable disabled>Desativar neste dispositivo</button></div><p class="muted-note">No iPhone/iPad, adicione o Portal à Tela de Início, abra-o pelo ícone e então ative os avisos. Na tela bloqueada, mostramos apenas uma mensagem genérica, sem dados de alunos ou empresas.</p></section>';
}

export async function mountPushSettings(root, api) {
  if (!root) return;
  const status = root.querySelector("[data-push-status]");
  const enable = root.querySelector("[data-push-enable]");
  const test = root.querySelector("[data-push-test]");
  const disable = root.querySelector("[data-push-disable]");
  const say = (message) => { status.textContent = message; };
  if (!supported()) {
    say("Este navegador não oferece Web Push neste contexto. Use um navegador compatível e HTTPS; no iPhone/iPad, instale o portal na Tela de Início.");
    return;
  }
  let reg, config;
  let busy = false;
  async function refresh() {
    const sub = await reg.pushManager.getSubscription();
    const server = sub ? await api("status", { endpoint: sub.endpoint }) : { subscribed: false };
    const active = !!sub && !!server.subscribed && Notification.permission === "granted";
    enable.disabled = active || Notification.permission === "denied" || !config.enabled;
    test.disabled = !active || !config.enabled;
    disable.disabled = !sub;
    say(active ? "Ativas neste dispositivo. Você receberá alertas importantes."
      : Notification.permission === "denied" ? "Permissão bloqueada. Altere as permissões do portal no navegador."
      : !config.enabled ? "Envio ainda não configurado pela administração."
      : "Desativadas neste dispositivo.");
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    [enable, test, disable].forEach(button => { button.disabled = true; });
    try { const message = await action(); await refresh(); if (message) say(message); }
    catch (error) {
      await refresh().catch(() => { disable.disabled = false; });
      say(error?.message || "Não foi possível concluir. Tente novamente.");
    } finally { busy = false; }
  }
  try {
    reg = await registerPushWorker();
    config = await api("config");
    await refresh();
  } catch { say("Notificações indisponíveis. A administração ainda precisa configurar o serviço."); return; }

  enable.addEventListener("click", () => run(async () => {
    // Ask while handling a genuine user gesture, not at page load.
    if (await Notification.requestPermission() !== "granted") throw new Error("Permissão não concedida.");
    let sub = await reg.pushManager.getSubscription();
    const key = decodeVapidKey(config.publicKey);
    if (sub && sub.options.applicationServerKey &&
        String(new Uint8Array(sub.options.applicationServerKey)) !== String(key)) {
      await api("unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    try { await api("subscribe", { subscription: sub.toJSON() }); }
    catch (error) { await sub.unsubscribe().catch(() => {}); throw error; }
  }));

  disable.addEventListener("click", () => run(async () => {
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    try { await api("unsubscribe", { endpoint: sub.endpoint }); }
    finally { await sub.unsubscribe(); }
  }));
  test.addEventListener("click", () => run(async () => {
    const sub = await reg.pushManager.getSubscription();
    if (!sub) throw new Error("Ative as notificações primeiro.");
    await api("test", { endpoint: sub.endpoint });
    // The push provider accepts the message, actual device delivery is asynchronous.
    return "Teste aceito pelo serviço de push. Confira seu celular.";
  }));
}

export async function disconnectPushDevice(api) {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  try { await api("unsubscribe", { endpoint: sub.endpoint }); }
  finally { await sub.unsubscribe(); }
}
