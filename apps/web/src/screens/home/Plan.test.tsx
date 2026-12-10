// @vitest-environment jsdom
/** La cuenta común y los objetivos, ahora en Ajustes (encargo 010, P3; 013; H11-H14). Datos inventados. */
import type { PlanResponse } from "@finanzas/schema";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../../testUtils";
import { CuentaComunAjustes } from "./Plan";
import { eurosToCents } from "./Techo";

afterEach(cleanup);

const period = {
  month: "2026-11",
  from: "2026-11-01",
  to: "2026-11-30",
  kind: "CALENDAR" as const,
  late: false,
  expectedOn: null,
  note: null,
};
const cap = (over: Partial<PlanResponse["cap"]> = {}): PlanResponse["cap"] => ({
  on: true,
  cents: 50_000,
  suggestedCents: null,
  spentCents: 20_000,
  leftCents: 30_000,
  pct: 40,
  state: "OK",
  daysLeft: 15,
  perDayCents: 2_000,
  period,
  ...over,
});
const goal = {
  id: "g1",
  name: "Viaje",
  targetCents: 100_000,
  savedCents: 15_000,
  dueOn: null,
  pct: 15,
  done: false,
  overdue: false,
  perMonthCents: null,
  leftCents: 85_000,
};
const shared = {
  accountId: "ahorro",
  name: "Común",
  balanceCents: 100_000,
  savedCents: 15_000,
  freeCents: 85_000,
  usedCents: 0,
};
const plan = (over: Partial<PlanResponse> = {}): PlanResponse => ({
  shared,
  candidates: [],
  goals: [goal],
  cap: cap(),
  ...over,
});
const show = (routes: Record<string, unknown>) => {
  const f = fakeApi(routes);
  renderWithApi(<CuentaComunAjustes />, f.api);
  return f;
};

describe("eurosToCents", () => {
  it("acepta coma o punto, hasta dos decimales, y nada más", () => {
    expect(eurosToCents("450")).toBe(45_000);
    expect(eurosToCents(" 450,5 ")).toBe(45_050);
    expect(eurosToCents("1.5")).toBe(150);
    for (const bad of ["", "0", "abc", "1,234", "-3"]) expect(eurosToCents(bad)).toBeNull();
  });
});

describe("Cuenta común en Ajustes", () => {
  it("si el plan no carga, no sale la tarjeta", async () => {
    const { calls } = show({});
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByTestId("cuenta-comun")).toBeNull();
  });
});

