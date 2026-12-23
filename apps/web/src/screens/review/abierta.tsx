/** Solo para tests: «Por decidir» abierta, y una API falsa que cuenta como el servidor. */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { fakeApi } from "../../testUtils";
import { PorDecidir } from "../Review";

export const Abierta = () => <PorDecidir open onOpen={() => undefined} />;

type Cola = Record<string, unknown>;
const LISTAS = [
  "uncategorized",
  "pending",
  "transfers",
  "matches",
  "notifications",
  "fund",
  "loans",
];
const contar = (r: Cola) =>
  LISTAS.reduce((n, k) => n + ((r[k] as unknown[] | undefined)?.length ?? 0), 0);

/** `fakeApi` con el `total` de la cola (lo de todos los meses) puesto en `GET /api/review` si falta. */
export function fakeCola(routes: Record<string, unknown>) {
  const cola = routes["GET /api/review"];
  const pedir = async (q: unknown) =>
    (await (typeof cola === "function" ? cola(q) : cola)) as Cola | Error;
  return fakeApi({
    ...routes,
    "GET /api/review": async (q: unknown) => {
      const r = await pedir(q);
      if (r instanceof Error) throw r;
      if ("total" in r) return r;
      const todo = await pedir({ month: "" });
      return { ...r, total: todo instanceof Error ? 0 : contar(todo) };
    },
  });
}

/** Abre la hoja de una decisión (024): la que tiene ese texto o, sin él, la primera de la lista. */
export async function abrirDecision(texto: RegExp = /./): Promise<HTMLElement> {
  const fila = await waitFor(() => {
    const f = Array.from(document.querySelectorAll<HTMLElement>(".decision-abrir")).find((b) =>
      texto.test(b.textContent ?? ""),
    );
    if (!f) throw new Error(`No hay ninguna decisión con ${texto}`);
    return f;
  });
  fireEvent.click(fila);
  return screen.findByRole("dialog");
}
