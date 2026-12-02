import { describe, expect, it } from "vitest";
import { calendarDate, formatPartial, formatPeriod, parseDateInput } from "./dates";

describe("parseDateInput", () => {
  it("reads whole and partial dates in both orders", () => {
    expect(parseDateInput(" 1990 ")).toBe("1990");
    expect(parseDateInput("1990-03")).toBe("1990-03");
    expect(parseDateInput("3/1990")).toBe("1990-03");
    expect(parseDateInput("1990-03-14")).toBe("1990-03-14");
    expect(parseDateInput("14/3/1990")).toBe("1990-03-14");
  });

  it("refuses what is not a date", () => {
    for (const text of ["", "ontem", "13/2020", "2020-00", "30/02/2020", "29/02/2019", "90"]) {
      expect(parseDateInput(text)).toBeNull();
    }
    expect(parseDateInput("29/02/2020")).toBe("2020-02-29");
  });
});

describe("calendarDate", () => {
  it("keeps partial dates and turns timestamps into days", () => {
    expect(calendarDate("2019-03")).toBe("2019-03");
    expect(calendarDate("2019-03-10T15:00:00.000Z")).toBe("2019-03-10");
    expect(calendarDate("Tempos atrás")).toBeNull();
    expect(calendarDate(null)).toBeNull();
  });
});

describe("format", () => {
  it("does not move a bare day to another time zone", () => {
    expect(formatPartial("1990-03-01")).toBe("01/03/1990");
    expect(formatPartial("1990-03")).toBe("03/1990");
    expect(formatPartial("1990")).toBe("1990");
    expect(formatPartial("por volta de 1990")).toBe("por volta de 1990");
  });

  it("says the period in words", () => {
    expect(formatPeriod("2019", "2021-05")).toBe("2019 a 05/2021");
    expect(formatPeriod("2019", "2019")).toBe("2019");
    expect(formatPeriod("2019", null)).toBe("desde 2019");
    expect(formatPeriod(null, "2021")).toBe("até 2021");
    expect(formatPeriod(null, null)).toBe("");
  });
});
