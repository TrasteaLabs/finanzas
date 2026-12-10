import { RecorderNotification } from "@finanzas/schema";
import { z } from "zod";

export { RecorderNotification };

/** Formato que exporta la grabadora (`apps/mobile`), versión 1. */
export const RECORDER_FORMAT = "finanzas-grabadora";
export const RECORDER_VERSION = 1;

const Envelope = z.object({
  format: z.string(),
  version: z.number(),
  exportedAt: z.string().optional(),
  notifications: z.unknown(),
});

/**
 * Valida un fichero de la grabadora (texto JSON o ya leído) y devuelve sus notificaciones
 * tipadas. Lanza un error en español si el formato, la versión o la lista no son los esperados.
 */
export function parseRecorderExport(input: unknown): RecorderNotification[] {
  let data = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error("El fichero de la grabadora no es un JSON válido");
    }
  }
  const envelope = Envelope.safeParse(data);
  if (!envelope.success || envelope.data.format !== RECORDER_FORMAT) {
    throw new Error(`No es un fichero de la grabadora (se esperaba format "${RECORDER_FORMAT}")`);
  }
  if (envelope.data.version !== RECORDER_VERSION) {
    throw new Error(
      `Versión ${envelope.data.version} de la grabadora no soportada (solo la ${RECORDER_VERSION})`,
    );
  }
  const list = z.array(RecorderNotification).safeParse(envelope.data.notifications);
  if (!list.success) {
    throw new Error(`Lista de notificaciones inválida: ${z.prettifyError(list.error)}`);
  }
  return list.data;
}
