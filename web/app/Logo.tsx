// My Equal's mark: two linked rings, two people staying connected.
export const RINGS = `<circle cx="46" cy="60" r="24" fill="none" stroke="#2F7BFF" stroke-width="11"/><circle cx="74" cy="60" r="24" fill="none" stroke="#CEF82C" stroke-width="11"/><path d="M 66.78 72 A 24 24 0 0 1 50.17 83.64" fill="none" stroke="#2F7BFF" stroke-width="11"/>`;

export default function Logo({ size = 32 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="14 30 92 60" aria-hidden="true" dangerouslySetInnerHTML={{ __html: RINGS }} />;
}
