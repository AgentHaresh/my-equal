// The gear at the top right and the menu it opens: who is signed in, light or dark,
// editing the profile, notifications, the invite link, export and signing out.

import type { Snapshot } from "@/lib/snapshot";
import { GearIcon } from "../Icons";
import { label } from "./format";
import MemoryLock, { type MemoryControls } from "./MemoryLock";

type Props = {
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  checkPush: () => Promise<void>;
  me: NonNullable<Snapshot["me"]>;
  light: boolean;
  setLight: (light: boolean) => void;
  setPushNote: (text: string | null) => void;
  togglePush: () => void;
  pushOn: boolean;
  pushNote: string | null;
  setDemo: (on: boolean) => void;
  snap: Snapshot;
  signOut: () => void;
  onEditProfile: () => void;
  privacyReady: boolean;
  setPrivateMode: (on: boolean) => void;
  localOn: boolean;
  setLocalOn: (on: boolean) => void;
  model: { state: "off" | "loading" | "ready" | "error"; text: string };
  /** What turning it on will fetch: depends on the phone, or the browser's download. */
  modelPlan: string;
  memory: MemoryControls;
  /** Set only inside the Android app. */
  phoneCalls?: { allowed: boolean; matched: number; unmatched: number; note: string | null; read: () => void; link: () => void };
  phoneReminders?: { on: boolean; next: number | null; count: number; note: string | null; turnOn: () => void };
};

