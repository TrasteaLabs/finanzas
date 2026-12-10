import { AccountsResponse, CategoriesResponse } from "@finanzas/schema/api";
import { CASH_ACCOUNT_ID } from "./cash";

export type CashCategory = { id: string; name: string; kind: "EXPENSE" | "INCOME" };

export type ServerDeps = {
  baseUrl: string;
  token: string;
  fetch: typeof fetch;
  timeoutMs?: number;
};

async function get(deps: ServerDeps, path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 10_000);
  try {
    const response = await deps.fetch(`${deps.baseUrl}${path}`, {
      headers: { authorization: `Bearer ${deps.token}` },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Saldo de la cuenta `efectivo` en el servidor. `null` si no se alcanza; `"NO_ACCOUNT"` si no existe. */
export async function fetchCashBalance(deps: ServerDeps): Promise<number | "NO_ACCOUNT" | null> {
  const parsed = AccountsResponse.safeParse(await get(deps, "/api/accounts"));
  if (!parsed.success) return null;
  const account = parsed.data.accounts.find((a) => a.id === CASH_ACCOUNT_ID);
  return account ? account.balanceCents : "NO_ACCOUNT";
}

/** Categorías de gasto o de ingreso no archivadas, por nombre. `null` si no se alcanza el servidor. */
export async function fetchCategories(deps: ServerDeps): Promise<CashCategory[] | null> {
  const parsed = CategoriesResponse.safeParse(await get(deps, "/api/categories"));
  if (!parsed.success) return null;
  return parsed.data.categories
    .filter((c) => !c.archived)
    .map((c) => ({ id: c.id, name: c.name, kind: c.kind }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}
