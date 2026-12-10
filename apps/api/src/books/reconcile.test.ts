/**
 * Criterio de salida de 3b, parte de conciliación (`app.request`, base en memoria): borradores de
 * las muestras + extracto sintético en los dos órdenes, REVIEW (confirmar y rechazar), huérfano,
 * casos límite de emparejar uno a uno, saldos por día con los extractos inventados y la
 * migración 3 sobre una base v2 con datos.
 */
import { DatabaseSync } from "node:sqlite";
import { balances } from "@finanzas/ledger-engine";
import {
  EntriesResponse,
  EntryDetail,
  IgnoreResponse,
  IngestResponse,
  ReviewEntryResponse,
  ReviewResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, migrate, openDb, schemaVersion } from "../db/db";
import { MIGRATIONS } from "../db/migrations";
import { loadAccounts, loadEntries, stats } from "../import/ledger";
import { loadManifest, type Manifest } from "../import/manifest";
import { loadSaldos, verifyBalances } from "../import/verify";
import {
  apiClient,
  FIXTURES,
  fakeNotification,
  fixture,
  ingestBatch,
  myInvestorCsv,
  sampleNotifications,
} from "../server/test-support";

const manifest = loadManifest(`${FIXTURES}manifest.json`);
const samples = sampleNotifications();
const WALLET = "com.google.android.apps.walletnfcrel";
const FILE = "sintetico.csv";

/** Manifiesto inventado que además acepta un CSV sintético en `bbva-personal`. */
const synthetic: Manifest = {
  ...manifest,
  accounts: manifest.accounts.map((a) => {
    if (a.id !== "bbva-personal") return a;
    const { parsers: _, ...rest } = a;
    return { ...rest, files: [...a.files, FILE] };
  }),
};

/** El movimiento de cada muestra, 48 h después, con el texto que pondría el banco (inventado). */
const statement48h = myInvestorCsv([
  ["04/11/2026", "COMPRA TIENDA EJEMPLO ONLINE", "-18,60"],
  ["04/11/2026", "COMPRA LIBRERIA CENTRAL", "-12,40"],
  ["04/11/2026", "BIZUM NURIA VEGA CENA", "35,00"],
  ["05/11/2026", "CAFETERIA PLAZA VILLANUEVA", "-3,20"],
]);

const wallet = (iso: string, amount: string, merchant: string, key: string) =>
  fakeNotification({
    package: WALLET,
    postedAt: Date.parse(iso),
    title: merchant,
    text: `${amount} € con Tarjeta BBVA ••4821`,
    extras: { key, channelId: "tapandpay.transactions.low" },
  });

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const ingest = async (api: ReturnType<typeof apiClient>, body: unknown) =>
  IngestResponse.parse((await api.post("/api/ingest/events", body)).body).results;
const entries = async (api: ReturnType<typeof apiClient>, query = "") =>
  EntriesResponse.parse((await api.get(`/api/entries${query}`)).body).entries;
const notificationTimes = () =>
  samples
    .filter((n) => [2, 5, 6, 7].includes(n.id))
    .map((n) => new Date(n.postedAt).toISOString())
    .sort();

