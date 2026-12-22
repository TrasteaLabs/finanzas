/**
 * Movimientos en CSV (encargo 010, P4; H17): lo mismo que enseña «Movimientos» con los filtros
 * puestos, pero sin paginar. Hecho para abrirlo en una hoja de cálculo en español: BOM UTF-8,
 * `;` como separador, coma decimal y `\r\n`. El importe va sin separador de miles y con signo
 * (`-12,50`); un campo con `;`, comillas o salto de línea va entre comillas dobles. Los textos que
 * empiezan por `=`, `+`, `-` o `@` llevan un apóstrofo delante para que no se abran como fórmula.
 */
import type { EntriesQuery } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { listEntries } from "./entries";

const BOM = "﻿";
export const CSV_HEADER = [
  "Fecha",
  "Cuenta",
  "Concepto",
  "Categoría",
  "Importe",
  "Estado",
] as const;

const STATUS_TEXT: Record<string, string> = {
  DRAFT: "Sin confirmar",
  PENDING_REVIEW: "Por revisar",
  POSTED: "Confirmado",
  RECONCILED: "Comprobado con el banco",
};

/** Céntimos → «-12,50» (sin miles, coma decimal). Solo enteros, sin pasar por `number` decimal. */
export function csvAmount(cents: number): string {
  const abs = Math.abs(cents);
  const text = `${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
  return cents < 0 ? `-${text}` : text;
}

function field(text: string): string {
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Un campo de texto que una hoja de cálculo no pueda abrir como fórmula (encargo 011, H5): si
 * empieza por `=`, `+`, `-` o `@`, lleva un apóstrofo delante. Vale también para la categoría y la
 * cuenta. El importe no pasa por aquí: `-12,34` sigue siendo un número.
 */
export function textField(text: string): string {
  return field(/^[=+\-@]/.test(text) ? `'${text}` : text);
}

/** Todos los movimientos que cumplen el filtro (sin `cursor` ni `limit`), del más reciente al más antiguo. */
export function entriesCsv(db: Db, query: Omit<EntriesQuery, "cursor" | "limit">): string {
  const names = (sql: string) =>
    new Map(
      (db.prepare(sql).all() as unknown as Array<{ id: string; name: string }>).map((r) => [
        r.id,
        r.name,
      ]),
    );
  const accounts = names("SELECT id, name FROM accounts");
  const categories = names("SELECT id, name FROM categories");
  const { entries } = listEntries(db, { ...query, limit: 1_000_000_000 } as EntriesQuery);
  const lines = [CSV_HEADER.join(";")];
  for (const e of entries) {
    lines.push(
      [
        field(e.effectiveDate),
        textField(accounts.get(e.accountId) ?? e.accountId),
        textField(e.description),
        textField(e.categoryId === null ? "" : (categories.get(e.categoryId) ?? e.categoryId)),
        field(csvAmount(e.amountCents)),
        field(STATUS_TEXT[e.status] ?? e.status),
      ].join(";"),
    );
  }
  return `${BOM}${lines.join("\r\n")}\r\n`;
}
