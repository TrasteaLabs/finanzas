// @vitest-environment jsdom
import type { Category } from "@finanzas/schema";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CategoryPicker, categoryLabel } from "./CategoryPicker";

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
    expect(screen.getByRole("button", { name: /Casa › Suministros/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: "casa" } });
    const names = screen.getAllByRole("button").map((b) => b.textContent?.trim());
    expect(names).toEqual(["Casa", "Casa › Vivienda", "Casa › Suministros"]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("suministros");
  });
});
