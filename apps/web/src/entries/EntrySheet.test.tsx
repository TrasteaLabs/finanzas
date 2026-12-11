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
  fireEvent.mouseDown(screen.getByRole("option", { name: new RegExp(option) }));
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

  it("un gasto ve solo las de gasto; un ingreso, las de ingreso y aparte las de gasto (020)", async () => {
    open({});
    const gasto = await screen.findByLabelText(/Cambiar la categoría/);
    fireEvent.keyDown(gasto, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "Ocio" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Nómina" })).toBeNull();
  });

  it("un ingreso: al abrir, sin escribir, sus dos grupos; elegir uno de gasto avisa de que resta", async () => {
    open({
      "GET /api/entries/e1": entry({
        amountCents: 5000,
        categoryId: null,
        categorySource: null,
        ruleId: null,
      }),
    });
    const input = await screen.findByLabelText(/Cambiar la categoría/);
    expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    const grupos = screen.getAllByRole("group").map((g) => g.getAttribute("aria-labelledby"));
    expect(grupos).toHaveLength(2);
    expect(screen.getByRole("group", { name: "De ingreso" })).toBeTruthy();
    const devol = screen.getByRole("group", { name: "Es la devolución de un gasto de…" });
    expect(within(devol).getByRole("option", { name: "Ocio" })).toBeTruthy();
    // Teclado: flechas y Esc cierra la lista sin cerrar la hoja.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("hoja-movimiento")).toBeTruthy();
  });

  it("un ingreso con categoría de gasto dice que resta de ese gasto", async () => {
    open({
      "GET /api/entries/e1": entry({
        amountCents: 125,
        categoryId: "ocio",
        categorySource: "MANUAL",
      }),
    });
    expect(await screen.findByText("Resta del gasto en «Ocio».")).toBeTruthy();
  });

  it("un ingreso atado lleva la categoría de su gasto y no se cambia aquí", async () => {
    open({
      "GET /api/entries/e1": entry({
        amountCents: 1000,
        categoryId: "ocio",
        categorySource: null,
        ruleId: null,
        categoryFromEntryId: "g1",
        reimbursements: [
          {
            id: "re1",
            cents: 1000,
            other: {
              id: "g1",
              description: "CINE INVENTADO",
              effectiveDate: "2026-11-01",
              amountCents: -3000,
            },
          },
        ],
      }),
    });
    expect(await screen.findByText(/La lleva del gasto al que está atado/)).toBeTruthy();
    expect(screen.queryByLabelText(/Cambiar la categoría/)).toBeNull();
    expect(screen.getByRole("button", { name: "Desatar" })).toBeTruthy();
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

  it("marcar un traspaso: ofrece la otra pata y marca las dos, o solo este", async () => {
    const otra = entry({
      id: "e2",
      accountId: "ahorro",
      amountCents: 1299,
      description: "RECIBIDO INVENTADO",
    });
    const { calls } = open({
      "GET /api/entries/e1/transfer-candidates": { candidates: [otra] },
      "POST /api/entries/e1/transfer": entry({ type: "TRANSFER" }),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Es un traspaso entre mis cuentas" }),
    );
    expect(await screen.findByText(/RECIBIDO INVENTADO/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Solo este/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Marcar los dos" }));
    expect(await screen.findByText(/Marcados los dos/)).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/entries/e1/transfer")?.body).toEqual({
      otherEntryId: "e2",
    });
  });

  it("solo este, cuando no hay otra pata", async () => {
    const { calls } = open({
      "GET /api/entries/e1/transfer-candidates": { candidates: [] },
      "POST /api/entries/e1/transfer": entry({ type: "TRANSFER" }),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Es un traspaso entre mis cuentas" }),
    );
    expect(await screen.findByText(/No hay en tus otras cuentas/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Solo este/ }));
    expect(await screen.findByText(/Marcado como traspaso/)).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/entries/e1/transfer")?.body).toBeUndefined();
  });

  it("en un traspaso propuesto: lo dice y deja decidirlo aquí", async () => {
    const { calls } = open({
      "GET /api/entries/e1": entry({
        pendingTransfer: {
          id: "tc_e1",
          other: {
            id: "e2",
            description: "RECIBIDO INVENTADO",
            effectiveDate: "2026-11-04",
            amountCents: 1299,
            accountId: "ahorro",
          },
        },
      }),
      "POST /api/review/transfers/tc_e1/reject": { transfer: {} },
    });
    expect(await screen.findByText(/Parece un traspaso entre tus cuentas/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Categoría" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "No lo es" }));
    await waitFor(() =>
      expect(calls.some((c) => c.key === "POST /api/review/transfers/tc_e1/reject")).toBe(true),
    );
  });

  it("fuera del análisis: se saca, se marca y se vuelve a meter", async () => {
    const { calls } = open({
      "PATCH /api/entries/e1": entry({ excludedFromAnalysis: true }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Dejar fuera del análisis" }));
    expect(await screen.findByText(/ya no cuenta en las cifras del mes/)).toBeTruthy();
    expect(calls.find((c) => c.key === "PATCH /api/entries/e1")?.body).toEqual({
      excludedFromAnalysis: true,
    });
  });

  it("uno fuera del análisis lo dice y ofrece volver a contarlo, sin atar", async () => {
    open({ "GET /api/entries/e1": entry({ excludedFromAnalysis: true }) });
    expect(await screen.findByRole("button", { name: "Volver a contarlo" })).toBeTruthy();
    expect(screen.getByText(/· Fuera del análisis/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Es un traspaso entre mis cuentas" })).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: "Es la devolución de un gasto" }));
    fireEvent.click(await screen.findByRole("button", { name: "Atar" }));
    expect(await screen.findByText(/Atado a «CENA INVENTADA»/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Desatar" }));
    expect(await screen.findByText(/Desatado/)).toBeTruthy();
    expect(calls.some((c) => c.key === "DELETE /api/reimbursements/re1")).toBe(true);
  });
});
