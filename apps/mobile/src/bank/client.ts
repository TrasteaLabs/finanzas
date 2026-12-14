import {
  AccountsResponse,
  BankAspspsResponse,
  BankAuthorizeResponse,
  BankStatusResponse,
  BankSyncResponse,
  OkResponse,
} from "@finanzas/schema/api";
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
    /** La lista de bancos de Enable Banking de un país (021). */
    aspsps: (country: string) =>
      call("GET", `/api/bank/aspsps?country=${encodeURIComponent(country)}`, BankAspspsResponse),
    /** Una conexión nueva con un banco de la lista (021). */
    connectNew: (bank: { name: string; country: string; label?: string }) =>
      call("POST", "/api/bank/connect", BankAuthorizeResponse, {
        body: { client: "MOBILE", ...bank },
      }),
    /** Asocia una cuenta del banco sin pareja a una del libro, o la desasocia con `null` (021). */
    link: (aspsp: string, ref: string, accountId: string | null) =>
      call(
        "POST",
        `/api/bank/${encodeURIComponent(aspsp)}/accounts/${encodeURIComponent(ref)}/link`,
        OkResponse,
        { body: { accountId } },
      ),
    /** Las cuentas del libro, para elegir con cuál asociar. */
    accounts: () => call("GET", "/api/accounts", AccountsResponse),
  };
}

export type BankApi = ReturnType<typeof createBankClient>;
