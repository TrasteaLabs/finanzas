/**
 * Cargando: filas del tamaño de lo que viene, con un latido suave; nada de «Cargando…» a la vista
 * (el texto queda para el lector de pantalla).
 */
export function Esqueleto({ filas = 3 }: { filas?: number }) {
  return (
    <div className="esqueleto" aria-busy="true">
      <span className="sr-only">Cargando los datos</span>
      {Array.from({ length: filas }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: filas iguales, sin datos
        <div key={i} className="esq" aria-hidden="true" />
      ))}
    </div>
  );
}
