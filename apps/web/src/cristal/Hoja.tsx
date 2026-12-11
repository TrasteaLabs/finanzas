import {
  conResistencia,
  FUNDIDO_REDUCIDO_MS,
  HOJA_WEB,
  salidaHojaMs,
  soltarHoja,
  veloHoja,
} from "@finanzas/panel";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Icono } from "./Icono";

/** Margen del panel con el borde derecho (px): lo que falta para que salga del todo. */
const MARGEN = 16;
/** Ventana de la velocidad al soltar (ms): si el puntero se paró antes, es 0 (como la guía). */
const VENTANA_MS = 100;

const reducida = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Pone `inert` a todo lo que no es la hoja: los hermanos de cada antepasado hasta `body`, salvo su
 * velo. Devuelve lo que ha dormido para despertarlo al cerrar.
 */
function dormirFuera(panel: HTMLElement | null, velo: HTMLElement | null): HTMLElement[] {
  const dormidos: HTMLElement[] = [];
  let nodo: HTMLElement | null = panel;
  while (nodo?.parentElement) {
    const padre: HTMLElement = nodo.parentElement;
    for (const hermano of Array.from(padre.children)) {
      if (hermano === nodo || hermano === velo || !(hermano instanceof HTMLElement)) continue;
      if (hermano.hasAttribute("inert") || hermano.tagName === "SCRIPT") continue;
      hermano.setAttribute("inert", "");
      dormidos.push(hermano);
    }
    if (padre === document.body) break;
    nodo = padre;
  }
  return dormidos;
}

/**
 * Detalle en pantallas grandes (D22, H13): un panel de cristal oscuro que entra desde el borde
 * derecho en 500 ms y sale por él en 350, con `--ease-hoja` y sin rebote (Cristal 1.6, D27); el velo
 * sale de su posición. Se cierra con la ✕, con Esc o tocando el velo, y también arrastrándolo hacia
 * la derecha desde la cabecera (1:1 con el puntero; hacia dentro, la goma de `conResistencia`; al
 * soltar, la regla de `soltarHoja`, y sale a la velocidad del dedo). Agarrada a medio camino, sigue
 * desde donde está. El foco vuelve a quien la
 * abrió. Lo que lleve su propio gesto dentro de la cabecera se marca con `data-gesture`.
 *
 * Mientras está abierta, todo lo de fuera es `inert` (012, Cristal 1.4 §12): el tabulador y el
 * lector no salen de la hoja. En cuanto empieza a salir se quita solo lo que puso ella (lo de
 * detrás ya se puede tocar mientras se va) (con hojas anidadas, la de
 * dentro no despierta lo que la de fuera había dormido).
 */
/** Quita el `inert` que puso la hoja y vacía la lista. */
function despertarTodos(dormidos: { current: HTMLElement[] }) {
  for (const el of dormidos.current) el.removeAttribute("inert");
  dormidos.current = [];
}

