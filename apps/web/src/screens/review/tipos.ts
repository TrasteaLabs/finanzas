import type {
  ConfirmExactTransfersResponse,
  IgnoreResponse,
  OkResponse,
  ReviewEntryResponse,
  TransferResponse,
} from "@finanzas/schema/api";

/** Lanza una acción de la pantalla (pone `busy`, recarga la cola y enseña el texto que devuelve). */
export type Act = (run: () => Promise<unknown>) => Promise<void>;

/** POST sin cuerpo que valida la respuesta con `schema` y avisa con `text`. */
export type Post = (
  path: string,
  schema:
    | typeof ReviewEntryResponse
    | typeof IgnoreResponse
    | typeof TransferResponse
    | typeof OkResponse
    | typeof ConfirmExactTransfersResponse,
  text: string,
) => Promise<void>;
