/**
 * Criterio de salida de 2c con los extractos inventados (`app.request`, base en memoria):
 *  1. MyInvestor: importar → cola → corregir → desaparece su grupo y existe la regla → dashboard
 *     → reimportar da 0 nuevos.
 *  2. Transferencias entre las cuentas de BBVA (y MyInvestor): confirmar todas no cambia ningún saldo en
 *     ningún día, la cuenta puente queda en 0 y `--verify` sigue en verde.
 *  3. Un `PENDING_REVIEW` no cuenta en el saldo; tras confirmarlo, sí.
 */
import { balances, postStagingEvent } from "@finanzas/ledger-engine";
import { StagingEvent, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import {
  AccountsResponse,
  CorrectionResponse,
  DashboardResponse,
  ImportResponse,
  ReviewEntryResponse,
  ReviewResponse,
  RulesResponse,
  TransferResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { loadAccounts, loadEntries, saveEntry, saveStagingEvent } from "../import/ledger";
import { loadManifest } from "../import/manifest";
import { loadSaldos, verifyBalances } from "../import/verify";
import { apiClient, FIXTURES, fixture, NOW } from "./test-support";

const manifest = loadManifest(`${FIXTURES}manifest.json`);
const fileOf = (id: string) => manifest.accounts.find((a) => a.id === id)?.files[0] as string;
const MYINVESTOR = fileOf("myinvestor-cuenta");
/** Cuentas con extracto (`efectivo` no tiene fichero). */
const withFiles = manifest.accounts.filter((a) => a.files.length > 0).map((a) => a.id);

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

describe("importar → revisar → dashboard (MyInvestor)", () => {
  it("corregir un movimiento categoriza su grupo, crea la regla y se ve en el dashboard", async () => {
    const api = apiClient(db, manifest);
    const first = await api.upload(MYINVESTOR, fixture(MYINVESTOR));
    expect(first.status).toBe(200);
    const report = ImportResponse.parse(first.body);
    expect(report.accounts[0]?.newCount).toBeGreaterThan(0);
    expect(report.categorizedCount).toBe(0);

    const personal = fileOf("bbva-personal");
    expect((await api.upload(personal, fixture(personal))).status).toBe(200);

    const queue = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(queue.uncategorized.length).toBeGreaterThan(0);
    // Grupos más grandes primero.
    const counts = queue.uncategorized.map((g) => g.count);
    expect(counts).toEqual([...counts].sort((x, y) => y - x));
    // Las compras del fondo ya no están en la cola (son aportaciones, encargo 003): el grupo de
    // gasto con varios movimientos sale ahora de la cuenta de BBVA.
    const group = queue.uncategorized.find((g) => g.totalCents < 0 && g.count > 1);
    if (!group) throw new Error("sin grupos");
    expect(group.count).toBeGreaterThan(1);
    expect(group.totalCents).toBe(group.entries.reduce((s, e) => s + e.amountCents, 0));

    const target = group.entries[0];
    if (!target) throw new Error("grupo vacío");
    const corrected = await api.post(`/api/review/${target.id}/correct`, {
      categoryId: "compras",
    });
    expect(corrected.status).toBe(200);
    const correction = CorrectionResponse.parse(corrected.body);
    expect(correction.entry).toMatchObject({ categoryId: "compras", categorySource: "MANUAL" });
    expect(correction.ruleCreated).toBe(true);
    expect(correction.appliedCount).toBe(group.count - 1);

    // Desaparecen él y su grupo; la regla existe.
    const after = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(after.uncategorized.map((g) => g.merchant)).not.toContain(group.merchant);
    expect(after.uncategorized.length).toBe(queue.uncategorized.length - 1);
    const rules = RulesResponse.parse((await api.get("/api/rules")).body).rules;
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      origin: "CORRECTION",
      match: { field: "description", operator: "EQUALS", value: group.merchant },
      action: { categoryId: "compras" },
    });

    // Dashboard del mes del movimiento: la categoría con la suma de su grupo en ese mes.
    const month = target.effectiveDate.slice(0, 7);
    const expected = -group.entries
      .filter((e) => e.effectiveDate.startsWith(month))
      .reduce((s, e) => s + e.amountCents, 0);
    expect(expected).toBeGreaterThan(0);
    const dash = DashboardResponse.parse((await api.get(`/api/dashboard?month=${month}`)).body);
    expect(dash.categories.find((c) => c.categoryId === "compras")).toMatchObject({
      name: "Compras",
      kind: "EXPENSE",
      color: "#fb8c00",
      totalCents: expected,
    });
    expect(dash.totals.expenseCents).toBeGreaterThanOrEqual(expected);

    // Reimportar: 0 nuevos, nada categorizado ni propuesto.
    const again = ImportResponse.parse((await api.upload(MYINVESTOR, fixture(MYINVESTOR))).body);
    expect(again.firstTime).toBe(false);
    expect(again.accounts[0]?.newCount).toBe(0);
    expect(again.categorizedCount).toBe(0);
    expect(again.transfersProposed).toBe(0);
  });
});

