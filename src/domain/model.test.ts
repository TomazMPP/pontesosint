import { describe, expect, it } from "vitest";
import { entityName } from "./model";

describe("entityName", () => {
  it("names the platform of an account", () => {
    expect(entityName({ type: "account", label: "@ana", data: { platform: "github" } })).toBe("@ana (GitHub)");
    expect(entityName({ type: "account", label: "@ana", data: { platform: "Reddit" } })).toBe("@ana (Reddit)");
  });

  it("passes an unknown platform id through", () => {
    expect(entityName({ type: "account", label: "@ana", data: { platform: "forum.example" } })).toBe(
      "@ana (forum.example)",
    );
  });

  it("leaves a label that already names the platform", () => {
    expect(entityName({ type: "account", label: "Ana no GitHub", data: { platform: "github" } })).toBe(
      "Ana no GitHub",
    );
  });

  it("leaves accounts without a platform, or on 'other'", () => {
    expect(entityName({ type: "account", label: "@ana", data: {} })).toBe("@ana");
    expect(entityName({ type: "account", label: "@ana", data: null })).toBe("@ana");
    expect(entityName({ type: "account", label: "@ana", data: { platform: "other" } })).toBe("@ana");
    expect(entityName({ type: "account", label: "@ana", data: { platform: 7 } })).toBe("@ana");
  });

  it("leaves other entity types", () => {
    expect(entityName({ type: "email", label: "ana@example.com", data: { platform: "github" } })).toBe(
      "ana@example.com",
    );
  });
});
