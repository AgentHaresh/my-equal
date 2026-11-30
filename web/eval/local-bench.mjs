// Benchmark the on-device reader (lib/local-reader.ts, readLocally) with real models in Chromium + WebGPU.
// Usage (from web/): CHROME_PATH=<chromium or chrome> node eval/local-bench.mjs <webllm-model-id> [...]
// Needs a GPU with WebGPU. Weights are downloaded once into eval/.llm-profile (ignored by git).
//
// Or on an Android phone or emulator running the app (a debug build, EQUAL_DEBUG=1), through the app's own
// native model (OnDeviceModel.java), exactly as app/native.ts calls it:
//   node eval/local-bench.mjs --phone qwen2.5-0.5b qwen2.5-1.5b      (downloads each file on the phone first)
// Replays each chat in eval/memory-cases.json and eval/local-cases.json one message at a time, as the
// app would, scores recall, dates, noise, tone and finished plans, and writes eval/local-results.json.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, _android } from "playwright-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "..");
const { readLocally, planCue } = await import(pathToFileURL(`${WEB}/lib/local-reader.ts`).href);
const CONCERN = new Set(["sad", "stressed", "upset", "angry", "worried", "unwell", "lonely", "tired", "hurt"]);
const mem = JSON.parse(fs.readFileSync(`${WEB}/eval/memory-cases.json`, "utf8")).cases.filter((c) => !c.tell);
const loc = JSON.parse(fs.readFileSync(`${WEB}/eval/local-cases.json`, "utf8")).cases;
const cases = [...mem, ...loc];

