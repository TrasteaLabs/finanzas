// Mide la fluidez de la release en el móvil por `adb` (encargo 005, P1).
//
// Uso:  pnpm run medir:movil -- <transición|todas> [--pasadas 2]
// Transiciones: pestanas, detalle-grupo, hoja-categorias, desplazar-inicio, desplazar-movimientos,
// arranque-frio. Una fila por pasada, solo números: porcentajes de fotogramas lentos y
// milisegundos. No imprime nada de lo que hay en pantalla (ni nombres ni importes).
//
// Los botones se buscan por `content-desc` (o por texto) en un `uiautomator dump`, no por
// coordenadas. Si el volcado no funciona con la app delante (en algún móvil falla: la escena anima
// sin parar), se usan proporciones de pantalla para las pestañas y un fichero de puntos fuera
// del repo para el resto (ver `procedimiento-movil.md`). Antes de empezar, el móvil tiene que
// estar desbloqueado, con la release instalada y con datos. Solo para la propia app
// (`am start -S`), nunca las demás.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import {
  buscarNodo,
  buscarNodos,
  leerArranque,
  leerGfxinfo,
  type Punto,
  type Tanda,
} from "./medidas-gfxinfo";

// `MEDIR_PAQUETE` para medir otra variante (la «Finanzas dev» del emulador); `ANDROID_SERIAL`, otro dispositivo.
const PAQUETE = process.env.MEDIR_PAQUETE ?? "es.finanzas.mobile";
const VECES = 20;
const ARRANQUES = 10;
const PAUSA_TOQUE_MS = 1200;

const TRANSICIONES = [
  "pestanas",
  "detalle-grupo",
  "hoja-categorias",
  "desplazar-inicio",
  "desplazar-movimientos",
  "arranque-frio",
] as const;
type Transicion = (typeof TRANSICIONES)[number];

function rutaAdb(): string {
  if (process.env.ADB) return process.env.ADB;
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const p = join(local, "Android", "Sdk", "platform-tools", "adb.exe");
    if (existsSync(p)) return p;
  }
  return "adb";
}

const ADB = rutaAdb();

