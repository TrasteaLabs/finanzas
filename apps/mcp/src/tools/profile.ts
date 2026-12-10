/**
 * `get_profile` (encargo 009, P2; H9, H11): lo que Claude debe saber del usuario al empezar. La API
 * ya lo da escrito (`text`): aquí solo se devuelve ese texto, tal cual, no un JSON. La parte escrita
 * la pone el usuario desde la web; la generada solo lleva estructura, sin importes.
 */
import { AssistantProfile } from "@finanzas/schema";
import { z } from "zod";
import type { ToolSpec } from "./spec";

export const profileTools: readonly ToolSpec[] = [
  {
    name: "get_profile",
    title: "Perfil del usuario",
    description:
      "Quién es el usuario y qué tiene (cuentas, préstamos, fondo, nómina), con lo que él mismo ha escrito. Sin cifras. Llámala al empezar a hablar de finanzas.",
    input: z.strictObject({}),
    readOnly: true,
    run: async (api) => (await api.get("/api/assistant/profile", AssistantProfile)).text,
  },
];
