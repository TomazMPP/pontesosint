/**
 * Keeps the keyboard in the main region. When its focused element is removed,
 * the nearest container left takes the focus; a new route starts at the region.
 */
import { useEffect, useRef, type RefObject } from "react";

const CONTROL =
  "a, button, input, select, textarea, summary, tr, [role=option], [contenteditable], [tabindex]:not([tabindex='-1'])";
/** Also while it closes: it gives the focus back when it leaves the page. */
const POPUP = "[data-base-ui-portal] :is([data-open], [data-ending-style])";

/** The containers left, nearest first. Never a control: a key pressed there could decide something. */
export function restingPlaces<E extends { isConnected: boolean; matches(selector: string): boolean }>(path: E[]): E[] {
  return path.filter((el) => el.isConnected && !el.matches(CONTROL));
}

function rest(el: HTMLElement): boolean {
  const lent = !el.hasAttribute("tabindex");
  if (lent) el.tabIndex = -1;
  el.style.outline = "none";
  const leave = () => {
    if (document.activeElement === el) return; // only the window lost the focus
    el.removeEventListener("blur", leave);
    if (lent) el.removeAttribute("tabindex");
    el.style.outline = "";
  };
  el.addEventListener("blur", leave);
  el.focus({ preventScroll: true });
  leave();
  return document.activeElement === el;
}

export function useFocusKeeper(main: RefObject<HTMLElement | null>, pathname: string) {
  const route = useRef({ pathname, arriving: false, schedule: () => {} });

  useEffect(() => {
    const state = route.current;
    let path: HTMLElement[] = [];
    let frame = 0;
    const check = () => {
      frame = 0;
      if (!main.current || document.querySelector(POPUP)) return;
      const active = document.activeElement;
      if (state.arriving && !main.current.contains(active)) rest(main.current);
      else if (active === document.body && path[0]?.isConnected === false) restingPlaces(path).some(rest);
      state.arriving = false;
    };
    state.schedule = () => void (frame ||= requestAnimationFrame(check));
    const onFocus = (e: FocusEvent) => {
      const parents = e.composedPath() as HTMLElement[];
      const end = main.current ? parents.indexOf(main.current) : -1;
      if (end >= 0) path = parents.slice(0, end + 1);
    };
    // A click on an empty area leaves the element in place: the person let go of it.
    const onBlur = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (e.relatedTarget) return;
      queueMicrotask(() => {
        if (el.isConnected && !el.matches(":disabled") && document.activeElement === document.body) path = [];
      });
    };
    const observer = new MutationObserver(state.schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
    };
  }, [main]);

  useEffect(() => {
    const state = route.current;
    if (state.pathname === pathname) return;
    Object.assign(state, { pathname, arriving: true });
    state.schedule();
  }, [pathname]);
}
