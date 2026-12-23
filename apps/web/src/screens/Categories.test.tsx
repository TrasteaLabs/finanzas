// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Categories } from "./Categories";

const cat = (id: string, name: string, kind = "EXPENSE", parentId?: string) => ({
  id,
  name,
  kind,
  color: "#123456",
  archived: false,
  ...(parentId ? { parentId } : {}),
});

const cats = [
  cat("transporte", "Transporte"),
  cat("gasolina", "Gasolina", "EXPENSE", "transporte"),
  cat("nomina", "Nómina", "INCOME"),
];
const boton = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("Categorías y reglas (014, 024)", () => {
  it("fusionar: elige otra del mismo tipo, lo confirma y dice lo que movió", async () => {
    const user = userEvent.setup();
    const f = fakeApi({
      "GET /api/categories": { categories: cats },
      "GET /api/rules": { rules: [] },
      "POST /api/categories/gasolina/merge": {
        into: cats[0],
        entries: 3,
        rules: 1,
        ruleProposals: 0,
        categoryProposals: 0,
        stagingEvents: 0,
        bills: 0,
        children: 0,
      },
    });
    renderWithApi(<Categories />, f.api);
    await user.click(await screen.findByRole("button", { name: "Gasolina" }));
    const select = screen.getByRole("combobox", { name: "Fusionar «Gasolina» con" });
    const options = Array.from((select as HTMLSelectElement).options).map((o) => o.text);
    expect(options).toEqual(["Elige con cuál…", "Transporte"]); // ni ella ni la de ingreso
    expect(boton("Fusionar").disabled).toBe(true);
    await user.selectOptions(select, "transporte");
    await user.click(boton("Fusionar"));
    // El primer toque solo pregunta.
    expect(screen.getByRole("alert").textContent).toContain(
      "¿Pasar todo lo de «Gasolina» a «Transporte»? No se puede deshacer.",
    );
    expect(f.calls.some((c) => c.key.startsWith("POST"))).toBe(false);
    await user.click(boton("Sí, fusionar"));
    expect(
      await screen.findByText(/fusionada con «Transporte»: 3 movimientos y 1 regla cambiados/),
    ).toBeTruthy();
    expect(f.calls.find((c) => c.key === "POST /api/categories/gasolina/merge")?.body).toEqual({
      into: "transporte",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("borrar se confirma, y si no se puede, el motivo sale en la hoja", async () => {
    const user = userEvent.setup();
    const f = fakeApi({
      "GET /api/categories": { categories: cats },
      "GET /api/rules": { rules: [] },
      "DELETE /api/categories/nomina": new Error("Tiene 4 movimiento(s): no se puede borrar."),
    });
    renderWithApi(<Categories />, f.api);
    await user.click(await screen.findByRole("button", { name: "Nómina" }));
    await user.click(boton("Borrar"));
    await user.click(boton("No"));
    expect(f.calls.some((c) => c.key.startsWith("DELETE"))).toBe(false);
    await user.click(boton("Borrar"));
    await user.click(boton("Sí, borrar"));
    const hoja = screen.getByRole("dialog", { name: "Nómina" });
    expect(await within(hoja).findByText(/no se puede borrar/)).toBeTruthy();
  });

  it("el color no se guarda en cada movimiento del selector, sino con «Guardar»", async () => {
    const user = userEvent.setup();
    const f = fakeApi({
      "GET /api/categories": { categories: cats },
      "GET /api/rules": { rules: [] },
      "PATCH /api/categories/nomina": { category: cats[2] },
    });
    renderWithApi(<Categories />, f.api);
    await user.click(await screen.findByRole("button", { name: "Nómina" }));
    expect(boton("Guardar").disabled).toBe(true);
    for (const value of ["#111111", "#222222", "#333333"])
      fireEvent.change(screen.getByLabelText("Color"), { target: { value } });
    expect(f.calls.some((c) => c.key.startsWith("PATCH"))).toBe(false);
    await user.click(boton("Guardar"));
    await screen.findByText("«Nómina» guardada.");
    expect(f.calls.filter((c) => c.key.startsWith("PATCH")).map((c) => c.body)).toEqual([
      { color: "#333333" },
    ]);
  });

  it("las reglas van en su pestaña y cada una abre su hoja", async () => {
    const user = userEvent.setup();
    const rule = {
      id: "r1",
      priority: 100,
      enabled: true,
      origin: "CORRECTION",
      match: { field: "description", operator: "CONTAINS", value: "BAR UNO" },
      action: { categoryId: "transporte" },
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    };
    const f = fakeApi({
      "GET /api/categories": { categories: cats },
      "GET /api/rules": { rules: [rule] },
      "POST /api/rules/r1/apply": { applied: 1 },
    });
    renderWithApi(<Categories />, f.api);
    await screen.findByRole("button", { name: "Gasolina" });
    expect(screen.queryByTestId("rule")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Reglas/ }));
    await user.click(
      screen.getByRole("button", { name: "Si el comercio contiene «BAR UNO», Transporte" }),
    );
    await user.click(boton("Aplicar a lo que no tiene categoría"));
    expect(await screen.findByText("Regla aplicada: 1 movimiento categorizado.")).toBeTruthy();
  });
});
