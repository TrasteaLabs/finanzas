import {
  amountsHidden,
  bajarRol,
  CIFRA_WEB,
  cifraEn,
  MASKED_AMOUNT,
  type RolTipo,
  SPOKEN_MASK,
  TIPO,
} from "@finanzas/panel";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const ROLES: readonly RolTipo[] = ["displayLarge", "displayMedium", "displaySmall"];

/** Espacio fino que no parte: entre la cifra y «€». */
const NNBSP = " ";
const MINUS = "−";

/** «128.450,72» → partes: entera con signo («−312») y decimales («,40»). */
function parts(cents: number): { whole: string; dec: string } {
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const dec = (abs % 100).toString().padStart(2, "0");
  return { whole: `${cents < 0 ? MINUS : ""}${whole}`, dec: `,${dec}` };
}

const reducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Cifra protagonista (diseno.md, «Componentes»): euros grandes y céntimos y «€» al 50 %, con
 * cifras tabulares. Con `desde`, cuenta desde ese valor hasta `cents` en 500 ms con `--ease-out` y
 * 40 pasos como mucho (Cristal 1.6, D27); si el sistema pide quitar animaciones, no cuenta: entra
 * con un fundido de 150 ms. Va en `displayLarge` (57); si no cabe en su
 * hueco baja a `displayMedium` y a `displaySmall` (D23), nunca a un tamaño propio: el rol es una
 * clase y su tamaño sale de `m3.css`.
 *
 * `alAcabar` avisa una vez cuando la cifra llega a su valor final (enseguida si no viaja): es el
 * momento de anunciarla (012, Cristal 1.4 §12).
 */
export function Cifra({
  cents,
  desde,
  className,
  alAcabar,
}: {
  cents: number;
  desde?: number;
  className?: string;
  alAcabar?: () => void;
}) {
  const acabar = useRef(alAcabar);
  acabar.current = alAcabar;
  const [shown, setShown] = useState(desde ?? cents);
  const [rol, setRol] = useState<RolTipo>("displayLarge");
  const [fundido, setFundido] = useState(false);
  const frame = useRef(0);
  const el = useRef<HTMLSpanElement>(null);
  // El ancho crece con el tamaño: con lo que mide ahora se calcula el de displayLarge y se elige
  // el mayor rol que cabe en el hueco. Se vuelve a hacer al cambiar el hueco o la cifra.
  // biome-ignore lint/correctness/useExhaustiveDependencies: la cifra mostrada cambia el ancho.
  useLayoutEffect(() => {
    const node = el.current;
    const hueco = node?.parentElement;
    if (!node || !hueco || typeof ResizeObserver === "undefined") return;
    const ajustar = () => {
      const natural = node.offsetWidth;
      const libre = hueco.clientWidth;
      if (natural <= 0 || libre <= 0) return;
      const puesto = (ROLES.find((x) => node.classList.contains(x)) ?? "displayLarge") as RolTipo;
      const aLarge = (natural * TIPO.displayLarge.size) / TIPO[puesto].size;
      let r: RolTipo = "displayLarge";
      while (aLarge * (TIPO[r].size / TIPO.displayLarge.size) > libre) {
        const menor = bajarRol(r);
        if (!menor) break;
        r = menor;
      }
      setRol(r);
    };
    const ro = new ResizeObserver(ajustar);
    ro.observe(hueco);
    ajustar();
    return () => ro.disconnect();
  }, [shown]);

  useEffect(() => {
    if (desde === undefined || desde === cents || reducedMotion()) {
      // Con «quitar animaciones», lo que habría viajado entra con un fundido.
      setFundido(desde !== undefined && desde !== cents);
      setShown(cents);
      acabar.current?.();
      return;
    }
    const t0 = performance.now();
    const tick = () => {
      const t = performance.now() - t0;
      setShown(cifraEn(desde, cents, t));
      if (t < CIFRA_WEB.ms) frame.current = requestAnimationFrame(tick);
      else acabar.current?.();
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [cents, desde]);
  const clase = ["cifra", rol, fundido && "fundida", className].filter(Boolean).join(" ");
  // Modo privado: la máscara entera, en la misma caja y con el mismo tamaño (H5).
  if (amountsHidden())
    return (
      <span ref={el} className={clase}>
        <span className="sr-only">{SPOKEN_MASK}</span>
        <span className="ver" aria-hidden="true">
          <span className="ent">{MASKED_AMOUNT}</span>
        </span>
      </span>
    );
  const p = parts(shown);
  const full = parts(cents);
  return (
    <span ref={el} className={clase}>
      <span className="sr-only">{`${full.whole}${full.dec}${NNBSP}€`}</span>
      <span className="ver" aria-hidden="true">
        <span className="ent">{p.whole}</span>
        <span className="dec" style={{ fontSize: "0.5em" }}>
          {p.dec}
        </span>
        <span className="unidad" style={{ fontSize: "0.5em" }}>
          {NNBSP}€
        </span>
      </span>
    </span>
  );
}
