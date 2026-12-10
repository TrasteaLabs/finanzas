import { describe, expect, it } from "vitest";
import { type BankConnector, BankConnectorError } from "./connector";

describe("BankConnector", () => {
  it("un conector falso cumple la interfaz", async () => {
    const fake: BankConnector = {
      listAspsps: async () => [{ name: "BBVA", country: "ES", maxConsentDays: 180 }],
      startAuth: async () => ({ url: "https://banco.example/auth" }),
      completeAuth: async () => ({
        sessionId: "s",
        status: "AUTHORIZED",
        validUntil: "2027-05-04T07:00:00.000Z",
        accounts: [{ uid: "u", iban: "ES0000000000000000000000", name: null, currency: "EUR" }],
      }),
      getSession: async () => {
        throw new BankConnectorError("El permiso del banco ha caducado", "SESSION_EXPIRED");
      },
      deleteSession: async () => undefined,
      fetchTransactions: async () => ({ transactions: [] }),
      fetchBalance: async () => ({ amountCents: 100, date: "2026-11-05", type: "CLBD" }),
    };
    expect((await fake.completeAuth("c")).accounts).toHaveLength(1);
    const error = await fake.getSession("s").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BankConnectorError);
    expect(error).toMatchObject({ name: "BankConnectorError", kind: "SESSION_EXPIRED" });
  });
});
