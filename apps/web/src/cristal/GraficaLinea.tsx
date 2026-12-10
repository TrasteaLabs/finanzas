import { formatCents, mediaALaDerecha, referenciaLinea, spoken } from "@finanzas/panel";
import { useState } from "react";

export interface PuntoGrafica {
  /** Fecha del punto (`2026-10-31`); el último es hoy. */
  date: string;
  cents: number;
  /** Lo que dice la etiqueta al pasar por él: «Cierre del 31 oct». */
  label: string;
}

const W = 600;
/** Alto del viewBox por defecto; Inicio la pide más baja (013). */
const ALTO = 200;
// Arriba cabe la cifra del máximo; abajo, la del mínimo (la fila de meses va fuera, en el CSS).
const PAD = { top: 36, right: 10, bottom: 46, left: 10 };
/** Alto de la fila de meses, debajo del SVG (lo mismo que `.grafica { padding-bottom }`). */
const MESES_PX = 20;
/**
 * Separación en unidades del viewBox por debajo de la cual el rótulo de la media pisaría al del
 * máximo: dos rótulos de 16 px y su hueco, con el SVG a la mitad de su tamaño (unos 300 px).
 */
const HOLGURA_MEDIA = 76;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/**
 * Una serie, 2 px, área muy suave y el punto canela en hoy; cruz y etiqueta al pasar el ratón o
 * arrastrar el dedo. Sin librería (diseno.md, «Componentes»). Empieza donde empiezan los datos:
 * nunca rellena con ceros, y el eje va del menor al mayor valor.
 *
 * Referencia discreta (012, Cristal 1.4 §4): con 3 puntos o más, una línea fina con la media y su
 * cifra, y el máximo y el mínimo rotulados sobre la línea. Los textos van fuera del SVG, en HTML
 * colocado por porcentaje, para que midan 12 px reales en cualquier ancho (el SVG escala).
 */
export function GraficaLinea({
  puntos,
  etiqueta,
  formato = formatCents,
  alto: H = ALTO,
}: {
  puntos: readonly PuntoGrafica[];
  etiqueta: string;
  formato?: (cents: number) => string;
  /** Alto del viewBox (el ancho es 600): menos alto, gráfica más baja. */
  alto?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const n = puntos.length;
  const values = puntos.map((p) => p.cents);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const round = (v: number) => Math.round(v * 10) / 10;
  const xy = puntos.map((p, i): [number, number] => [
    round(PAD.left + (n === 1 ? innerW : (innerW * i) / (n - 1))),
    round(PAD.top + innerH - ((p.cents - min) / span) * innerH * (max === min ? 0.5 : 1)),
  ]);
  const line = xy.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ");
  const first = xy[0];
  const last = xy.at(-1);
  const area =
    first && last && n > 1
      ? `${line} L${last[0]} ${H - PAD.bottom} L${first[0]} ${H - PAD.bottom} Z`
      : "";
  const shown = active === null ? null : { p: puntos[active], at: xy[active] };
  const ref = referenciaLinea(values);
  const yMedia = ref
    ? round(PAD.top + innerH - ((ref.mediaCents - min) / span) * innerH * (max === min ? 0.5 : 1))
    : null;
  const yMax = ref?.max ? xy[ref.max.index]?.[1] : undefined;
  const mediaDerecha =
    ref !== null &&
    yMedia !== null &&
    yMax !== undefined &&
    mediaALaDerecha(ref, n, yMedia - yMax, HOLGURA_MEDIA);
  /** `top` en % del SVG (la figura tiene además la fila de meses debajo). */
  const alto = (y: number) => `calc((100% - ${MESES_PX}px) * ${y / H})`;
  /** Posición en % de un punto del viewBox, con el texto anclado para no salirse por los lados. */
  const sitio = (x: number, y: number) => {
    const left = (x / W) * 100;
    const anclaX = left < 12 ? "0%" : left > 88 ? "-100%" : "-50%";
    return { left: `${left}%`, top: `${(y / H) * 100}%`, anclaX };
  };
  const marca = (m: { index: number; texto: string }, arriba: boolean) => {
    const at = xy[m.index];
    if (!at) return null;
    const p = sitio(at[0], at[1]);
    return (
      <span
        className={arriba ? "rotulo max" : "rotulo min"}
        data-testid={arriba ? "maximo" : "minimo"}
        style={{
          left: p.left,
          top: p.top,
          transform: `translate(${p.anclaX}, ${arriba ? "calc(-100% - 6px)" : "6px"})`,
        }}
      >
        {m.texto}
      </span>
    );
  };

  function move(e: React.PointerEvent<SVGSVGElement>) {
    if (n === 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1)));
    setActive(Math.round(ratio * (n - 1)));
  }

  const summary = puntos.length
    ? `${etiqueta}: de ${formato(puntos[0]?.cents ?? 0)} a ${formato(puntos.at(-1)?.cents ?? 0)}${
        ref ? `; ${ref.mediaTexto}` : ""
      }`
    : etiqueta;
  return (
    <figure className={active === null ? "grafica" : "grafica activa"}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={spoken(summary)}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setActive(null)}
      >
        <defs>
          <linearGradient id="grafica-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.14" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {area && <path className="area" d={area} fill="url(#grafica-area)" />}
        {yMedia !== null && (
          <line
            className="media"
            data-testid="media"
            x1={PAD.left}
            x2={W - PAD.right}
            y1={yMedia}
            y2={yMedia}
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path className="linea" d={line} fill="none" stroke="currentColor" strokeWidth="2" />
        {shown?.at && (
          <line
            className="cruz"
            x1={shown.at[0]}
            x2={shown.at[0]}
            y1={PAD.top}
            y2={H - PAD.bottom}
            stroke="currentColor"
            strokeOpacity="0.4"
          />
        )}
        {last && <circle className="hoy" cx={last[0]} cy={last[1]} r="5" />}
      </svg>
      <div className="rotulos" aria-hidden="true">
        {ref && yMedia !== null && (
          <span
            className="rotulo media"
            data-testid="media-texto"
            data-lado={mediaDerecha ? "derecha" : "izquierda"}
            style={
              mediaDerecha
                ? { right: `${(PAD.right / W) * 100}%`, top: `${(yMedia / H) * 100}%` }
                : { left: `${(PAD.left / W) * 100}%`, top: `${(yMedia / H) * 100}%` }
            }
          >
            {ref.mediaTexto}
          </span>
        )}
        {ref?.max && marca(ref.max, true)}
        {ref?.min && marca(ref.min, false)}
        {xy.map(([x], i) => {
          const p = puntos[i];
          const month = p ? MONTHS[Number(p.date.slice(5, 7)) - 1] : "";
          return (
            <span
              key={p?.date ?? i}
              className="rotulo mes"
              data-mes={p?.date}
              style={{ left: `${(x / W) * 100}%` }}
            >
              {month}
            </span>
          );
        })}
      </div>
      {shown?.p && shown.at && (
        <div
          className="tip cristal-osc"
          data-testid="tip"
          style={{ left: `${(shown.at[0] / W) * 100}%`, top: alto(shown.at[1]) }}
        >
          {shown.p.label}
          <b>{formato(shown.p.cents)}</b>
        </div>
      )}
    </figure>
  );
}
