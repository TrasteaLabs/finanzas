// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { EntrySheet } from "./EntrySheet";

/** La hoja de un movimiento (encargo 014): todo editable desde un sitio. Datos inventados. */
const category = (id: string, name: string, kind: "EXPENSE" | "INCOME" = "EXPENSE") => ({
  id,
  name,
  kind,
  color: "#336699",
  archived: false,
  position: 0,
});
const categories = [
  category("suscripciones", "Suscripciones"),
  category("ocio", "Ocio"),
  category("nomina", "Nómina", "INCOME"),
];

const entry = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  type: "WITHDRAWAL",
  status: "POSTED",
  occurredAt: "2026-11-03T10:00:00Z",
  effectiveDate: "2026-11-03",
  description: "STREAMING INVENTADO",
  accountId: "bbva",
  amountCents: -1299,
  counterpartAccountId: "sin-categoria-gastos",
  categoryId: "suscripciones",
  categorySource: "RULE",
  ruleId: "r1",
  reviewedAt: null,
  splits: [],
  sourceEvents: [],
  reimbursements: [],
  ...over,
});
const rule = {
  id: "r1",
  priority: 0,
  match: { field: "description", operator: "EQUALS", value: "STREAMING INVENTADO" },
  action: { categoryId: "suscripciones" },
  origin: "CORRECTION",
  createdAt: "2026-10-01T00:00:00.000Z",
  enabled: true,
};

function open(routes: Record<string, unknown>) {
  const { api, calls } = fakeApi({
    "GET /api/entries/e1": entry(),
    "GET /api/entries/e1/merchant": {
      merchant: "STREAMING INVENTADO",
      others: 4,
      manual: 1,
      ruleId: "r1",
    },
    "GET /api/rules/r1/impact": { rule, entries: 5 },
    ...routes,
  });
  let changed = 0;
  renderWithApi(
    <EntrySheet
      entryId="e1"
      categories={categories as never}
      accountName={() => "BBVA"}
      onClose={() => {}}
      onChanged={() => {
        changed++;
      }}
    />,
    api,
  );
  return { calls, changed: () => changed };
}

async function pick(label: RegExp, text: string, option: string) {
  const input = await screen.findByLabelText(label);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.mouseDown(screen.getByRole("button", { name: new RegExp(option) }));
}

