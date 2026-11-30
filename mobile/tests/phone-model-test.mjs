// The phone's own model, end to end in the Android app: Asha writes privately from a browser; Bala's phone
// reads it with the model running on the phone (OnDeviceModel.java), and the server learns nothing.
// Usage (from mobile/), with an emulator or phone attached and a local test server
// (cd ../web && TEST_LOGIN_SECRET=localtest npx next start -p 3217):
//   EQUAL_URL=http://localhost:3217 EQUAL_DEBUG=1 npx cap sync android && (cd android && gradlew assembleDebug)
//   CHROME_PATH=<chrome> node tests/phone-model-test.mjs
// The model file is downloaded on the phone the first time (minutes); later runs reuse it.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { chromium, _android as android } from "playwright-core";

const sdk = process.env.ANDROID_HOME ?? path.join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk");
const adb = (...args) => execFileSync(path.join(sdk, "platform-tools", "adb"), args, { encoding: "utf8" }).trim();
const APP = "com.agentsbakery.myequal";
const B = "http://localhost:3217";
const stamp = Date.now().toString(36);
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const post = (page, url, body) => page.evaluate(async ([url, body]) => (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(), [url, body]);
const state = (page) => page.evaluate(async () => (await fetch("/api/state")).json());
const waitKeys = (page) => page.waitForFunction(async () => ((await (await fetch("/api/state")).json()).me?.keyIds ?? []).length > 0, null, { timeout: 30000 });

// Bala: the app on the phone, pointed at the local server through adb reverse.
adb("reverse", "tcp:3217", "tcp:3217");
adb("install", "-r", path.join("android", "app", "build", "outputs", "apk", "debug", "app-debug.apk"));
adb("shell", "am", "force-stop", APP);
adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
const [device] = await android.devices();
const bala = await (await device.webView({ pkg: APP }, { timeout: 120000 })).page();
bala.setDefaultTimeout(60000);
await bala.waitForFunction(() => location.href.startsWith("http://localhost:3217"), null, { timeout: 60000 });
const balaUser = (await post(bala, "/api/auth", { email: `phone-bala-${stamp}@example.com`, name: "Bala", secret: "localtest" })).user;
await post(bala, "/api/demo", { on: false });
await bala.reload();
await waitKeys(bala);

const info = await bala.evaluate(() => window.Capacitor.Plugins.Equal.modelInfo());
check("the app reports the phone's model", ["nano", "file"].includes(info.engine), JSON.stringify(info));

// Asha: an ordinary browser.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const asha = await (await browser.newContext()).newPage();
asha.setDefaultTimeout(30000);
await asha.goto(B);
const ashaUser = (await post(asha, "/api/auth", { email: `phone-asha-${stamp}@example.com`, name: "Asha", secret: "localtest" })).user;
await post(asha, "/api/demo", { on: false });
await asha.reload();
await waitKeys(asha);

const toBala = (await post(asha, "/api/chats", { userId: balaUser.id })).contactId;
const toAsha = (await post(bala, "/api/chats", { userId: ashaUser.id })).contactId;
await post(asha, "/api/keys", { privateMode: true });
await post(bala, "/api/keys", { privateMode: true });
await post(bala, "/api/contacts", { contactId: toAsha, family: true });

// Bala turns on Equal on this device from Settings. The text names the phone's model, not a browser download.
await bala.reload();
await bala.getByLabel("Settings").dispatchEvent("click");
const plan = bala.getByText(/Gemini Nano|Qwen2\.5/).first();
await plan.waitFor({ timeout: 20000 });
check("Settings says which model the phone will use", true, (await plan.innerText()).slice(0, 140));
await bala.getByRole("button", { name: /Let Equal read private chats here/ }).dispatchEvent("click");
await bala.getByRole("button", { name: /Equal on this device is on/ }).waitFor();
check("Equal on this device can be turned on in the app", true);

// Asha writes two private messages.
await asha.goto(`${B}/?c=${encodeURIComponent(toBala)}`);
await asha.getByText("🔒 Private").first().waitFor({ timeout: 15000 });
const box = asha.locator("textarea, input[placeholder*='essage']").last();
for (const text of ["I'll book the train tickets tomorrow and send you the PDF.", "Honestly I'm feeling really low today. Nothing is going right and I miss home."]) {
  await box.fill(text);
  await box.press("Enter");
  await asha.getByText(text).first().waitFor({ timeout: 15000 });
}

// The phone reads both, with its own model.
const t0 = Date.now();
await bala.goto(B);
let mind = null;
for (let i = 0; i < 360; i++) {
  mind = await bala.evaluate(
    (id) =>
      new Promise((resolve) => {
        const req = indexedDB.open("my-equal-mind", 1);
        req.onsuccess = () => {
          try {
            const get = req.result.transaction("mind").objectStore("mind").get(id);
            get.onsuccess = () => resolve(get.result ?? null);
            get.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      }),
    balaUser.id,
  );
  if (mind && Object.keys(mind.read ?? {}).length >= 2) break;
  if (i % 12 === 0) {
    const m = await bala.evaluate(() => window.Capacitor.Plugins.Equal.modelInfo());
    console.log(`    model: ${m.state} ${m.total ? Math.round((m.bytes / m.total) * 100) + "%" : ""}`);
  }
  await new Promise((r) => setTimeout(r, 5000));
}
check("both private messages were read on the phone", Object.keys(mind?.read ?? {}).length >= 2, `${Math.round((Date.now() - t0) / 1000)} s`);
console.log("    facts:", JSON.stringify((mind?.facts ?? []).map((f) => [f.about, f.kind, f.fact, f.when])));
console.log("    tones:", JSON.stringify(mind?.tones ?? {}));
check("the promise is remembered on the phone", (mind?.facts ?? []).some((f) => /ticket|pdf/i.test(f.fact)));
check("Asha's low mood is noted on the phone", Object.values(mind?.tones ?? {}).some((t) => ["sad", "lonely", "stressed", "upset", "tired", "hurt", "worried", "unwell"].includes(t.mood)));

// The server learned nothing.
const s = await state(bala);
check("the server holds no memories from the private chat", !s.memories.some((m) => m.contactId === toAsha));
check("the server holds no readable words of them", !JSON.stringify(s).includes("tickets") && !JSON.stringify(s).includes("miss home"));

await browser.close();
try {
  await device.close();
} catch {
  /* gone with the app */
}
console.log(results.every(Boolean) ? "\nALL PASSED" : `\n${results.filter((x) => !x).length} FAILED`);
process.exit(results.every(Boolean) ? 0 : 1);
