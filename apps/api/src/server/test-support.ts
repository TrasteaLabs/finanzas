/**
 * Ayudas para los tests de la API (`app.request`, base en memoria). No es código de producción.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type NotificationTemplate,
  parseRecorderExport,
  type RecorderNotification,
} from "@finanzas/parsers/notifications";
import type { Db } from "../db/db";
import { type Manifest, parseManifest } from "../import/manifest";
import { createApp } from "./app";

export const TOKEN = "k".repeat(40);
export const NOW = "2026-11-02T09:00:00.000Z";

export const FIXTURES = fileURLToPath(new URL("../../../../fixtures/inventados/", import.meta.url));
export const fixture = (name: string) => new Uint8Array(readFileSync(FIXTURES + name));

/** CSV con el formato de MyInvestor: filas `[dd/mm/aaaa, concepto, importe "-12,34"]`. */
export function myInvestorCsv(rows: Array<[string, string, string]>): Uint8Array {
  const lines = [
    "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa",
    ...rows.map(([date, text, amount]) => `${date};${date};${text};${amount};EUR`),
  ];
  return new TextEncoder().encode(`${lines.join("\r\n")}\r\n`);
}

/** Las 8 notificaciones inventadas de la grabadora (fase 3a), por su `id`. */
export function sampleNotifications(): RecorderNotification[] {
  return parseRecorderExport(readFileSync(`${FIXTURES}notificaciones/notificaciones.json`, "utf8"));
}

/** UUID determinista para `localEventId`. */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Lote de `POST /api/ingest/events`; los `localEventId` salen de `firstId` en adelante. */
export function ingestBatch(notifications: RecorderNotification[], firstId = 1) {
  return {
    device: "movil",
    events: notifications.map((notification, i) => ({
      type: "NOTIFICATION" as const,
      localEventId: uuid(firstId + i),
      capturedAt: new Date(notification.postedAt + 1000).toISOString(),
      notification,
    })),
  };
}

/** Una notificación inventada (para casos que las muestras no traen). */
export function fakeNotification(
  fields: Partial<RecorderNotification> & { package: string; postedAt: number },
): RecorderNotification {
  return {
    id: 1,
    postedAtIso: new Date(fields.postedAt).toISOString(),
    otpDetected: false,
    title: null,
    text: null,
    bigText: null,
    subText: null,
    extras: {},
    ...fields,
  };
}

/** Filas de todas las tablas, para comprobar que algo no escribe nada. */
export function rowCounts(db: Db): Record<string, number> {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as Array<{ name: string }>;
  return Object.fromEntries(
    tables.map(({ name }) => [
      name,
      (db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n,
    ]),
  );
}

/** Manifiesto de prueba: cuentas `a` y `b` (apertura 1.000,00 € el 2026-01-01). */
export function testManifest(files: { a: string[]; b: string[] }): Manifest {
  const account = (id: string, accountFiles: string[]) => ({
    id,
    name: `Cuenta ${id.toUpperCase()}`,
    openingDate: "2026-01-01",
    openingBalanceCents: 100000,
    openingSource: { kind: "independent", note: "prueba" },
    files: accountFiles,
  });
  return parseManifest(
    JSON.stringify({ version: 1, accounts: [account("a", files.a), account("b", files.b)] }),
  );
}

export interface Reply<T = unknown> {
  status: number;
  body: T;
}

/** Cliente de la API sobre `app.request`, con el token puesto. */
export function apiClient(
  db: Db,
  manifest: Manifest | undefined,
  now = () => NOW,
  templates?: readonly NotificationTemplate[],
) {
  let n = 0;
  const app = createApp({
    db,
    token: TOKEN,
    manifest,
    now,
    newId: () => `rule_${++n}`,
    templates,
  });
  const call = async <T>(method: string, path: string, body?: unknown): Promise<Reply<T>> => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: (text === "" ? null : JSON.parse(text)) as T };
  };
  return {
    app,
    get: <T>(path: string) => call<T>("GET", path),
    post: <T>(path: string, body?: unknown) => call<T>("POST", path, body),
    patch: <T>(path: string, body: unknown) => call<T>("PATCH", path, body),
    put: <T>(path: string, body: unknown) => call<T>("PUT", path, body),
    del: <T>(path: string) => call<T>("DELETE", path),
    /** `POST /api/imports` con un fichero (y una cuenta, si se da). */
    upload: async <T>(fileName: string, bytes: Uint8Array, accountId?: string) => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(bytes)], fileName));
      if (accountId !== undefined) form.append("accountId", accountId);
      const res = await app.request("/api/imports", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: form,
      });
      return { status: res.status, body: (await res.json()) as T } satisfies Reply<T>;
    },
  };
}
