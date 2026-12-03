/** The button rendered to markup, without a browser. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button, type ButtonProps } from "./button";

const render = (props: ButtonProps) => renderToStaticMarkup(createElement(Button, props, "Aprovar"));

describe("Button", () => {
  it("is a plain button that leaves the tab order when disabled", () => {
    const html = render({ disabled: true });
    expect(html).toMatch(/^<button [^>]*>Aprovar<\/button>$/);
    expect(html).toMatch(/ disabled=""/);
    expect(html).not.toContain("aria-disabled");
    expect(html).not.toContain("tabindex");
  });

  it("can stay in the tab order when disabled, inert, saying it is off", () => {
    const html = render({ disabled: true, focusableWhenDisabled: true, "aria-describedby": "why" });
    expect(html).not.toMatch(/ disabled=""/);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('data-disabled=""');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-describedby="why"');
    // It looks off as a disabled button does.
    expect(html).toContain(`class="${/class="([^"]+)"/.exec(render({ disabled: true }))![1]}"`);
  });

  it("takes clicks as any button while it is on", () => {
    const html = render({ focusableWhenDisabled: true });
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).not.toContain('data-disabled=""');
  });
});