describe("conciliación de los 4 borradores con un extracto 48 h después", () => {
  async function entriesWithoutNotifications(): Promise<number> {
    const other = openDb(":memory:");
    try {
      await apiClient(other, synthetic).upload(FILE, statement48h);
      return stats(other).entries;
    } finally {
      other.close();
    }
  }

  it("notificaciones primero: 4 RECONCILED con el occurredAt de la notificación y 0 DRAFT", async () => {
    const api = apiClient(db, synthetic);
    const r = await ingest(api, ingestBatch(samples));
    expect(r.filter((x) => x.status === "CREATED")).toHaveLength(4);
    expect((await api.upload(FILE, statement48h)).status).toBe(200);

    const all = await entries(api);
    expect(all.filter((e) => e.status === "DRAFT")).toEqual([]);
    expect(all.filter((e) => e.status === "RECONCILED")).toHaveLength(4);
    expect(all.map((e) => e.occurredAt).sort()).toEqual(notificationTimes());
    expect(all.every((e) => e.origin === "FILE")).toBe(true);
    // Manda el extracto: descripción y fecha de liquidación del banco.
    expect(all.find((e) => e.amountCents === -1240)).toMatchObject({
      description: "COMPRA LIBRERIA CENTRAL",
      effectiveDate: "2026-11-04",
    });
    expect(stats(db).entries).toBe(await entriesWithoutNotifications());

    // Reimportar: 0 nuevos y ningún asiento vuelve a POSTED.
    const reimport = await api.upload(FILE, statement48h);
    expect((reimport.body as { accounts: Array<{ newCount: number }> }).accounts[0]?.newCount).toBe(
      0,
    );
    const again = await entries(api);
    expect(again.map((e) => e.status)).toEqual(Array(4).fill("RECONCILED"));
    // El Bizum (ingreso) se concilia igual que un gasto.
    expect(again.find((e) => e.amountCents === 3500)).toMatchObject({
      status: "RECONCILED",
      type: "DEPOSIT",
      occurredAt: new Date(samples.find((n) => n.id === 6)?.postedAt as number).toISOString(),
    });
  });

  it("extracto primero (el móvil estuvo sin red): MERGED al llegar", async () => {
    const api = apiClient(db, synthetic);
    await api.upload(FILE, statement48h);
    const r = await ingest(api, ingestBatch(samples));
    const merged = r.filter((x) => x.status === "MERGED");
    expect(merged).toHaveLength(4);
    const all = await entries(api);
    expect(new Set(merged.map((x) => x.entryId))).toEqual(new Set(all.map((e) => e.id)));
    expect(all.filter((e) => e.status === "RECONCILED")).toHaveLength(4);
    expect(all.map((e) => e.occurredAt).sort()).toEqual(notificationTimes());
    expect(stats(db).entries).toBe(await entriesWithoutNotifications());
    // Reenviar: DUPLICATE con el asiento del banco.
    const again = await ingest(api, ingestBatch(samples));
    expect(again.filter((x) => x.status === "DUPLICATE")).toHaveLength(8);
  });

  it("un asiento ya RECONCILED no acepta un segundo borrador", async () => {
    const api = apiClient(db, synthetic);
    await api.upload(FILE, myInvestorCsv([["04/11/2026", "CAFE PEPE", "-1,50"]]));
    const one = wallet("2026-11-02T10:00:00.000Z", "1,50", "CAFE PEPE", "c1");
    const two = wallet("2026-11-03T10:00:00.000Z", "1,50", "CAFE PEPE", "c2");
    const r = await ingest(api, ingestBatch([one, two]));
    // Gana el de menos días de diferencia (el del 3); el otro sigue siendo borrador.
    expect(r.map((x) => x.status)).toEqual(["CREATED", "MERGED"]);
    const all = await entries(api);
    expect(all.map((e) => [e.status, e.occurredAt]).sort()).toEqual([
      ["DRAFT", "2026-11-02T10:00:00.000Z"],
      ["RECONCILED", "2026-11-03T10:00:00.000Z"],
    ]);
    const bank = EntryDetail.parse(
      (await api.get(`/api/entries/${all.find((e) => e.status === "RECONCILED")?.id}`)).body,
    );
    expect(bank.sourceEvents.map((e) => e.source).sort()).toEqual(["ANDROID", "FILE"]);
  });
});

