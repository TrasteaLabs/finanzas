import { describe, expect, it } from "vitest";
import {
  AVISO_M3,
  amortiguacion,
  CIFRA_WEB,
  CURVAS,
  cierreDesdeContenido,
  cifraEn,
  conResistencia,
  curva,
  FUNDIDO_REDUCIDO_MS,
  fadeThrough,
  HOJA_M3,
  HOJA_WEB,
  MUELLES,
  muelleLinear,
  PESTANA_MS,
  PULSAR_WEB,
  salidaHojaMs,
  soltarHoja,
  veloHoja,
} from "./motion";

describe("MUELLES (D22)", () => {
  it("tiene los valores de Cristal", () => {
    expect(MUELLES).toEqual({
      rapido: { damping: 0.9, stiffness: 1400 },
      normal: { damping: 0.9, stiffness: 700 },
      amplio: { damping: 0.9, stiffness: 300 },
      efecto: { damping: 1, stiffness: 1600 },
      luz: { damping: 1, stiffness: 3800 },
    });
  });

  it("ninguno rebota (amortiguación relativa ≥ 0,9)", () => {
    for (const m of Object.values(MUELLES)) expect(m.damping).toBeGreaterThanOrEqual(0.9);
  });
});

describe("amortiguacion", () => {
  it("es 2 · damping · √stiffness (masa 1)", () => {
    expect(amortiguacion({ damping: 1, stiffness: 100 })).toBe(20);
    expect(amortiguacion(MUELLES.normal)).toBeCloseTo(2 * 0.9 * Math.sqrt(700), 10);
    expect(amortiguacion(MUELLES.rapido)).toBeCloseTo(67.35, 2);
  });
});

describe("soltarHoja (D27)", () => {
  const tamano = 500; // el 40 % es 200

  it("cierra si ha salido más del 40 %", () => {
    expect(soltarHoja({ recorrido: 200, velocidad: 0, tamano })).toBe("volver");
    expect(soltarHoja({ recorrido: 201, velocidad: 0, tamano })).toBe("cerrar");
    // aunque se suelte yendo hacia dentro (como la guía)
    expect(soltarHoja({ recorrido: 260, velocidad: -0.5, tamano })).toBe("cerrar");
  });

  it("cierra si se suelta hacia fuera a más de 0,11 px/ms, aunque haya salido poco", () => {
    expect(soltarHoja({ recorrido: 5, velocidad: 0.11, tamano })).toBe("volver");
    expect(soltarHoja({ recorrido: 5, velocidad: 0.111, tamano })).toBe("cerrar");
    expect(soltarHoja({ recorrido: 0, velocidad: 3, tamano: 10_000 })).toBe("cerrar");
  });

  it("vuelve hacia dentro o quieta por debajo del umbral", () => {
    expect(soltarHoja({ recorrido: 150, velocidad: -2, tamano })).toBe("volver");
    expect(soltarHoja({ recorrido: 0, velocidad: 0, tamano })).toBe("volver");
  });

  it("lleva los números de la guía", () => {
    expect(HOJA_WEB).toEqual({
      abrirMs: 500,
      cerrarMs: 350,
      volverMs: 250,
      umbral: 0.4,
      golpe: 0.11,
      resistencia: 0.55,
      salidaMinMs: 150,
    });
  });
});

describe("salidaHojaMs", () => {
  it("sale a la velocidad del dedo: 2,25 · resto / v", () => {
    expect(salidaHojaMs(300, 3)).toBe(225);
  });

  it("entre 150 y 350 ms", () => {
    expect(salidaHojaMs(300, 100)).toBe(150);
    expect(salidaHojaMs(400, 0.2)).toBe(350);
    expect(salidaHojaMs(-5, 1)).toBe(150);
  });

  it("sin velocidad hacia fuera, los 350 de cerrar", () => {
    expect(salidaHojaMs(300, 0)).toBe(350);
    expect(salidaHojaMs(300, -1)).toBe(350);
    expect(salidaHojaMs(300, Number.NaN)).toBe(350);
  });
});

describe("conResistencia", () => {
  it("hacia fuera sigue al dedo 1:1", () => {
    expect(conResistencia(0, 400)).toBe(0);
    expect(conResistencia(0.5, 400)).toBe(0.5);
    expect(conResistencia(120, 400)).toBe(120);
  });

  it("hacia dentro, una goma que cede cada vez menos y nunca pasa del tamaño", () => {
    // 100 · 400 · 0,55 / (400 + 55) ≈ 48,35
    expect(conResistencia(-100, 400)).toBeCloseTo(-48.352, 2);
    const a = -conResistencia(-50, 400);
    const b = -conResistencia(-100, 400) - a;
    expect(b).toBeLessThan(a);
    expect(-conResistencia(-1e9, 400)).toBeLessThan(400);
    // sin tamaño medido no se divide por cero
    expect(Number.isFinite(conResistencia(-10, 0))).toBe(true);
  });
});

