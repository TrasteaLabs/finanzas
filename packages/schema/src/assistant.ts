/**
 * Perfil del asistente (encargo 009, P2; H9, H10, H11): lo que Claude sabe de ti al empezar.
 * Una parte la escribe el usuario (≤ 2.000 caracteres) y otra la calcula el servidor al pedirla,
 * solo con estructura: nunca importes ni identificadores. (Sin importar `AccountType` de index: sería
 * un ciclo; las cuentas propias solo son ASSET o LIABILITY.)
 */
import { z } from "zod";

export const PROFILE_MAX_CHARS = 2_000;

/** Lo que manda la web al guardar. Vacío vale (borra la parte escrita). */
export const AssistantProfilePut = z.strictObject({
  written: z.string().max(PROFILE_MAX_CHARS, "Como mucho 2.000 caracteres."),
});
export type AssistantProfilePut = z.infer<typeof AssistantProfilePut>;

/** La parte generada: solo estructura, sin importes ni identificadores. */
export const GeneratedProfile = z.object({
  accounts: z.array(z.object({ name: z.string(), type: z.enum(["ASSET", "LIABILITY"]) })),
  loans: z.array(
    z.object({
      name: z.string(),
      closed: z.boolean(),
      monthsLeft: z.int().min(0),
      sharePct: z.int().min(1).max(100),
      securesHome: z.boolean(),
      rateChanges: z.int().min(0),
    }),
  ),
  fund: z
    .object({ contributionWeekday: z.int().min(1).max(7).nullable(), paused: z.boolean() })
    .nullable(),
  pias: z.object({ asOf: z.iso.date().nullable() }).nullable(),
  home: z.object({ asOf: z.iso.date().nullable() }).nullable(),
  paydayDay: z.int().min(1).max(31).nullable(),
  billsCount: z.int().min(0),
  dataFrom: z.iso.date().nullable(),
  lastMovementOn: z.iso.date().nullable(),
});
export type GeneratedProfile = z.infer<typeof GeneratedProfile>;

export const AssistantProfile = z.object({
  written: z.string().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  generated: GeneratedProfile,
  /** El texto exacto que Claude recibe con `get_profile` y que la web enseña. */
  text: z.string(),
});
export type AssistantProfile = z.infer<typeof AssistantProfile>;
