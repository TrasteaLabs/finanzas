/**
 * Cuentas después del arranque (encargo 019): alta, archivo y extractos que se reconocen solos por
 * el IBAN o los últimos dígitos; cuenta que espera su primer extracto fuera del total; ids que no
 * chocan con el manifiesto.
 */
import { homeView } from "@finanzas/panel";
import type { AccountSummary, PanelResponse, SetupResponse } from "@finanzas/schema/api";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { parseManifest } from "../import/manifest";
import { apiClient, fixture, myInvestorCsv, NOW } from "../server/test-support";

let db: Db;
let api: ReturnType<typeof apiClient>;

const cutoff = (balanceCents: number, balanceAsOf = "2026-10-31") => ({
  kind: "CUTOFF" as const,
  balanceAsOf,
  balanceCents,
});
const create = (body: Record<string, unknown>) => api.post<AccountSummary>("/api/accounts", body);

const PERSONAL = "Movimientos cuenta personal ES0099990001000000000001.xlsx";
const AHORRO = "Movimientos cuenta ahorro compartida ES0099990001000000000002.xlsx";
const PIAS = "Movimientos PIAS Ahorro.xlsx";

/** Arranque terminado, de cero, con una cuenta de efectivo. */
async function finished() {
  await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
  await create({ template: "cash", name: "Efectivo", opening: cutoff(1000) });
  expect((await api.post<SetupResponse>("/api/setup/finish")).body.state).toBe("DONE");
}

beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, undefined);
});

describe("dar de alta una cuenta con el arranque terminado", () => {
  it("pide su fecha y su saldo de inicio, y se puede corregir mientras no tenga movimientos", async () => {
    await finished();
    const r = await create({
      template: "bbva",
      name: "BBVA nueva",
      opening: cutoff(50000, "2026-10-15"),
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      id: "bbva-nueva",
      openingDate: "2026-10-16",
      openingBalanceCents: 50000,
      setup: { editable: true },
    });
    const fixed = await api.patch<AccountSummary>("/api/accounts/bbva-nueva", {
      opening: cutoff(60000, "2026-10-20"),
    });
    expect(fixed.body).toMatchObject({ openingDate: "2026-10-21", openingBalanceCents: 60000 });
  });
});

describe("extractos que se reconocen solos («Detectar por el fichero»)", () => {
  beforeEach(finished);

  it("por el IBAN escrito al dar de alta la cuenta", async () => {
    await create({
      template: "bbva",
      name: "Personal",
      iban: "ES0099990001000000000001",
      opening: cutoff(0, "2024-01-01"),
    });
    await create({
      template: "bbva",
      name: "Ahorro",
      digits: "0002",
      opening: cutoff(0, "2024-01-01"),
    });
    const up = await api.upload<{ accounts: Array<{ accountId: string; newCount: number }> }>(
      PERSONAL,
      fixture(PERSONAL),
    );
    expect(up.status).toBe(200);
    expect(up.body.accounts.map((a) => a.accountId)).toEqual(["bbva-personal"]);
    expect(up.body.accounts[0]?.newCount).toBeGreaterThan(0);
  });

  it("por los últimos dígitos", async () => {
    await create({
      template: "bbva",
      name: "Ahorro",
      digits: "0002",
      opening: cutoff(0, "2024-01-01"),
    });
    await create({
      template: "bbva",
      name: "Otra",
      digits: "0003",
      opening: cutoff(0, "2024-01-01"),
    });
    const up = await api.upload<{ accounts: Array<{ accountId: string }> }>(
      AHORRO,
      fixture(AHORRO),
    );
    expect(up.status).toBe(200);
    expect(up.body.accounts.map((a) => a.accountId)).toEqual(["bbva-ahorro"]);
  });

  it("por el formato, si solo una cuenta lo admite (los PIAS)", async () => {
    await create({ template: "bbva", name: "Personal", opening: cutoff(0, "2024-01-01") });
    await create({ template: "bbva-pias", name: "PIAS", opening: cutoff(0, "2024-01-01") });
    const up = await api.upload<{ accounts: Array<{ accountId: string }> }>(PIAS, fixture(PIAS));
    expect(up.status).toBe(200);
    expect(up.body.accounts.map((a) => a.accountId)).toEqual(["bbva-pias"]);
  });

  it("sin coincidencia segura, pregunta la cuenta y no escribe nada", async () => {
    await create({ template: "bbva", name: "Una", opening: cutoff(0, "2024-01-01") });
    await create({ template: "bbva", name: "Otra", opening: cutoff(0, "2024-01-01") });
    const up = await api.upload<{ error: string }>(PERSONAL, fixture(PERSONAL));
    expect(up.status).toBe(400);
    expect(up.body.error).toMatch(/No sé a qué cuenta va .*: elige la cuenta/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get()).toEqual({ n: 0 });
  });

  it("un IBAN que no es de ninguna cuenta no va a la única de BBVA", async () => {
    await create({
      template: "bbva",
      name: "Personal",
      iban: "ES0099990001000000000001",
      opening: cutoff(0, "2024-01-01"),
    });
    expect((await api.upload(AHORRO, fixture(AHORRO))).status).toBe(400);
  });
});