describe("cifra que viaja (D27)", () => {
  it("500 ms y 40 pasos", () => {
    expect(CIFRA_WEB).toEqual({ ms: 500, pasos: 40 });
    expect(PULSAR_WEB).toEqual({ escala: 0.97, ms: 160 });
    expect(FUNDIDO_REDUCIDO_MS).toBe(150);
  });

  it("empieza en desde, acaba en hasta y nunca se pasa", () => {
    expect(cifraEn(1000, 2000, 0)).toBe(1000);
    expect(cifraEn(1000, 2000, -10)).toBe(1000);
    expect(cifraEn(1000, 2000, 500)).toBe(2000);
    expect(cifraEn(1000, 2000, 900)).toBe(2000);
    let antes = 1000;
    for (let t = 0; t <= 500; t += 5) {
      const v = cifraEn(1000, 2000, t);
      expect(v).toBeGreaterThanOrEqual(antes);
      expect(v).toBeLessThanOrEqual(2000);
      antes = v;
    }
  });

  it("va con --ease-out: a mitad de tiempo ya ha hecho casi todo el recorrido", () => {
    expect(cifraEn(0, 4000, 250)).toBeGreaterThan(3500);
  });

  it("como mucho 40 valores distintos", () => {
    const vistos = new Set<number>();
    for (let t = 0; t <= 500; t += 1) vistos.add(cifraEn(0, 100_000, t));
    expect(vistos.size).toBeLessThanOrEqual(41);
  });

  it("también hacia abajo", () => {
    expect(cifraEn(2000, 1000, 500)).toBe(1000);
    expect(cifraEn(2000, 1000, 100)).toBeLessThan(2000);
  });
});

describe("veloHoja", () => {
  it("va del 35 % arriba del todo a 0 al bajar el alto entero", () => {
    expect(veloHoja(0, 400)).toBeCloseTo(0.35, 10);
    expect(veloHoja(200, 400)).toBeCloseTo(0.175, 10);
    expect(veloHoja(400, 400)).toBe(0);
  });

  it("no se sale de 0–0,35", () => {
    expect(veloHoja(900, 400)).toBe(0);
    expect(veloHoja(-50, 400)).toBeCloseTo(0.35, 10);
  });

  it("sin alto medido, el velo está entero", () => {
    expect(veloHoja(0, 0)).toBeCloseTo(0.35, 10);
  });
});

describe("CURVAS (D23)", () => {
  it("son la estándar y la de entrada de M3, y las dos de la web (D27)", () => {
    expect(CURVAS).toEqual({
      estandar: [0.2, 0, 0, 1],
      entrada: [0.05, 0.7, 0.1, 1],
      salida: [0.23, 1, 0.32, 1],
      hoja: [0.32, 0.72, 0, 1],
    });
  });
});

describe("curva", () => {
  // Calculados aparte (bisección de x en la cúbica de Bézier, 80 pasos), no con curva().
  const APARTE = {
    estandar: [
      [0.1, 0.15625],
      [0.25, 0.60722],
      [0.5, 0.877834],
      [0.75, 0.97548],
    ],
    entrada: [
      [0.1, 0.621384],
      [0.25, 0.83153],
      [0.5, 0.950247],
      [0.75, 0.990511],
    ],
    salida: [
      [0.1, 0.398124],
      [0.25, 0.775382],
      [0.5, 0.965983],
      [0.75, 0.997362],
    ],
    hoja: [
      [0.1, 0.269821],
      [0.25, 0.779131],
      [0.5, 0.954809],
      [0.75, 0.992349],
    ],
  } as const;
  const nombres = Object.keys(CURVAS) as (keyof typeof CURVAS)[];

  it.each(nombres)("%s: 0 en 0 y 1 en 1", (nombre) => {
    expect(curva(CURVAS[nombre], 0)).toBe(0);
    expect(curva(CURVAS[nombre], 1)).toBe(1);
  });

  it.each(nombres)("%s: nunca baja", (nombre) => {
    let antes = 0;
    for (let i = 0; i <= 200; i += 1) {
      const y = curva(CURVAS[nombre], i / 200);
      expect(y).toBeGreaterThanOrEqual(antes - 1e-9);
      antes = y;
    }
  });

  it("recorta fuera de [0, 1]", () => {
    expect(curva(CURVAS.estandar, -3)).toBe(0);
    expect(curva(CURVAS.estandar, 7)).toBe(1);
  });

  it.each(nombres)("%s: coincide con tres puntos calculados aparte", (nombre) => {
    for (const [x, y] of APARTE[nombre]) {
      expect(Math.abs(curva(CURVAS[nombre], x) - y)).toBeLessThan(1e-4);
    }
  });
});

