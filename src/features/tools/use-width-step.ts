import { useCallback, useState } from "react";

/**
 * How many of the `limits`, in pixels, an element reaches. Panels resize, so
 * the window width says little. `limits` must keep its identity.
 */
export function useWidthStep(limits: readonly number[]) {
  const [step, setStep] = useState(limits.length);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const observer = new ResizeObserver(([entry]) => {
        setStep(limits.filter((limit) => entry.contentRect.width >= limit).length);
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
    [limits],
  );
  return { ref, step };
}
