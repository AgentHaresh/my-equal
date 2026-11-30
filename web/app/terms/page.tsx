import type { Metadata } from "next";
import LegalPage from "../LegalPage";

export const metadata: Metadata = { title: "Terms · My Equal" };

export default function Terms() {
  return (
    <LegalPage title="Terms of service" updated="30 November 2026">
      <p>By using My Equal you agree to these terms. They are short on purpose.</p>
      <h2>The service</h2>
      <p>
        My Equal is an early product, offered as it is, free of charge, without any guarantee that it will always be available or free of mistakes.
        It may change or stop.
      </p>
      <h2>The assistant</h2>
      <ul>
        <li>Equal&apos;s notes, reminders, answers and scam warnings come from an AI model and can be wrong. Check anything that matters.</li>
        <li>Equal never sends, books or pays on its own: every action needs your tap. Providers in the call-around are simulated.</li>
        <li>A missing scam warning does not mean a message is safe.</li>
      </ul>
      <h2>Your part</h2>
      <ul>
        <li>Use it lawfully. Do not use it to harass, defraud or spam anyone, or to send what you have no right to send.</li>
        <li>You keep the rights to what you send. You let us store and process it only to run the service for you.</li>
        <li>Keep your Google account safe; what happens under your sign-in is your responsibility.</li>
      </ul>
      <h2>Ending</h2>
      <p>You can stop at any time and ask for your data to be erased. We may close accounts that break these terms.</p>
      <h2>Liability</h2>
      <p>As far as the law allows, we are not liable for indirect losses or for what you do based on the assistant&apos;s output.</p>
      <p>
        How your data is handled is in the <a className="text-equal-lime underline" href="/privacy">privacy policy</a>.
      </p>
    </LegalPage>
  );
}
