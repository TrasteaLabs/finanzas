import type { ReactNode } from "react";
import { texto, useTema } from "../../cristal";

/** Las tintas del tema de dentro de la hoja (oscuro): `texto(useTema())` fuera de ella saldría claro sobre verde. */
export function ConTinta({ children }: { children: (tx: ReturnType<typeof texto>) => ReactNode }) {
  return <>{children(texto(useTema()))}</>;
}
