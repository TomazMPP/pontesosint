/** The signals of a pair as the review shows them: rendered to markup, without a browser. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PairView, Signal } from "@/repo/matches";
import { SignalList } from "./SignalList";

function names(signals: Signal[]): string[] {
  const pair = { signals, cited: [] } as unknown as PairView;
  const html = renderToStaticMarkup(createElement(SignalList, { pair }));
  return [...html.matchAll(/<span class="min-w-0 flex-1 text-sm break-words">([^<]*)<\/span>/g)].map((m) => m[1]);
}

const signal = (over: Partial<Signal>): Signal => ({
  signal: "manual",
  direction: "for",
  weight: 1,
  detail: null,
  evidence_id: null,
  ...over,
});

describe("the signal list", () => {
  it("says which signals a machine reported and nobody checked", () => {
    expect(
      names([
        signal({ reported_by: "agent:run1" }),
        signal({ signal: "shared_friend", reported_by: "agent:run1" }),
        signal({ reported_by: "tool:run2", direction: "against", weight: -1 }),
      ]),
    ).toEqual(["Relatado pelo agente", "shared friend, relatado pelo agente", "Relatado por uma ferramenta"]);
  });

  it("names the person's own and the computed signals as before", () => {
    expect(names([signal({ reported_by: "user" }), signal({ signal: "same_username" })])).toEqual([
      "Registrado à mão",
      "Mesmo nome de usuário",
    ]);
  });
});
