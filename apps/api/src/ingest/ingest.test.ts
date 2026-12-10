/**
 * Criterio de salida de 3b, parte de ingesta (`app.request`, base en memoria, manifiesto
 * inventado): las 8 muestras, reenvíos, Android que repite, OTP sin texto, fusión Wallet + BBVA
 * con una plantilla inyectada, `NO_ACCOUNT` → `reprocess` y el estado por dispositivo.
 */
import { defaultTemplates, NotificationTemplate } from "@finanzas/parsers/notifications";
import {
  AccountsResponse,
  EntriesResponse,
  EntryDetail,
  IngestResponse,
  IngestStatusResponse,
  ReprocessResponse,
  ReviewResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { loadManifest, type Manifest } from "../import/manifest";
import {
  apiClient,
  FIXTURES,
  fakeNotification,
  ingestBatch,
  myInvestorCsv,
  NOW,
  rowCounts,
  sampleNotifications,
  uuid,
} from "../server/test-support";

const manifest = loadManifest(`${FIXTURES}manifest.json`);
const samples = sampleNotifications();
const WALLET = "com.google.android.apps.walletnfcrel";
const BBVA = "com.bbva.bbvacontigo";

/** Plantilla inventada de pago con tarjeta de BBVA (las reales llegan ocultas: 3h). */
const bbvaCard = NotificationTemplate.parse({
  id: "prueba-bbva-tarjeta",
  packageName: BBVA,
  titlePattern: "^Pago con tarjeta",
  textPattern:
    "^Pago de (?<amount>\\d[\\d.]*(?:,\\d{1,2})?) EUR en (?<merchant>.+?) con tu tarjeta ••(?<last4>\\d{4})$",
  kind: "EXPENSE",
  fields: { amount: "text.amount", merchant: "text.merchant", cardLast4: "text.last4" },
});
const templates = [...defaultTemplates, bbvaCard];

const T0 = Date.parse("2026-11-02T13:44:51.000Z");
const wallet = (at: number, amount = "9,95", merchant = "El Corte Inglés", key = `w-${at}`) =>
  fakeNotification({
    package: WALLET,
    postedAt: at,
    title: merchant,
    text: `${amount} € con Tarjeta BBVA ••4821`,
    extras: { key, channelId: "tapandpay.transactions.low" },
  });
const bbvaPayment = (at: number, amount = "9,95", key = `b-${at}`) =>
  fakeNotification({
    package: BBVA,
    postedAt: at,
    title: "Pago con tarjeta",
    text: `Pago de ${amount} EUR en EL CORTE INGLES con tu tarjeta ••4821`,
    extras: { key, channelId: "com.bbva.bbvacontigo.notification.general" },
  });

/** Manifiesto inventado que además acepta un CSV sintético en `bbva-personal`. */
function withSyntheticFile(m: Manifest, file: string): Manifest {
  return {
    ...m,
    accounts: m.accounts.map((a) => {
      if (a.id !== "bbva-personal") return a;
      const { parsers: _, ...rest } = a;
      return { ...rest, files: [...a.files, file] };
    }),
  };
}

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const results = (body: unknown) => IngestResponse.parse(body).results;

describe("POST /api/ingest/events con las 8 muestras", () => {
  it("4 borradores, 2 ocultas y 2 que no son pagos; reenviarlo da 8 duplicadas sin filas nuevas", async () => {
    const api = apiClient(db, manifest);
    const first = await api.post("/api/ingest/events", ingestBatch(samples));
    expect(first.status).toBe(200);
    const r = results(first.body);
    expect(r.map((x) => x.localEventId)).toEqual(samples.map((_, i) => uuid(i + 1)));
    const tally = (status: string, reason?: string) =>
      r.filter((x) => x.status === status && x.reason === reason).length;
    expect(tally("CREATED")).toBe(4);
    expect(tally("IGNORED", "HIDDEN_CONTENT")).toBe(2);
    expect(tally("IGNORED", "NOT_A_TRANSACTION")).toBe(2);

    // 2 de Wallet, 1 de BBVA y 1 Bizum, todos borradores de la cuenta personal.
    const drafts = EntriesResponse.parse((await api.get("/api/entries?status=DRAFT")).body).entries;
    expect(drafts).toHaveLength(4);
    expect(drafts.every((d) => d.origin === "NOTIFICATION")).toBe(true);
    expect(drafts.every((d) => d.accountId === "bbva-personal")).toBe(true);
    expect(drafts.map((d) => [d.description, d.amountCents]).sort()).toEqual(
      [
        ["TIENDA EJEMPLO", -1860],
        ["Bizum de NURIA VEGA · Cena", 3500],
        ["Librería Central", -1240],
        ["Cafetería Plaza", -320],
      ].sort(),
    );
    const created = r.filter((x) => x.status === "CREATED").map((x) => x.entryId);
    expect(new Set(created)).toEqual(new Set(drafts.map((d) => d.id)));

    // Un borrador no cuenta en el saldo (R10).
    const accounts = AccountsResponse.parse((await api.get("/api/accounts")).body).accounts;
    const personal = accounts.find((a) => a.id === "bbva-personal");
    expect(personal?.balanceCents).toBe(personal?.openingBalanceCents);

    const before = rowCounts(db);
    const again = results((await api.post("/api/ingest/events", ingestBatch(samples))).body);
    expect(again.map((x) => x.status)).toEqual(Array(8).fill("DUPLICATE"));
    expect(again.map((x) => x.entryId)).toEqual(r.map((x) => x.entryId));
    expect(rowCounts(db)).toEqual(before);
  });

  it("desordenadas y la mitad mezclada con nuevas: mismas decisiones, sin repetir nada", async () => {
    const api = apiClient(db, manifest);
    const half = samples.slice(0, 4);
    await api.post("/api/ingest/events", ingestBatch(half));
    const before = rowCounts(db);
    const mixed = ingestBatch(samples);
    mixed.events.reverse();
    const r = results((await api.post("/api/ingest/events", mixed)).body);
    // En el orden de la petición (al revés).
    expect(r.map((x) => x.localEventId)).toEqual(samples.map((_, i) => uuid(i + 1)).reverse());
    expect(r.filter((x) => x.status === "DUPLICATE")).toHaveLength(4);
    expect(r.filter((x) => x.status === "CREATED")).toHaveLength(3);
    expect(rowCounts(db).staging_events).toBe((before.staging_events ?? 0) + 4);
  });

  it("Android publica dos veces la misma notificación (otro id local) → un solo borrador", async () => {
    const api = apiClient(db, manifest);
    const n = wallet(T0);
    const r = results(
      (await api.post("/api/ingest/events", ingestBatch([n, { ...n, id: 2 }]))).body,
    );
    expect(r.map((x) => x.status)).toEqual(["CREATED", "DUPLICATE"]);
    expect(r[1]?.entryId).toBe(r[0]?.entryId);
  });

  it("un cuerpo inválido da 400 y no escribe nada", async () => {
    const api = apiClient(db, manifest);
    const before = rowCounts(db);
    const bad = ingestBatch(samples);
    (bad.events[3] as { localEventId: string }).localEventId = "no-es-uuid";
    expect((await api.post("/api/ingest/events", bad)).status).toBe(400);
    expect((await api.post("/api/ingest/events", { device: "movil", events: [] })).status).toBe(
      400,
    );
    expect(rowCounts(db)).toEqual(before);
  });

  it("si un evento rompe a mitad del lote no queda nada del lote", async () => {
    // La cuenta ya existe con otra apertura: el borrador no se puede crear.
    const changed: Manifest = {
      ...manifest,
      accounts: manifest.accounts.map((a) =>
        a.id === "bbva-personal" ? { ...a, openingBalanceCents: 1 } : a,
      ),
    };
    await apiClient(db, manifest).post("/api/ingest/events", ingestBatch([wallet(T0)]));
    const before = rowCounts(db);
    const api = apiClient(db, changed);
    const res = await api.post("/api/ingest/events", ingestBatch(samples, 100));
    expect(res.status).toBe(400);
    expect(rowCounts(db)).toEqual(before);
  });

  it("OTP: IGNORED y su texto no aparece en ninguna tabla", async () => {
    const api = apiClient(db, manifest);
    const otp = fakeNotification({
      package: BBVA,
      postedAt: T0,
      otpDetected: true,
      title: "Clave SECRETA-TITULO",
      text: "Tu código es 482913 RELLENO-SECRETO",
      bigText: "Tu código es 482913 RELLENO-SECRETO",
      extras: { key: "otp-1", summaryText: "RESUMEN-SECRETO", textLines: ["LINEA-SECRETA"] },
    });
    const r = results((await api.post("/api/ingest/events", ingestBatch([otp]))).body);
    expect(r).toEqual([{ localEventId: uuid(1), status: "IGNORED", reason: "OTP" }]);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const dump = JSON.stringify(
      tables.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all()),
    );
    for (const secret of ["482913", "SECRET", "LINEA-SECRETA", "RESUMEN"]) {
      expect(dump).not.toContain(secret);
    }
    expect(dump).toContain("otp-1");
  });
});