describe("la hoja de un movimiento", () => {
  it("dice por qué tiene su categoría y qué regla la puso, con cuántos la usan", async () => {
    open({});
    const hoja = await screen.findByTestId("hoja-movimiento");
    expect(within(hoja).getByText("La puso una regla del comercio.")).toBeTruthy();
    expect((await within(hoja).findByTestId("la-regla")).textContent).toContain(
      "«STREAMING INVENTADO» → Suscripciones · la usan 5 movimientos",
    );
  });

  it("«solo este» no crea regla; «todos» dice cuántos antes y los cambia", async () => {
    const { calls, changed } = open({
      "PATCH /api/entries/e1": { entry: entry(), rule: null, ruleCreated: false, appliedCount: 4 },
    });
    await pick(/Cambiar la categoría/, "oci", "Ocio");
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await screen.findByText(/Solo este: la regla no cambia/);
    expect(calls.find((c) => c.key === "PATCH /api/entries/e1")?.body).toEqual({
      categoryId: "ocio",
      createRule: false,
      allOfMerchant: false,
    });
    await pick(/Cambiar la categoría/, "oci", "Ocio");
    const todos = await screen.findByRole("radio", { name: /Todos los de STREAMING INVENTADO/ });
    expect(todos.closest("label")?.textContent).toContain("4 más; 1 puestos a mano no se tocan");
    fireEvent.click(todos);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(/«Ocio» para este y 4 más/)).toBeTruthy();
    expect(calls.filter((c) => c.key === "PATCH /api/entries/e1")[1]?.body).toEqual({
      categoryId: "ocio",
      createRule: true,
      allOfMerchant: true,
    });
    expect(changed()).toBe(2);
  });

  it("un ingreso solo ofrece categorías de ingreso", async () => {
    open({
      "GET /api/entries/e1": entry({
        amountCents: 5000,
        categoryId: null,
        categorySource: null,
        ruleId: null,
      }),
    });
    const input = await screen.findByLabelText(/Cambiar la categoría/);
    fireEvent.change(input, { target: { value: "o" } });
    expect(screen.queryByRole("button", { name: /Ocio/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Nómina/ })).toBeTruthy();
  });

  it("cambiar la regla dice a cuántos afecta; quitarla avisa de que conservan su categoría", async () => {
    const { calls } = open({
      "POST /api/rules/r1/recategorize": { rule, changed: 5 },
      "DELETE /api/rules/r1": { ok: true },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cambiar la regla" }));
    expect(screen.getByText(/Cambiará los 5 movimientos que puso esta regla/)).toBeTruthy();
    await pick(/Nueva categoría de la regla/, "oci", "Ocio");
    fireEvent.click(screen.getByRole("button", { name: "Cambiar 5" }));
    expect(await screen.findByText(/5 cambiados/)).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/rules/r1/recategorize")?.body).toEqual({
      categoryId: "ocio",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Quitar la regla" }));
    expect(screen.getByText(/conservan su categoría/)).toBeTruthy();
    const botones = screen.getAllByRole("button", { name: "Quitar la regla" });
    fireEvent.click(botones[botones.length - 1] as HTMLElement);
    expect(await screen.findByText("Regla quitada.")).toBeTruthy();
  });

  it("marcar y desmarcar un traspaso", async () => {
    const { calls } = open({
      "POST /api/entries/e1/transfer": entry({ type: "TRANSFER" }),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Es un traspaso entre mis cuentas" }),
    );
    expect(await screen.findByText(/Marcado como traspaso/)).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/entries/e1/transfer")).toBe(true);
  });

  it("un traspaso de una regla (fondo, préstamo) no se desmarca desde la hoja", async () => {
    open({
      "GET /api/entries/e1": entry({
        type: "TRANSFER",
        categoryId: null,
        categorySource: null,
        ruleId: null,
        explanation: "Aportación inventada al fondo.",
      }),
    });
    await screen.findByTestId("hoja-movimiento");
    expect(screen.queryByRole("button", { name: "No es un traspaso" })).toBeNull();
  });

  it("un traspaso marcado a mano: sin categoría ni devoluciones, y se puede desmarcar", async () => {
    const { calls } = open({
      "GET /api/entries/e1": entry({
        type: "TRANSFER",
        categoryId: null,
        categorySource: null,
        ruleId: null,
        explanation: "Traspaso entre cuentas propias, marcado a mano.",
      }),
      "DELETE /api/entries/e1/transfer": entry(),
    });
    await screen.findByTestId("hoja-movimiento");
    expect(screen.queryByRole("region", { name: "Categoría" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "No es un traspaso" }));
    await waitFor(() =>
      expect(calls.some((c) => c.key === "DELETE /api/entries/e1/transfer")).toBe(true),
    );
  });

  it("un ingreso se engancha a un gasto; una devolución enganchada se puede quitar", async () => {
    const gasto = { ...entry({ id: "g1", description: "CENA INVENTADA", amountCents: -4000 }) };
    const { calls } = open({
      "GET /api/entries/e1": entry({
        amountCents: 2000,
        description: "BIZUM DE MARTA",
        categoryId: null,
        categorySource: null,
        ruleId: null,
        reimbursements: [
          {
            id: "re1",
            cents: 1000,
            other: {
              id: "g0",
              description: "COMIDA INVENTADA",
              effectiveDate: "2026-11-01",
              amountCents: -3000,
            },
          },
        ],
      }),
      "GET /api/entries/e1/reimbursement-candidates": {
        remainingCents: 1000,
        candidates: [{ entry: gasto, share: "HALF", remainingCents: 4000 }],
      },
      "POST /api/reimbursements": {
        id: "re2",
        incomeEntryId: "e1",
        expenseEntryId: "g1",
        cents: 1000,
      },
      "DELETE /api/reimbursements/re1": { ok: true },
    });
    expect(await screen.findByText(/Parte de «COMIDA INVENTADA»/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Es la parte de un gasto mío" }));
    fireEvent.click(await screen.findByRole("button", { name: "Enganchar" }));
    expect(await screen.findByText(/Enganchado a «CENA INVENTADA»/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    expect(await screen.findByText(/Devolución quitada/)).toBeTruthy();
    expect(calls.some((c) => c.key === "DELETE /api/reimbursements/re1")).toBe(true);
  });
});
