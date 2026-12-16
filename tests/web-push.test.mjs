import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { decodeVapidKey } from "../src/push/preferences.mjs";
import { validPushEndpoint, validSubscription, pushPayload } from "../supabase/functions/portal-push/validation.mjs";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");
const publicKey = Buffer.from([4,...new Uint8Array(64)]).toString("base64url");
const auth = Buffer.alloc(16).toString("base64url");

test("PWA declares standalone, correct scope, and existing installation icons", async () => {
  const manifest = JSON.parse(await read("dist/manifest.webmanifest"));
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.scope, "/");
  for (const size of [192,512]) {
    const icon = manifest.icons.find(i=>i.sizes===size+"x"+size);
    const file = await readFile(new URL("../dist" + icon.src, import.meta.url));
    assert.equal(file.readUInt32BE(16),size);
    assert.equal(file.readUInt32BE(20),size);
  }
  assert.match(await read("dist/index.html"), /rel="manifest"/);
  assert.match(await read("vercel.json"), /Service-Worker-Allowed/);
});
test("VAPID key parsing rejects malformed keys", () => {
  assert.equal(decodeVapidKey(publicKey).length,65);
  for(const value of ["", "abc", "http://example.com", Buffer.alloc(65).toString("base64url")])
    assert.throws(()=>decodeVapidKey(value));
});
test("only known HTTPS push providers and expected encryption keys are accepted", () => {
  for(const endpoint of ["https://fcm.googleapis.com/fcm/send/abc","https://updates.push.services.mozilla.com/wpush/v2/abc","https://web.push.apple.com/Q","https://wns1.notify.windows.com/abc"])
    assert.equal(validPushEndpoint(endpoint),true);
  for(const endpoint of ["http://fcm.googleapis.com/token","https://fcm.googleapis.com.evil.test/token","https://user@fcm.googleapis.com/token","https://127.0.0.1/x","https://fcm.googleapis.com:444/x","https://169.254.169.254/x","https://fcm.googleapis.com/"])
    assert.equal(validPushEndpoint(endpoint),false,endpoint);
  assert.equal(validSubscription({endpoint:"https://fcm.googleapis.com/fcm/send/a",keys:{p256dh:publicKey,auth}}),true);
  assert.equal(validSubscription({endpoint:"https://fcm.googleapis.com/fcm/send/a",keys:{p256dh:publicKey,auth:"invalid"}}),false);
});
test("payload contains only enumerated fields, no personal details", () => {
  assert.deepEqual(JSON.parse(pushPayload({type:"alert",level:"urgent",tag:"job",message:"Dado privado",recipient:"Pessoa"})),{type:"alert",level:"urgent",tag:"job"});
});
test("service worker displays generic push and opens only the fixed portal route", async () => {
  const listeners = {}, shown = [], opened = [];
  const context = { URL, self: {
    addEventListener(name, callback) { listeners[name]=callback; },
    location: { origin:"https://portal.cafcm.org.br" },
    registration:{showNotification(...args){shown.push(args);return Promise.resolve();}},
    clients:{matchAll:async()=>[],openWindow:async(url)=>opened.push(url)},
  }};
  vm.runInNewContext(await read("dist/sw.js"),context);
  let task;
  listeners.push({data:{json:()=>({level:"urgent",title:"private",body:"private",url:"https://evil.test",tag:"job"})},waitUntil:p=>task=p});
  await task;
  assert.equal(shown[0][0],"Portal CAFCM");
  assert.match(shown[0][1].body,/urgente/);
  assert.doesNotMatch(JSON.stringify(shown),/private|evil/);
  listeners.notificationclick({notification:{close(){},data:{path:"https://evil.test"}},waitUntil:p=>task=p});
  await task;
  assert.deepEqual(opened,["https://portal.cafcm.org.br/notificacoes"]);
  assert.equal(listeners.fetch,undefined);
});
test("integration preserves existing central and private subscription tables", async () => {
  const [app,bundle,sql,edge] = await Promise.all([read("src/app.js"), read("dist/app.js"), read("supabase/migrations/20261216090000_portal_web_push.sql"),read("supabase/functions/portal-push/index.ts")]);
  assert.match(app,/mountPushSettings/);
  assert.match(bundle,/portal-push/);
  assert.match(app,/disconnectPushDevice\(pushApi\)/);
  assert.match(sql,/after insert or update of kind, priority, status, recipient_id/);
  assert.match(sql,/unique\(notification_id, subscription_id, level\)/);
  assert.match(sql,/for update of d skip locked/);
  assert.match(sql,/enable row level security/g);
  assert.match(sql,/revoke all on public\.portal_push_subscriptions from public, anon, authenticated/);
  assert.match(edge,/admin\.auth\.getUser\(bearer\)/);
  assert.match(edge,/profile\?\.role === "cafcm_admin"/);
  assert.match(edge,/\.eq\("user_id",userId\)/);
  assert.match(edge,/redirect: "error"/);
  assert.doesNotMatch(bundle,/PORTAL_PUSH_VAPID_PRIVATE_KEY|PORTAL_PUSH_DISPATCH_SECRET/);
});
