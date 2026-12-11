import type { AccountSummary, SetupResponse } from "@finanzas/schema/api";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { getAccount } from "../import/ledger";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";
import { withDbAccounts } from "./defs";

let db: Db;
let api: ReturnType<typeof apiClient>;

beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, undefined);
});

const cutoff = (balanceCents: number, balanceAsOf = "2026-10-31") => ({
  kind: "CUTOFF" as const,
  balanceAsOf,
  balanceCents,
});

const create = (body: Record<string, unknown>) => api.post<AccountSummary>("/api/accounts", body);

describe("primera vez: sin manifiesto ni cuentas", () => {
  it("el servidor arranca vacío y pide empezar", async () => {
    const r = await api.get<SetupResponse>("/api/setup");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ state: "NEEDED", start: null, accounts: [], archived: [] });
    expect((await api.get<{ accounts: unknown[] }>("/api/accounts")).body.accounts).toEqual([]);
  });

  it("de cero exige la fecha de los saldos, y no puede ser de hoy ni de mañana", async () => {
    expect((await api.put("/api/setup", { mode: "FROM_ZERO" })).status).toBe(400);
    const future = await api.put<{ error: string }>("/api/setup", {
      mode: "FROM_ZERO",
      cutoffDate: "2026-11-03",
    });
    expect(future.status).toBe(400);
    const ok = await api.put<SetupResponse>("/api/setup", {
      mode: "FROM_ZERO",
      cutoffDate: "2026-10-31",
    });
    expect(ok.body.state).toBe("IN_PROGRESS");
    expect(ok.body.start).toEqual({
      mode: "FROM_ZERO",
      cutoffDate: "2026-10-31",
      finishedAt: null,
    });
  });

  it("con historial no guarda fecha de corte", async () => {
    const r = await api.put<SetupResponse>("/api/setup", {
      mode: "WITH_HISTORY",
      cutoffDate: "2026-10-31",
    });
    expect(r.body.start).toEqual({ mode: "WITH_HISTORY", cutoffDate: null, finishedAt: null });
  });
});

describe("POST /api/accounts", () => {
  it("una cuenta de BBVA con su saldo a fin de mes se abre el día 1 con ese saldo", async () => {
    const r = await create({ template: "bbva", name: "BBVA nómina", opening: cutoff(123456) });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      id: "bbva-nomina",
      name: "BBVA nómina",
      type: "ASSET",
      institution: "BBVA",
      imported: true,
      balanceCents: 123456,
      openingBalanceCents: 123456,
      openingDate: "2026-11-01",
      setup: { template: "bbva", openingKind: "CUTOFF", pending: false, editable: true },
    });
    const manifest = withDbAccounts(db, undefined);
    expect(manifest?.accounts.map((a) => [a.id, a.parsers])).toEqual([
      ["bbva-nomina", ["bbva-cuenta", "bbva-cuenta-fecha-valor", "n43"]],
    ]);
  });

  it("MyInvestor crea la cuenta que espera el fondo, y el fondo empieza con ella", async () => {
    const r = await create({ template: "myinvestor", name: "Mi cuenta", opening: cutoff(5000) });
    expect(r.body.id).toBe(FUND.cashAccountId);
    expect(getAccount(db, FUND.accountId)?.openingDate).toBe("2026-11-01");
    const again = await create({ template: "myinvestor", name: "Otra", opening: cutoff(1) });
    expect(again.status).toBe(409);
  });

  it("los PIAS activan su regla de traspaso desde BBVA; quitarlos la apaga", async () => {
    const active = () =>
      (
        db.prepare("SELECT active FROM transfer_rules WHERE id = 'tr_pias'").get() as {
          active: number;
        }
      ).active;
    expect(active()).toBe(0);
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
    const r = await create({ template: "bbva-pias", name: "PIAS", opening: cutoff(900000) });
    expect(r.body.id).toBe("bbva-pias");
    expect(active()).toBe(1);
    expect((await api.del("/api/accounts/bbva-pias")).status).toBe(204);
    expect(active()).toBe(0);
  });

  it("los nombres repetidos o que pisarían un identificador fijo llevan un número", async () => {
    const a = await create({ template: "other", name: "Caja Rural", opening: cutoff(0) });
    const b = await create({ template: "other", name: "Caja Rural", opening: cutoff(0) });
    const c = await create({ template: "bbva", name: "PIAS", opening: cutoff(0) });
    expect([a.body.id, b.body.id, c.body.id]).toEqual([
      "cuenta-caja-rural",
      "cuenta-caja-rural-2",
      "bbva-pias-2",
    ]);
  });

  it("el efectivo no tiene extractos: su saldo va a una fecha", async () => {
    const r = await create({
      template: "cash",
      name: "Efectivo",
      opening: { kind: "FROM_EXTRACT" },
    });
    expect(r.status).toBe(400);
  });

  it("rechaza una fecha de saldo de hoy (aún no ha terminado), un IBAN raro y un nombre vacío", async () => {
    expect(
      (await create({ template: "bbva", name: "X", opening: cutoff(0, "2026-11-02") })).status,
    ).toBe(400);
    expect(
      (await create({ template: "bbva", name: "X", iban: "ES12", opening: cutoff(0) })).status,
    ).toBe(400);
    expect((await create({ template: "bbva", name: "  ", opening: cutoff(0) })).status).toBe(400);
  });

  it("el IBAN se guarda sin espacios y en mayúsculas", async () => {
    const r = await create({
      template: "bbva",
      name: "Cuenta",
      iban: "es00 9999 0001 0000 0000 0009",
      opening: cutoff(0),
    });
    expect(r.body.iban).toBe("ES0099990001000000000009");
  });
});

