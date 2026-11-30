// Two small pieces drawn in many places on the messenger screen:
// the Equal wordmark, and the round avatar that stands for a person.

/** The four-dot mark and wordmark, drawn in text so no logo file is needed. */
export function Avatar({ name, picture, tone }: { name: string; picture?: string; tone?: string }) {
  if (picture)
    // A small profile photo served by Google; the image optimiser adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={picture} alt="" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded-full object-cover" />;
  return (
    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-semibold ${tone ?? "bg-equal-lime text-equal-ink"}`}>{name[0]?.toUpperCase()}</span>
  );
}