export default function SettingsMenu({ settingsOpen, setSettingsOpen, checkPush, me, light, setLight, setPushNote, togglePush, pushOn, pushNote, setDemo, snap, signOut, onEditProfile, privacyReady, setPrivateMode, localOn, setLocalOn, model, modelPlan, memory, phoneCalls, phoneReminders }: Props) {
  return (
    <span className="relative">
      <button
        onClick={() => {
          if (!settingsOpen) void checkPush();
          setSettingsOpen(!settingsOpen);
        }}
        aria-label="Settings" aria-expanded={settingsOpen} title="Settings" className="rounded-full border border-white/30 p-2 text-white/90 hover:bg-white/10">
        <GearIcon />
      </button>
      {settingsOpen && (
        <>
          <button aria-label="Close settings" className="fixed inset-0 z-30 cursor-default" onClick={() => setSettingsOpen(false)} />
          <div className="absolute right-0 top-11 z-40 w-64 rounded-2xl bg-white p-3 text-equal-ink shadow-2xl">
            <div className={`${label} text-equal-ink/50`}>Signed in as</div>
            <div className="mt-1 truncate font-semibold">{me.name}</div>
            <div className="truncate text-xs text-equal-ink/60">{me.phone ?? me.email}</div>
            {me.about && <div className="mt-1 line-clamp-2 text-xs italic text-equal-ink/60">{me.about}</div>}
            <button onClick={onEditProfile} className="mt-2 w-full rounded-full border border-blue-200 px-3 py-1.5 text-sm font-medium text-equal-sky">
              Edit profile
            </button>
            <div className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-blue-50 p-1 text-sm font-semibold" role="group" aria-label="Appearance">
              <button onClick={() => setLight(true)} aria-pressed={light} className={`rounded-full py-1.5 ${light ? "bg-equal-sky text-white" : "text-equal-ink/60"}`}>
                Light
              </button>
              <button onClick={() => setLight(false)} aria-pressed={!light} className={`rounded-full py-1.5 ${light ? "text-equal-ink/60" : "bg-equal-sky text-white"}`}>
                Dark
              </button>
            </div>
            <button
              onClick={() => navigator.clipboard?.writeText(window.location.origin).then(() => setPushNote("Invite link copied: " + window.location.origin))}
              className="mt-2 w-full rounded-full border border-blue-200 px-3 py-1.5 text-sm font-medium text-equal-sky"
            >
              Copy invite link
            </button>
            <button onClick={togglePush} aria-pressed={pushOn} className={`mt-3 w-full rounded-full px-3 py-1.5 text-sm font-semibold ${pushOn ? "bg-equal-lime text-equal-ink" : "bg-equal-sky text-white"}`}>
              {pushOn ? "Notifications are on" : "Turn on notifications"}
            </button>
            {pushNote && <p className="mt-1 text-[11px] leading-snug text-equal-ink/70">{pushNote}</p>}
            {/* End-to-end encryption. In beta while Equal learns to read private chats on the phone itself. */}
            <button
              onClick={() => setPrivateMode(!me.privateMode)}
              disabled={!privacyReady}
              aria-pressed={me.privateMode}
              className={`mt-2 w-full rounded-full px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${me.privateMode ? "bg-equal-lime text-equal-ink" : "border border-blue-200 text-equal-sky"}`}
            >
              {me.privateMode ? "🔒 Private chats are on" : "Turn on private chats (beta)"}
            </button>
            <p className="mt-1 text-[11px] leading-snug text-equal-ink/70">
              {me.privateMode
                ? "Your texts with people on My Equal are locked on your phone. The server cannot read them, and for now Equal cannot either. Photos, files and voice notes are not locked yet."
                : privacyReady
                  ? "Lock your texts on your phone so only you and the other person can read them."
                  : "This browser cannot make a private key here."}
            </p>
            {/* Equal on this device: reads private chats with a model running here. Nothing it reads leaves the device. */}
            {me.privateMode && (
              <>
                <button
                  onClick={() => setLocalOn(!localOn)}
                  aria-pressed={localOn}
                  className={`mt-2 w-full rounded-full px-3 py-1.5 text-sm font-semibold ${localOn ? "bg-equal-lime text-equal-ink" : "border border-blue-200 text-equal-sky"}`}
                >
                  {localOn ? "Equal on this device is on" : "Let Equal read private chats here"}
                </button>
                <p className="mt-1 text-[11px] leading-snug text-equal-ink/70">
                  {model.state === "error"
                    ? model.text
                    : model.state === "loading"
                      ? model.text
                      : localOn
                        ? "Private chats are read by a model running on this device. What it learns stays here."
                        : `${modelPlan} It reads your private chats on this device; nothing it reads leaves it.`}
                </p>
                {localOn && <MemoryLock m={memory} />}
              </>
            )}
            {/* Android app only: reminders the phone shows by itself, planned on the phone (lib/local-alerts.ts). */}
            {phoneReminders && (
              <>
                <button onClick={phoneReminders.turnOn} className={`mt-2 w-full rounded-full px-3 py-1.5 text-sm font-semibold ${phoneReminders.on ? "bg-equal-lime text-equal-ink" : "border border-blue-200 text-equal-sky"}`}>
                  {phoneReminders.on ? "🔔 Reminders on this phone are on" : "Remind me on this phone"}
                </button>
                <p className="mt-1 text-[11px] leading-snug text-equal-ink/70">
                  {phoneReminders.note ??
                    (phoneReminders.on
                      ? `${phoneReminders.count} ${phoneReminders.count === 1 ? "reminder" : "reminders"} in the next two weeks${phoneReminders.next ? `, the next ${new Date(phoneReminders.next).toLocaleString("en-IN", { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}. They come even when the app is closed, never at night.`
                      : "Plans, promises and who to call, shown by the phone even when the app is closed. Never at night.")}
                </p>
              </>
            )}
            {/* Android app only: the phone's own call log, matched to people on the phone. Never sent to the server. */}
            {phoneCalls && (
              <>
                <button onClick={phoneCalls.read} className={`mt-2 w-full rounded-full px-3 py-1.5 text-sm font-semibold ${phoneCalls.allowed ? "bg-equal-lime text-equal-ink" : "border border-blue-200 text-equal-sky"}`}>
                  {phoneCalls.allowed ? "📞 Phone calls are used" : "Use this phone's calls"}
                </button>
                <p className="mt-1 text-[11px] leading-snug text-equal-ink/70">
                  {phoneCalls.note ??
                    (phoneCalls.allowed
                      ? `${phoneCalls.matched} calls in the last 90 days matched people here${phoneCalls.unmatched ? `; ${phoneCalls.unmatched} numbers matched nobody` : ""}. They stay on this phone.`
                      : "So Equal knows when you last spoke to the people who matter. The call log stays on this phone; the server never sees it.")}
                </p>
                {phoneCalls.allowed && (
                  <button onClick={phoneCalls.link} className="mt-1 w-full text-center text-[11px] font-semibold text-equal-sky underline">
                    {phoneCalls.unmatched ? `Say who ${phoneCalls.unmatched === 1 ? "this number is" : `these ${phoneCalls.unmatched} numbers are`}` : "Numbers you matched by hand"}
                  </button>
                )}
              </>
            )}
            <a href="/api/export" download className="mt-2 block rounded-full border border-blue-200 px-3 py-1.5 text-center text-sm font-medium text-equal-sky">
              Export all my chats
            </a>
            {/* Shown only to an account that still carries made-up demo chats, so they can be cleared. There is no way to add them from here. */}
            {snap.demo && (
              <button onClick={() => setDemo(false)} className="mt-2 w-full rounded-full border border-blue-200 px-3 py-1.5 text-sm font-medium text-equal-sky">
                Remove the demo chats
              </button>
            )}
            <button onClick={signOut} className="mt-2 w-full rounded-full bg-rose-500 px-3 py-1.5 text-sm font-semibold text-white">
              Sign out
            </button>
          </div>
        </>
      )}
    </span>
  );
}
