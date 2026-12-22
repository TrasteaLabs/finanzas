import { describe, expect, it } from "vitest";
import { connection, isoIn, NOW, status } from "./fixtures";
import {
  BANK_NOTIFICATION_DATA,
  bankNotices,
  expiryAlerts,
  opensBanks,
  parseAppReturn,
} from "./logic";

const DAY = 24 * 3_600_000;
const expiring = (days: number) =>
  status([connection({ validUntil: isoIn(days), daysLeft: days })]);

describe("aviso de caducidad en la banda", () => {
  it("a 16 días no, a 15 sí", () => {
    expect(bankNotices(expiring(16), NOW)).toEqual([]);
    expect(bankNotices(expiring(15), NOW)).toEqual([
      expect.objectContaining({
        id: "BANK_EXPIRING_bbva",
        text: expect.stringContaining("Renovar BBVA en 15 días"),
      }),
    ]);
  });

  it("singular el último día y «hoy» el día de la caducidad", () => {
    expect(bankNotices(expiring(1), NOW)[0]?.text).toContain("Renovar BBVA en 1 día.");
    expect(bankNotices(expiring(0), NOW)[0]?.text).toContain("Renovar BBVA hoy.");
  });

  it("caducada o revocada: error, aunque el servidor no lo haya marcado todavía", () => {
    const expired = bankNotices(expiring(-1), NOW);
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ level: "error", id: "BANK_EXPIRED_bbva" });
    expect(bankNotices(status([connection({ status: "EXPIRED" })]), NOW)[0]?.id).toBe(
      "BANK_EXPIRED_bbva",
    );
    expect(bankNotices(status([connection({ status: "REVOKED" })]), NOW)[0]?.id).toBe(
      "BANK_REVOKED_bbva",
    );
  });

  it("sin conectar nunca no avisa de nada", () => {
    const never = connection({
      status: "NOT_CONFIGURED",
      validUntil: null,
      daysLeft: null,
      lastSyncAt: null,
      lastSyncOk: null,
    });
    expect(bankNotices(status([never]), NOW)).toEqual([]);
  });

  it("sin estado conocido no hay avisos", () => {
    expect(bankNotices(null, NOW)).toEqual([]);
  });
});

describe("aviso de sincronización atrasada", () => {
  const run = (hoursAgo: number, result: "OK" | "ERROR") => ({
    id: "r",
    trigger: "SCHEDULED" as const,
    startedAt: isoIn(0, NOW - hoursAgo * 3_600_000),
    finishedAt: isoIn(0, NOW - hoursAgo * 3_600_000),
    result,
    accounts: [],
    error: null,
  });

  it("más de 48 h sin una buena avisa, con 47 no", () => {
    const old = (h: number) =>
      status([connection({ lastSyncAt: isoIn(0, NOW - h * 3_600_000), lastSyncOk: true })]);
    expect(bankNotices(old(47), NOW)).toEqual([]);
    expect(bankNotices(old(49), NOW)[0]?.id).toBe("BANK_STALE_bbva");
  });

  it("un fallo reciente con una buena de hace 10 h no avisa; con una de hace 60 h, sí", () => {
    const failing = (goodHoursAgo: number) =>
      status(
        [connection({ status: "ERROR", lastSyncOk: false, lastError: "El banco no responde." })],
        { recentRuns: [run(1, "ERROR"), run(goodHoursAgo, "OK")] },
      );
    expect(bankNotices(failing(10), NOW)).toEqual([]);
    const notice = bankNotices(failing(60), NOW)[0];
    expect(notice?.id).toBe("BANK_STALE_bbva");
    expect(notice?.text).toContain("El banco no responde.");
  });
});

describe("descuadre de saldo", () => {
  it("enseña las dos cifras con formato español", () => {
    const s = status([connection()], {
      mismatches: [
        {
          accountId: "acc-personal",
          accountName: "BBVA personal",
          date: "2026-11-09",
          bankBalanceCents: 123456,
          ledgerBalanceCents: 120000,
          checkedAt: isoIn(0, NOW),
        },
      ],
    });
    expect(bankNotices(s, NOW)).toEqual([
      {
        id: "BANK_MISMATCH_acc-personal",
        level: "error",
        text: "BBVA personal: el banco dice 1.234,56 €, la app 1.200,00 €.",
      },
    ]);
  });
});

