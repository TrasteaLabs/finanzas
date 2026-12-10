/**
 * Movimiento de Cristal (D22, plan «Movimiento»): los muelles de la casa y la regla de la hoja que
 * sube y se baja con el dedo. Puro: sin tiempos ni E/S. El móvil los pasa a `Animated.spring`; la
 * web, a `linear()` (P6).
 */

/** Amortiguación relativa (1 = sin rebote) y rigidez, con masa 1. */
export type Muelle = { damping: number; stiffness: number };

export const MUELLES = {
  /** Cerrar una hoja y la píldora de la barra de navegación (el aviso flotante es el de M3). */
  rapido: { damping: 0.9, stiffness: 1400 },
  /** Abrir una hoja y que vuelva al soltarla. */
  normal: { damping: 0.9, stiffness: 700 },
  amplio: { damping: 0.9, stiffness: 300 },
  efecto: { damping: 1, stiffness: 1600 },
  luz: { damping: 1, stiffness: 3800 },
} as const satisfies Record<string, Muelle>;

/** c = 2 · damping · √stiffness: lo que `Animated.spring` pide como `damping` (con masa 1). */
export const amortiguacion = (m: Muelle): number => 2 * m.damping * Math.sqrt(m.stiffness);

/**
 * El muelle como `linear()` de CSS (web, P6): simula la subida de 0 a 1 de un muelle de masa 1 hasta
 * que a `distancia` px queda a menos de 0,5 px, y la muestrea cada 16 pasos de 1/960 s (~17 ms).
 * Nunca pasa de 1 (los muelles de la casa casi no rebotan; el pico minúsculo se recorta).
 * `ms` es lo que dura.
 */
export function muelleLinear(m: Muelle, distancia: number): { easing: string; ms: number } {
  const d = Math.max(1, distancia);
  const c = amortiguacion(m);
  const h = 1 / 960;
  const puntos = [0];
  let x = 0;
  let v = 0;
  let paso = 0;
  while (d * (1 - x) >= 0.5) {
    v += (-m.stiffness * (x - 1) - c * v) * h;
    x += v * h;
    paso += 1;
    if (paso % 16 === 0) puntos.push(Math.min(1, Math.max(0, x)));
  }
  puntos.push(1);
  const easing = `linear(${puntos.map((p) => Number(p.toFixed(4))).join(", ")})`;
  return { easing, ms: Math.round((paso * 1000) / 960) };
}

/**
 * La hoja de la web (Cristal 1.6, D27; números de la guía, `estilo/guia/valores.json`): abre en
 * 500 ms y cierra en 350 con `--ease-hoja`; si se suelta sin cerrar, vuelve en 250 con `--ease-out`.
 * Se cierra si ha salido más del 40 % de su tamaño o si se suelta hacia fuera a más de 0,11 px/ms.
 * Hacia dentro, una goma de constante 0,55.
 */
export const HOJA_WEB = {
  abrirMs: 500,
  cerrarMs: 350,
  volverMs: 250,
  umbral: 0.4,
  golpe: 0.11,
  resistencia: 0.55,
  salidaMinMs: 150,
} as const;
/** Velo con la hoja arriba del todo. */
const VELO_MAX = 0.35;

/**
 * Qué hace la hoja al soltarla. `recorrido`: lo que ha salido hacia fuera (px; a la derecha en el
 * PC). `velocidad`: px/ms de los últimos 100 ms, positiva hacia fuera.
 */
export function soltarHoja(r: {
  recorrido: number;
  velocidad: number;
  tamano: number;
}): "cerrar" | "volver" {
  return r.recorrido > HOJA_WEB.umbral * r.tamano || r.velocidad > HOJA_WEB.golpe
    ? "cerrar"
    : "volver";
}

/**
 * Lo que dura la salida tras soltarla para que salga a la velocidad del dedo: `--ease-hoja` arranca a
 * unas 2,25 veces su velocidad media, así que 2,25 · lo que falta / v, entre 150 y 350 ms. Sin
 * velocidad hacia fuera, los 350 de siempre.
 */
export function salidaHojaMs(resto: number, velocidad: number): number {
  if (!(velocidad > 0)) return HOJA_WEB.cerrarMs;
  const ms = (2.25 * Math.max(0, resto)) / velocidad;
  return Math.round(Math.max(HOJA_WEB.salidaMinMs, Math.min(HOJA_WEB.cerrarMs, ms)));
}

/**
 * Hacia fuera sigue al dedo 1:1; hacia dentro, la goma de la guía (c = 0,55), que cede cada vez
 * menos y nunca pasa de `tamano`: −d · w · c / (w + c · d).
 */
