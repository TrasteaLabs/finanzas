import { describe, expect, it } from "vitest";
import { fetchCashBalance, fetchCategories } from "./server";

const account = (id: string, balanceCents: number) => ({
  id,
  name: id,
  type: "ASSET",
  imported: true,
  balanceCents,
  openingBalanceCents: 0,
  openingDate: "2026-11-04",
  lastMovementDate: null,
});

const json =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status });
const offline: typeof fetch = async () => {
  throw new TypeError("Network request failed");
};
const deps = (fetchImpl: typeof fetch) => ({ baseUrl: "https://pc", token: "t", fetch: fetchImpl });

describe("fetchCashBalance", () => {
  it("devuelve el saldo de la cuenta efectivo", async () => {
    const f = json({ accounts: [account("bbva", 5), account("efectivo", 4200)] });
    expect(await fetchCashBalance(deps(f))).toBe(4200);
  });
  it("sin cuenta efectivo, lo dice", async () => {
    expect(await fetchCashBalance(deps(json({ accounts: [account("bbva", 5)] })))).toBe(
      "NO_ACCOUNT",
    );
  });
  it("sin red, con error o con respuesta rara, null", async () => {
    expect(await fetchCashBalance(deps(offline))).toBeNull();
    expect(await fetchCashBalance(deps(json({}, 401)))).toBeNull();
    expect(await fetchCashBalance(deps(json({ nope: 1 })))).toBeNull();
  });
});

describe("fetchCategories", () => {
  it("quita las archivadas y ordena por nombre", async () => {
    const c = (id: string, name: string, archived = false) => ({
      id,
      name,
      kind: "EXPENSE",
      color: "#aabbcc",
      archived,
    });
    const f = json({ categories: [c("b", "Zapatos"), c("a", "Ocio"), c("x", "Vieja", true)] });
    expect(await fetchCategories(deps(f))).toEqual([
      { id: "a", name: "Ocio", kind: "EXPENSE" },
      { id: "b", name: "Zapatos", kind: "EXPENSE" },
    ]);
  });
  it("sin servidor, null", async () => {
    expect(await fetchCategories(deps(offline))).toBeNull();
  });
});