describe("casos límite del emparejamiento", () => {
  it("dos borradores y dos movimientos iguales → dos MERGE, sin cruzarse ni sobras", async () => {
    const api = apiClient(db, synthetic);
    await ingest(
      api,
      ingestBatch([
        wallet("2026-11-02T10:00:00.000Z", "3,00", "BAR MANOLO", "m1"),
        wallet("2026-11-02T10:05:00.000Z", "3,00", "BAR MANOLO", "m2"),
      ]),
    );
    await api.upload(
      FILE,
      myInvestorCsv([
        ["03/11/2026", "BAR MANOLO", "-3,00"],
        ["03/11/2026", "BAR MANOLO", "-3,00"],
      ]),
    );
    const all = await entries(api);
    expect(all).toHaveLength(2);
    expect(all.every((e) => e.status === "RECONCILED")).toBe(true);
    expect(all.map((e) => e.occurredAt).sort()).toEqual([
      "2026-11-02T10:00:00.000Z",
      "2026-11-02T10:05:00.000Z",
    ]);
  });

  it("borrador del 31 y extracto del 2 → MERGE; cuenta en el mes del 2 (R9)", async () => {
    const api = apiClient(db, synthetic);
    await ingest(api, ingestBatch([wallet("2026-10-31T18:00:00.000Z", "20,00", "ZARA", "z")]));
    await api.upload(FILE, myInvestorCsv([["02/11/2026", "ZARA ESPANA", "-20,00"]]));
    const [entry] = await entries(api);
    expect(entry).toMatchObject({
      status: "RECONCILED",
      effectiveDate: "2026-11-02",
      occurredAt: "2026-10-31T18:00:00.000Z",
    });
  });

  it("pago a las 00:30 de Madrid (23:30 UTC del día anterior) → dentro de la ventana", async () => {
    const api = apiClient(db, synthetic);
    await ingest(api, ingestBatch([wallet("2026-11-01T23:30:00.000Z", "5,00", "VIPS", "v")]));
    await api.upload(FILE, myInvestorCsv([["06/11/2026", "VIPS GRAN VIA", "-5,00"]]));
    expect((await entries(api)).map((e) => e.status)).toEqual(["RECONCILED"]);
  });

  it("fuera de la ventana no se funde", async () => {
    const api = apiClient(db, synthetic);
    await ingest(api, ingestBatch([wallet("2026-11-01T10:00:00.000Z", "5,00", "VIPS", "v")]));
    await api.upload(FILE, myInvestorCsv([["08/11/2026", "VIPS GRAN VIA", "-5,00"]]));
    const statuses = (await entries(api)).map((e) => e.status).sort();
    expect(statuses).toEqual(["PENDING_REVIEW", "POSTED"]);
  });
});

describe("REVIEW: mismo importe y fechas, comercio distinto", () => {
  async function proposed(api: ReturnType<typeof apiClient>) {
    await ingest(api, ingestBatch([samples.find((n) => n.id === 5) as (typeof samples)[number]]));
    await api.upload(FILE, myInvestorCsv([["04/11/2026", "TIENDA CENTRO 0231", "-12,40"]]));
    const queue = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(queue.matches).toHaveLength(1);
    return queue;
  }

  it("la pareja sale en matches (no en pending) y confirmarla funde como un MERGE", async () => {
    const api = apiClient(db, synthetic);
    const queue = await proposed(api);
    const match = queue.matches[0] as (typeof queue.matches)[number];
    expect(match).toMatchObject({
      status: "PROPOSED",
      daysApart: -2,
      draft: { origin: "NOTIFICATION", status: "PENDING_REVIEW", description: "Librería Central" },
      bank: { origin: "FILE", status: "POSTED", description: "TIENDA CENTRO 0231" },
    });
    expect(match.explanation).toContain("¿Es el mismo pago?");
    expect(queue.pending).toEqual([]);
    // El movimiento del banco sale sin categoría y la pareja cuenta en su mes.
    expect(queue.months).toEqual([{ month: "2026-11", count: 2 }]);
    const novMatches = ReviewResponse.parse((await api.get("/api/review?month=2026-11")).body);
    expect(novMatches.matches).toHaveLength(1);
    const oct = ReviewResponse.parse((await api.get("/api/review?month=2026-10")).body);
    expect(oct.matches).toEqual([]);

    const res = await api.post(`/api/review/matches/${match.id}/confirm`);
    expect(res.status).toBe(200);
    const { entry } = ReviewEntryResponse.parse(res.body);
    expect(entry).toMatchObject({
      id: match.bank.id,
      status: "RECONCILED",
      occurredAt: match.draft.occurredAt,
    });
    const detail = EntryDetail.parse((await api.get(`/api/entries/${entry.id}`)).body);
    expect(detail.sourceEvents.map((e) => e.source).sort()).toEqual(["ANDROID", "FILE"]);
    expect((await api.get(`/api/entries/${match.draft.id}`)).status).toBe(404);
    expect(ReviewResponse.parse((await api.get("/api/review")).body).matches).toEqual([]);
    expect((await api.post(`/api/review/matches/${match.id}/confirm`)).status).toBe(409);
  });

  it("rechazarla devuelve el borrador a DRAFT y no se vuelve a proponer al importar otra vez", async () => {
    const api = apiClient(db, synthetic);
    const queue = await proposed(api);
    const match = queue.matches[0] as (typeof queue.matches)[number];
    const res = await api.post(`/api/review/matches/${match.id}/reject`);
    expect(res.status).toBe(200);
    expect(ReviewEntryResponse.parse(res.body).entry).toMatchObject({
      id: match.draft.id,
      status: "DRAFT",
    });
    expect((await api.post(`/api/review/matches/${match.id}/reject`)).status).toBe(409);
    expect((await api.post("/api/review/matches/no-existe/reject")).status).toBe(404);

    await api.upload(FILE, myInvestorCsv([["04/11/2026", "TIENDA CENTRO 0231", "-12,40"]]));
    expect(ReviewResponse.parse((await api.get("/api/review")).body).matches).toEqual([]);
    const statuses = (await entries(api)).map((e) => e.status).sort();
    expect(statuses).toEqual(["DRAFT", "POSTED"]);
  });

  it("una categoría MANUAL del borrador pasa al asiento del banco si no tiene", async () => {
    const api = apiClient(db, synthetic);
    const queue = await proposed(api);
    const match = queue.matches[0] as (typeof queue.matches)[number];
    expect(
      (
        await api.post(`/api/review/${match.draft.id}/correct`, {
          categoryId: "compras",
          applyToGroup: false,
        })
      ).status,
    ).toBe(200);
    const { entry } = ReviewEntryResponse.parse(
      (await api.post(`/api/review/matches/${match.id}/confirm`)).body,
    );
    expect(entry).toMatchObject({ categoryId: "compras", categorySource: "MANUAL" });
  });
});

