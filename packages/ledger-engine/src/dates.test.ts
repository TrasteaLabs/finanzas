import { describe, expect, it } from "vitest";
import { addDays, businessDaysBetween, dayNumber, daysBetween, previousBusinessDay } from "./dates";

describe("dayNumber", () => {
  it("cuenta días desde 1970-01-01", () => {
    expect(dayNumber("1970-01-01")).toBe(0);
    expect(dayNumber("1970-01-02")).toBe(1);
    expect(dayNumber("2024-03-01") - dayNumber("2024-02-28")).toBe(2); // bisiesto
  });

  it("rechaza formatos y fechas imposibles", () => {
    expect(() => dayNumber("01/01/2026")).toThrow(RangeError);
    expect(() => dayNumber("2026-02-30")).toThrow(RangeError);
    expect(() => dayNumber("2026-13-01")).toThrow(RangeError);
  });
});

describe("daysBetween", () => {
  it("devuelve b − a en días naturales, con signo", () => {
    expect(daysBetween("2026-01-10", "2026-01-12")).toBe(2);
    expect(daysBetween("2026-01-12", "2026-01-10")).toBe(-2);
    expect(daysBetween("2025-12-31", "2026-01-01")).toBe(1);
  });
});

describe("businessDaysBetween", () => {
  // 2026-01-09 es viernes, 2026-01-10 sábado, 2026-01-11 domingo, 2026-01-12 lunes.
  it("es 0 el mismo día y dentro de un fin de semana", () => {
    expect(businessDaysBetween("2026-01-09", "2026-01-09")).toBe(0);
    expect(businessDaysBetween("2026-01-10", "2026-01-11")).toBe(0);
  });

  it("de viernes a lunes hay un día hábil, en cualquier orden", () => {
    expect(businessDaysBetween("2026-01-09", "2026-01-12")).toBe(1);
    expect(businessDaysBetween("2026-01-12", "2026-01-09")).toBe(1);
    expect(businessDaysBetween("2026-01-10", "2026-01-12")).toBe(1);
  });

  it("cuenta semanas completas y restos", () => {
    expect(businessDaysBetween("2026-01-05", "2026-01-12")).toBe(5); // lunes → lunes
    expect(businessDaysBetween("2026-01-05", "2026-01-21")).toBe(12); // lunes → miércoles +2 semanas
    expect(businessDaysBetween("2026-01-08", "2026-01-13")).toBe(3); // jueves → martes
  });
});

describe("addDays y previousBusinessDay", () => {
  it("addDays suma y resta días cruzando mes y año", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-03-15", 0)).toBe("2026-03-15");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("previousBusinessDay: laborable igual; sábado y domingo, al viernes", () => {
    expect(previousBusinessDay("2026-12-04")).toBe("2026-12-04"); // viernes
    expect(previousBusinessDay("2026-12-05")).toBe("2026-12-04"); // sábado
    expect(previousBusinessDay("2026-12-06")).toBe("2026-12-04"); // domingo
    expect(previousBusinessDay("2026-12-07")).toBe("2026-12-07"); // lunes
    expect(previousBusinessDay("2027-01-01")).toBe("2027-01-01"); // festivo, pero viernes
  });
});
