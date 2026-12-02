import { describe, expect, it } from "vitest";
import { editedEntity, fieldError, fieldsOf, fieldText } from "./entity-fields";

const account = { type: "account" as const, label: "@ana", data: { platform: "x", handle: "ana", avatar: "kept" } };
const place = { type: "location" as const, label: "Praça", data: { lat: -23.5 } };

describe("editedEntity", () => {
  it("makes a derived label follow the handle and keeps unknown data", () => {
    expect(editedEntity(account, "@ana", { platform: "x", handle: "@ana.silva", url: "" })).toEqual({
      label: "@ana.silva",
      data: { platform: "x", handle: "ana.silva", avatar: "kept" },
    });
  });

  it("keeps a label the person wrote", () => {
    expect(editedEntity(account, "Conta da Ana", { handle: "outra" }).label).toBe("Conta da Ana");
    const named = { ...account, label: "Conta da Ana" };
    expect(editedEntity(named, "Conta da Ana", { handle: "outra" }).label).toBe("Conta da Ana");
  });

  it("drops emptied fields and reads coordinates with comma", () => {
    expect(editedEntity(place, "Praça", { lat: "", lon: "-46,6" }).data).toEqual({ lon: -46.6 });
  });

  it("rebuilds the data of a selector from its label", () => {
    const email = { type: "email" as const, label: "a@x.com", data: { address: "a@x.com" } };
    expect(editedEntity(email, " B@x.com ", {})).toEqual({ label: "B@x.com", data: { address: "b@x.com" } });
  });

  it("does not round an untouched date", () => {
    const event = { type: "event" as const, label: "Show", data: { date: "2020-05-01T20:00:00" } };
    const [date] = fieldsOf("event");
    expect(editedEntity(event, "Show", { date: fieldText(date, event.data) }).data).toEqual(event.data);
  });
});

describe("fieldError", () => {
  it("refuses coordinates out of range and unreadable dates", () => {
    const [lat] = fieldsOf("location");
    const [date] = fieldsOf("event");
    expect(fieldError(lat, "-23,55")).toBeUndefined();
    expect(fieldError(lat, "91")).toBeDefined();
    expect(fieldError(lat, "abc")).toBeDefined();
    expect(fieldError(date, "31/02/2020")).toBeDefined();
    expect(fieldError(date, "")).toBeUndefined();
  });
});