describe("misma compra avisada por dos apps (plantilla inyectada)", () => {
  it("Wallet y BBVA a 2 s → un borrador con 2 eventos → un asiento con 3 tras el extracto", async () => {
    const file = "sintetico.csv";
    const m = withSyntheticFile(manifest, file);
    const api = apiClient(db, m, () => NOW, templates);
    const r = results(
      (await api.post("/api/ingest/events", ingestBatch([bbvaPayment(T0 + 2000), wallet(T0)])))
        .body,
    );
    // Se procesan por postedAt: primero Wallet (CREATED) y luego BBVA (MERGED).
    expect(r.map((x) => x.status)).toEqual(["MERGED", "CREATED"]);
    expect(r[0]?.entryId).toBe(r[1]?.entryId);
    const draftId = r[1]?.entryId as string;
    const draft = EntryDetail.parse((await api.get(`/api/entries/${draftId}`)).body);
    expect(draft.sourceEvents).toHaveLength(2);
    expect(draft.description).toBe("El Corte Inglés");

    const csv = myInvestorCsv([["04/11/2026", "COMPRA EN EL CORTE INGLES", "-9,95"]]);
    expect((await api.upload(file, csv)).status).toBe(200);
    const all = EntriesResponse.parse((await api.get("/api/entries")).body).entries;
    expect(all).toHaveLength(1);
    const bank = EntryDetail.parse((await api.get(`/api/entries/${all[0]?.id}`)).body);
    expect(bank.status).toBe("RECONCILED");
    expect(bank.origin).toBe("FILE");
    expect(bank.sourceEvents).toHaveLength(3);
    expect(bank.occurredAt).toBe(new Date(T0).toISOString());
    expect(bank.description).toBe("COMPRA EN EL CORTE INGLES");
  });

  it("si el borrador ya se fundió, la otra app se añade a ese asiento", async () => {
    const file = "sintetico.csv";
    const api = apiClient(db, withSyntheticFile(manifest, file), () => NOW, templates);
    await api.upload(file, myInvestorCsv([["04/11/2026", "EL CORTE INGLES", "-9,95"]]));
    const first = results((await api.post("/api/ingest/events", ingestBatch([wallet(T0)]))).body);
    expect(first[0]?.status).toBe("MERGED");
    const late = results(
      (await api.post("/api/ingest/events", ingestBatch([bbvaPayment(T0 + 3000)], 50))).body,
    );
    expect(late[0]).toMatchObject({ status: "MERGED", entryId: first[0]?.entryId });
    const bank = EntryDetail.parse((await api.get(`/api/entries/${first[0]?.entryId}`)).body);
    expect(bank.sourceEvents).toHaveLength(3);
  });

  it("a 3 minutos son dos borradores; dos cafés iguales en la misma app a 30 s, también", async () => {
    const api = apiClient(db, manifest, () => NOW, templates);
    const r = results(
      (
        await api.post(
          "/api/ingest/events",
          ingestBatch([
            wallet(T0),
            bbvaPayment(T0 + 180_000),
            wallet(T0 + 600_000, "1,50", "CAFE"),
            wallet(T0 + 630_000, "1,50", "CAFE"),
          ]),
        )
      ).body,
    );
    expect(r.map((x) => x.status)).toEqual(["CREATED", "CREATED", "CREATED", "CREATED"]);
    expect(new Set(r.map((x) => x.entryId)).size).toBe(4);
  });

  it("BBVA oculta y Wallet a la vez (como en las muestras) → un borrador y un IGNORED", async () => {
    const api = apiClient(db, manifest);
    const pair = samples.filter((n) => n.id === 3 || n.id === 5);
    const r = results((await api.post("/api/ingest/events", ingestBatch(pair))).body);
    expect(r.map((x) => [x.status, x.reason])).toEqual([
      ["IGNORED", "HIDDEN_CONTENT"],
      ["CREATED", undefined],
    ]);
  });
});

