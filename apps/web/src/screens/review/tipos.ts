import type {
  ConfirmExactTransfersResponse,
  IgnoreResponse,
  OkResponse,
  ReviewEntryResponse,
  TransferResponse,
} from "@finanzas/schema/api";

/** Lo que se dice al acabar y, si se puede deshacer, con qué (`undo` de la respuesta, 023). */
export interface Hecho {
  texto: string;
  undo: string | undefined;
}

/**
 * Lanza una acción de la pantalla (pone `busy`, recarga la cola y enseña el texto que devuelve). Si
 * devuelve un `Hecho` que se puede deshacer, el aviso lleva «Deshacer».
 */
export type Act = (run: () => Promise<Hecho | string | undefined>) => Promise<void>;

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
