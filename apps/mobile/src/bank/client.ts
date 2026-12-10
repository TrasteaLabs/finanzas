import { BankAuthorizeResponse, BankStatusResponse, BankSyncResponse } from "@finanzas/schema/api";
import { type ClientConfig, createCaller } from "../http";

/** Cliente de `/api/bank/*`: cada respuesta se valida con los contratos de `@finanzas/schema/api`. */
export function createBankClient(config: ClientConfig) {
  const call = createCaller(config);
  return {
    status: () => call("GET", "/api/bank/status", BankStatusResponse),
    /** Pide la URL del banco para abrir en Custom Tabs; `MOBILE` hace que el callback vuelva a la app. */
    authorize: (aspsp: string) =>
      call("POST", `/api/bank/${encodeURIComponent(aspsp)}/authorize`, BankAuthorizeResponse, {
        body: { client: "MOBILE" },
      }),
    sync: () => call("POST", "/api/bank/sync", BankSyncResponse),
  };
}

export type BankApi = ReturnType<typeof createBankClient>;
