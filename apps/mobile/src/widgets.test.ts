import { describe, expect, it, vi } from "vitest";
import { syncWidgets, type WidgetsModule } from "./widgets";

const fake = (overrides: Partial<WidgetsModule> = {}): WidgetsModule => ({
  setConnection: vi.fn(() => true),
  refresh: vi.fn(),
  setPrivate: vi.fn(),
  ...overrides,
});

describe("syncWidgets", () => {
  it("pasa la conexión y pide el refresco, en ese orden", () => {
    const calls: string[] = [];
    const widgets = fake({
      setConnection: vi.fn(() => {
        calls.push("setConnection");
        return true;
      }),
      refresh: vi.fn(() => {
        calls.push("refresh");
      }),
    });
    syncWidgets(widgets, { serverUrl: "https://pc.example.ts.net", token: "abc" }, false);
    expect(widgets.setConnection).toHaveBeenCalledWith("https://pc.example.ts.net", "abc");
    expect(calls).toEqual(["setConnection", "refresh"]);
  });

  it("le pasa el modo privado antes del refresco, puesto o quitado", () => {
    const calls: string[] = [];
    const widgets = fake({
      setPrivate: vi.fn((on: boolean) => {
        calls.push(`setPrivate:${on}`);
      }),
      refresh: vi.fn(() => {
        calls.push("refresh");
      }),
    });
    syncWidgets(widgets, { serverUrl: "x", token: "y" }, true);
    syncWidgets(widgets, { serverUrl: "x", token: "y" }, false);
    expect(calls).toEqual(["setPrivate:true", "refresh", "setPrivate:false", "refresh"]);
  });

  it("un fallo de setPrivate no se propaga", () => {
    const widgets = fake({
      setPrivate: vi.fn(() => {
        throw new Error("módulo roto");
      }),
    });
    expect(() => syncWidgets(widgets, { serverUrl: "x", token: "y" }, true)).not.toThrow();
  });

  it("sin módulo (iOS) no hace nada", () => {
    expect(() => syncWidgets(null, { serverUrl: "x", token: "y" }, false)).not.toThrow();
  });

  it("un fallo del módulo no se propaga", () => {
    const widgets = fake({
      setConnection: vi.fn(() => {
        throw new Error("módulo roto");
      }),
    });
    expect(() => syncWidgets(widgets, { serverUrl: "x", token: "y" }, false)).not.toThrow();
    expect(widgets.refresh).not.toHaveBeenCalled();
  });

  it("con la conexión vacía se la pasa vacía (el módulo borra los datos)", () => {
    const widgets = fake({ setConnection: vi.fn(() => false) });
    syncWidgets(widgets, { serverUrl: "", token: "" }, false);
    expect(widgets.setConnection).toHaveBeenCalledWith("", "");
  });
});
