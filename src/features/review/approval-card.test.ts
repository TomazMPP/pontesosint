/** The approval card as the review tab shows it: rendered to markup, without a browser. */
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "@/features/agent/ApprovalCard";
import type { Approval } from "@/repo/approvals";

const CLOSED = "Investigação encerrada: reabra-a para aprovar, ou rejeite o pedido aqui.";

const approval: Approval = {
  id: "a1",
  run_id: "r1",
  tool_call_id: "c1",
  kind: "delete",
  title: "Retratar a localização de Ana",
  // A tool with a field the person may edit.
  payload: { tool: "request_retract", input: { targetType: "attribute", id: "x1", reason: "errada" }, why: "class", critical: true },
  status: "pending",
  decided_at: null,
  decided_by: null,
  decision_note: null,
  edited_payload: null,
  created_at: "2026-12-01T10:00:00.000Z",
};

function render(props: Partial<ComponentProps<typeof ApprovalCard>> = {}): string {
  const card = createElement(ApprovalCard, { approval, ...props });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, card));
}

/** The attributes of the button with this text. */
function button(html: string, text: string): string | null {
  return [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].find((m) => m[2] === text)?.[1] ?? null;
}

describe("the approval card", () => {
  it("offers Aprovar, Rejeitar and Editar while the request can be approved", () => {
    const html = render();
    expect(button(html, "Aprovar")).not.toContain('disabled=""');
    expect(button(html, "Rejeitar")).not.toContain('disabled=""');
    expect(button(html, "Editar")).not.toBeNull();
    expect(html).toContain("Aprovar abre também a confirmação do sistema.");
  });

  it("turns Aprovar off with the reason on the card, not only in a tooltip", () => {
    const html = render({ noApprove: CLOSED });
    const approve = button(html, "Aprovar")!;
    // Off but still reachable by Tab, so a screen reader hears why.
    expect(approve).toContain('aria-disabled="true"');
    expect(approve).not.toMatch(/ disabled=""/);
    expect(approve).not.toContain('tabindex="-1"');
    const describedBy = /aria-describedby="([^"]+)"/.exec(approve)?.[1];
    expect(html).toContain(`<p id="${describedBy}" class="text-xs text-muted-foreground">${CLOSED}</p>`);
  });

  it("still lets the person reject, with a note", () => {
    const html = render({ noApprove: CLOSED });
    expect(button(html, "Rejeitar")).not.toContain('disabled=""');
    expect(html).toContain("Nota da decisão (opcional)");
  });

  it("drops what only matters for approving: editing and the system confirmation", () => {
    const html = render({ noApprove: CLOSED });
    expect(button(html, "Editar")).toBeNull();
    expect(html).not.toContain("Aprovar abre também a confirmação do sistema.");
  });

  it("is the named element that takes the focus, out of the tab order", () => {
    const html = render({ "data-approval": "a1", tabIndex: -1 } as Partial<ComponentProps<typeof ApprovalCard>>);
    const article = /<article([^>]*)>/.exec(html)![1];
    expect(article).toContain('aria-label="Pedido do agente: Retratar a localização de Ana"');
    expect(article).toContain('data-approval="a1"');
    expect(article).toContain('tabindex="-1"');
  });

  it("keeps the name its own: a label passed in does not replace it", () => {
    const html = render({ "aria-label": "outro" } as Partial<ComponentProps<typeof ApprovalCard>>);
    expect(/<article([^>]*)>/.exec(html)![1]).toContain('aria-label="Pedido do agente: Retratar a localização de Ana"');
  });

  it("is not focusable as the agent panel shows it", () => {
    expect(/<article([^>]*)>/.exec(render())![1]).not.toContain("tabindex");
  });
});