describe("notificación de caducidad", () => {
  it("tocarla abre Ajustes > Bancos; la de avisos, no (023)", () => {
    expect(opensBanks(BANK_NOTIFICATION_DATA)).toBe(true);
    expect(opensBanks({ to: "home", focus: "alerts" })).toBe(false);
    expect(opensBanks(undefined)).toBe(false);
  });

  const none = new Set<string>();

  it("a 8 días no; a 7 sí; a 1 día sí; una sola vez cada una", () => {
    expect(expiryAlerts(expiring(8), NOW, none).alerts).toEqual([]);

    const at7 = expiryAlerts(expiring(7), NOW, none);
    expect(at7.alerts.map((a) => a.threshold)).toEqual([7]);
    const sent = new Set([at7.alerts[0]?.key ?? ""]);
    expect(expiryAlerts(expiring(7), NOW, sent).alerts).toEqual([]);
    expect(expiryAlerts(expiring(7), NOW + 4 * DAY, sent).alerts).toEqual([]);

    const at1 = expiryAlerts(expiring(7), NOW + 6 * DAY, sent);
    expect(at1.alerts.map((a) => a.threshold)).toEqual([1]);
    sent.add(at1.alerts[0]?.key ?? "");
    expect(expiryAlerts(expiring(7), NOW + 6 * DAY, sent).alerts).toEqual([]);
    expect(expiryAlerts(expiring(7), NOW + 7 * DAY, sent).alerts).toEqual([]);
  });

  it("si la app no se abre hasta el día 1, solo sale la de 1 día y la de 7 se da por pasada", () => {
    const { alerts, markSent } = expiryAlerts(expiring(1), NOW, none);
    expect(alerts.map((a) => a.threshold)).toEqual([1]);
    expect(markSent).toHaveLength(1);
    expect(markSent[0]).toMatch(/\|7$/);
  });

  it("una renovación (otra caducidad) vuelve a avisar", () => {
    const first = expiryAlerts(expiring(7), NOW, none).alerts[0]?.key ?? "";
    const later = NOW + 180 * 24 * 3_600_000;
    const renewed = status([connection({ validUntil: isoIn(7, later), daysLeft: 7 })]);
    expect(expiryAlerts(renewed, later, new Set([first])).alerts).toHaveLength(1);
  });

  it("caducada, revocada o sin estado no notifican", () => {
    expect(expiryAlerts(expiring(-1), NOW, none).alerts).toEqual([]);
    expect(
      expiryAlerts(status([connection({ status: "REVOKED", validUntil: isoIn(3) })]), NOW, none)
        .alerts,
    ).toEqual([]);
    expect(expiryAlerts(null, NOW, none).alerts).toEqual([]);
  });
});

describe("vuelta a la app", () => {
  it("ok=1", () => {
    expect(parseAppReturn("finanzas://banco?ok=1")).toEqual({ ok: true });
  });

  it("ok=0&motivo=… da un mensaje en lenguaje llano", () => {
    expect(parseAppReturn("finanzas://banco?ok=0&motivo=CANCELLED")).toEqual({
      ok: false,
      message: "Cancelaste la conexión con el banco. No se ha cambiado nada.",
    });
    expect(parseAppReturn("finanzas://banco?ok=0&motivo=STATE_EXPIRED")).toMatchObject({
      ok: false,
      message: expect.stringContaining("15 minutos"),
    });
  });

  it("lo raro no se toma por éxito", () => {
    for (const url of [
      "finanzas://banco",
      "finanzas://banco?ok=0",
      "finanzas://banco?ok=0&motivo=OTRA",
      "finanzas://banco?ok=2",
      "finanzas://banco?ok=%E0%A4%A",
    ]) {
      expect(parseAppReturn(url).ok).toBe(false);
    }
  });
});
