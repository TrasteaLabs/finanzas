import { cleanup, type RenderResult, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach } from "vitest";
import { ApiProvider } from "./ApiContext";
import type { Api } from "./api";

afterEach(cleanup);

/**
 * Api falsa: `routes` responde por "MÉTODO ruta" (sin consulta); no valida con esquemas. En un
 * GET, el `body` de la llamada es la consulta (`{ month: "2026-10" }`).
 */
export function fakeApi(routes: Record<string, unknown>) {
  const calls: { key: string; body?: unknown }[] = [];
  const answer = (key: string, body?: unknown) => {
    calls.push({ key, body });
    const r = routes[key];
    if (r === undefined) return Promise.reject(new Error(`Ruta sin simular: ${key}`));
    const v = typeof r === "function" ? (r as (b: unknown) => unknown)(body) : r;
    return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
  };
  const api = {
    get: (path: string, _s: unknown, query?: unknown) => answer(`GET ${path}`, query),
    send: (method: string, path: string, _s: unknown, body?: unknown) =>
      answer(`${method} ${path}`, body),
    upload: (path: string, _s: unknown, form: FormData) => answer(`POST ${path}`, form),
  } as unknown as Api;
  return { api, calls };
}

export function renderWithApi(ui: ReactElement, api: Api): RenderResult {
  return render(<ApiProvider value={api}>{ui}</ApiProvider>);
}
