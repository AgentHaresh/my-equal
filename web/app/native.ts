// The native Android app (mobile/): the same pages, plus a few things a web page cannot do. The app
// injects window.Capacitor; in a normal browser none of this exists and every call here says so.
// The native side is mobile/android/app/src/main/java/com/agentsbakery/myequal/EqualPlugin.java.
import type { PhoneCall } from "@/lib/phonecalls";

type EqualPlugin = {
  googleSignIn: (o: { clientId: string }) => Promise<{ credential: string }>;
  callLog: (o: { since: number }) => Promise<{ calls: PhoneCall[] }>;
  callLogAllowed: () => Promise<{ allowed: boolean }>;
};
type Cap = { isNativePlatform?: () => boolean; Plugins?: { Equal?: EqualPlugin } };

const cap = () => (typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: Cap }).Capacitor);

/** Running inside the My Equal Android app. */
export const inApp = () => Boolean(cap()?.isNativePlatform?.() && cap()?.Plugins?.Equal);
const plugin = () => {
  const p = cap()?.Plugins?.Equal;
  if (!p) throw new Error("This needs the My Equal app.");
  return p;
};

/** Google sign-in with the phone's own account picker. Returns the same ID token the web button gives. */
export const nativeGoogleSignIn = async (clientId: string) => (await plugin().googleSignIn({ clientId })).credential;

/** Calls since a time, from the phone's call log. Asks for permission the first time. */
export const readCallLog = async (since: number) => (await plugin().callLog({ since })).calls;
export const callLogAllowed = async () => (inApp() ? (await plugin().callLogAllowed()).allowed : false);

// ---------- reminders the phone shows by itself (lib/local-alerts.ts), through @capacitor/local-notifications

type Perm = { display: "granted" | "denied" | "prompt" | "prompt-with-rationale" };
type LocalNotifications = {
  checkPermissions: () => Promise<Perm>;
  requestPermissions: () => Promise<Perm>;
  getPending: () => Promise<{ notifications: { id: number }[] }>;
  cancel: (o: { notifications: { id: number }[] }) => Promise<void>;
  schedule: (o: { notifications: { id: number; title: string; body: string; isExactNotification: boolean; schedule: { at: Date; allowWhileIdle: boolean } }[] }) => Promise<unknown>;
};
const notifications = () => (cap()?.Plugins as { LocalNotifications?: LocalNotifications } | undefined)?.LocalNotifications;

/** Whether the phone may show My Equal's reminders. Asks only when ask is true. */
export async function phoneRemindersAllowed(ask = false): Promise<boolean> {
  const n = notifications();
  if (!n) return false;
  const p = ask ? await n.requestPermissions() : await n.checkPermissions();
  return p.display === "granted";
}

/** Replace every reminder the phone has waiting with this plan. */
export async function setPhoneReminders(plan: { id: number; at: number; title: string; body: string }[]): Promise<void> {
  const n = notifications();
  if (!n) return;
  const pending = (await n.getPending()).notifications;
  if (pending.length) await n.cancel({ notifications: pending.map((p) => ({ id: p.id })) });
  // Not exact: Android may show them a few minutes late, which is fine for these. Exact alarms would need a
  // permission Android 14 and later deny by default, and the plugin would open a settings page to ask for it.
  if (plan.length) await n.schedule({ notifications: plan.map((a) => ({ id: a.id, title: a.title, body: a.body, isExactNotification: false, schedule: { at: new Date(a.at), allowWhileIdle: true } })) });
}

// ---------- messages while the app is closed: Firebase Cloud Messaging (@capacitor/push-notifications, lib/fcm.ts)

type PushPlugin = {
  checkPermissions: () => Promise<{ receive: string }>;
  register: () => Promise<void>;
  addListener: (event: string, fn: (x: { value?: string; error?: string }) => void) => Promise<{ remove: () => void }>;
};
const pushPlugin = () => (cap()?.Plugins as { PushNotifications?: PushPlugin } | undefined)?.PushNotifications;
let pushToken: Promise<string | null> | null = null;

/**
 * Register this phone for messages from the server and give the server its token. Only once
 * notifications are allowed (the reminders ask for that). Resolves to the token, or null.
 */
export function registerPhonePush(): Promise<string | null> {
  const p = pushPlugin();
  if (!p) return Promise.resolve(null);
  pushToken ??= (async () => {
    if ((await p.checkPermissions()).receive !== "granted") return null;
    const token = await new Promise<string | null>((resolve) => {
      void p.addListener("registration", (x) => resolve(x.value ?? null));
      void p.addListener("registrationError", () => resolve(null));
      void p.register().catch(() => resolve(null));
      setTimeout(() => resolve(null), 20000);
    });
    if (token) await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fcm: token }) });
    return token;
  })();
  void pushToken.then((t) => {
    if (!t) pushToken = null; // try again next time
  });
  return pushToken;
}

// ---------- Equal's language model on the phone (OnDeviceModel.java): Gemini Nano, or a downloaded Qwen

export type PhoneModel = {
  engine: "nano" | "file" | "none";
  state: "ready" | "downloadable" | "downloading" | "verifying" | "unavailable";
  label?: string;
  why?: string;
  bytes: number;
  total: number;
};
type ModelPlugin = {
  modelInfo: () => Promise<PhoneModel>;
  modelDownload: (o: { wifiOnly: boolean; variant?: string }) => Promise<void>;
  modelDelete: () => Promise<void>;
  modelGenerate: (o: { system: string; user: string; maxTokens: number }) => Promise<{ text: string; engine: string; ms: number }>;
};
const modelPlugin = () => plugin() as unknown as ModelPlugin;

