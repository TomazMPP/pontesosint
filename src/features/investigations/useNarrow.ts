import { useLayoutEffect, useRef, useState } from "react";

/** Whether an element is too narrow for every column. Panels resize, so the window width says little. */
export function useNarrow(below: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth < below);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [below]);
  return [ref, narrow] as const;
}
