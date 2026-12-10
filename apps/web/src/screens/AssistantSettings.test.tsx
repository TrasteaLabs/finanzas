// @vitest-environment jsdom
/** Sección «Asistente» de los ajustes (encargo 009, P2; H9): escribir, guardar y ver lo que verá Claude. */
import type { AssistantProfile } from "@finanzas/schema";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { SeccionAsistente } from "./AssistantSettings";

const generated: AssistantProfile["generated"] = {
  accounts: [{ name: "Cuenta de ejemplo", type: "ASSET" }],
  loans: [],
  fund: null,
  pias: null,
  home: null,
  paydayDay: 28,
  billsCount: 2,
  dataFrom: "2025-01-01",
  lastMovementOn: "2026-11-01",
};

const profile = (written: string | null): AssistantProfile => ({
  written,
  updatedAt: written === null ? null : "2026-11-02T09:00:00.000Z",
  generated,
  text: `Perfil del usuario a 2026-11-02.\n\nLo que ha escrito el usuario:\n${written ?? "El usuario no ha escrito nada sobre sí mismo."}\n\nLo que tiene (sin cifras: pídelas con las herramientas):\n- Cuentas: Cuenta de ejemplo (dinero).`,
});

const area = () => screen.findByRole("textbox", { name: "Lo que quieres que sepa Claude" });
const preview = () => screen.getByRole("region", { name: "Esto es lo que verá Claude" });

describe("Sección Asistente", () => {
  it("carga: enseña lo escrito, el contador y el texto exacto que verá Claude", async () => {
    const { api } = fakeApi({ "GET /api/assistant/profile": profile("Cobro a final de mes.") });
    renderWithApi(<SeccionAsistente />, api);
    expect((await area()) as HTMLTextAreaElement).toHaveProperty("value", "Cobro a final de mes.");
    expect(screen.getByText("21 / 2.000")).toBeTruthy();
    expect(preview().textContent).toBe(profile("Cobro a final de mes.").text);
    expect(screen.getByRole("heading", { name: "Esto es lo que verá Claude" })).toBeTruthy();
  });

  it("escribir y guardar manda { written } y la vista previa cambia", async () => {
    const { api, calls } = fakeApi({
      "GET /api/assistant/profile": profile(null),
      "PUT /api/assistant/profile": (b: unknown) => profile((b as { written: string }).written),
    });
    renderWithApi(<SeccionAsistente />, api);
    expect(await screen.findByText(/El usuario no ha escrito nada/)).toBeTruthy();
    await userEvent.type(await area(), "Soy autónomo.");
    expect(screen.getByText("13 / 2.000")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Guardar lo del asistente" }));
    await screen.findByText("Guardado");
    expect(calls.find((c) => c.key === "PUT /api/assistant/profile")?.body).toEqual({
      written: "Soy autónomo.",
    });
    expect(preview().textContent).toContain("Soy autónomo.");
    expect(preview().textContent).not.toContain("no ha escrito nada");
  });

  it("2.001 caracteres: la frase y no manda nada; con 2.000 sí", async () => {
    const { api, calls } = fakeApi({
      "GET /api/assistant/profile": profile(null),
      "PUT /api/assistant/profile": (b: unknown) => profile((b as { written: string }).written),
    });
    renderWithApi(<SeccionAsistente />, api);
    const box = await area();
    fireEvent.change(box, { target: { value: "a".repeat(2001) } });
    expect(screen.getByText("Como mucho 2.000 caracteres.")).toBeTruthy();
    expect(screen.getByText("2.001 / 2.000")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Guardar lo del asistente" }));
    expect(calls.filter((c) => c.key.startsWith("PUT"))).toHaveLength(0);
    fireEvent.change(box, { target: { value: "a".repeat(2000) } });
    expect(screen.queryByText("Como mucho 2.000 caracteres.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Guardar lo del asistente" }));
    await screen.findByText("Guardado");
    expect(calls.filter((c) => c.key.startsWith("PUT"))).toHaveLength(1);
  });

  it("si al guardar la API falla: la frase y «Reintentar» vuelve a mandar", async () => {
    let fail = true;
    const { api, calls } = fakeApi({
      "GET /api/assistant/profile": profile(null),
      "PUT /api/assistant/profile": (b: unknown) => {
        if (fail) {
          fail = false;
          return new Error("No se pudo guardar");
        }
        return profile((b as { written: string }).written);
      },
    });
    renderWithApi(<SeccionAsistente />, api);
    await userEvent.type(await area(), "Hola");
    await userEvent.click(screen.getByRole("button", { name: "Guardar lo del asistente" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No se pudo guardar");
    await userEvent.click(
      within(alert.parentElement as HTMLElement).getByRole("button", { name: "Reintentar" }),
    );
    await screen.findByText("Guardado");
    expect(calls.filter((c) => c.key.startsWith("PUT"))).toHaveLength(2);
  });

  it("si no carga: la causa y «Reintentar» vuelve a pedir", async () => {
    let fail = true;
    const { api, calls } = fakeApi({
      "GET /api/assistant/profile": () => {
        if (fail) {
          fail = false;
          return new Error("Sin conexión");
        }
        return profile(null);
      },
    });
    renderWithApi(<SeccionAsistente />, api);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Sin conexión");
    await userEvent.click(
      within(alert.parentElement as HTMLElement).getByRole("button", { name: "Reintentar" }),
    );
    await area();
    expect(calls.filter((c) => c.key === "GET /api/assistant/profile")).toHaveLength(2);
  });

  it("«Volver al valor por defecto» vacía el texto (sin guardar hasta pulsar Guardar)", async () => {
    const { api, calls } = fakeApi({ "GET /api/assistant/profile": profile("Algo") });
    renderWithApi(<SeccionAsistente />, api);
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Volver al valor por defecto: Lo que sabe Claude de ti",
      }),
    );
    expect(((await area()) as HTMLTextAreaElement).value).toBe("");
    expect(calls.filter((c) => c.key.startsWith("PUT"))).toHaveLength(0);
  });
});
