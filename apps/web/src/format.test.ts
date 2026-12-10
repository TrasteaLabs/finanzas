import { describe, expect, it } from "vitest";
import { currentMonth, formatDate, formatMonth, shiftMonth } from "./format";

describe("format", () => {
  it("fechas y meses en español", () => {
    expect(formatDate("2026-11-02")).toBe("02/11/2026");
    expect(formatDate("2026-11-02T10:00:00Z")).toBe("02/11/2026");
    expect(formatMonth("2026-03")).toBe("marzo de 2026");
  });
  it("cambia de mes cruzando el año", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(currentMonth(new Date(2026, 10, 2))).toBe("2026-11");
  });
});
