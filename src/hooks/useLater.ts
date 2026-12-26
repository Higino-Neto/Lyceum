import { useEffect, useState } from "react";

/** True once `active` has lasted `delay`: what ends sooner shows nothing. */
export function useLater(active: boolean, delay: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) {
      setLate(false);
      return;
    }
    const timer = window.setTimeout(() => setLate(true), delay);
    return () => window.clearTimeout(timer);
  }, [active, delay]);
  return active && late;
}