describe("borrador huérfano", () => {
  it("el extracto pasa del día + 5 sin traerlo → a revisión; confirmar 409, ignorar lo borra", async () => {
    const api = apiClient(db, synthetic);
    const [created] = await ingest(
      api,
      ingestBatch([samples.find((n) => n.id === 5) as (typeof samples)[number]]),
    );
    // Extracto hasta el día 8 (= 2 + 6), sin ese pago.
    await api.upload(FILE, myInvestorCsv([["08/11/2026", "OTRA COSA", "-1,00"]]));
    const queue = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(queue.pending).toHaveLength(1);
    const draft = queue.pending[0] as (typeof queue.pending)[number];
    expect(draft).toMatchObject({ id: created?.entryId, origin: "NOTIFICATION" });
    expect(draft.explanation).toBe(
      "El extracto de BBVA cuenta personal ya llega hasta 08/11/2026 y no trae este pago de 12,40 € en Librería Central. Si lo anulaste o era de otra cuenta, ignóralo.",
    );

    expect((await api.post(`/api/review/${draft.id}/confirm`)).status).toBe(409);
    const ignored = await api.post(`/api/review/${draft.id}/ignore`);
    expect(ignored.status).toBe(200);
    expect(IgnoreResponse.parse(ignored.body).entry).toBeNull();
    const events = db
      .prepare("SELECT status FROM staging_events WHERE source = 'ANDROID'")
      .all() as Array<{ status: string }>;
    expect(events.map((e) => e.status)).toEqual(["IGNORED"]);
    expect((await entries(api)).map((e) => e.description)).toEqual(["OTRA COSA"]);
  });

  it("un extracto que llega hasta el día + 5 todavía no lo da por huérfano", async () => {
    const api = apiClient(db, synthetic);
    await ingest(api, ingestBatch([samples.find((n) => n.id === 5) as (typeof samples)[number]]));
    await api.upload(FILE, myInvestorCsv([["07/11/2026", "OTRA COSA", "-1,00"]]));
    expect(ReviewResponse.parse((await api.get("/api/review")).body).pending).toEqual([]);
  });
});