describe("transferencias entre las dos cuentas de BBVA", () => {
  it("confirmarlas todas no cambia ningún saldo propio en ningún día y el puente queda en 0", async () => {
    const api = apiClient(db, manifest);
    let proposed = 0;
    // Las dos de BBVA y, de paso, las demás (también hay traspasos BBVA → MyInvestor).
    for (const id of withFiles) {
      const res = ImportResponse.parse((await api.upload(fileOf(id), fixture(fileOf(id)))).body);
      proposed += res.transfersProposed;
    }
    const queue = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(queue.transfers.length).toBeGreaterThan(0);
    expect(queue.transfers).toHaveLength(proposed);
    // Las patas propuestas no salen como "sin categoría".
    const legs = new Set(queue.transfers.flatMap((t) => [t.outgoing.id, t.incoming.id]));
    const uncategorized = queue.uncategorized.flatMap((g) => g.entries.map((e) => e.id));
    expect(uncategorized.filter((id) => legs.has(id))).toEqual([]);

    // Saldo de cada cuenta en cada día con movimientos (lo mismo que computeBalances(db, día),
    // pero leyendo el libro una sola vez).
    const own = manifest.accounts.map((a) => a.id);
    const dailyBalances = () => {
      const accounts = loadAccounts(db);
      const entries = loadEntries(db);
      const days = [...new Set(entries.map((e) => e.settledDate as string))].sort();
      return days.map((day) => {
        const b = balances(accounts, entries, day);
        return [day, ...own.map((id) => b.get(id))];
      });
    };
    const before = dailyBalances();
    expect(before.length).toBeGreaterThan(300);

    for (const t of queue.transfers) {
      const res = await api.post(`/api/review/transfers/${t.id}/confirm`);
      expect(res.status).toBe(200);
      const { transfer } = TransferResponse.parse(res.body);
      expect(transfer.status).toBe("CONFIRMED");
      expect(transfer.outgoing).toMatchObject({
        type: "TRANSFER",
        counterpartAccountId: TRANSFER_BRIDGE_ACCOUNT_ID,
        effectiveDate: t.outgoing.effectiveDate,
      });
      expect(transfer.incoming.effectiveDate).toBe(t.incoming.effectiveDate);
    }

    expect(dailyBalances()).toEqual(before);
    const final = balances(loadAccounts(db), loadEntries(db));
    expect(final.get(TRANSFER_BRIDGE_ACCOUNT_ID)).toBe(0);
    const report = verifyBalances(db, manifest, loadSaldos(`${FIXTURES}saldos.json`));
    expect(report.lines.filter((l) => !l.ok)).toEqual([]);
    expect(report.ok).toBe(true);

    // Ya no quedan propuestas; la cuenta puente no sale en /api/accounts.
    const after = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(after.transfers).toEqual([]);
    const accounts = AccountsResponse.parse((await api.get("/api/accounts")).body).accounts;
    expect(accounts.map((a) => a.id)).not.toContain(TRANSFER_BRIDGE_ACCOUNT_ID);

    // Confirmar otra vez → 409.
    const firstId = queue.transfers[0]?.id as string;
    expect((await api.post(`/api/review/transfers/${firstId}/confirm`)).status).toBe(409);
    expect((await api.post(`/api/review/transfers/${firstId}/reject`)).status).toBe(409);
  }, 30_000);
});