describe("fadeThrough (pantallas-de-lado.html, showTab)", () => {
  it("PESTANA_MS es 300", () => {
    expect(PESTANA_MS).toBe(300);
  });

  it("en 0 sale 1, entra 0 y escala 0,92", () => {
    expect(fadeThrough(0)).toEqual({ sale: 1, entra: 0, escala: 0.92 });
  });

  it("en 0,35 la que sale ya se apagó y la que entra aún no aparece", () => {
    const f = fadeThrough(0.35);
    expect(f.sale).toBeCloseTo(0, 6);
    expect(f.entra).toBeCloseTo(0, 6);
    expect(f.escala).toBeCloseTo(0.92, 6);
  });

  it("en 1 sale 0, entra 1 y escala 1", () => {
    const f = fadeThrough(1);
    expect(f.sale).toBe(0);
    expect(f.entra).toBeCloseTo(1, 6);
    expect(f.escala).toBeCloseTo(1, 6);
  });

  it("recorta u fuera de [0, 1]", () => {
    expect(fadeThrough(-1)).toEqual(fadeThrough(0));
    expect(fadeThrough(2)).toEqual(fadeThrough(1));
  });

  it("sale nunca sube y entra nunca baja", () => {
    let sale = 1;
    let entra = 0;
    for (let i = 0; i <= 100; i += 1) {
      const f = fadeThrough(i / 100);
      expect(f.sale).toBeLessThanOrEqual(sale + 1e-9);
      expect(f.entra).toBeGreaterThanOrEqual(entra - 1e-9);
      sale = f.sale;
      entra = f.entra;
    }
  });

  it("la escala es 0,92 + 0,08 · entra", () => {
    const f = fadeThrough(0.6);
    expect(f.escala).toBeCloseTo(0.92 + 0.08 * f.entra, 10);
  });
});

describe("aviso y hoja de M3", () => {
  it("AVISO_M3: entra en 150 ms desde 0,8 y sale en 75 ms", () => {
    expect(AVISO_M3).toEqual({ entraMs: 150, saleMs: 75, escalaInicial: 0.8 });
  });

  it("HOJA_M3: 640 dp de ancho, asa de 48 dp y esquinas de 28", () => {
    expect(HOJA_M3).toEqual({ anchoMax: 640, asaToque: 48, esquina: 28 });
  });
});

describe("cierreDesdeContenido", () => {
  it("falso a los 99 ms y verdadero a los 100", () => {
    expect(cierreDesdeContenido(99)).toBe(false);
    expect(cierreDesdeContenido(100)).toBe(true);
    expect(cierreDesdeContenido(2000)).toBe(true);
  });
});

describe("muelleLinear (D22, web)", () => {
  const puntos = (s: string): number[] =>
    (/^linear\((.*)\)$/.exec(s)?.[1] ?? "").split(",").map((p) => Number(p.trim()));

  it("empieza en 0, acaba en 1 y nunca pasa de 1 (sin rebote)", () => {
    for (const m of Object.values(MUELLES)) {
      for (const d of [40, 416, 1200]) {
        const p = puntos(muelleLinear(m, d).easing);
        expect(p[0]).toBe(0);
        expect(p[p.length - 1]).toBe(1);
        expect(Math.max(...p)).toBeLessThanOrEqual(1);
        expect(Math.min(...p)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("dura lo que tarda el muelle en quedarse a menos de 0,5 px", () => {
    const { ms } = muelleLinear(MUELLES.normal, 416);
    // Simulación independiente, con otro paso de tiempo.
    const k = MUELLES.normal.stiffness;
    const c = amortiguacion(MUELLES.normal);
    let x = 0;
    let v = 0;
    let t = 0;
    const h = 0.0005;
    while (Math.abs(416 * (1 - x)) >= 0.5) {
      v += (-k * (x - 1) - c * v) * h;
      x += v * h;
      t += h;
    }
    expect(Math.abs(ms - t * 1000)).toBeLessThan(20);
  });

  it("el rápido dura menos que el normal para la misma distancia", () => {
    expect(muelleLinear(MUELLES.rapido, 416).ms).toBeLessThan(muelleLinear(MUELLES.normal, 416).ms);
  });

  it("una distancia nula o negativa no rompe nada", () => {
    const { easing, ms } = muelleLinear(MUELLES.normal, 0);
    expect(puntos(easing).at(-1)).toBe(1);
    expect(ms).toBeGreaterThan(0);
    expect(muelleLinear(MUELLES.normal, -5).ms).toBe(ms);
  });
});
