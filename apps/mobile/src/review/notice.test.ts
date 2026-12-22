import { describe, expect, it } from "vitest";
import { connection, isoIn, NOW, status } from "../bank/fixtures";
import { computeNotices } from "../sync/notices";

const base = {
  configured: true,
  unauthorized: false,
  now: Date.UTC(2026, 10, 4, 12),
};

describe("avisos del banco en la banda", () => {
  it("salen con su id", () => {
    const bank = status([connection({ validUntil: isoIn(10), daysLeft: 10 })]);
    const notices = computeNotices({ ...base, now: NOW, bank });
    expect(notices.map((n) => n.id)).toEqual(["BANK_EXPIRING_bbva"]);
  });

  it("sin estado del banco no cambia nada", () => {
    expect(computeNotices({ ...base, bank: null })).toEqual([]);
  });
});
