/**
 * Aplicación HTTP (Hono). Se prueba con `app.request()` sin abrir puertos.
 *
 * - `GET /health` sin token.
 * - Todo `/api/*` exige `Authorization: Bearer <token>`, comparado en tiempo constante (R24).
 * - Errores en JSON `{ error }` en español; un `/api/...` desconocido da 404 JSON.
 * - El resto de rutas GET sirve la web construida, con vuelta a `index.html`.
 * - Los logs llevan método, ruta (sin consulta), estado y duración: nunca cabeceras ni cuerpos
 *   (R22).
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { NotificationTemplate } from "@finanzas/parsers/notifications";
import { type ApiError, HealthResponse } from "@finanzas/schema/api";
import { type Context, Hono } from "hono";
import { DEFAULT_REDIRECT_URL } from "../bank/config";
import { BankConnectorError } from "../bank/connector";
import { registerBankRoutes } from "../bank/routes";
import { BankService } from "../bank/service";
import { BankSync } from "../bank/sync";
import { BooksError } from "../books/errors";
import { type Db, schemaVersion } from "../db/db";
import { ImportError, UnreadableStatementError } from "../import/importer";
import type { Manifest } from "../import/manifest";
import { registerRoutes } from "./routes";
import { serveWeb } from "./static";

export interface AppDeps {
  db: Db;
  token: string;
  /**
   * Token del asistente MCP (encargo 001, P3; regla 16): solo vale para leer (`GET /api/*`) y
   * para crear propuestas (`POST /api/proposals/category|flag|rule`). Sin él, solo hay un token.
   */
  mcpToken?: string | undefined;
  manifest?: Manifest | undefined;
  /** Carpeta de la web construida (`apps/web/dist`); sin ella no se sirve la web. */
  webRoot?: string | undefined;
  /** Destino de los logs (una línea por petición). Por defecto, ninguno. */
  log?: ((line: string) => void) | undefined;
  /** Instante actual (ISO). Por defecto, el reloj del sistema. */
  now?: (() => string) | undefined;
  /** Generador de ids de reglas. Por defecto, `rule_<uuid>`. */
  newId?: (() => string) | undefined;
  /** Plantillas de notificaciones (los tests inyectan otras). Por defecto, las de `parsers`. */
  templates?: readonly NotificationTemplate[] | undefined;
  /** Banco (Enable Banking). Por defecto, uno sin configurar (`NOT_CONFIGURED`). */
  bank?: BankService | undefined;
  /** Sincronización (4d). Por defecto, la de `bank`. */
  bankSync?: BankSync | undefined;
  /** IP del cliente para las cabeceras de usuario presente (el servidor la saca del socket). */
  remoteAddress?: ((c: Context) => string | undefined) | undefined;
}

const STATUS = { invalid: 400, "not-found": 404, conflict: 409, "too-many": 429 } as const;

/** Errores esperados → código HTTP con su mensaje; el resto es un 500 sin detalles. */
function expectedStatus(err: Error): 400 | 404 | 409 | 422 | 429 | 502 | undefined {
  if (err instanceof BooksError) return STATUS[err.kind];
  // El banco o Enable Banking fallaron; el mensaje ya está en lenguaje llano y sin secretos.
  if (err instanceof BankConnectorError) return 502;
  if (err instanceof ImportError) return 400;
  if (err instanceof UnreadableStatementError) return 422;
  return undefined;
}

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/** Compara el token en tiempo constante (se comparan los SHA-256: misma longitud siempre). */
export function makeTokenCheck(token: string): (header: string | undefined) => boolean {
  const expected = digest(token);
  return (header) => {
    const match = /^Bearer (\S+)$/.exec(header ?? "");
    const given = digest(match?.[1] ?? "");
    return timingSafeEqual(given, expected) && match !== null;
  };
}

const error = (message: string): ApiError => ({ error: message });

/** Lo único que puede escribir el token del MCP: crear propuestas (nunca aceptarlas). */
const MCP_WRITABLE = /^\/api\/proposals\/(category|flag|rule)$/;
/** Simular una amortización es un cálculo sin efectos (encargo 009, H6): el único POST de préstamos permitido. */
const MCP_SIMULATE = /^\/api\/loans\/[^/]+\/simulate$/;

/** ¿Puede el token del MCP hacer esta petición? Leer, sí; escribir, solo proponer (R16). */
export const mcpAllowed = (method: string, path: string): boolean =>
  method === "GET" ||
  method === "HEAD" ||
  (method === "POST" && (MCP_WRITABLE.test(path) || MCP_SIMULATE.test(path)));

export function createApp(deps: AppDeps): Hono {
  const { db } = deps;
  const log = deps.log ?? (() => {});
  const tokenOk = makeTokenCheck(deps.token);
  const mcpTokenOk = deps.mcpToken ? makeTokenCheck(deps.mcpToken) : () => false;
  const app = new Hono();

  app.use("*", async (c, next) => {
    const start = performance.now();
    await next();
    log(`${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - start)}ms`);
  });

  app.get("/health", (c) =>
    c.json(HealthResponse.parse({ ok: true, schemaVersion: schemaVersion(db) })),
  );

  app.use("/api/*", async (c, next) => {
    const header = c.req.header("authorization");
    if (!tokenOk(header) && mcpTokenOk(header)) {
      if (!mcpAllowed(c.req.method, c.req.path)) {
        return c.json(
          error(
            "El asistente solo puede leer y proponer: esto lo tiene que hacer el usuario desde la web o el móvil.",
          ),
          403,
        );
      }
    } else if (!tokenOk(header)) {
      c.header("WWW-Authenticate", "Bearer");
      return c.json(error("Falta el token de acceso o no es válido."), 401);
    }
    await next();
  });

  const now = deps.now ?? (() => new Date().toISOString());
  const bank =
    deps.bank ??
    new BankService({
      db,
      connector: undefined,
      redirectUrl: DEFAULT_REDIRECT_URL,
      manifest: deps.manifest,
      now,
    });
  registerBankRoutes(
    app,
    bank,
    deps.bankSync ?? new BankSync({ db, bank, manifest: deps.manifest, now, log }),
    deps.remoteAddress,
  );

  registerRoutes(app, {
    db,
    manifest: deps.manifest,
    now,
    newId: deps.newId ?? (() => `rule_${randomUUID()}`),
    templates: deps.templates,
  });

  app.all("/api/*", (c) => c.json(error(`No existe ${c.req.method} ${c.req.path}.`), 404));

  app.on(["GET", "HEAD"], "*", (c) => {
    const response = deps.webRoot
      ? serveWeb(deps.webRoot, c.req.path, c.req.method === "HEAD")
      : undefined;
    return response ?? c.json(error("No encontrado."), 404);
  });

  app.notFound((c) => c.json(error("No encontrado."), 404));

  app.onError((err, c) => {
    const status = expectedStatus(err);
    if (status !== undefined) return c.json(error(err.message), status);
    // Solo el mensaje: ni la petición ni su cuerpo (R22).
    log(`error en ${c.req.method} ${c.req.path}: ${err.message}`);
    return c.json(error("Error interno del servidor."), 500);
  });

  return app;
}
