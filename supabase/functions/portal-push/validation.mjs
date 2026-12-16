// Strict allowlist: users must not be able to use the server as an HTTP proxy.
const exactHosts = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
export function validPushEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
  try {
    const url = new URL(endpoint);
    const host = url.hostname;
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
      url.pathname.length > 1 &&
      (exactHosts.has(host) || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com"));
  } catch { return false; }
}
function keyBytes(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]+$/.test(value)) return null;
  try { return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=")), c => c.charCodeAt(0)); }
  catch { return null; }
}
export function validSubscription(value) {
  const p256dh = keyBytes(value?.keys?.p256dh), auth = keyBytes(value?.keys?.auth);
  return validPushEndpoint(value?.endpoint) && p256dh?.length === 65 && p256dh[0] === 4 && auth?.length === 16;
}
export function pushPayload({ type = "alert", level = "high", tag } = {}) {
  return JSON.stringify({ type: type === "test" ? "test" : "alert", level: level === "urgent" ? "urgent" : "high", tag });
}
