/**
 * Manifiesto de importación (`fixtures/inventados/manifest.json`): a qué cuenta va cada fichero
 * y con qué saldo de apertura y fecha. Está versionado en el repo.
 *
 * Regla de oro: el saldo de apertura NO sale del saldo final de `saldos.json` (entonces `--verify`
 * cuadraría siempre). Sale del propio extracto (`extract-first-balance`: saldo posterior del
 * primer movimiento menos su importe) o de un dato independiente (`independent`: un saldo
 * conocido por otra vía, con la nota que lo explica). Si no se conoce (`unknown`, apertura 0),
 * la cuenta tiene que estar excluida de `--verify` con su motivo (`excludeFromVerify`).
 */
import { existsSync, readFileSync } from "node:fs";
import { Cents } from "@finanzas/schema";
import { z } from "zod";

export const OpeningSource = z.strictObject({
  kind: z.enum(["extract-first-balance", "independent", "unknown"]),
  /** De dónde sale el saldo, en lenguaje llano. */
  note: z.string().min(1),
});
export type OpeningSource = z.infer<typeof OpeningSource>;

export const ManifestAccount = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(["ASSET", "LIABILITY"]).default("ASSET"),
  institution: z.string().min(1).optional(),
  iban: z
    .string()
    .regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/)
    .optional(),
  /**
   * Los últimos dígitos del número de cuenta (019): reconocen sus extractos por el nombre del fichero
   * o por la referencia de un Norma 43 cuando no se conoce el IBAN.
   */
  digits: z
    .string()
    .regex(/^\d{4,10}$/)
    .optional(),
  /** Referencia de cuenta en un Norma 43 multicuenta (`banco-oficina-cuenta`). */
  accountRef: z.string().min(1).optional(),
  /** El saldo de apertura es el de la cuenta al empezar este día. */
  openingDate: z.iso.date(),
  openingBalanceCents: Cents,
  openingSource: OpeningSource,
  /**
   * Cuenta que `--verify` no comprueba, con el motivo. Se importa igual, pero su saldo calculado
   * no es fiable hasta que se resuelva.
   */
  excludeFromVerify: z.strictObject({ reason: z.string().min(1) }).optional(),
  /**
   * Formatos de extracto que admite la cuenta (ids de parser: "bbva-cuenta", "bbva-pias"…). Si
   * está, un fichero de otro formato se rechaza: así una descarga que el banco cambió no entra
   * leída con la plantilla de otro producto.
   */
  parsers: z.array(z.string().min(1)).min(1).optional(),
  /**
   * Nombres de los ficheros (sin carpeta) que se importan a esta cuenta. Vacío en una cuenta sin
   * extracto, como `efectivo` (fase 3e).
   */
  files: z.array(z.string().min(1)).default([]),
  /** Tarjetas de la cuenta: una notificación con esos 4 dígitos va a esta cuenta (fase 3b). */
  cards: z
    .array(
      z.strictObject({
        last4: z.string().regex(/^\d{4}$/, "4 dígitos"),
        alias: z.string().min(1).optional(),
      }),
    )
    .optional(),
  /**
   * Apps de Android cuyas notificaciones sin tarjeta son de esta cuenta (p. ej. el Bizum de BBVA,
   * `com.bbva.bbvacontigo`).
   */
  notificationPackages: z.array(z.string().min(1)).optional(),
});
export type ManifestAccount = z.infer<typeof ManifestAccount>;

const ManifestAccountChecked = ManifestAccount.refine(
  (a) => a.openingSource.kind !== "unknown" || a.excludeFromVerify !== undefined,
  { message: "Una apertura desconocida exige excludeFromVerify", path: ["excludeFromVerify"] },
);

export const Manifest = z
  .strictObject({
    version: z.literal(1),
    accounts: z.array(ManifestAccountChecked).min(1),
  })
  .superRefine((m, ctx) => {
    const seen = (values: Array<string | undefined>, what: string) => {
      const set = new Set<string>();
      for (const v of values) {
        if (v === undefined) continue;
        if (set.has(v)) ctx.addIssue({ code: "custom", message: `${what} repetido: ${v}` });
        set.add(v);
      }
    };
    seen(
      m.accounts.map((a) => a.id),
      "id de cuenta",
    );
    seen(
      m.accounts.flatMap((a) => a.files),
      "fichero",
    );
    seen(
      m.accounts.map((a) => a.accountRef),
      "accountRef",
    );
    seen(
      m.accounts.flatMap((a) => (a.cards ?? []).map((c) => c.last4)),
      "tarjeta (últimos 4 dígitos)",
    );
    seen(
      m.accounts.flatMap((a) => a.notificationPackages ?? []),
      "app de notificaciones",
    );
  });
export type Manifest = z.infer<typeof Manifest>;

export function parseManifest(text: string): Manifest {
  return Manifest.parse(JSON.parse(text));
}

export function loadManifest(path: string): Manifest {
  return parseManifest(readFileSync(path, "utf8"));
}

/**
 * `FINANZAS_MANIFEST=none` (o `--manifest none`): sin manifiesto, aunque exista el de desarrollo. Así
 * se prueba de verdad un servidor que solo tiene las cuentas dadas de alta desde la app (018).
 */
export const NO_MANIFEST = "none";

/**
 * El manifiesto de las órdenes de consola: el de `--manifest` (tiene que existir), el de
 * `FINANZAS_MANIFEST` o el de desarrollo si existe; ninguno con `none` o si no hay ninguno (las
 * cuentas salen entonces de la base de datos). Si `FINANZAS_MANIFEST` apunta a un fichero que no
 * existe, se sigue sin él y se avisa, igual que el arranque del servidor en Docker (019).
 */
export function loadManifestOption(
  flag: string | undefined,
  env: string | undefined,
  devPath: string,
  options: { fileExists?: (path: string) => boolean; warn?: (line: string) => void } = {},
): Manifest | undefined {
  const fileExists = options.fileExists ?? existsSync;
  if (flag === NO_MANIFEST) return undefined;
  if (flag !== undefined && flag !== "") return loadManifest(flag);
  if (env === NO_MANIFEST) return undefined;
  if (env !== undefined && env !== "") {
    if (fileExists(env)) return loadManifest(env);
    options.warn?.(
      `Aviso: no existe ${env}; se sigue sin manifiesto, con las cuentas dadas de alta en la web.`,
    );
    return undefined;
  }
  return fileExists(devPath) ? loadManifest(devPath) : undefined;
}

/**
 * Cuenta de una notificación (requisito 5 de 3b): con tarjeta, la que tiene esos 4 dígitos; sin
 * tarjeta, la que declara la app en `notificationPackages`. `undefined` si no se sabe: no se adivina.
 */
export function accountForNotification(
  manifest: Manifest,
  packageName: string,
  last4: string | undefined,
): ManifestAccount | undefined {
  if (last4 !== undefined) {
    return manifest.accounts.find((a) => a.cards?.some((c) => c.last4 === last4));
  }
  return manifest.accounts.find((a) => a.notificationPackages?.includes(packageName));
}

/** Cuenta del manifiesto que recibe este fichero (por su nombre, sin carpeta). */
export function accountForFile(manifest: Manifest, fileName: string): ManifestAccount | undefined {
  return manifest.accounts.find((a) => a.files.includes(fileName));
}