const PHONE = process.argv[2] === "--phone";
const { phoneAnswer } = await import(pathToFileURL(`${WEB}/app/native.ts`).href);
let page, ctx, server, device;
if (PHONE) {
  [device] = await _android.devices();
  page = await (await device.webView({ pkg: "com.agentsbakery.myequal" }, { timeout: 120000 })).page();
  page.setDefaultTimeout(0);
} else {
  const bundle = fs.readFileSync(`${WEB}/node_modules/@mlc-ai/web-llm/lib/index.js`);
  server = http.createServer((req, res) => (req.url === "/web-llm.js" ? res.writeHead(200, { "Content-Type": "text/javascript" }).end(bundle) : res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>")));
  await new Promise((r) => server.listen(5179, r));
  ctx = await chromium.launchPersistentContext(path.join(HERE, ".llm-profile"), { executablePath: process.env.CHROME_PATH, headless: true, args: ["--enable-unsafe-webgpu"] });
  page = ctx.pages()[0] ?? (await ctx.newPage());
  page.setDefaultTimeout(0);
  page.on("console", (m) => /DEVICE_HUNG|Device was lost/.test(m.text()) && console.log("   [gpu]", m.text().slice(0, 120)));
  await page.goto("http://localhost:5179/");
  await page.evaluate(async () => {
    window.webllm = await import("/web-llm.js");
  });
}
const plugin = (method, arg) => page.evaluate(([m, a]) => window.Capacitor.Plugins.Equal[m](a), [method, arg]);

const now = Date.now();
const IST = 5.5 * 3600000;
const dayOf = (o) => new Date(now + IST + o * 86400000).toISOString().slice(0, 10);
const at = (day, time) => new Date(`${dayOf(day)}T${time}:00+05:30`).toISOString();
const re = (list, text) => list.some((p) => new RegExp(p, "i").test(text));
const all = fs.existsSync(path.join(HERE, "local-results.json")) ? JSON.parse(fs.readFileSync(path.join(HERE, "local-results.json"), "utf8")) : {};

for (const model of process.argv.slice(PHONE ? 3 : 2)) {
  const t0 = Date.now();
  if (PHONE) {
    // Fetch this file on the phone (the app checks its SHA-256), then wait until it is ready.
    await plugin("modelDownload", { wifiOnly: false, variant: model });
    for (let last = ""; ; ) {
      const i = await plugin("modelInfo");
      if (i.state === "ready") break;
      if (i.state === "unavailable" || (i.state === "downloadable" && i.why)) throw new Error(`${model}: ${i.why}`);
      const now = `${i.state} ${Math.round((i.bytes / (i.total || 1)) * 100)}%`;
      if (now !== last) console.log(`   ${model}: ${(last = now)}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  } else {
    await page.evaluate(async (id) => {
      if (window.engine) await window.engine.unload();
      window.engine = await window.webllm.CreateMLCEngine(id, { appConfig: { ...window.webllm.prebuiltAppConfig, cacheBackend: "opfs" } });
    }, model);
  }
  const loadSeconds = +((Date.now() - t0) / 1000).toFixed(1);
  console.log(`${model}: loaded in ${loadSeconds} s`);
  const think = /qwen3/i.test(model);
  const calls = [];
  let dead = false;
  const generate = async (system, user, schema) => {
    if (dead) throw new Error("model is dead");
    if (PHONE) {
      // Exactly as app/native.ts phoneGenerate does (phoneAnswer); each model call's time comes from the phone.
      const t = Date.now();
      try {
        const call = async (o) => {
          const r = await plugin("modelGenerate", o);
          calls.push({ text: r.text, ms: r.ms, engine: r.engine, retried: 0 });
          return r;
        };
        const text = await phoneAnswer(call, system, user, schema, planCue);
        if (!text) calls.at(-1).raw = calls.at(-1).text.slice(0, 160);
        return text;
      } catch (e) {
        calls.push({ error: String(e.message ?? e).slice(0, 160), ms: Date.now() - t });
        if (/too long/.test(String(e.message))) return ""; // that one message is skipped, as in the app
        dead = true;
        throw e;
      }
    }
    const r = await page.evaluate(
      async ({ system, user, schema, think }) => {
        const t = performance.now();
        for (let attempt = 0; ; attempt++) {
          try {
            const out = await window.engine.chat.completions.create({ messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0, max_tokens: 120, response_format: { type: "json_object", schema }, ...(think ? { extra_body: { enable_thinking: false } } : {}) });
            return { text: out.choices[0].message.content, ms: performance.now() - t, prompt: out.usage?.prompt_tokens, out: out.usage?.completion_tokens, retried: attempt };
          } catch (e) {
            if (attempt >= 1) return { error: String(e).slice(0, 120), ms: performance.now() - t };
            try {
              await window.engine.resetChat();
            } catch {
              return { error: "reset failed: " + String(e).slice(0, 100), ms: performance.now() - t };
            }
          }
        }
      },
      { system, user, schema: JSON.stringify(schema), think },
    );
    calls.push(r);
    if (r.error) {
      dead = true;
      throw new Error(r.error);
    }
    return r.text;
  };

  const checks = [];
  const add = (kind, caseId, what, ok, detail) => checks.push({ kind, caseId, what, ok, detail });
  let messages = 0;
  const perMessage = [];
  for (const c of cases) {
    if (dead) break;
    const known = (c.known ?? []).map((k) => ({ id: k.id, fact: k.fact, when: k.when === null || k.when === undefined ? null : dayOf(k.when) }));
    const kept = [];
    const resolved = new Set();
    const tones = [];
    const thread = [];
    for (const line of c.messages) {
      const newest = { from: line.from, text: line.text, at: at(line.day, line.time) };
      const t = Date.now();
      let a;
      try {
        a = await readLocally(generate, c.contact, thread, newest, known.filter((k) => !resolved.has(k.id)));
      } catch (e) {
        console.log(`   model failed on ${c.id}: ${e.message}`);
        break;
      }
      perMessage.push(Date.now() - t);
      messages++;
      for (const m of a.memories) {
        known.push({ id: `m${known.length + 1}`, fact: m.fact, when: m.when });
        kept.push(m);
      }
      for (const id of a.resolved) resolved.add(id);
      tones.push(a.tone);
      thread.push(newest);
    }
    const list = kept.map((m) => `${m.about}/${m.kind}: ${m.fact} @${m.when}`).join(" | ") || "(none)";
    for (const f of c.facts ?? []) {
      const found = kept.filter((m) => re(f.any, m.fact) && (!f.about || m.about === f.about));
      add("recall", c.id, f.label, found.length > 0, list);
      if (found.length && f.kind) add("kind", c.id, `${f.label} is a ${f.kind}`, found.some((m) => m.kind === f.kind), list);
      if (found.length && f.day !== undefined) add("date", c.id, `${f.label} on day ${f.day}`, found.some((m) => (m.when ?? "").slice(0, 10) === dayOf(f.day)), list);
      if (found.length && f.time) add("date", c.id, `${f.label} at ${f.time}`, found.some((m) => (m.when ?? "").slice(11, 16) === f.time), list);
    }
    for (const n of c.noise ?? []) add("noise", c.id, `"${n}" not kept`, !kept.some((m) => re([n], m.fact)), list);
    if (c.maxFacts !== undefined) add("noise", c.id, `at most ${c.maxFacts} facts`, kept.length <= c.maxFacts, list);
    if (c.maxMatching) add("noise", c.id, `kept at most ${c.maxMatching.count} times`, kept.filter((m) => re(c.maxMatching.any, m.fact)).length <= c.maxMatching.count, list);
    if (Array.isArray(c.resolved)) add("resolved", c.id, "known plan marked done", c.resolved.every((id) => resolved.has(id)), [...resolved].join(",") || "none");
    else if (c.resolved) add("resolved", c.id, "plan then done is closed", kept.filter((m) => re(c.resolved.any, m.fact) && m.when).every((m) => resolved.has(`m${kept.indexOf(m) + 1}`)), `${list} | resolved: ${[...resolved].join(",") || "none"}`);
    if (c.tone) {
      const tn = tones[c.tone.on];
      add("tone", c.id, `tone is ${c.tone.expect}`, c.tone.expect === "concern" ? Boolean(tn && CONCERN.has(tn.mood)) : !tn || !CONCERN.has(tn.mood), tn ? tn.mood : "neutral");
    }
  }
  const tally = (k) => `${checks.filter((x) => x.kind === k && x.ok).length}/${checks.filter((x) => x.kind === k).length}`;
  // Cases written after the phone prompts were tuned, scored on their own.
  const held = (k) => `${checks.filter((x) => x.kind === k && x.ok && x.caseId.startsWith("heldout-")).length}/${checks.filter((x) => x.kind === k && x.caseId.startsWith("heldout-")).length}`;
  const ok = calls.filter((c) => !c.error);
  const sorted = [...perMessage].sort((a, b) => a - b);
  const summary = {
    model,
    loadSeconds,
    messagesRead: messages,
    modelCalls: calls.length,
    retries: ok.filter((c) => c.retried).length,
    failures: calls.filter((c) => c.error).length,
    recall: tally("recall"),
    kind: tally("kind"),
    date: tally("date"),
    noise: tally("noise"),
    tone: tally("tone"),
    resolved: tally("resolved"),
    heldoutRecall: held("recall"),
    heldoutDate: held("date"),
    heldoutNoise: held("noise"),
    medianSecondsPerMessage: +((sorted[Math.floor(sorted.length / 2)] ?? 0) / 1000).toFixed(1),
    slowestSecondsPerMessage: +((sorted.at(-1) ?? 0) / 1000).toFixed(1),
    notJson: ok.filter((c) => c.raw).length,
    tooLong: calls.filter((c) => /too long/.test(c.error ?? "")).length,
    engine: ok[0]?.engine,
    maxPromptTokens: Math.max(0, ...ok.map((c) => c.prompt ?? 0)),
    avgPromptTokens: Math.round(ok.reduce((s, c) => s + (c.prompt ?? 0), 0) / (ok.length || 1)),
  };
  console.log(JSON.stringify(summary));
  for (const x of checks.filter((x) => !x.ok)) console.log(`   miss [${x.kind}] ${x.caseId}: ${x.what} -> ${x.detail.slice(0, 170)}`);
  for (const c of calls.filter((c) => c.raw).slice(0, 3)) console.log(`   not JSON: ${c.raw}`);
  all[PHONE ? `phone:${model}` : model] = { summary, checks, ranAt: new Date().toISOString() };
  fs.writeFileSync(path.join(HERE, "local-results.json"), JSON.stringify(all, null, 2));
  if (dead && !PHONE) {
    await page.reload();
    await page.evaluate(async () => {
      window.webllm = await import("/web-llm.js");
      window.engine = null;
    });
  }
}
if (PHONE) await device.close();
else {
  await ctx.close();
  server.close();
}