export function Hoja({
  titulo,
  extra,
  onClose,
  children,
}: {
  titulo: string;
  extra?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const velo = useRef<HTMLDivElement>(null);
  const alCerrar = useRef(onClose);
  alCerrar.current = onClose;
  const cerrando = useRef(false);
  /** Lo que la hoja ha puesto `inert`; se despierta en cuanto empieza a salir, no al acabar. */
  const dormidos = useRef<HTMLElement[]>([]);
  const despertar = () => despertarTodos(dormidos);
  const parar = useRef<() => void>(() => {});
  const arrastre = useRef<{ x0: number; base: number; pts: [number, number][] } | null>(null);

  // Una sola vez por apertura: la distancia depende del ancho del panel.
  const [inicio] = useState(() => ({
    distancia: Math.min(400, window.innerWidth - 2 * MARGEN) + MARGEN,
    quieta: reducida(),
  }));
  const distancia = inicio.distancia;
  /** Desde el primer arrastre la posición la lleva el JS (clase `arrastrada`: sin animación CSS). */
  const libre = useRef(false);
  const xActual = useRef(0);

  /** Lleva la hoja a `x` con una transición CSS (`transform` y el velo), y avisa al acabar. */
  function moverA(x: number, ms: number, curva: string, alAcabar: () => void) {
    const p = panel.current;
    const v = velo.current;
    if (p && v) {
      const t = `${ms}ms ${curva}`;
      p.style.transition = `transform ${t}`;
      v.style.transition = `background-color ${t}`;
      // El estilo de partida tiene que estar aplicado antes de cambiarlo.
      void p.offsetWidth;
    }
    pintar(x);
    const id = window.setTimeout(alAcabar, ms);
    parar.current = () => window.clearTimeout(id);
  }

  /** La congela donde esté (a medio entrar, a medio volver) y la pasa a manos del JS. */
  function congelar(): number {
    const p = panel.current;
    if (!p) return 0;
    parar.current();
    // En reposo su borde derecho está a MARGEN del de la ventana, sin contar la barra de scroll.
    const ancho = document.documentElement.clientWidth || window.innerWidth;
    const reposo = ancho - MARGEN;
    const x = Math.max(0, p.getBoundingClientRect().right - reposo);
    libre.current = true;
    p.classList.add("arrastrada");
    velo.current?.classList.add("arrastrada");
    sinTransicion();
    pintar(x);
    return x;
  }

  function sinTransicion() {
    if (panel.current) panel.current.style.transition = "none";
    if (velo.current) velo.current.style.transition = "none";
  }

  /** Sale del todo desde donde esté: en `ms`, o con un fundido si se piden menos animaciones. */
  function salirDesde(ms: number) {
    if (inicio.quieta) {
      // Fundido de 150 ms desde donde esté (la posición se queda; fundeSale solo toca la opacidad).
      panel.current?.classList.remove("arrastrada");
      velo.current?.classList.remove("arrastrada");
      panel.current?.classList.add("saliendo");
      velo.current?.classList.add("sale");
      const id = window.setTimeout(() => alCerrar.current(), FUNDIDO_REDUCIDO_MS);
      parar.current = () => window.clearTimeout(id);
      return;
    }
    moverA(distancia, ms, "var(--ease-hoja)", () => alCerrar.current());
  }

  const salir = () => {
    if (cerrando.current) return;
    cerrando.current = true;
    despertar();
    arrastre.current = null;
    parar.current();
    // Sale desde donde esté (abierta, a medio entrar o a medio volver), nunca desde arriba del todo.
    if (!inicio.quieta) congelar();
    salirDesde(HOJA_WEB.cerrarMs);
  };
  const salirRef = useRef(salir);
  salirRef.current = salir;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dormidos.current = dormirFuera(panel.current, velo.current);
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Un desplegable abierto dentro de la hoja se cierra él primero (020).
      if (e.key === "Escape" && !e.defaultPrevented) salirRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      parar.current();
      despertarTodos(dormidos);
      opener?.focus?.();
    };
  }, []);

  function pintar(x: number) {
    if (!panel.current || !velo.current) return;
    panel.current.style.transform = `translateX(${x}px)`;
    velo.current.style.background = `rgba(0, 0, 0, ${veloHoja(x, distancia)})`;
    xActual.current = x;
  }
  function limpiar() {
    if (!panel.current || !velo.current) return;
    sinTransicion();
    panel.current.style.transform = "";
    velo.current.style.background = "";
  }

  const empieza = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (cerrando.current || (e.target as HTMLElement).closest("button, [data-gesture]")) return;
    if (!panel.current) return;
    // Donde esté ahora (puede estar a medio entrar o a medio volver): se sigue desde ese punto.
    const base = congelar();
    arrastre.current = { x0: e.clientX, base, pts: [[performance.now(), e.clientX]] };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const ancho = () => panel.current?.offsetWidth || distancia - MARGEN;
  const mueve = (e: ReactPointerEvent<HTMLDivElement>) => {
    const a = arrastre.current;
    if (!a) return;
    const t = performance.now();
    a.pts = [...a.pts.filter((q) => t - q[0] <= VENTANA_MS), [t, e.clientX]];
    pintar(conResistencia(a.base + e.clientX - a.x0, ancho()));
  };
  const suelta = (e: ReactPointerEvent<HTMLDivElement>) => {
    const a = arrastre.current;
    if (!a) return;
    arrastre.current = null;
    const x = conResistencia(a.base + e.clientX - a.x0, ancho());
    // Velocidad en px/ms de los últimos 100 ms: si el puntero se paró antes de soltar, es 0.
    const ahora = performance.now();
    const pts = a.pts.filter((q) => ahora - q[0] <= VENTANA_MS);
    const [t0, x0] = (pts[0] ?? [ahora, e.clientX]) as [number, number];
    const v = ahora > t0 ? (e.clientX - x0) / (ahora - t0) : 0;
    if (soltarHoja({ recorrido: x, velocidad: v, tamano: ancho() }) === "cerrar") {
      cerrando.current = true;
      despertar();
      salirDesde(salidaHojaMs(distancia - x, v));
    } else if (inicio.quieta) {
      limpiar();
    } else {
      moverA(0, HOJA_WEB.volverMs, "var(--ease-out)", () => {
        limpiar();
      });
    }
  };

  const vars = {
    "--hoja-sale-ms": `${inicio.quieta ? FUNDIDO_REDUCIDO_MS : HOJA_WEB.cerrarMs}ms`,
    "--hoja-dist": `${distancia}px`,
  } as React.CSSProperties;

  return (
    <>
      <div ref={velo} className="velo on" style={vars} onClick={salir} aria-hidden="true" />
      <div
        ref={panel}
        className="hoja abierta osc"
        style={vars}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        tabIndex={-1}
      >
        <div className="fondo cristal-osc" />
        <div className="dentro">
          <div
            className="h-cab"
            onPointerDown={empieza}
            onPointerMove={mueve}
            onPointerUp={suelta}
            onPointerCancel={suelta}
          >
            <span className="tit">{titulo}</span>
            {extra}
            <button type="button" className="redondo t" aria-label="Cerrar" onClick={salir}>
              <Icono name="close" />
            </button>
          </div>
          {children}
        </div>
      </div>
    </>
  );
}