describe("con los extractos inventados", () => {
  const own = manifest.accounts.map((a) => a.id);
  const dailyBalances = (d: Db) => {
    const accounts = loadAccounts(d);
    const all = loadEntries(d);
    const days = [
      ...new Set(all.flatMap((e) => [e.settledDate as string, e.occurredAt.slice(0, 10)])),
    ].sort();
    return days.map((day) => {
      const b = balances(accounts, all, day);
      return [day, ...own.map((id) => b.get(id))];
    });
  };
  async function importAll(d: Db) {
    const api = apiClient(d, manifest);
    for (const a of manifest.accounts) {
      for (const f of a.files) expect((await api.upload(f, fixture(f))).status).toBe(200);
    }
    return api;
  }

  it("con y sin los borradores: mismos saldos en cada día y --verify en verde", async () => {
    await importAll(db);
    const without = dailyBalances(db);

    const other = openDb(":memory:");
    try {
      await ingest(apiClient(other, manifest), ingestBatch(samples));
      await importAll(other);
      const withDrafts = dailyBalances(other);
      const withoutByDay = new Map(without.map((row) => [row[0], row]));
      for (const row of withDrafts) {
        const day = row[0] as string;
        const reference = withoutByDay.get(day) ?? [day, ...balanceAt(db, day)];
        expect(row).toEqual(reference);
      }
      const report = verifyBalances(other, manifest, loadSaldos(`${FIXTURES}saldos.json`));
      expect(report.lines.filter((l) => !l.ok)).toEqual([]);
      expect(report.ok).toBe(true);
    } finally {
      other.close();
    }
  }, 30_000);

  function balanceAt(d: Db, day: string) {
    const b = balances(loadAccounts(d), loadEntries(d), day);
    return own.map((id) => b.get(id));
  }

  it("migración 3 sobre una base v2 con datos: mismos --stats y saldos por día", async () => {
    // Una base v3 importada sirve de origen: se copian sus filas de las tablas de la v2.
    await importAll(db);
    const v2 = new DatabaseSync(":memory:");
    try {
      v2.exec("PRAGMA foreign_keys = OFF");
      migrate(
        v2,
        MIGRATIONS.filter((m) => m.version === 2),
      );
      expect(schemaVersion(v2)).toBe(2);
      const tables = v2
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      for (const { name } of tables) {
        const cols = (v2.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>)
          .map((c) => `"${c.name}"`)
          .join(", ");
        v2.exec(`DELETE FROM "${name}"`);
        const rows = db.prepare(`SELECT ${cols} FROM "${name}"`).all() as Array<
          Record<string, string | number | null>
        >;
        const insert = v2.prepare(
          `INSERT INTO "${name}" (${cols}) VALUES (${cols
            .split(", ")
            .map(() => "?")
            .join(", ")})`,
        );
        for (const row of rows) insert.run(...Object.values(row));
      }
      v2.exec("PRAGMA foreign_keys = ON");
      const before = { stats: stats(v2), daily: dailyBalances(v2) };
      expect(before.stats.entries).toBeGreaterThan(900);

      migrate(
        v2,
        MIGRATIONS.filter((m) => m.version <= 3),
      );
      expect(schemaVersion(v2)).toBe(3);
      expect(stats(v2)).toEqual(before.stats);
      expect(dailyBalances(v2)).toEqual(before.daily);
      expect(v2.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      v2.close();
    }
  }, 30_000);
});

describe("reglas", () => {
  it("un borrador no entra en las reglas: aplicar una regla no lo categoriza", async () => {
    const api = apiClient(db, synthetic);
    await ingest(api, ingestBatch([samples.find((n) => n.id === 5) as (typeof samples)[number]]));
    const rule = await api.post("/api/rules", {
      match: { field: "description", operator: "CONTAINS", value: "Central" },
      action: { categoryId: "compras" },
    });
    const id = (rule.body as { rule: { id: string } }).rule.id;
    expect((await api.post(`/api/rules/${id}/apply`)).body).toEqual({ applied: 0 });
  });
});