function adb(...args: string[]): string {
  return execFileSync(ADB, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function shell(...args: string[]): string {
  return adb("shell", ...args);
}

/** Un `uiautomator dump` entero, devuelto como texto (no se guarda ni se imprime). */
function volcado(): string {
  return shell("uiautomator", "dump", "/dev/tty");
}

/** Se prueba una vez: si el volcado falla con la app delante, se usan los puntos fijos. */
function comprobarVolcado(): boolean {
  try {
    return volcado().includes("<node");
  } catch {
    return false;
  }
}

let hayVolcado = false;

const FICHERO_PUNTOS =
  process.env.MEDIR_PUNTOS ?? join(homedir(), ".finanzas", "medidas-movil-puntos.json");

type ClavePunto = "grupo" | "grupoCerrar" | "categoriasAbrir" | "categoriasCerrar";

function puntoFijo(clave: ClavePunto): Punto | null {
  if (!existsSync(FICHERO_PUNTOS)) return null;
  const todos = JSON.parse(readFileSync(FICHERO_PUNTOS, "utf8")) as Partial<
    Record<ClavePunto, Punto>
  >;
  return todos[clave] ?? null;
}

function tocar(p: Punto): void {
  shell("input", "tap", String(p.x), String(p.y));
}

async function pausa(ms = PAUSA_TOQUE_MS): Promise<void> {
  await esperar(ms);
}

function ultimo(puntos: Punto[]): Punto | null {
  return puntos[puntos.length - 1] ?? null;
}

/** El botón por su `content-desc`/texto si el volcado funciona; si no, su punto fijo. */
function localizar(clave: ClavePunto, buscar: (xml: string) => Punto | null): Punto {
  const p = hayVolcado ? buscar(volcado()) : puntoFijo(clave);
  if (!p) throw new Error(`No encuentro «${clave}» en pantalla (ni en ${FICHERO_PUNTOS})`);
  return p;
}

function pantalla(): { ancho: number; alto: number } {
  const m = /(\d+)x(\d+)/.exec(shell("wm", "size").split("Override size:").pop() ?? "");
  if (!m) throw new Error("No sé el tamaño de la pantalla (wm size)");
  return { ancho: Number(m[1]), alto: Number(m[2]) };
}

const PESTANAS = {
  inicio: { desc: /^Inicio/, x: 0.12 },
  movimientos: { desc: /^Movimientos/, x: 0.31 },
  ajustes: { desc: "Ajustes", x: 0.87 },
} as const;
const Y_PESTANAS = 0.93;

function irA(pestana: keyof typeof PESTANAS): void {
  const { desc, x } = PESTANAS[pestana];
  if (hayVolcado) {
    const p = buscarNodo(volcado(), { desc });
    if (!p) throw new Error(`No encuentro la pestaña «${pestana}»`);
    tocar(p);
    return;
  }
  const { ancho, alto } = pantalla();
  tocar({ x: Math.round(ancho * x), y: Math.round(alto * Y_PESTANAS) });
}

/** Reinicio de la propia app: un proceso viejo (tras recorrer una lista larga) ya va lento sin tocarlo. */
async function reiniciar(): Promise<void> {
  shell("am", "force-stop", PAQUETE);
  shell("monkey", "-p", PAQUETE, "-c", "android.intent.category.LAUNCHER", "1");
  await pausa(9000);
}

function barrer(de: number, a: number): void {
  const { ancho, alto } = pantalla();
  shell(
    "input",
    "swipe",
    String(Math.round(ancho / 2)),
    String(Math.round(alto * de)),
    String(Math.round(ancho / 2)),
    String(Math.round(alto * a)),
    "350",
  );
}

/** Arranca la app desde cero (solo la propia: `force-stop` de este paquete) y deja la pestaña pedida. */
async function preparar(pestana: keyof typeof PESTANAS): Promise<void> {
  await reiniciar();
  irA(pestana);
  await pausa();
}

/** Mide una tanda de gestos con el contador a cero y devuelve los fotogramas. */
async function tanda(gestos: () => Promise<void>): Promise<Tanda> {
  shell("dumpsys", "gfxinfo", PAQUETE, "reset");
  await gestos();
  await pausa(600);
  return leerGfxinfo(shell("dumpsys", "gfxinfo", PAQUETE));
}

async function pestanas(): Promise<Tanda> {
  await preparar("inicio");
  const orden = ["movimientos", "ajustes", "inicio"] as const;
  return tanda(async () => {
    for (let i = 0; i < VECES; i++) {
      irA(orden[i % orden.length] as keyof typeof PESTANAS);
      await pausa();
    }
  });
}

async function detalleGrupo(): Promise<Tanda> {
  await preparar("inicio");
  // Sin volcado, se baja un tramo fijo para que la lista de «Gasto del mes» quede a la vista.
  if (!hayVolcado) {
    barrer(0.72, 0.3);
    await pausa();
  }
  // Fila de un grupo de gasto: su content-desc es «nombre, importe» (coma y €).
  const filaGrupo = localizar("grupo", (xml) => buscarNodo(xml, { desc: /^[^,]+, .*€/ }));
  return tanda(async () => {
    for (let i = 0; i < VECES / 2; i++) {
      tocar(filaGrupo);
      await pausa();
      tocar(localizar("grupoCerrar", (xml) => ultimo(buscarNodos(xml, { desc: "Cerrar" }))));
      await pausa();
    }
  });
}

/**
 * Sin volcado esta transición no navega: se empieza con «Por decidir» en el sitio y el botón
 * «Elegir categoría» a la vista (sus puntos, en el fichero de puntos).
 */
async function hojaCategorias(): Promise<Tanda> {
  if (hayVolcado) {
    await preparar("movimientos");
    const decidir = buscarNodo(volcado(), { desc: /por decidir\.?$/ });
    if (!decidir) throw new Error("No hay nada por decidir");
    tocar(decidir);
    await pausa(1800);
  }
  return tanda(async () => {
    for (let i = 0; i < VECES / 2; i++) {
      tocar(
        localizar(
          "categoriasAbrir",
          (xml) =>
            buscarNodo(xml, { desc: "Elegir categoría" }) ??
            buscarNodo(xml, { texto: "Elegir categoría" }),
        ),
      );
      await pausa(1800);
      tocar(localizar("categoriasCerrar", (xml) => ultimo(buscarNodos(xml, { desc: "Cerrar" }))));
      await pausa(1800);
    }
  });
}

async function desplazar(pestana: "inicio" | "movimientos"): Promise<Tanda> {
  await preparar(pestana);
  return tanda(async () => {
    for (let i = 0; i < VECES / 2; i++) {
      barrer(0.7, 0.3); // el dedo sube: la lista baja
      await pausa(900);
    }
    for (let i = 0; i < VECES / 2; i++) {
      barrer(0.3, 0.7);
      await pausa(900);
    }
  });
}

function lanzador(): string {
  const salida = shell(
    "cmd",
    "package",
    "resolve-activity",
    "--brief",
    "-c",
    "android.intent.category.LAUNCHER",
    PAQUETE,
  );
  const comp = salida.trim().split(/\r?\n/).pop()?.trim();
  if (!comp?.includes("/")) throw new Error("No encuentro la actividad de arranque");
  return comp;
}

/** Arranque en frío: `am start -W -S` (para solo esta app). Devuelve la media y el peor, en ms. */
async function arranqueFrio(): Promise<{ media: number; peor: number; n: number }> {
  const comp = lanzador();
  const tiempos: number[] = [];
  for (let i = 0; i < ARRANQUES; i++) {
    tiempos.push(leerArranque(shell("am", "start", "-W", "-S", "-n", comp)));
    await pausa(3000);
  }
  const suma = tiempos.reduce((a, b) => a + b, 0);
  return {
    media: Math.round(suma / tiempos.length),
    peor: Math.max(...tiempos),
    n: tiempos.length,
  };
}

const MIDEN: Record<Exclude<Transicion, "arranque-frio">, () => Promise<Tanda>> = {
  pestanas,
  "detalle-grupo": detalleGrupo,
  "hoja-categorias": hojaCategorias,
  "desplazar-inicio": () => desplazar("inicio"),
  "desplazar-movimientos": () => desplazar("movimientos"),
};

async function medir(t: Transicion, pasada: number): Promise<void> {
  if (t === "arranque-frio") {
    const a = await arranqueFrio();
    console.log(`${t}\tpasada ${pasada}\tarranques ${a.n}\tmedia ${a.media} ms\tpeor ${a.peor} ms`);
    return;
  }
  const r = await MIDEN[t]();
  console.log(
    `${t}\tpasada ${pasada}\ttotal ${r.total}\tlentos ${r.lentos}\t${r.porcentaje.toFixed(2)} %`,
  );
}

function leerArgumentos(argv: string[]): { transiciones: Transicion[]; pasadas: number } {
  const args = argv.filter((a) => a !== "--");
  const i = args.indexOf("--pasadas");
  const pasadas = i >= 0 ? Number(args[i + 1]) : 2;
  if (!Number.isInteger(pasadas) || pasadas < 1)
    throw new Error("--pasadas debe ser un entero ≥ 1");
  const nombre = args.find((a, j) => !a.startsWith("--") && args[j - 1] !== "--pasadas");
  if (nombre === "todas") return { transiciones: [...TRANSICIONES], pasadas };
  if (!nombre || !(TRANSICIONES as readonly string[]).includes(nombre)) {
    throw new Error(`Uso: medir:movil -- <${[...TRANSICIONES, "todas"].join("|")}> [--pasadas 2]`);
  }
  return { transiciones: [nombre as Transicion], pasadas };
}

async function main(): Promise<void> {
  const { transiciones, pasadas } = leerArgumentos(process.argv.slice(2));
  shell("monkey", "-p", PAQUETE, "-c", "android.intent.category.LAUNCHER", "1");
  await pausa(2500);
  hayVolcado = comprobarVolcado();
  for (const t of transiciones) {
    for (let p = 1; p <= pasadas; p++) await medir(t, p);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