describe("notificaciones en espera", () => {
  it("tarjeta que no está en el manifiesto → NO_ACCOUNT; tras añadirla y reprocesar → borrador", async () => {
    const noCards: Manifest = {
      ...manifest,
      accounts: manifest.accounts.map(({ cards: _, ...a }) => a),
    };
    const before = apiClient(db, noCards);
    const r = results((await before.post("/api/ingest/events", ingestBatch([wallet(T0)]))).body);
    expect(r).toEqual([{ localEventId: uuid(1), status: "PENDING_REVIEW", reason: "NO_ACCOUNT" }]);
    const queue = ReviewResponse.parse((await before.get("/api/review")).body);
    expect(queue.notifications).toHaveLength(1);
    expect(queue.notifications[0]).toMatchObject({
      reason: "NO_ACCOUNT",
      packageName: WALLET,
      card: { last4: "4821", alias: "Tarjeta BBVA" },
    });
    expect(queue.notifications[0]?.explanation).toContain('tarjeta ••4821, "Tarjeta BBVA"');
    expect(queue.notifications[0]?.rawText).toContain("El Corte Inglés");
    expect(queue.months).toEqual([{ month: "2026-11", count: 1 }]);

    // Sigue sin cuenta: reprocesar no resuelve nada.
    const still = ReprocessResponse.parse((await before.post("/api/ingest/reprocess")).body);
    expect(still).toEqual({ processed: 1, resolved: 0 });

    const after = apiClient(db, manifest);
    const done = ReprocessResponse.parse((await after.post("/api/ingest/reprocess")).body);
    expect(done).toEqual({ processed: 1, resolved: 1 });
    const drafts = EntriesResponse.parse((await after.get("/api/entries?status=DRAFT")).body);
    expect(drafts.entries.map((e) => e.description)).toEqual(["El Corte Inglés"]);
    expect(ReviewResponse.parse((await after.get("/api/review")).body).notifications).toEqual([]);
    // El reenvío posterior devuelve el borrador.
    const again = results((await after.post("/api/ingest/events", ingestBatch([wallet(T0)]))).body);
    expect(again[0]).toMatchObject({ status: "DUPLICATE", entryId: drafts.entries[0]?.id });
  });

  it("formato desconocido → en la cola con su texto; con la plantilla, reprocess; ignorar otra", async () => {
    const unknown = (at: number, key: string) =>
      bbvaPayment(at, "9,95", key) as ReturnType<typeof bbvaPayment>;
    const plain = apiClient(db, manifest);
    const r = results(
      (
        await plain.post(
          "/api/ingest/events",
          ingestBatch([unknown(T0, "u1"), unknown(T0 + 900_000, "u2")]),
        )
      ).body,
    );
    expect(r.map((x) => [x.status, x.reason])).toEqual([
      ["PENDING_REVIEW", "UNKNOWN_FORMAT"],
      ["PENDING_REVIEW", "UNKNOWN_FORMAT"],
    ]);
    const queue = ReviewResponse.parse((await plain.get("/api/review")).body);
    expect(queue.notifications).toHaveLength(2);
    expect(queue.notifications[0]?.rawText).toContain("EL CORTE INGLES");
    const toIgnore = queue.notifications[0]?.eventId as string;
    expect((await plain.post(`/api/review/notifications/${toIgnore}/ignore`)).status).toBe(200);
    expect((await plain.post(`/api/review/notifications/${toIgnore}/ignore`)).status).toBe(409);
    expect((await plain.post("/api/review/notifications/no-existe/ignore")).status).toBe(404);

    const withTemplate = apiClient(db, manifest, () => NOW, templates);
    const done = ReprocessResponse.parse((await withTemplate.post("/api/ingest/reprocess")).body);
    expect(done).toEqual({ processed: 1, resolved: 1 });
    const status = db.prepare("SELECT status FROM staging_events WHERE id = ?").get(toIgnore);
    expect(status).toEqual({ status: "IGNORED" });
  });
});

describe("GET /api/ingest/status", () => {
  it("último envío por dispositivo y ocultas en los últimos 30 días", async () => {
    const api = apiClient(db, manifest, () => "2026-11-04T10:00:00.000Z");
    await api.post("/api/ingest/events", ingestBatch(samples));
    const status = IngestStatusResponse.parse((await api.get("/api/ingest/status")).body);
    expect(status).toEqual({
      devices: [
        {
          device: "movil",
          lastReceivedAt: "2026-11-04T10:00:00.000Z",
          lastPostedAt: new Date(Math.max(...samples.map((n) => n.postedAt))).toISOString(),
        },
      ],
      hiddenContentLast30Days: 2,
    });
    const later = apiClient(db, manifest, () => "2027-01-01T00:00:00.000Z");
    const old = IngestStatusResponse.parse((await later.get("/api/ingest/status")).body);
    expect(old.hiddenContentLast30Days).toBe(0);
  });
});