describe("una cuenta que espera su primer extracto", () => {
  it("sale sin cifra, «esperando el primer extracto», y no entra en el total", async () => {
    await api.put("/api/setup", { mode: "WITH_HISTORY" });
    await create({ template: "bbva", name: "Espera", opening: { kind: "FROM_EXTRACT" } });
    await create({ template: "myinvestor", name: "MyInvestor", opening: cutoff(2500) });
    await api.upload(
      "mi.csv",
      myInvestorCsv([["05/11/2026", "Entra", "1,00"]]),
      "myinvestor-cuenta",
    );
    await api.post("/api/setup/finish");
    const panel = (await api.get<PanelResponse>("/api/panel")).body;
    const espera = panel.accounts.find((a) => a.accountId === "bbva-espera");
    expect(espera).toMatchObject({ pending: true, inTotalCents: 0 });
    expect(panel.balance.totalCents).toBe(2600);
    const view = homeView({ status: "ok", panel }, new Date(NOW));
    if (view.kind !== "ready") throw new Error(`esperaba el panel, no ${view.kind}`);
    expect(view.accounts.find((a) => a.accountId === "bbva-espera")).toMatchObject({
      sub: "esperando el primer extracto",
      value: "",
      label: "Espera: esperando el primer extracto",
    });
  });
});

describe("identificadores de la web y del manifiesto", () => {
  const manifest = parseManifest(
    JSON.stringify({
      version: 1,
      accounts: ["bbva-nomina", "myinvestor-cuenta"].map((id) => ({
        id,
        name: id,
        openingDate: "2026-01-01",
        openingBalanceCents: 0,
        openingSource: { kind: "independent", note: "prueba" },
      })),
    }),
  );

  it("una cuenta de la web nunca toma el id de una del manifiesto aún sin importar", async () => {
    const both = apiClient(db, manifest);
    const r = await both.post<AccountSummary>("/api/accounts", {
      template: "bbva",
      name: "Nómina",
      opening: cutoff(0),
    });
    expect(r.body.id).toBe("bbva-nomina-2");
    const fixed = await both.post("/api/accounts", {
      template: "myinvestor",
      name: "MyInvestor",
      opening: cutoff(0),
    });
    expect(fixed.status).toBe(409);
  });
});

