import { describe, expect, it } from "vitest";
import type { EntityData, EntityType } from "@/domain/model";
import { identifyingData, quantity } from "./list-format";

const of = (type: EntityType, label: string, data: EntityData) => identifyingData({ type, label, data });

describe("identifyingData", () => {
  it("tells accounts with the same handle apart by platform and id", () => {
    expect(of("account", "@anadev", { platform: "github", handle: "anadev" })).toBe("GitHub");
    expect(of("account", "@anadev", { platform: "x", handle: "AnaDev", platform_id: "42" })).toBe("X · #42");
    expect(of("account", "Ana Dev", { platform: "x", handle: "anadev" })).toBe("X · @anadev");
    expect(of("account", "@anadev", { platform: "koo", handle: "anadev" })).toBe("koo");
    expect(of("account", "#42", { platform: "discord", platform_id: "42" })).toBe("Discord");
  });

  it("shows the value of a selector only when the label differs from it", () => {
    expect(of("email", "ana@example.com", { address: "ana@example.com" })).toBe("");
    expect(of("email", "E-mail do trabalho", { address: "ana@example.com" })).toBe("ana@example.com");
    expect(of("phone", "Celular", { number: "+55 11 99999-0000" })).toBe("+55 11 99999-0000");
  });

  it("shows coordinates and dates, and nothing for the other types", () => {
    expect(of("location", "Praça", { lat: -23.5, lon: 0 })).toBe("-23.5, 0");
    expect(of("location", "Praça", { lat: -23.5 })).toBe("");
    expect(of("event", "Show", { date: "2024-03" })).toBe("03/2024");
    expect(of("person", "Ana", {})).toBe("");
  });
});

describe("quantity", () => {
  it("agrees with the number", () => {
    expect(quantity(0, "pessoa", "pessoas")).toBe("0 pessoas");
    expect(quantity(1, "pessoa", "pessoas")).toBe("1 pessoa");
    expect(quantity(1200, "pessoa", "pessoas")).toBe("1.200 pessoas");
  });
});
