// Equal on this device: reads end-to-end encrypted chats with a language model running on the phone,
// and keeps what it learns here. Nothing it reads or concludes is sent to the server or to any cloud model.
//
//  - In the Android app the phone runs it (app/native.ts, OnDeviceModel.java): Gemini Nano where Android
//    has it, otherwise a small Qwen model downloaded once. Anywhere else it runs in a Web Worker on the GPU
//    (WebGPU), through WebLLM; its weights are downloaded once into this site's private file storage (OPFS).
//  - Each private message is read once, in order, with the few messages before it and the facts already
//    known about that person (lib/local-reader.ts). The answer is checked by code before anything is kept.
//  - What it learns (facts, promises, tone, plans now done) lives in this browser's IndexedDB, per account.
//    Every fact keeps the id of the message it came from: when that message is edited it is read again,
//    and when it is deleted its facts go.
//
//  - Once the person locks it, the memory is sealed with a key that only their passkey or recovery code
//    opens (lib/vault.ts). While it is locked nothing is read or kept; messages wait until it is unlocked.
import type { MLCEngineInterface } from "@mlc-ai/web-llm";
import { readLocally, type ChatLine, type Generate, planCue } from "@/lib/local-reader";
import { parseWhen } from "@/lib/nudges";
import type { Memory } from "@/lib/store";
import { makeVault, newRecoveryCode, openJson, openWithCode, openWithPasskey, sealJson, unb64, type Box, type Vault } from "@/lib/vault";
import { makePasskey, passkeySecret } from "./passkey";
import { deletePhoneModel, downloadPhoneModel, phoneGenerate, phoneModel } from "../native";

/** The model Equal runs on this device. Chosen by the benchmark in eval/local-cases.json. */
export const LOCAL_MODEL = "Qwen2.5-3B-Instruct-q4f16_1-MLC";
/** Shown before the download, so nobody is surprised by it. From WebLLM's model list (VRAM needed). */
export const LOCAL_MODEL_SIZE = "about 2.5 GB";

export type LocalFact = Memory & { local: true };
export type Mind = {
  facts: LocalFact[];
  tones: Record<string, { mood: string; note: string }>; // by message id
  read: Record<string, string>; // message id -> the nonce of the version that was read
};

const empty = (): Mind => ({ facts: [], tones: {}, read: {} });

