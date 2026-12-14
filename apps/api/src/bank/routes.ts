/**
 * Rutas del banco (4c):
 * - `GET /api/bank/status`, `POST /api/bank/:aspsp/authorize`, `DELETE /api/bank/:aspsp` (con
 *   token, como todo `/api`).
 * - `GET /enable-banking/callback`, fuera de `/api` y sin token: solo vale un `state` de un solo
 *   uso. Si la autorización empezó en el móvil redirige a `finanzas://banco`; si no, pinta una
 *   página.
 * - `POST /api/bank/sync` (4d): «Sincronizar ahora», con las cabeceras de usuario presente
 *   (`Psu-Ip-Address` y `Psu-User-Agent` del cliente); 429 si la anterior fue hace < 10 min.
 * - 021: `GET /api/bank/aspsps?country=ES` (la lista de bancos), `POST /api/bank/connect` (una
 *   conexión nueva) y `POST /api/bank/:aspsp/accounts/:ref/link` (asociar una cuenta sin pareja).
 */
import {
  AspspId,
  BankAspspsResponse,
  type BankAuthFailure,
  BankAuthorizeRequest,
  BankAuthorizeResponse,
  BankConnectRequest,
  BankCountry,
  BankLinkRequest,
  BankStatusResponse,
  BankSyncResponse,
  OkResponse,
} from "@finanzas/schema/api";
import type { Context, Hono } from "hono";
import { invalid } from "../books/errors";
import type { PsuContext } from "./connector";
import type { BankService, CallbackOutcome } from "./service";
import type { BankSync } from "./sync";

export const CALLBACK_PATH = "/enable-banking/callback";
export const APP_RETURN_URL = "finanzas://banco";

const FAILURE_TEXT: Record<BankAuthFailure, string> = {
  CANCELLED: "Has cancelado la autorización en el banco. No se ha cambiado nada.",
  STATE_INVALID:
    "Este enlace de vuelta no es válido o ya se usó. Empieza otra vez desde la app o la web.",
  STATE_EXPIRED:
    "Han pasado más de 15 minutos desde que empezaste. Empieza otra vez desde la app o la web.",
  BANK_ERROR:
    "El banco o Enable Banking dieron un error al terminar. Prueba otra vez en unos minutos.",
  NOT_CONFIGURED: "El servidor no tiene configurado Enable Banking.",
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function page(title: string, message: string): string {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5}</style>
</head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></body></html>`;
}

function callbackResponse(c: Context, outcome: CallbackOutcome): Response {
  // La URL del callback lleva el `code`: que no la guarde nada intermedio.
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  if (outcome.client === "MOBILE") {
    const query = outcome.ok ? "ok=1" : `ok=0&motivo=${outcome.reason}`;
    return c.redirect(`${APP_RETURN_URL}?${query}`, 302);
  }
  if (outcome.ok) {
    return c.html(page("Listo", `${outcome.bankName} conectado. Puedes cerrar esta pestaña.`));
  }
  return c.html(page("No se pudo conectar", FAILURE_TEXT[outcome.reason]), 400);
}

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw invalid("El cuerpo de la petición no es JSON válido.");
  }
}

function aspspParam(c: Context): string {
  const result = AspspId.safeParse(c.req.param("aspsp"));
  if (!result.success) throw invalid("Banco no válido: va en minúsculas, p. ej. bbva.");
  return result.data;
}

/**
 * Usuario presente: la IP del cliente (la primera de `X-Forwarded-For` si pasa por el proxy de
 * Tailscale, o la del socket) y su `User-Agent`. Sin IP no se mandan: cuenta como sin usuario.
 */
function psuContext(
  c: Context,
  remoteAddress: (c: Context) => string | undefined,
): PsuContext | undefined {
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  const ipAddress = forwarded || remoteAddress(c);
  if (!ipAddress) return undefined;
  return { ipAddress, userAgent: c.req.header("user-agent")?.slice(0, 256) || "finanzas" };
}

export function registerBankRoutes(
  app: Hono,
  bank: BankService,
  sync: BankSync,
  remoteAddress: (c: Context) => string | undefined = () => undefined,
): void {
  app.get("/api/bank/status", (c) => c.json(BankStatusResponse.parse(bank.status())));

  app.get("/api/bank/aspsps", async (c) => {
    const country = BankCountry.safeParse(c.req.query("country") ?? "ES");
    if (!country.success) throw invalid("País no válido: dos letras en mayúsculas, p. ej. ES.");
    return c.json(BankAspspsResponse.parse(await bank.listBanks(country.data)));
  });

  app.post("/api/bank/connect", async (c) => {
    const request = BankConnectRequest.safeParse(await jsonBody(c));
    if (!request.success) throw invalid("Petición no válida: falta el banco, el país o client.");
    return c.json(BankAuthorizeResponse.parse(await bank.connect(request.data)));
  });

  app.post("/api/bank/:aspsp/accounts/:ref/link", async (c) => {
    const aspsp = aspspParam(c);
    const request = BankLinkRequest.safeParse(await jsonBody(c));
    if (!request.success) throw invalid("Petición no válida: accountId es una cuenta o null.");
    bank.linkAccount(aspsp, c.req.param("ref") ?? "", request.data.accountId);
    return c.json(OkResponse.parse({ ok: true }));
  });

  app.post("/api/bank/:aspsp/authorize", async (c) => {
    const aspsp = aspspParam(c);
    const request = BankAuthorizeRequest.safeParse(await jsonBody(c));
    if (!request.success) throw invalid("Petición no válida: client tiene que ser MOBILE o WEB.");
    const result = await bank.authorize(aspsp, request.data.client);
    return c.json(BankAuthorizeResponse.parse(result));
  });

  app.post("/api/bank/sync", async (c) => {
    const run = await sync.run("MANUAL", psuContext(c, remoteAddress));
    return c.json(BankSyncResponse.parse({ run }));
  });

  app.delete("/api/bank/:aspsp", async (c) => {
    await bank.disconnect(aspspParam(c));
    return c.json(OkResponse.parse({ ok: true }));
  });

  app.get(CALLBACK_PATH, async (c) =>
    callbackResponse(c, await bank.handleCallback(c.req.query())),
  );
}