describe("pendientes de revisión", () => {
  it("un PENDING_REVIEW sembrado no cuenta en el saldo; tras confirmarlo, sí", async () => {
    const api = apiClient(db, manifest);
    await api.upload(MYINVESTOR, fixture(MYINVESTOR));
    const balanceOf = async () =>
      AccountsResponse.parse((await api.get("/api/accounts")).body).accounts.find(
        (a) => a.id === "myinvestor-cuenta",
      )?.balanceCents as number;
    const initial = await balanceOf();

    const event = StagingEvent.parse({
      id: "se_pendiente",
      source: "PSD2",
      accountId: "myinvestor-cuenta",
      fingerprint: "pendiente",
      rawText: "Pago de 12,34 € en CAFETERIA",
      capturedAt: NOW,
      occurredAt: "2026-10-30T12:00:00.000Z",
      description: "CAFETERIA",
      amountCents: -1234,
      confidence: 0.5,
      status: "PENDING_REVIEW",
    });
    const entry = postStagingEvent(event, "myinvestor-cuenta", "sin-categoria-gastos");
    expect(entry.status).toBe("PENDING_REVIEW");
    saveStagingEvent(db, event);
    saveEntry(db, entry);

    expect(await balanceOf()).toBe(initial);
    const queue = ReviewResponse.parse((await api.get("/api/review")).body);
    expect(queue.pending.map((e) => e.id)).toEqual([entry.id]);
    expect(queue.pending[0]?.explanation).toContain("Pago de 12,34 € en CAFETERIA");

    const confirmed = await api.post(`/api/review/${entry.id}/confirm`);
    expect(confirmed.status).toBe(200);
    expect(ReviewEntryResponse.parse(confirmed.body).entry.status).toBe("POSTED");
    expect(await balanceOf()).toBe(initial - 1234);
    const status = db.prepare("SELECT status FROM staging_events WHERE id = ?").get(event.id);
    expect(status).toEqual({ status: "POSTED" });

    // Ya procesado → 409; ya no está en la cola.
    expect((await api.post(`/api/review/${entry.id}/confirm`)).status).toBe(409);
    expect(ReviewResponse.parse((await api.get("/api/review")).body).pending).toEqual([]);
  });
});

describe("cola filtrada por mes (base de fixtures)", () => {
  it("cada mes solo trae lo suyo y los contadores cuadran con el total", async () => {
    const api = apiClient(db, manifest);
    for (const id of withFiles) {
      await api.upload(fileOf(id), fixture(fileOf(id)));
    }
    const all = ReviewResponse.parse((await api.get("/api/review")).body);
    const movements = (r: ReviewResponse) => [
      ...r.uncategorized.flatMap((g) => g.entries),
      ...r.pending,
      ...r.transfers.flatMap((t) => [t.outgoing, t.incoming]),
    ];
    const total = movements(all).length;
    expect(total).toBeGreaterThan(100);
    expect(all.transfers.length).toBeGreaterThan(0);
    expect(all.months.length).toBeGreaterThan(3);
    expect(all.months.reduce((n, m) => n + m.count, 0)).toBe(total);
    const months = all.months.map((m) => m.month);
    expect(months).toEqual([...months].sort().reverse());

    let uncategorized = 0;
    for (const { month, count } of all.months) {
      const queue = ReviewResponse.parse((await api.get(`/api/review?month=${month}`)).body);
      uncategorized += queue.uncategorized.reduce((n, g) => n + g.count, 0);
      expect(queue.months).toEqual(all.months);
      for (const e of queue.uncategorized.flatMap((g) => g.entries)) {
        expect(e.effectiveDate.slice(0, 7)).toBe(month);
      }
      for (const group of queue.uncategorized) {
        expect(group.count).toBe(group.entries.length);
        expect(group.totalCents).toBe(group.entries.reduce((s, e) => s + e.amountCents, 0));
      }
      // Las patas de una transferencia filtrada incluyen al menos una del mes.
      for (const t of queue.transfers) {
        expect(
          [t.outgoing, t.incoming].some((leg) => leg.effectiveDate.slice(0, 7) === month),
        ).toBe(true);
      }
      // El contador es lo que se ve en ese mes, contando cada movimiento en su propio mes.
      const own = movements(queue).filter((e) => e.effectiveDate.slice(0, 7) === month);
      expect(own.length).toBe(count);
    }
    // Los sin categoría de todos los meses suman los de la cola sin filtrar.
    expect(uncategorized).toBe(all.uncategorized.reduce((n, g) => n + g.count, 0));
  }, 30_000);
});