describe("Cuenta común y objetivos", () => {
  it("saldo, apartado y libre, la lista y el pie «N de M conseguidos»", async () => {
    show({ "GET /api/plan": plan() });
    const card = await screen.findByTestId("cuenta-comun");
    expect(card.textContent).toMatch(/Saldo .*1\.000,00.* · Apartado .*150,00.* · Libre .*850,00/);
    expect(within(card).getByRole("button", { name: /Viaje.*15 %/ })).toBeTruthy();
    expect(card.textContent).toContain("0 de 1 conseguidos");
  });

  it("libre negativo: «Has usado N € de lo apartado»", async () => {
    show({
      "GET /api/plan": plan({
        shared: { ...shared, balanceCents: 5_000, freeCents: -10_000, usedCents: 10_000 },
      }),
    });
    expect((await screen.findByTestId("cuenta-comun")).textContent).toContain("Has usado");
  });

  it("sin objetivos, la frase para crear el primero", async () => {
    show({ "GET /api/plan": plan({ goals: [] }) });
    expect((await screen.findByTestId("cuenta-comun")).textContent).toContain(
      "Aún no tienes objetivos",
    );
  });

  it("sin cuenta común: «Elegir mi cuenta común» guarda la elegida y recarga", async () => {
    const { calls } = show({
      "GET /api/plan": plan({
        shared: null,
        goals: [],
        candidates: [
          { accountId: "ahorro", name: "Ahorro" },
          { accountId: "banco", name: "Banco" },
        ],
      }),
      "PUT /api/settings/app": {},
    });
    await userEvent.click(await screen.findByRole("button", { name: "Elegir mi cuenta común" }));
    const dlg = await screen.findByRole("dialog", { name: "Elegir mi cuenta común" });
    await userEvent.selectOptions(within(dlg).getByLabelText("Mi cuenta común"), "banco");
    await userEvent.click(within(dlg).getByRole("button", { name: "Usar esta cuenta" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
        sharedAccountId: "banco",
      }),
    );
    await waitFor(() => expect(calls.filter((c) => c.key === "GET /api/plan")).toHaveLength(2));
  });

  it("sin cuentas entre las que elegir lo dice", async () => {
    show({ "GET /api/plan": plan({ shared: null, goals: [] }) });
    await userEvent.click(await screen.findByRole("button", { name: "Elegir mi cuenta común" }));
    expect(await screen.findByText(/No hay ninguna cuenta propia/)).toBeTruthy();
  });

  it("un fallo al elegir cuenta enseña la frase", async () => {
    show({
      "GET /api/plan": plan({
        shared: null,
        goals: [],
        candidates: [{ accountId: "ahorro", name: "Ahorro" }],
      }),
      "PUT /api/settings/app": new Error("Cuenta no válida"),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Elegir mi cuenta común" }));
    await userEvent.click(await screen.findByRole("button", { name: "Usar esta cuenta" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Cuenta no válida");
  });

  it("nuevo objetivo: valida y manda nombre, meta en céntimos y fecha", async () => {
    const { calls } = show({ "GET /api/plan": plan(), "POST /api/goals": goal });
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo objetivo" }));
    const dlg = await screen.findByRole("dialog", { name: "Nuevo objetivo" });
    await userEvent.click(within(dlg).getByRole("button", { name: "Crear objetivo" }));
    expect((await within(dlg).findByRole("alert")).textContent).toContain("nombre");
    await userEvent.type(within(dlg).getByLabelText("Nombre"), "Coche");
    await userEvent.click(within(dlg).getByRole("button", { name: "Crear objetivo" }));
    await waitFor(() =>
      expect(within(dlg).getByRole("alert").textContent).toContain("mayor que 0"),
    );
    await userEvent.type(within(dlg).getByLabelText("Meta (€)"), "2000");
    await userEvent.type(within(dlg).getByLabelText("Para cuándo (opcional)"), "2027-07-15");
    await userEvent.click(within(dlg).getByRole("button", { name: "Crear objetivo" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/goals")?.body).toEqual({
        name: "Coche",
        targetCents: 200_000,
        dueOn: "2027-07-15",
      }),
    );
    await waitFor(() => expect(calls.filter((c) => c.key === "GET /api/plan")).toHaveLength(2));
  });

  it("un fallo al crear enseña la frase del servidor", async () => {
    show({ "GET /api/plan": plan(), "POST /api/goals": new Error("Ponle un nombre al objetivo") });
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo objetivo" }));
    const dlg = await screen.findByRole("dialog", { name: "Nuevo objetivo" });
    await userEvent.type(within(dlg).getByLabelText("Nombre"), "X");
    await userEvent.type(within(dlg).getByLabelText("Meta (€)"), "10");
    await userEvent.click(within(dlg).getByRole("button", { name: "Crear objetivo" }));
    expect((await within(dlg).findByRole("alert")).textContent).toContain("Ponle un nombre");
  });

  async function openGoal(routes: Record<string, unknown>) {
    const f = show({ "GET /api/plan": plan(), ...routes });
    await userEvent.click(await screen.findByRole("button", { name: /Viaje/ }));
    const dlg = await screen.findByRole("dialog", { name: "Viaje" });
    return { ...f, dlg };
  }

  it("las cantidades rápidas (50, 100, 250) rellenan el importe y se pueden apartar tal cual", async () => {
    const { calls, dlg } = await openGoal({ "POST /api/goals/g1/save": plan() });
    const group = within(dlg).getByRole("group", { name: "Cantidades rápidas" });
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["50 €", "100 €", "250 €"]);
    await userEvent.click(within(group).getByRole("button", { name: "100 €" }));
    expect((within(dlg).getByLabelText("Importe (€)") as HTMLInputElement).value).toBe("100");
    await userEvent.click(within(group).getByRole("button", { name: "250 €" }));
    expect((within(dlg).getByLabelText("Importe (€)") as HTMLInputElement).value).toBe("250");
    await userEvent.click(within(dlg).getByRole("button", { name: "Apartar" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/goals/g1/save")?.body).toEqual({
        cents: 25_000,
      }),
    );
  });

  it("apartar y quitar mandan el importe en céntimos y recargan", async () => {
    const { calls, dlg } = await openGoal({
      "POST /api/goals/g1/save": plan(),
      "POST /api/goals/g1/release": plan(),
    });
    await userEvent.type(within(dlg).getByLabelText("Importe (€)"), "20");
    await userEvent.click(within(dlg).getByRole("button", { name: "Apartar" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/goals/g1/save")?.body).toEqual({
        cents: 2_000,
      }),
    );
    await userEvent.type(within(dlg).getByLabelText("Importe (€)"), "5,50");
    await userEvent.click(within(dlg).getByRole("button", { name: "Quitar" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/goals/g1/release")?.body).toEqual({
        cents: 550,
      }),
    );
  });

  it("apartar más de lo libre enseña la frase del servidor; un importe vacío, la suya", async () => {
    const { dlg } = await openGoal({
      "POST /api/goals/g1/save": new Error("Solo hay 850,00 € libres en la cuenta."),
    });
    await userEvent.click(within(dlg).getByRole("button", { name: "Apartar" }));
    expect((await within(dlg).findByRole("alert")).textContent).toContain("mayor que 0");
    await userEvent.type(within(dlg).getByLabelText("Importe (€)"), "9999");
    await userEvent.click(within(dlg).getByRole("button", { name: "Apartar" }));
    await waitFor(() =>
      expect(within(dlg).getByRole("alert").textContent).toContain("Solo hay 850,00"),
    );
  });

  it("editar manda nombre, meta y fecha (vacía = quitarla)", async () => {
    const { calls, dlg } = await openGoal({ "PATCH /api/goals/g1": goal });
    const name = within(dlg).getByLabelText("Nombre");
    await userEvent.clear(name);
    await userEvent.type(name, "Japón");
    await userEvent.click(within(dlg).getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PATCH /api/goals/g1")?.body).toEqual({
        name: "Japón",
        targetCents: 100_000,
        dueOn: null,
      }),
    );
  });

  it("editar con una meta que no es importe no llama al servidor", async () => {
    const { calls, dlg } = await openGoal({});
    const meta = within(dlg).getByLabelText("Meta (€)");
    await userEvent.clear(meta);
    await userEvent.type(meta, "x");
    await userEvent.click(within(dlg).getByRole("button", { name: "Guardar cambios" }));
    expect((await within(dlg).findByRole("alert")).textContent).toContain("mayor que 0");
    expect(calls.some((c) => c.key.startsWith("PATCH"))).toBe(false);
  });

  it("borrar deja «Deshacer» en la tarjeta, y Deshacer lo restaura", async () => {
    const { calls, dlg } = await openGoal({
      "DELETE /api/goals/g1": { ok: true },
      "POST /api/goals/g1/restore": goal,
    });
    await userEvent.click(within(dlg).getByRole("button", { name: "Borrar objetivo" }));
    const undo = await screen.findByRole("button", { name: "Deshacer" });
    await userEvent.click(undo);
    await waitFor(() =>
      expect(calls.some((c) => c.key === "POST /api/goals/g1/restore")).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull());
  });

  it("un fallo al deshacer enseña la frase", async () => {
    const { dlg } = await openGoal({
      "DELETE /api/goals/g1": { ok: true },
      "POST /api/goals/g1/restore": new Error("No se pudo deshacer"),
    });
    await userEvent.click(within(dlg).getByRole("button", { name: "Borrar objetivo" }));
    await userEvent.click(await screen.findByRole("button", { name: "Deshacer" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo deshacer");
  });
});
