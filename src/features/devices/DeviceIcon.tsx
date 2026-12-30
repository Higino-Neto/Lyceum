import { Laptop, Smartphone, Tablet } from "lucide-react";
import type { DeviceKind } from "../../types/DeviceTypes";

/** An e-reader is a page with lines of text, so it is never taken for a phone. */
export default function DeviceIcon({ kind, size = 15, className = "" }: { kind: DeviceKind; size?: number; className?: string }) {
  const Known = { phone: Smartphone, tablet: Tablet, computer: Laptop, ereader: Tablet, kindle: null, kobo: null }[kind];
  if (Known) return <Known size={size} strokeWidth={size > 24 ? 1.25 : 2} className={className} aria-hidden />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 24 ? 1.25 : 2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <path d="M8 7h8M8 11h8M8 15h5" />
      {kind === "kobo" && <path d="M10 19h4" />}
    </svg>
  );
}