export function conResistencia(d: number, tamano: number): number {
  if (d >= 0) return d;
  const w = Math.max(1, tamano);
  const c = HOJA_WEB.resistencia;
  const e = -d;
  return -(e * w * c) / (w + c * e);
}

/** Pulsar en la web (D27): se hunde a 0,97 en 160 ms con `--ease-out`. */
export const PULSAR_WEB = { escala: 0.97, ms: 160 } as const;

/** La cifra que viaja en la web (D27): 500 ms con `--ease-out`, 40 pasos como mucho. */
export const CIFRA_WEB = { ms: 500, pasos: 40 } as const;

/** Con «quitar animaciones», lo que se mueve pasa a un fundido de 150 ms. */
export const FUNDIDO_REDUCIDO_MS = 150;

/**
 * El valor que enseña la cifra en el instante `ms` de su viaje de `desde` a `hasta`: la curva
 * `--ease-out` en 500 ms, redondeada a 40 pasos (cifras tabulares, sin un baile de dígitos).
 */
export function cifraEn(desde: number, hasta: number, ms: number): number {
  const p = Math.min(1, Math.max(0, ms / CIFRA_WEB.ms));
  if (p >= 1) return hasta;
  const q = Math.round(curva(CURVAS.salida, p) * CIFRA_WEB.pasos) / CIFRA_WEB.pasos;
  return Math.round(desde + (hasta - desde) * q);
}

/** Opacidad del velo según lo bajada que esté la hoja: 0,35 arriba, 0 fuera del todo. */
export function veloHoja(recorrido: number, tamano: number): number {
  if (tamano <= 0) return VELO_MAX;
  const k = Math.min(1, Math.max(0, recorrido / tamano));
  return VELO_MAX * (1 - k);
}

// ——— Curvas y clases de superficie de M3 (D23, plan «Curvas y clases de superficie») ———

/** Los cuatro puntos de un `cubic-bezier`. */
export type Curva = readonly [number, number, number, number];

/**
 * `estandar` para fundidos y lo que cambia en el sitio; `entrada` (*emphasized decelerate*) para lo
 * que entra por tiempo y el arranque. Nada que siga al dedo lleva curva. Sustituyen a `curva.casa`.
 */
export const CURVAS = {
  estandar: [0.2, 0, 0, 1],
  entrada: [0.05, 0.7, 0.1, 1],
  /** Solo la web (D27, `--ease-out`): entrar, salir, pulsar y la cifra que viaja. */
  salida: [0.23, 1, 0.32, 1],
  /** Solo la web (D27, `--ease-hoja`): la hoja al abrir, al cerrar y al soltarla. */
  hoja: [0.32, 0.72, 0, 1],
} as const satisfies Record<string, Curva>;

/** `cubic-bezier` evaluada: x → y por bisección hasta 1e-6. `t` fuera de [0, 1] se recorta. */
export function curva(c: Curva, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x = t;
  const eje = (a: number, b: number, s: number): number =>
    3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    if (eje(c[0], c[2], mid) < x) lo = mid;
    else hi = mid;
  }
  return eje(c[1], c[3], (lo + hi) / 2);
}

/** Lo que dura el paso entre pestañas (ms). */
export const PESTANA_MS = 300;

/** Reparto del *fade through* (pantallas-de-lado.html, `showTab`). */
const SALE_HASTA = 0.35;

/**
 * *Fade through* de M3. `u`: progreso de 0 a 1 (recortado). La que sale se apaga en el primer 35 %;
 * la que entra aparece del 35 al 100 % creciendo de 0,92 a 1.
 */
export function fadeThrough(u: number): { sale: number; entra: number; escala: number } {
  const p = Math.min(1, Math.max(0, u));
  const sale = 1 - curva(CURVAS.estandar, p / SALE_HASTA);
  const entra = curva(CURVAS.estandar, (p - SALE_HASTA) / (1 - SALE_HASTA));
  return { sale, entra, escala: 0.92 + 0.08 * entra };
}

/** Aviso de M3: entra con fundido y escala de 0,8 a 1; sale con un fundido. */
export const AVISO_M3 = { entraMs: 150, saleMs: 75, escalaInicial: 0.8 } as const;

/** Hoja modal de M3: ancho máximo, zona tocable del asa y esquinas de arriba (dp). */
export const HOJA_M3 = { anchoMax: 640, asaToque: 48, esquina: 28 } as const;

/** El cierre desde el contenido no cuenta hasta 100 ms después de llegar arriba del todo. */
export const cierreDesdeContenido = (msDesdeArriba: number): boolean => msDesdeArriba >= 100;
