import type { Metadata } from "next";
import LegalPage from "../LegalPage";

export const metadata: Metadata = { title: "Privacy · My Equal" };

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy" updated="30 November 2026">
      <p>
        My Equal is a messenger with an assistant inside it. This page says what it keeps about you, why, and who else sees it. It is written to be
        read, not skimmed past.
      </p>
      <h2>What we keep</h2>
      <ul>
        <li>From Google sign-in: your name, email address and profile photo. We ask Google for nothing else.</li>
        <li>What you put in: your profile, @username, messages, photos, files, voice notes, reminders, and the notes Equal makes from your chats.</li>
        <li>In the Android app, if you allow it: your phone&apos;s call log is matched to your people on the phone itself and is never sent to us.</li>
        <li>Technical records: when you signed in and how long requests took. Logs never contain message text, names or phone numbers.</li>
      </ul>
      <h2>How it is used</h2>
      <ul>
        <li>To run the messenger and to let Equal help you: remember promises, remind you, keep you in touch, and warn you about scam messages.</li>
        <li>Equal reads your messages with an AI model from OpenAI. The text it reads is sent to OpenAI for that purpose only.</li>
        <li>Private chats stay on your device. Lines from them leave it only when you approve them, for one answer, and are not stored.</li>
        <li>We do not sell your data, show ads, or use your messages to train models.</li>
      </ul>
      <h2>Who else sees it</h2>
      <ul>
        <li>The people you message see what you send them. Equal&apos;s notes and your reminders are never shown to them.</li>
        <li>OpenAI processes message text for the assistant. Google Cloud hosts the server. Google Firebase delivers phone notifications.</li>
        <li>Nobody can browse who uses My Equal: there is no directory.</li>
      </ul>
      <h2>How it is protected</h2>
      <p>
        Everything travels over HTTPS. Data on the server is encrypted at rest (AES-256-GCM). Chats are not end-to-end encrypted, because the assistant
        reads them on the server; this is said on the sign-in screen too.
      </p>
      <h2>Your choices</h2>
      <ul>
        <li>Delete any message, note or reminder at any time. Export your data from Settings.</li>
        <li>To close your account and erase its data, write to the support email shown on Google&apos;s sign-in screen for My Equal.</li>
      </ul>
      <h2>Children</h2>
      <p>My Equal is not meant for anyone under 13.</p>
      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes, and anything important is shown in the app.</p>
    </LegalPage>
  );
}
