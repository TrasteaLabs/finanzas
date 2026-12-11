import { textoSinConexion } from "@finanzas/panel";
import { comprobarServidor, useConexion } from "../conexion";
import { Banda } from "./Banda";
import { Pildora } from "./Pildora";

/**
 * Sin servidor (019): la banda que dice que lo que se ve es lo último guardado y de cuándo. Se va
 * sola cuando el servidor vuelve a contestar (se le pregunta cada 15 s); «Reintentar» pregunta ya.
 */
export function BandaSinConexion({ now = () => new Date() }: { now?: () => Date }) {
  const estado = useConexion();
  if (!estado.offline) return null;
  return (
    <Banda
      icono="cloud_off"
      amarilla
      accion={
        <Pildora mini onClick={() => void comprobarServidor()}>
          Reintentar
        </Pildora>
      }
    >
      <span data-testid="sin-conexion">{textoSinConexion(estado.desde, now())}</span>
    </Banda>
  );
}