describe("PATCH y DELETE /api/accounts/:id", () => {
  beforeEach(async () => {
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
    await create({ template: "myinvestor", name: "MyInvestor", opening: cutoff(1250) });
  });

  it("mientras se empieza se corrigen el nombre, la fecha y el saldo de inicio", async () => {
    const r = await api.patch<AccountSummary>("/api/accounts/myinvestor-cuenta", {
      name: "MyInvestor efectivo",
      opening: cutoff(2000, "2026-09-30"),
    });
    expect(r.body).toMatchObject({
      name: "MyInvestor efectivo",
      openingBalanceCents: 2000,
      openingDate: "2026-10-01",
    });
    // El fondo sigue a su cuenta de efectivo.
    expect(getAccount(db, FUND.accountId)?.openingDate).toBe("2026-10-01");
  });

  it("cambiar la fecha de corte no mueve las cuentas: avisa de su saldo y no deja terminar (019)", async () => {
    const r = await api.put<SetupResponse>("/api/setup", {
      mode: "FROM_ZERO",
      cutoffDate: "2026-09-30",
    });
    expect(getAccount(db, "myinvestor-cuenta")?.openingDate).toBe("2026-11-01");
    expect(r.body.accounts.find((a) => a.id === "myinvestor-cuenta")?.setup).toMatchObject({
      staleCutoff: true,
    });
    const finish = await api.post<{ error: string }>("/api/setup/finish");
    expect(finish.status).toBe(409);
    expect(finish.body.error).toBe(
      "Confirma o corrige el saldo de MyInvestor para la fecha de corte nueva.",
    );
    // Confirmar es volver a mandar su saldo para la fecha nueva: el fondo la sigue.
    const ok = await api.patch<AccountSummary>("/api/accounts/myinvestor-cuenta", {
      opening: cutoff(1250, "2026-09-30"),
    });
    expect(ok.body.openingDate).toBe("2026-10-01");
    expect(ok.body.setup?.staleCutoff).toBeUndefined();
    expect(getAccount(db, FUND.accountId)?.openingDate).toBe("2026-10-01");
    expect((await api.post("/api/setup/finish")).status).toBe(200);
  });

  it("volver a la fecha de corte de antes quita el aviso", async () => {
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-09-30" });
    const back = await api.put<SetupResponse>("/api/setup", {
      mode: "FROM_ZERO",
      cutoffDate: "2026-10-31",
    });
    expect(back.body.accounts[0]?.setup?.staleCutoff).toBeUndefined();
  });

  it("con el historial no hay fecha de corte ni aviso", async () => {
    const r = await api.put<SetupResponse>("/api/setup", { mode: "WITH_HISTORY" });
    expect(r.body.accounts[0]?.setup?.staleCutoff).toBeUndefined();
  });

  it("al terminar con movimientos, el inicio ya no se cambia; el nombre sí", async () => {
    const up = await api.upload(
      "mi.csv",
      myInvestorCsv([["05/11/2026", "Transferencia", "100,00"]]),
      "myinvestor-cuenta",
    );
    expect(up.status).toBe(200);
    const done = await api.post<SetupResponse>("/api/setup/finish");
    expect(done.body.state).toBe("DONE");
    const opening = await api.patch<{ error: string }>("/api/accounts/myinvestor-cuenta", {
      opening: cutoff(1),
    });
    expect(opening.status).toBe(409);
    const name = await api.patch<AccountSummary>("/api/accounts/myinvestor-cuenta", {
      name: "Nuevo",
    });
    expect(name.body).toMatchObject({ name: "Nuevo", setup: { editable: false } });
    expect((await api.del("/api/accounts/myinvestor-cuenta")).status).toBe(409);
    expect((await api.put("/api/setup", { mode: "WITH_HISTORY" })).status).toBe(409);
  });

  it("quitar la cuenta de MyInvestor se lleva el fondo", async () => {
    expect((await api.del("/api/accounts/myinvestor-cuenta")).status).toBe(204);
    expect(getAccount(db, FUND.accountId)).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM funds").get()).toEqual({ n: 0 });
  });

  it("no se termina sin cuentas ni sin haber elegido cómo empezar", async () => {
    const fresh = apiClient(openDb(":memory:"), undefined);
    expect((await fresh.post("/api/setup/finish")).status).toBe(409);
    await fresh.put("/api/setup", { mode: "WITH_HISTORY" });
    expect((await fresh.post("/api/setup/finish")).status).toBe(409);
  });

  it("una cuenta que no existe da 404", async () => {
    expect((await api.patch("/api/accounts/nada", { name: "X" })).status).toBe(404);
    expect((await api.del("/api/accounts/nada")).status).toBe(404);
  });
});

