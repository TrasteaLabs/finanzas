import { spoken } from "@finanzas/panel";
import type { LoanDetail } from "@finanzas/schema";
import { useEffect, useRef, useState } from "react";
import { chartSummary, yearlyBars } from "./formato";

/** Tamaño real del eje de años (Cristal 1.4 §4: 11 px solo en ejes). */
export const EJE_PX = 11;

/**
 * Píxeles de pantalla por unidad del viewBox: el SVG escala con su ancho (y se encaja en
 * `max-height`), así que un `fontSize` fijo encogería. Sin medida (jsdom), 1.
 */
export function useEscalaSvg(w: number, h: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [escala, setEscala] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const medir = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setEscala(Math.min(width / w, height / h));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h]);
  return { ref, escala };
}

/**
 * Capital liso, intereses rayados; sin librería. Leyenda y resumen en texto debajo: con barras de
 * 2 a 14 px por año, una etiqueta directa no cabe sin tapar las barras («Excepciones aceptadas»).
 */
export function GraficaCapitalIntereses({ detail }: { detail: LoanDetail }) {
  const bars = yearlyBars(detail.rows);
  const max = Math.max(1, ...bars.map((b) => b.principalCents + b.interestCents));
  const W = 560;
  const H = 150;
  const gap = 4;
  const bw = Math.max(2, W / Math.max(1, bars.length) - gap);
  const { ref, escala } = useEscalaSvg(W, H + 18);
  const fontSize = Math.round((EJE_PX / escala) * 10) / 10;
  return (
    <div className="grafica-ci">
      <svg
        viewBox={`0 0 ${W} ${H + 18}`}
        role="img"
        aria-label={spoken(chartSummary(detail))}
        className="ci-svg"
        ref={ref}
      >
        <defs>
          <pattern
            id="rayas"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="6" height="6" fill="none" />
            <rect width="2.4" height="6" fill="currentColor" />
          </pattern>
        </defs>
        {bars.map((b, i) => {
          const x = i * (bw + gap);
          const hp = (b.principalCents / max) * H;
          const hi = (b.interestCents / max) * H;
          return (
            <g key={b.year}>
              <rect x={x} y={H - hp} width={bw} height={hp} fill="currentColor" opacity="0.8" />
              <rect x={x} y={H - hp - hi} width={bw} height={hi} fill="url(#rayas)" />
              {(i === 0 || i === bars.length - 1 || i % 5 === 0) && (
                <text
                  x={x + bw / 2}
                  y={H + 4 + fontSize}
                  fontSize={fontSize}
                  data-eje
                  textAnchor="middle"
                  fill="currentColor"
                >
                  {b.year}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="leyenda">
        <span>
          <i className="lb" />
          Capital (baja tu deuda)
        </span>
        <span>
          <i className="lr" />
          Intereses (lo que cuesta)
        </span>
      </div>
      <p className="muted small">{chartSummary(detail)}</p>
    </div>
  );
}
