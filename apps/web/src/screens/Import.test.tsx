// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Import } from "./Import";

const accounts = {
  accounts: [{ id: "myinvestor", name: "MyInvestor cuenta", balanceCents: 0, imported: false }],
};
const file = () => new File(["a;b"], "movs.csv", { type: "text/csv" });
const report = (
  newCount: number,
  duplicateCount: number,
  firstTime: boolean,
  warnings: string[] = [],
) => ({
  fileName: "movs.csv",
  parserId: "csv-myinvestor",
  firstTime,
  accounts: [
    {
      accountId: "myinvestor",
      movements: newCount + duplicateCount + 1,
      newCount,
      duplicateCount,
      ignoredCount: 1,
    },
  ],
  warnings,
  categorizedCount: 3,
  transfersProposed: 2,
});

describe("Importar", () => {
  it("sube el fichero con la cuenta elegida y muestra el informe", async () => {
    const { api, calls } = fakeApi({
      "GET /api/accounts": accounts,
      "POST /api/imports": report(8, 1, true, ["Un movimiento con importe 0"]),
    });
    renderWithApi(<Import />, api);
    await screen.findByRole("option", { name: "MyInvestor cuenta" });
    fireEvent.change(screen.getByLabelText("Cuenta"), { target: { value: "myinvestor" } });
    fireEvent.change(screen.getByLabelText("Fichero del extracto"), {
      target: { files: [file()] },
    });
    const rep = await screen.findByTestId("report");
    expect(rep.textContent).toContain("8 nuevos");
    expect(rep.textContent).toContain("1 ya estaba");
    expect(rep.textContent).toContain("1 ignorados");
    expect(rep.textContent).toContain("Un movimiento con importe 0");
    const form = calls.find((c) => c.key === "POST /api/imports")?.body as FormData;
    expect(form.get("accountId")).toBe("myinvestor");
    expect((form.get("file") as File).name).toBe("movs.csv");
  });

  it("reimportar enseña 0 nuevos", async () => {
    const { api } = fakeApi({
      "GET /api/accounts": accounts,
      "POST /api/imports": report(0, 10, false),
    });
    renderWithApi(<Import />, api);
    fireEvent.change(screen.getByLabelText("Fichero del extracto"), {
      target: { files: [file()] },
    });
    expect((await screen.findByTestId("report")).textContent).toContain("0 nuevos");
    expect(screen.getByText(/ya se había importado/)).toBeTruthy();
  });

  it("un fichero no reconocido enseña el mensaje del servidor", async () => {
    const { api } = fakeApi({
      "GET /api/accounts": accounts,
      "POST /api/imports": new Error("Ningún lector reconoce este formato"),
    });
    renderWithApi(<Import />, api);
    fireEvent.change(screen.getByLabelText("Fichero del extracto"), {
      target: { files: [file()] },
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Ningún lector reconoce este formato",
    );
  });

  it("también acepta arrastrar el fichero", async () => {
    const { api, calls } = fakeApi({
      "GET /api/accounts": accounts,
      "POST /api/imports": new Error("x"),
    });
    const { container } = renderWithApi(<Import />, api);
    const zone = container.querySelector(".drop") as HTMLElement;
    fireEvent.dragOver(zone);
    expect(zone.className).toContain("over");
    fireEvent.drop(zone, { dataTransfer: { files: [file()] } });
    await screen.findByRole("alert");
    expect(calls.some((c) => c.key === "POST /api/imports")).toBe(true);
  });
});

describe("lo de antes del inicio (encargo 018)", () => {
  it("se dice en llano, sin aviso", async () => {
    const r = report(2, 0, true);
    const { api } = fakeApi({
      "GET /api/accounts": accounts,
      "POST /api/imports": {
        ...r,
        accounts: [{ ...r.accounts[0], ignoredCount: 12, openingDate: "2026-11-01" }],
      },
    });
    renderWithApi(<Import />, api);
    await screen.findByRole("option", { name: "MyInvestor cuenta" });
    fireEvent.change(screen.getByLabelText("Fichero del extracto"), {
      target: { files: [file()] },
    });
    const note = await screen.findByTestId("antes-del-inicio");
    expect(note.textContent).toBe(
      "MyInvestor cuenta: 12 movimientos de antes del 1 de noviembre de 2026 no se han traído porque ya están dentro del saldo de inicio.",
    );
    expect(screen.queryByText(/⚠/)).toBeNull();
  });
});

describe("mientras sube y al terminar (encargo 024)", () => {
  it("dos ficheros seguidos son una sola petición, y se dice que está subiendo", async () => {
    const { api, calls } = fakeApi({
      "GET /api/accounts": accounts,
      "POST /api/imports": () => new Promise(() => {}),
    });
    const { container } = renderWithApi(<Import />, api);
    const zone = container.querySelector(".drop") as HTMLElement;
    const drop = () => fireEvent.drop(zone, { dataTransfer: { files: [file()] } });
    // En el mismo lote de React: el estado aún no se ha pintado, bloquea el `ref`.
    act(() => {
      drop();
      drop();
    });
    drop();
    expect(calls.filter((c) => c.key === "POST /api/imports")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toContain("Subiendo movs.csv");
    expect((screen.getByLabelText("Fichero del extracto") as HTMLInputElement).disabled).toBe(true);
  });

  const subir = async (routes: Record<string, unknown>) => {
    const f = fakeApi({ "GET /api/accounts": accounts, ...routes });
    renderWithApi(<Import />, f.api);
    fireEvent.change(screen.getByLabelText("Fichero del extracto"), {
      target: { files: [file()] },
    });
    await screen.findByTestId("report");
    return f;
  };

  it("«Ver los nuevos», «Decidir N» con la cola y los traspasos enlazados", async () => {
    await subir({
      "POST /api/imports": report(8, 1, true),
      "GET /api/review": { total: 5, decisions: 9 },
    });
    expect(screen.getByRole("link", { name: "Ver los nuevos" }).getAttribute("href")).toBe(
      "#/movimientos?cuenta=myinvestor",
    );
    expect((await screen.findByRole("link", { name: "Decidir 5" })).getAttribute("href")).toBe(
      "#/movimientos?decidir=1",
    );
    expect(
      screen.getByRole("link", { name: "2 posibles traspasos por confirmar" }).getAttribute("href"),
    ).toBe("#/movimientos?decidir=1");
  });

  it("sin nada nuevo ni por decidir, no ofrece ningún paso", async () => {
    const { calls } = await subir({
      "POST /api/imports": { ...report(0, 10, false), transfersProposed: 0 },
      "GET /api/review": { total: 0, decisions: 0 },
    });
    await waitFor(() => expect(calls.some((c) => c.key === "GET /api/review")).toBe(true));
    expect(screen.queryByRole("link", { name: /Ver los nuevos|Decidir|traspaso/ })).toBeNull();
  });
});
