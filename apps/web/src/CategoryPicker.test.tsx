// @vitest-environment jsdom
import type { Category } from "@finanzas/schema";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CategoryPicker, categoryLabel } from "./CategoryPicker";

afterEach(cleanup);

const c = (id: string, name: string, parentId?: string, archived = false): Category => ({
  id,
  name,
  kind: "EXPENSE",
  color: "#123456",
  archived,
  ...(parentId === undefined ? {} : { parentId }),
});
const categories = [
  c("casa", "Casa"),
  c("vivienda", "Vivienda", "casa"),
  c("suministros", "Suministros", "casa"),
  c("transporte", "Transporte"),
  c("huerfana", "Huérfana", "no-existe"),
];

describe("categorías como «Grupo › Detalle» (H17)", () => {
  it("categoryLabel pone el grupo delante del detalle", () => {
    expect(categoryLabel(categories[2] as Category, categories)).toBe("Casa › Suministros");
    expect(categoryLabel(categories[0] as Category, categories)).toBe("Casa");
    expect(categoryLabel(categories[4] as Category, categories)).toBe("Huérfana");
  });

  it("el selector muestra «Casa › Suministros» y busca también por el grupo", () => {
    const onPick = vi.fn();
    render(<CategoryPicker categories={categories} onPick={onPick} label="Categoría" />);
    const input = screen.getByLabelText("Categoría");
    fireEvent.change(input, { target: { value: "sumin" } });
    expect(screen.getByRole("option", { name: /Casa › Suministros/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: "casa" } });
    const names = screen.getAllByRole("option").map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Casa", "Casa › Vivienda", "Casa › Suministros"]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("suministros");
  });

  it("se abre sin escribir y se recorre con teclado (020)", () => {
    const onPick = vi.fn();
    render(<CategoryPicker categories={categories} onPick={onPick} label="Categoría" />);
    const input = screen.getByRole("combobox", { name: "Categoría" });
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")).toHaveLength(5);
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0]?.id);
    fireEvent.keyDown(input, { key: "End" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("huerfana");
    // Esc: cierra la lista y no deja pasar la tecla (la hoja no se cierra).
    fireEvent.keyDown(input, { key: "ArrowUp" });
    // `fireEvent` devuelve `false` si alguien llamó a `preventDefault`.
    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(false);
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("con importe: un ingreso ve sus categorías y, aparte, las de gasto", () => {
    const withIncome = [...categories, { ...c("nomina", "Nómina"), kind: "INCOME" as const }];
    render(
      <CategoryPicker categories={withIncome} onPick={vi.fn()} label="Cat" amountCents={500} />,
    );
    fireEvent.mouseDown(screen.getByRole("button", { name: "Ver las categorías" }));
    expect(screen.getByRole("group", { name: "De ingreso" })).toBeTruthy();
    expect(screen.getByRole("group", { name: /devolución de un gasto/ })).toBeTruthy();
  });
});
