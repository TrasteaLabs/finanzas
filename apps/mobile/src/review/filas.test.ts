import type { ReviewResponse } from "@finanzas/schema/api";
import { describe, expect, it } from "vitest";
import { filasDeRevision } from "./filas";
import { emptyReview, entry, group, review } from "./fixtures";

const como = (r: unknown) => r as ReviewResponse;
const match = (id: string) => ({
  id,
  status: "PROPOSED",
  draft: entry(`d${id}`, "a", -1),
  bank: entry(`b${id}`, "b", -1),
  explanation: "x",
});
const transfer = (id: string) => ({
  id,
  status: "PROPOSED",
  amountCents: 100,
  businessDaysApart: 0,
  outgoing: entry(`o${id}`, "a", -100),
  incoming: entry(`i${id}`, "b", 100),
  createdAt: "2026-11-04T10:00:00.000Z",
  decidedAt: null,
});
const notificacion = (eventId: string) => ({
  eventId,
  reason: "UNKNOWN_FORMAT",
  packageName: "p",
  postedAt: "2026-11-04T10:00:00.000Z",
  rawText: "t",
  explanation: "e",
  card: null,
});

const completa = como({
  ...emptyReview,
  matches: [match("m1"), match("m2")],
  transfers: [transfer("t1")],
  uncategorized: [group, { ...group, merchant: "LIDL" }],
  pending: [entry("p1", "pend", -5)],
  notifications: [notificacion("n1")],
});

describe("filasDeRevision", () => {
  it("el orden de las secciones es el de hoy: pagos, transferencias, sin categoría, pendientes, notificaciones", () => {
    const secciones = filasDeRevision(completa)
      .filter((f) => f.tipo === "seccion")
      .map((f) => (f.tipo === "seccion" ? f.titulo : ""));
    expect(secciones).toEqual([
      "¿Es el mismo pago? (2)",
      "Transferencias entre tus cuentas (1)",
      "Sin categoría (2 grupos)",
      "Pendientes de confirmar (1)",
      "Notificaciones en espera (1)",
    ]);
  });

  it("cada cabecera va seguida de sus filas, en el orden de los datos", () => {
    const tipos = filasDeRevision(completa).map((f) => f.tipo);
    expect(tipos).toEqual([
      "seccion",
      "match",
      "match",
      "seccion",
      "transferencia",
      "seccion",
      "grupo",
      "grupo",
      "seccion",
      "pendiente",
      "seccion",
      "notificacion",
    ]);
    const grupos = filasDeRevision(completa).flatMap((f) =>
      f.tipo === "grupo" ? [f.grupo.merchant] : [],
    );
    expect(grupos).toEqual(["MERCADONA", "LIDL"]);
  });

  it("020: con traspasos exactos, «Confirmar las N exactas» va bajo su cabecera", () => {
    const exacta = {
      ...transfer("t2"),
      status: "PROPOSED",
      outgoing: { ...entry("o2", "SALE", -100), accountId: "bbva" },
      incoming: { ...entry("i2", "ENTRA", 100), accountId: "ahorro" },
    };
    const filas = filasDeRevision(como({ ...emptyReview, transfers: [exacta, exacta] }));
    expect(filas.map((f) => f.tipo)).toEqual([
      "seccion",
      "exactas",
      "transferencia",
      "transferencia",
    ]);
    expect(filas[1]?.tipo === "exactas" && filas[1].n).toBe(2);
    // La misma cuenta a los dos lados no es exacta.
    expect(
      filasDeRevision(como({ ...emptyReview, transfers: [transfer("t3")] })).map((f) => f.tipo),
    ).not.toContain("exactas");
  });

  it("las secciones vacías no salen", () => {
    expect(filasDeRevision(como(review)).map((f) => f.tipo)).toEqual(["seccion", "grupo"]);
  });

  it("las claves son únicas, aunque dos grupos compartan comercio", () => {
    const filas = filasDeRevision(
      como({ ...emptyReview, uncategorized: [group, group, { ...group, merchant: "" }] }),
    );
    const claves = filas.map((f) => f.clave);
    expect(new Set(claves).size).toBe(claves.length);
  });

  it("una cola vacía da []", () => {
    expect(filasDeRevision(como(emptyReview))).toEqual([]);
  });

  it("una cola inventada de más de 500 movimientos da todas sus filas", () => {
    const muchos = Array.from({ length: 520 }, (_, i) => entry(`e${i}`, `mov ${i}`, -i - 1));
    const filas = filasDeRevision(como({ ...emptyReview, pending: muchos }));
    expect(filas).toHaveLength(521);
    expect(filas.filter((f) => f.tipo === "pendiente")).toHaveLength(520);
  });
});