// ---------- storage: one record per account in IndexedDB, sealed once the person locks it (lib/vault.ts)

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("my-equal-mind", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("mind");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction("mind").objectStore("mind").get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function put(entries: [string, unknown][], remove: string[] = []): Promise<void> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("mind", "readwrite");
    for (const [k, v] of entries) tx.objectStore("mind").put(v, k);
    for (const k of remove) tx.objectStore("mind").delete(k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

type Stored = Mind | { sealed: Box };
const vaultKey = (userId: string) => `vault:${userId}`;
/** Memory keys of unlocked accounts. Held only in this page's memory, and not exportable. */
const keys = new Map<string, CryptoKey>();

export type MindLock = { locked: boolean; passkey: boolean } | null; // null: no lock set up

export async function lockState(userId: string): Promise<MindLock> {
  const v = await get<Vault>(vaultKey(userId));
  return v ? { locked: !keys.has(userId), passkey: Boolean(v.passkey) } : null;
}

/** The memory, or null while it is locked. */
export async function loadMind(userId: string): Promise<Mind | null> {
  const stored = await get<Stored>(userId);
  if (stored && "sealed" in stored) {
    const key = keys.get(userId);
    if (!key) return null;
    return { ...empty(), ...(await openJson<Mind>(key, stored.sealed)) };
  }
  if (!stored && (await get<Vault>(vaultKey(userId))) && !keys.has(userId)) return null;
  return { ...empty(), ...((stored as Mind | undefined) ?? {}) };
}

export async function saveMind(userId: string, mind: Mind): Promise<void> {
  const key = keys.get(userId);
  if (key) return put([[userId, { sealed: await sealJson(key, mind) }]]);
  if (await get<Vault>(vaultKey(userId))) throw new Error("Equal's memory on this device is locked.");
  return put([[userId, mind]]);
}

/**
 * Lock Equal's memory on this device: a passkey if the device can make one, and always a recovery code.
 * What is already remembered is sealed in the same step. Returns the code, to show once.
 */
export async function lockMind(userId: string, name: string): Promise<{ code: string; passkey: boolean }> {
  const current = await loadMind(userId);
  if (!current) throw new Error("Unlock Equal's memory first.");
  const pk = await makePasskey(userId, name).catch(() => null);
  const code = newRecoveryCode();
  const { vault, key } = await makeVault(code, pk ?? undefined);
  await put([
    [vaultKey(userId), vault],
    [userId, { sealed: await sealJson(key, current) }],
  ]);
  keys.set(userId, key);
  return { code, passkey: Boolean(pk) };
}

/** Unlock with the passkey (no code given) or with the recovery code. Throws if it does not open. */
export async function unlockMind(userId: string, code?: string): Promise<void> {
  const vault = await get<Vault>(vaultKey(userId));
  if (!vault) return;
  let key: CryptoKey;
  if (code !== undefined) {
    key = await openWithCode(vault, code).catch(() => {
      throw new Error("That recovery code does not open it.");
    });
  } else {
    if (!vault.passkey) throw new Error("No passkey locks this memory; use the recovery code.");
    key = await openWithPasskey(vault, await passkeySecret(vault.passkey.credentialId, unb64(vault.passkey.salt))).catch((e) => {
      throw new Error(e instanceof Error && e.name === "NotAllowedError" ? "The passkey was not used." : "The passkey did not open it.");
    });
  }
  keys.set(userId, key);
}

/** Lock again now: the key is dropped from memory. */
export function relockMind(userId: string): void {
  keys.delete(userId);
}

/** Forget everything Equal learned on this device, and its lock. Private chats are read again from the start. */
export async function forgetMind(userId: string): Promise<void> {
  keys.delete(userId);
  await put([], [userId, vaultKey(userId)]);
}

// ---------- the model

/** Can this device run the model at all? */
export async function canRunLocally(): Promise<{ ok: boolean; why?: string }> {
  const phone = await phoneModel();
  if (phone) return phone.engine === "none" ? { ok: false, why: phone.why ?? "This phone cannot run Equal's model." } : { ok: true };
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<{ features: Set<string> } | null> } }).gpu;
  if (!gpu) return { ok: false, why: "This browser has no WebGPU, which the on-device model needs." };
  const adapter = await gpu.requestAdapter();
  if (!adapter) return { ok: false, why: "No graphics adapter is available to run the model." };
  if (!adapter.features.has("shader-f16")) return { ok: false, why: "This device's graphics cannot run the model's 16-bit maths." };
  return { ok: true };
}

/** A started model: one JSON answer per call. */
export type LocalEngine = { generate: Generate; reset: () => Promise<void> };
let engine: Promise<LocalEngine> | null = null;

const gb = (n: number) => `${(n / 1e9).toFixed(n < 1e9 ? 2 : 1)} GB`;

