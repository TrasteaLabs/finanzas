import { describe, expect, it } from "vitest";
import { connection, isoIn, NOW, status } from "../bank/fixtures";
import { computeNotices, formatSince, noticePage } from "./notices";

const base = { configured: true, unauthorized: false, now: NOW };

// Avisos que solo tenían sentido con la cola del lector de notificaciones (encargo 004).
const QUEUE_IDS = ["CAPTURE_OFF", "UNSENT", "STALE", "FAILED", "HIDDEN_CONTENT"];

describe("avisos de la banda", () => {
  it("sin ajustes → falta configurar, sin hablar de enviar", () => {
    expect(computeNotices({ ...base, configured: false })).toEqual([
      {
        id: "NOT_CONFIGURED",
        level: "warning",
        text: "Falta la dirección del servidor o el token. Ajústalo en «Ajustes».",
      },
    ]);
  });

  it("token rechazado → que se escriba otra vez", () => {
    expect(computeNotices({ ...base, unauthorized: true })).toEqual([
      {
        id: "UNAUTHORIZED",
        level: "error",
        text: "El servidor no acepta el token. Escríbelo otra vez en «Ajustes».",
      },
    ]);
  });

  it("sin ajustes no se avisa también del token", () => {
    const ids = computeNotices({ ...base, configured: false, unauthorized: true }).map((n) => n.id);
    expect(ids).toEqual(["NOT_CONFIGURED"]);
  });

  it("todo en orden → ningún aviso", () => {
    expect(computeNotices(base)).toEqual([]);
  });

  it("con el token rechazado y el banco salen sus avisos, en orden", () => {
    const bank = status([connection({ validUntil: isoIn(10), daysLeft: 10 })]);
    const ids = computeNotices({ ...base, unauthorized: true, bank }).map((n) => n.id);
    expect(ids).toEqual(["UNAUTHORIZED", "BANK_EXPIRING_bbva"]);
  });

  it("cada banda lleva a la página de Ajustes donde se arregla (023)", () => {
    expect(noticePage("NOT_CONFIGURED")).toBe("servidor");
    expect(noticePage("UNAUTHORIZED")).toBe("servidor");
    expect(noticePage("BANK_EXPIRING_bbva")).toBe("bancos");
  });

  it("ningún aviso es de la cola, aunque lleguen datos de antes", () => {
    // Lo que pasaba la versión con lector: aquí se ignora.
    const legacy = {
      ...base,
      configured: false,
      unauthorized: true,
      captureAvailable: true,
      captureGranted: false,
      stats: { pending: 3, oldestPendingCapturedAt: NOW - 48 * 3600_000, failed: 2 },
      hiddenContentLast30Days: 10,
      bank: status([connection({ validUntil: isoIn(10), daysLeft: 10 })]),
    };
    const ids = computeNotices(legacy).map((n) => n.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => QUEUE_IDS.includes(id))).toEqual([]);
  });
});

describe("formatSince", () => {
  const now = new Date(2026, 10, 4, 12, 0).getTime();

  it("hora si es de hoy y día + hora si no", () => {
    expect(formatSince(new Date(2026, 10, 4, 7, 3).getTime(), now)).toBe("07:03");
    expect(formatSince(new Date(2026, 9, 31, 23, 59).getTime(), now)).toBe("31/10 23:59");
  });
});
