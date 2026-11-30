import Link from "next/link";
import type { ReactNode } from "react";

// The plain pages Google's sign-in screen links to: the privacy policy and the terms.
export default function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-equal-deep px-4 py-10 text-white">
      <article className="mx-auto max-w-2xl space-y-4 text-[15px] leading-relaxed text-white/85 [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-white [&_li]:ml-5 [&_li]:list-disc">
        <Link href="/" className="text-sm text-equal-lime">← My Equal</Link>
        <h1 className="text-3xl font-bold text-white">{title}</h1>
        <p className="text-sm text-white/55">Last updated {updated}</p>
        {children}
      </article>
    </main>
  );
}