/** The phone's model, or null when this app is too old to have one (or this is not the app). */
export async function phoneModel(): Promise<PhoneModel | null> {
  if (!inApp()) return null;
  try {
    return await modelPlugin().modelInfo();
  } catch {
    return null;
  }
}
export const downloadPhoneModel = (wifiOnly = true) => modelPlugin().modelDownload({ wifiOnly });
export const deletePhoneModel = () => modelPlugin().modelDelete();

/** The first whole JSON object in a model's reply (small models wrap it in words or code fences), or "". */
export function firstJson(text: string): string {
  const start = text.indexOf("{");
  if (start < 0) return "";
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return "";
}

/**
 * Neither phone engine can be held to a schema, so the system prompt asks for it in words, with two or three
 * worked examples: small models follow examples far better than a schema (eval/local-bench.mjs --phone).
 * The examples are deliberately unlike the benchmark's own cases.
 */
export function phoneSystem(system: string, schema: object): string {
  const keys = (schema as { properties?: Record<string, { enum?: string[] }> }).properties ?? {};
  const days = keys.day?.enum ?? [];
  const examples =
    "found" in keys
      ? [
          ['Sai: Haha true. Nice weather today.', { found: false, quote: "", promise: false, day: "none", time: "" }],
          ["me: I'll transfer the school fees day after tomorrow by 11 am.", { found: true, quote: "I'll transfer the school fees day after tomorrow by 11 am", promise: true, day: days[3] ?? "none", time: "11:00" }],
          ["Divya: Parents meeting at school tomorrow, 4 pm.", { found: true, quote: "Parents meeting at school tomorrow, 4 pm", promise: false, day: "tomorrow", time: "16:00" }],
        ]
      : "low" in keys
        ? [
            ["Arjun: Done, parcel picked up 👍", { low: false, mood: "tired" }],
            ["Meena: Can't sleep at all, so worried about the results.", { low: true, mood: "worried" }],
          ]
        : "done" in keys
          ? [
              ['TASK "pay the plumber", NEWEST "Paid him this morning."', { done: true }],
              ['TASK "pay the plumber", NEWEST "Will do it after lunch."', { done: false }],
            ]
          : [];
  const shown = examples.map(([said, out]) => `NEWEST: ${said}\nAnswer: ${JSON.stringify(out)}`).join("\n\n");
  return `${system}\n\nReply with one JSON object and nothing else. It must match this JSON schema:\n${JSON.stringify(schema)}${shown ? `\n\nExamples:\n\n${shown}` : ""}`;
}

type ModelCall = (o: { system: string; user: string; maxTokens: number }) => Promise<{ text: string }>;

const GATE_SYSTEM = `Is the NEWEST chat message a plan, meeting, appointment, money due, health news, or someone promising to do something (call, send, book, come, pay)?
Greetings, thanks, short replies agreeing, jokes, small talk, and updates on where someone is right now are not.
Reply with one JSON object and nothing else: {"yes": true} or {"yes": false}.

Examples:
NEWEST: Lakshmi: Hello hello, how was the weekend? -> {"yes": false}
NEWEST: me: Fine, noted 👍 -> {"yes": false}
NEWEST: Arun: Stuck in traffic near the flyover, almost there. -> {"yes": false}
NEWEST: Lakshmi: Can you drop the keys at my place on Thursday? -> {"yes": true}
NEWEST: me: I'll pay you back the 2000 next week. -> {"yes": true}`;
// Chosen on eval/local-bench.mjs --phone (Qwen2.5 1.5B): with this question first, small talk kept out 6/7
// and plans found 5/10; without it 0/7 and 8/10. Adding Telugu and Hindi examples made it say yes to
// everything (0/7). Fewer reminders that are right beat a list full of "good morning".

/**
 * One JSON answer from a phone model. The small model says "yes, a plan" to nearly anything when asked
 * the whole fact question at once, so a short yes/no question about the newest message comes first and
 * the full question is asked only after a yes (as lib/local-reader.ts already does for tone).
 * But that question misses plans in Telugu and Hindi, so when code sees a plain sign of a plan in the
 * message (`cue`, lib/local-reader.ts planCue: a day, a time, an amount, a "will do" verb) it is skipped.
 * Shared with the benchmark (eval/local-bench.mjs --phone), so it measures exactly this.
 */
export async function phoneAnswer(call: ModelCall, system: string, user: string, schema: object, cue: (text: string) => boolean = () => false): Promise<string> {
  const keys = (schema as { properties?: Record<string, unknown> }).properties ?? {};
  if ("found" in keys) {
    let newest = "";
    try {
      newest = String((JSON.parse(user) as { NEWEST?: unknown }).NEWEST ?? "");
    } catch {
      /* not the reader's input: ask the full question */
    }
    if (newest && !cue(newest.replace(/^[^:]{1,60}:\s*/, ""))) {
      const gate = firstJson((await call({ system: GATE_SYSTEM, user: `NEWEST: ${newest}`, maxTokens: 12 })).text);
      let no = false;
      try {
        no = (JSON.parse(gate) as { yes?: unknown }).yes === false;
      } catch {
        /* an unclear answer counts as yes: the full question decides */
      }
      if (no) return JSON.stringify({ found: false, quote: "", promise: false, day: "none", time: "" });
    }
  }
  return firstJson((await call({ system: phoneSystem(system, schema), user, maxTokens: 160 })).text);
}

/** A JSON answer from the phone's model. */
export async function phoneGenerate(system: string, user: string, schema: object, cue?: (text: string) => boolean): Promise<string> {
  try {
    return await phoneAnswer((o) => modelPlugin().modelGenerate(o), system, user, schema, cue);
  } catch (e) {
    // A chat too long for the small model's window: nothing is learned from this one, and reading goes on.
    if (e instanceof Error && /too long/.test(e.message)) return "";
    throw e;
  }
}
