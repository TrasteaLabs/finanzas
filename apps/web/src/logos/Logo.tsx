import { initialOf, marcaDe } from "@finanzas/panel";

/**
 * El logo de un recibo o comercio (encargo 014). Si el nombre es el de una marca conocida, su
 * logo empaquetado (simple-icons, CC0) con su color sobre fondo blanco; si no, un círculo con la
 * inicial y, si se sabe, el color de su categoría en la gráfica (`s0`…`s4`). Nada se pide a internet.
 */
export function Logo({ name, tono }: { name: string; tono?: string | undefined }) {
  const marca = marcaDe(name);
  if (marca) {
    return (
      <span className="logo marca" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill={`#${marca.hex}`} focusable="false">
          <title>{marca.title}</title>
          <path d={marca.path} />
        </svg>
      </span>
    );
  }
  return (
    <span className={tono ? `logo ini ${tono}` : "logo ini"} aria-hidden="true">
      {initialOf(name)}
    </span>
  );
}