/** The phone's own model: wait for it, starting the download the first time (Wi-Fi only). */
async function startPhoneModel(onProgress: (text: string, fraction: number) => void): Promise<LocalEngine> {
  for (let asked = false; ; ) {
    const m = await phoneModel();
    if (!m || m.state === "unavailable") throw new Error(m?.why ?? "This phone cannot run Equal's model.");
    if (m.state === "ready") break;
    if (m.state === "downloadable") {
      if (asked) throw new Error(m.why ?? "The download stopped. Try again.");
      await downloadPhoneModel(true);
      asked = true;
    } else {
      onProgress(
        m.state === "verifying"
          ? "Checking the downloaded model…"
          : m.engine === "nano"
            ? "Android is getting Gemini Nano ready…"
            : `Downloading ${m.label}: ${gb(m.bytes)} of ${gb(m.total)}${m.why ? `. ${m.why}` : ""}`,
        m.total ? m.bytes / m.total : 0,
      );
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { generate: (system, user, schema) => phoneGenerate(system, user, schema, planCue), reset: async () => {} };
}

/** Start the model, downloading it the first time. Progress is reported as text and a 0..1 fraction. */
export function startModel(onProgress: (text: string, fraction: number) => void): Promise<LocalEngine> {
  if (!engine) {
    engine = (async () => {
      if (await phoneModel()) return startPhoneModel(onProgress);
      const webllm = await import("@mlc-ai/web-llm");
      const worker = new Worker(new URL("./llm.worker.ts", import.meta.url), { type: "module" });
      const model: MLCEngineInterface = await webllm.CreateWebWorkerMLCEngine(worker, LOCAL_MODEL, {
        appConfig: { ...webllm.prebuiltAppConfig, cacheBackend: "opfs" },
        initProgressCallback: (p) => onProgress(p.text, p.progress),
      });
      const generate: Generate = async (system, user, schema) => {
        const out = await model.chat.completions.create({
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature: 0,
          max_tokens: 120,
          response_format: { type: "json_object", schema: JSON.stringify(schema) },
          // Qwen3 models think aloud before answering unless told not to; that costs seconds and adds nothing here.
          ...(/qwen3/i.test(LOCAL_MODEL) ? { extra_body: { enable_thinking: false } } : {}),
        });
        return out.choices[0]?.message?.content ?? "";
      };
      return { generate, reset: () => model.resetChat().catch(() => {}) };
    })();
    engine.catch(() => {
      engine = null; // a failed start can be tried again
    });
  }
  return engine;
}

/** Remove the downloaded model from this device. */
export async function forgetModel(): Promise<void> {
  engine = null;
  if (await phoneModel()) return deletePhoneModel();
  const webllm = await import("@mlc-ai/web-llm");
  await webllm.deleteModelAllInfoInCache(LOCAL_MODEL, { ...webllm.prebuiltAppConfig, cacheBackend: "opfs" });
}

// ---------- reading

type Msg = { id: string; contactId: string; from: "me" | "them" | "butler"; text: string; at: string; deleted?: boolean; enc?: { iv: string } };
type Who = { id: string; name: string; relation: string };

const newId = () => `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * The private messages that still need reading, oldest first: ones never read, and ones edited since
 * (their nonce changed). Messages this device could not unlock are skipped.
 */
export function toRead(mind: Mind, messages: Msg[], unreadable: (text: string) => boolean): Msg[] {
  return messages.filter((m) => m.enc && !m.deleted && m.from !== "butler" && !unreadable(m.text) && mind.read[m.id] !== m.enc.iv).sort((a, b) => a.at.localeCompare(b.at));
}

/** Facts from deleted messages go. Returns true if anything changed. */
export function dropDeleted(mind: Mind, messages: Msg[]): boolean {
  const gone = new Set(messages.filter((m) => m.deleted).map((m) => m.id));
  const before = mind.facts.length;
  mind.facts = mind.facts.filter((f) => !f.sourceMessageId || !gone.has(f.sourceMessageId));
  for (const id of gone) delete mind.tones[id];
  return mind.facts.length !== before;
}

/** Read one private message on this device and keep what it says. */
export async function readOne(mind: Mind, model: LocalEngine, msg: Msg, who: Who, thread: Msg[]): Promise<void> {
  // Runs the model once. A request can fail; try once more after a reset. If it fails again the model
  // itself is broken (most often the GPU was reset by the operating system), so stop: the message stays
  // unread and the model is started afresh next time, instead of every later message being skipped.
  const generate: Generate = async (system, user, schema) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await model.generate(system, user, schema);
      } catch (e) {
        if (attempt >= 1) {
          engine = null;
          throw new Error(`Equal on this device stopped (${e instanceof Error ? e.message.slice(0, 80) : "model error"}). Turn it off and on to try again.`);
        }
        await model.reset();
      }
    }
  };
  const line = (m: Msg): ChatLine => ({ from: m.from === "me" ? "me" : "them", text: m.text, at: m.at });
  // An edited message is read afresh: what was learned from its old words goes once the new reading is in.
  const others = mind.facts.filter((f) => f.sourceMessageId !== msg.id);
  const known = others.filter((f) => f.contactId === who.id && f.status === "open").map((f) => ({ id: f.id, fact: f.fact, when: f.when }));
  const a = await readLocally(generate, who, thread.map(line), line(msg), known);
  mind.facts = others;
  delete mind.tones[msg.id];
  const now = new Date().toISOString();
  for (const m of a.memories) {
    const parsed = m.when ? parseWhen(m.when) : null;
    mind.facts.push({ id: newId(), contactId: who.id, fact: m.fact, kind: m.kind, about: m.about, when: parsed?.iso ?? null, timed: parsed?.timed || undefined, status: "open", createdAt: now, sourceMessageId: msg.id, local: true });
  }
  for (const id of a.resolved) {
    const f = mind.facts.find((x) => x.id === id);
    if (f) f.status = "done";
  }
  if (a.tone) mind.tones[msg.id] = a.tone;
  if (msg.enc) mind.read[msg.id] = msg.enc.iv;
}