describe("archivar una cuenta", () => {
  beforeEach(finished);

  it("con dinero dentro no se archiva; sin él sí, y se recupera", async () => {
    await create({ template: "myinvestor", name: "MyInvestor", opening: cutoff(0) });
    await api.upload(
      "mi.csv",
      myInvestorCsv([["05/11/2026", "Transferencia", "100,00"]]),
      "myinvestor-cuenta",
    );
    const busy = await api.patch<{ error: string }>("/api/accounts/myinvestor-cuenta", {
      archived: true,
    });
    expect(busy.status).toBe(409);
    expect(busy.body.error).toMatch(/aún tiene dinero/);

    // Una dada de alta por error, sin movimientos, se archiva aunque tenga saldo de inicio.
    await create({ template: "other", name: "Error", opening: cutoff(700) });
    expect((await api.patch("/api/accounts/cuenta-error", { archived: true })).status).toBe(204);
    const setup = (await api.get<SetupResponse>("/api/setup")).body;
    expect(setup.accounts.map((a) => a.id)).not.toContain("cuenta-error");
    expect(setup.archived).toEqual([{ id: "cuenta-error", name: "Error" }]);
    expect((await api.get<PanelResponse>("/api/panel")).body.balance.totalCents).toBe(1000 + 10000);

    expect((await api.patch("/api/accounts/cuenta-error", { archived: false })).status).toBe(200);
    expect((await api.get<SetupResponse>("/api/setup")).body.archived).toEqual([]);
  });

  it("una del manifiesto archivada no vuelve a salir como «sin importar»", async () => {
    const manifest = parseManifest(
      JSON.stringify({
        version: 1,
        accounts: [
          {
            id: "a",
            name: "A",
            openingDate: "2026-01-01",
            openingBalanceCents: 0,
            openingSource: { kind: "independent", note: "prueba" },
            files: ["a.csv"],
          },
        ],
      }),
    );
    const both = apiClient(db, manifest);
    await both.upload("a.csv", myInvestorCsv([["05/11/2026", "Entra", "1,00"]]));
    await both.upload("a.csv", myInvestorCsv([["06/11/2026", "Sale", "-1,00"]]));
    expect((await both.patch("/api/accounts/a", { archived: true })).status).toBe(204);
    const ids = (await both.get<{ accounts: AccountSummary[] }>("/api/accounts")).body.accounts;
    expect(ids.map((a) => a.id)).not.toContain("a");
  });

  it("los dígitos se cambian y se borran; en una del manifiesto, no", async () => {
    await create({ template: "bbva", name: "B", digits: "1234", opening: cutoff(0) });
    const r = await api.patch<AccountSummary>("/api/accounts/bbva-b", { digits: "9876" });
    expect(r.body.setup?.digits).toBe("9876");
    const cleared = await api.patch<AccountSummary>("/api/accounts/bbva-b", { digits: null });
    expect(cleared.body.setup?.digits).toBeUndefined();
    expect((await api.patch("/api/accounts/bbva-b", { digits: "12" })).status).toBe(400);
  });
});

describe("reglas limitadas a una cuenta que ya no existe", () => {
  const rule = (id: string, accountId: string | undefined, value = "TIENDA RARA") =>
    db
      .prepare(
        "INSERT INTO rules (id, priority, match_json, action_json, origin, created_at, enabled) VALUES (?, 0, ?, ?, 'MANUAL', ?, 1)",
      )
      .run(
        id,
        JSON.stringify({
          field: "description",
          operator: "CONTAINS",
          value,
          ...(accountId === undefined ? {} : { accountId }),
        }),
        JSON.stringify({ categoryId: "comida" }),
        NOW,
      );

  beforeEach(finished);

  it("se cuentan por su cuenta antigua y se pasan a otra, aplicándose a lo que no tiene categoría", async () => {
    rule("r1", "bbva-personal");
    rule("r2", "bbva-personal", "LIDL");
    rule("r3", "bbva-vieja");
    rule("r4", "efectivo", "OTRA COSA");
    rule("r5", undefined, "OTRA COSA");
    const orphans = await api.get<{ orphans: unknown[] }>("/api/rules/orphans");
    expect(orphans.body.orphans).toEqual([
      { accountId: "bbva-personal", count: 2 },
      { accountId: "bbva-vieja", count: 1 },
    ]);
    await create({ template: "myinvestor", name: "MyInvestor", opening: cutoff(0) });
    await api.upload(
      "mi.csv",
      myInvestorCsv([["05/11/2026", "TIENDA RARA 123", "-10,00"]]),
      "myinvestor-cuenta",
    );
    const moved = await api.post<{ moved: number; applied: number }>("/api/rules/orphans/move", {
      from: "bbva-personal",
      to: "myinvestor-cuenta",
    });
    expect(moved.body).toEqual({ moved: 2, applied: 1 });
    const toAll = await api.post<{ moved: number }>("/api/rules/orphans/move", {
      from: "bbva-vieja",
      to: null,
    });
    expect(toAll.body.moved).toBe(1);
    expect((await api.get<{ orphans: unknown[] }>("/api/rules/orphans")).body.orphans).toEqual([]);
    const match = (id: string) =>
      JSON.parse(
        (db.prepare("SELECT match_json FROM rules WHERE id = ?").get(id) as { match_json: string })
          .match_json,
      );
    expect(match("r1").accountId).toBe("myinvestor-cuenta");
    expect(match("r3").accountId).toBeUndefined();
  });

  it("no se pasan a una cuenta que no existe, ni se tocan las de una cuenta que existe", async () => {
    rule("r1", "vieja");
    expect((await api.post("/api/rules/orphans/move", { from: "vieja", to: "nada" })).status).toBe(
      404,
    );
    expect((await api.post("/api/rules/orphans/move", { from: "efectivo", to: null })).status).toBe(
      409,
    );
  });
});
