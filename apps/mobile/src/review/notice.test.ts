import { describe, expect, it } from "vitest";
import { connection, isoIn, NOW, status } from "../bank/fixtures";
import { computeNotices } from "../sync/notices";

const base = {
  configured: true,
  unauthorized: false,
  now: Date.UTC(2026, 10, 4, 12),
};

describe("aviso de cosas por revisar", () => {
  it("sale con el total, en singular y plural", () => {
    expect(computeNotices({ ...base, reviewCount: 1 })).toEqual([
      { id: "REVIEW", level: "info", text: "1 cosa por revisar. Míralo en «Revisión»." },
    ]);
    expect(computeNotices({ ...base, reviewCount: 44 })[0]?.text).toBe(
      "44 cosas por revisar. Míralo en «Revisión».",
    );
  });

  it("no sale con 0, sin consultar o sin el campo", () => {
    expect(computeNotices({ ...base, reviewCount: 0 })).toEqual([]);
    expect(computeNotices({ ...base, reviewCount: null })).toEqual([]);
    expect(computeNotices(base)).toEqual([]);
  });
});

describe("avisos del banco en la banda", () => {
  it("salen tras los demás y con su id", () => {
    const bank = status([connection({ validUntil: isoIn(10), daysLeft: 10 })]);
    const notices = computeNotices({ ...base, now: NOW, reviewCount: 2, bank });
    expect(notices.map((n) => n.id)).toEqual(["REVIEW", "BANK_EXPIRING_bbva"]);
  });

  it("sin estado del banco no cambia nada", () => {
    expect(computeNotices({ ...base, bank: null })).toEqual([]);
  });
});
