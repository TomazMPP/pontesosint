import { describe, expect, it } from "vitest";
import { MANUAL_SIGNAL, signalLabel, signalName } from "./signals";
import * as review from "@/features/review/identity";
import * as matches from "@/repo/matches";

describe("signal words", () => {
  it("names the known signals and shows unknown ones as they are", () => {
    expect(signalLabel("same_username")).toBe("Mesmo nome de usuário");
    expect(signalLabel("shared_friend")).toBe("shared friend");
  });

  it("says when a machine reported a signal, which nobody checked", () => {
    expect(signalName({ signal: "manual", reported_by: "agent:run1" })).toBe("Relatado pelo agente");
    expect(signalName({ signal: "manual", reported_by: "tool:run2" })).toBe("Relatado por uma ferramenta");
    expect(signalName({ signal: "shared_friend", reported_by: "agent:run1" })).toBe("shared friend, relatado pelo agente");
    expect(signalName({ signal: "manual", reported_by: "user" })).toBe("Registrado à mão");
    expect(signalName({ signal: "manual", reported_by: "system" })).toBe("Registrado à mão");
    expect(signalName({ signal: "manual" })).toBe("Registrado à mão");
    expect(signalName({ signal: "same_name" })).toBe("Mesmo nome");
  });

  it("are the same words where the review and the repository used to keep them", () => {
    expect(review.signalName).toBe(signalName);
    expect(review.signalLabel).toBe(signalLabel);
    expect(matches.MANUAL_SIGNAL).toBe(MANUAL_SIGNAL);
  });
});
