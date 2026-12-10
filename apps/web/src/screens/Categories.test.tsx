// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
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

describe("Categorías: fusionar con… (encargo 014)", () => {
  it("elige otra del mismo tipo, fusiona y dice lo que movió", async () => {
    const user = userEvent.setup();
    const f = fakeApi({
      "GET /api/categories": {
        categories: [
          cat("transporte", "Transporte"),
          cat("gasolina", "Gasolina", "EXPENSE", "transporte"),
          cat("nomina", "Nómina", "INCOME"),
        ],
      },
      "GET /api/rules": { rules: [] },
      "POST /api/categories/gasolina/merge": {
        into: cat("transporte", "Transporte"),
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
    const buttons = await screen.findAllByRole("button", { name: "Fusionar con…" });
    await user.click(buttons[1] as HTMLElement);
    const select = screen.getByRole("combobox", { name: "Fusionar «Gasolina» con" });
    const options = Array.from((select as HTMLSelectElement).options).map((o) => o.text);
    expect(options).toEqual(["Elige con cuál…", "Transporte"]); // ni ella ni la de ingreso
    expect((screen.getByRole("button", { name: "Fusionar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.selectOptions(select, "transporte");
    await user.click(screen.getByRole("button", { name: "Fusionar" }));
    await waitFor(() =>
      expect(f.calls.some((c) => c.key === "POST /api/categories/gasolina/merge")).toBe(true),
    );
    expect(f.calls.find((c) => c.key === "POST /api/categories/gasolina/merge")?.body).toEqual({
      into: "transporte",
    });
    expect(
      await screen.findByText(/fusionada con «Transporte»: 3 movimientos y 1 reglas/),
    ).toBeTruthy();
  });
});