describe("con manifiesto (las instalaciones de antes)", () => {
  it("el arranque está hecho: no se enseña el asistente", async () => {
    const withManifest = apiClient(openDb(":memory:"), testManifest({ a: ["a.csv"], b: [] }));
    const r = await withManifest.get<SetupResponse>("/api/setup");
    expect(r.body.state).toBe("DONE");
    expect(r.body.start).toBeNull();
    expect(r.body.accounts.map((a) => [a.id, a.imported])).toEqual([
      ["a", false],
      ["b", false],
    ]);
  });

  it("las cuentas del manifiesto y las de la app conviven; el IBAN y el inicio del manifiesto no se tocan", async () => {
    const both = apiClient(db, testManifest({ a: ["a.csv"], b: [] }));
    await both.post("/api/accounts", { template: "cash", name: "Efectivo", opening: cutoff(3000) });
    expect(
      withDbAccounts(db, testManifest({ a: ["a.csv"], b: [] }))?.accounts.map((a) => a.id),
    ).toEqual(["a", "b", "efectivo"]);
    const up = await both.upload("a.csv", myInvestorCsv([["05/11/2026", "Bizum", "-10,00"]]));
    expect(up.status).toBe(200);
    expect((await both.patch("/api/accounts/a", { opening: cutoff(1) })).status).toBe(409);
    expect((await both.patch<AccountSummary>("/api/accounts/a", { name: "A" })).body.name).toBe(
      "A",
    );
  });
});
