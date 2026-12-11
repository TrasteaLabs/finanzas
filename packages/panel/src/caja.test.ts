import { describe, expect, it } from "vitest";
import {
  cajaDeTexto,
  cajaVacia,
  claveDe,
  crearCaja,
  crearConexion,
  EN_LINEA,
  falloDeEstado,
  guardarEnCaja,
  huellaDe,
  leerDeCaja,
  marcarSinConexion,
  sirveLoGuardado,
  textoSinConexion,
} from "./caja";

const YO = huellaDe("https://pc.example.ts.net", "t".repeat(40));

describe("claveDe", () => {
  it("ordena la consulta y quita lo vacío: la misma lectura, la misma clave", () => {
    expect(claveDe("/api/bills", { month: "2026-11", x: undefined })).toBe(
      "GET /api/bills?month=2026-11",
    );
    expect(claveDe("/api/entries?to=2&from=1&q=")).toBe(
      claveDe("/api/entries", { from: "1", to: "2" }),
    );
    expect(claveDe("/api/panel")).toBe("GET /api/panel");
  });
});

describe("huellaDe", () => {
  it("cambia con el servidor o con el token, y no lleva el token dentro", () => {
    const token = "secreto-".repeat(5);
    const a = huellaDe("https://pc.example.ts.net", token);
    expect(a).toBe(huellaDe("https://pc.example.ts.net/", token));
    expect(a).not.toBe(huellaDe("https://otro.example.ts.net", token));
    expect(a).not.toBe(huellaDe("https://pc.example.ts.net", `${token}x`));
    expect(a).toMatch(/^[0-9a-f]{14}$/);
    expect(a).not.toContain("secreto");
  });
});

describe("guardarEnCaja y leerDeCaja", () => {
  it("guarda la última respuesta de cada lectura con su hora", () => {
    let caja = guardarEnCaja(cajaVacia(YO), YO, "GET /a", { n: 1 }, "2026-11-01T08:00:00Z");
    caja = guardarEnCaja(caja, YO, "GET /a", { n: 2 }, "2026-11-02T08:00:00Z");
    expect(leerDeCaja(caja, YO, "GET /a")).toEqual({
      savedAt: "2026-11-02T08:00:00Z",
      body: { n: 2 },
      size: 7,
    });
    expect(leerDeCaja(caja, YO, "GET /b")).toBeUndefined();
  });

  it("de otro servidor o token, no se lee; y al guardar empieza vacía", () => {
    const caja = guardarEnCaja(cajaVacia(YO), YO, "GET /a", 1, "2026-11-01T08:00:00Z");
    const otro = huellaDe("https://pc.example.ts.net", "otro".repeat(10));
    expect(leerDeCaja(caja, otro, "GET /a")).toBeUndefined();
    const nueva = guardarEnCaja(caja, otro, "GET /b", 2, "2026-11-01T09:00:00Z");
    expect(Object.keys(nueva.entries)).toEqual(["GET /b"]);
    expect(nueva.owner).toBe(otro);
  });

  it("con el tope, se borra lo más viejo hasta caber", () => {
    const body = "x".repeat(8); // 10 caracteres en JSON
    let caja = cajaVacia(YO);
    caja = guardarEnCaja(caja, YO, "GET /1", body, "2026-11-01T01:00:00Z", 30);
    caja = guardarEnCaja(caja, YO, "GET /2", body, "2026-11-01T02:00:00Z", 30);
    caja = guardarEnCaja(caja, YO, "GET /3", body, "2026-11-01T03:00:00Z", 30);
    expect(Object.keys(caja.entries).sort()).toEqual(["GET /1", "GET /2", "GET /3"]);
    // Volver a guardar /1 lo hace el más nuevo: el que sale es /2.
    caja = guardarEnCaja(caja, YO, "GET /1", body, "2026-11-01T04:00:00Z", 30);
    caja = guardarEnCaja(caja, YO, "GET /4", body, "2026-11-01T05:00:00Z", 30);
    expect(Object.keys(caja.entries).sort()).toEqual(["GET /1", "GET /3", "GET /4"]);
  });

  it("una respuesta que no cabe sola no se guarda, y la vieja de esa clave se va", () => {
    let caja = guardarEnCaja(cajaVacia(YO), YO, "GET /a", "corto", "2026-11-01T01:00:00Z", 20);
    caja = guardarEnCaja(caja, YO, "GET /a", "x".repeat(50), "2026-11-01T02:00:00Z", 20);
    expect(leerDeCaja(caja, YO, "GET /a")).toBeUndefined();
  });

  it("guarda también un `null` (un resumen que aún no hay)", () => {
    const caja = guardarEnCaja(cajaVacia(YO), YO, "GET /w", null, "2026-11-01T01:00:00Z");
    expect(leerDeCaja(caja, YO, "GET /w")?.body).toBeNull();
  });
});

describe("cajaDeTexto", () => {
  it("lee lo que se guardó y descarta lo roto, lo de otra versión y lo de otro dueño", () => {
    const caja = guardarEnCaja(cajaVacia(YO), YO, "GET /a", [1], "2026-11-01T01:00:00Z");
    expect(cajaDeTexto(JSON.stringify(caja), YO)).toEqual(caja);
    expect(cajaDeTexto("{roto", YO)).toEqual(cajaVacia(YO));
    expect(cajaDeTexto(null, YO)).toEqual(cajaVacia(YO));
    expect(cajaDeTexto("null", YO)).toEqual(cajaVacia(YO));
    expect(cajaDeTexto(JSON.stringify({ ...caja, version: 2 }), YO)).toEqual(cajaVacia(YO));
    expect(cajaDeTexto(JSON.stringify(caja), "otro")).toEqual(cajaVacia("otro"));
    expect(cajaDeTexto(JSON.stringify({ ...caja, entries: null }), YO)).toEqual(cajaVacia(YO));
    const mala = { ...caja, entries: { ...caja.entries, "GET /b": { savedAt: 1 } } };
    expect(Object.keys(cajaDeTexto(JSON.stringify(mala), YO).entries)).toEqual(["GET /a"]);
  });
});

describe("cuándo se sirve lo guardado", () => {
  it("solo sin conexión: nunca con un 401 ni con un error del servidor", () => {
    expect(sirveLoGuardado("NETWORK")).toBe(true);
    expect(sirveLoGuardado(falloDeEstado(502))).toBe(true);
    expect(sirveLoGuardado(falloDeEstado(503))).toBe(true);
    expect(sirveLoGuardado(falloDeEstado(504))).toBe(true);
    expect(falloDeEstado(401)).toBe("UNAUTHORIZED");
    expect(sirveLoGuardado(falloDeEstado(401))).toBe(false);
    expect(sirveLoGuardado(falloDeEstado(500))).toBe(false);
    expect(sirveLoGuardado(falloDeEstado(404))).toBe(false);
    expect(sirveLoGuardado(falloDeEstado(409))).toBe(false);
    // Un 502 con el `{ error }` de la API lo da el propio servidor (el banco falló): no es estar sin él.
    expect(falloDeEstado(502, { error: "No se pudo contactar con Enable Banking." })).toBe(
      "SERVER",
    );
    expect(falloDeEstado(503, { error: 1 })).toBe("GATEWAY");
    expect(falloDeEstado(504, null)).toBe("GATEWAY");
    expect(falloDeEstado(502, "Bad Gateway")).toBe("GATEWAY");
    expect(sirveLoGuardado("INVALID")).toBe(false);
  });
});

describe("textoSinConexion (hora de Madrid)", () => {
  const now = new Date("2026-03-05T10:00:00Z");
  it("de hoy, de ayer, de otro día y de otro año", () => {
    expect(textoSinConexion("2026-03-05T07:30:00Z", now)).toBe(
      "Sin conexión con el servidor. Datos de hoy, 08:30",
    );
    expect(textoSinConexion("2026-03-04T20:10:00Z", now)).toBe(
      "Sin conexión con el servidor. Datos de ayer, 21:10",
    );
    expect(textoSinConexion("2026-03-03T07:30:00Z", now)).toBe(
      "Sin conexión con el servidor. Datos del 3 de marzo, 08:30",
    );
    expect(textoSinConexion("2025-12-31T22:59:00Z", now)).toBe(
      "Sin conexión con el servidor. Datos del 31 de diciembre de 2025, 23:59",
    );
  });
  it("las 23:30 UTC del 4 ya son el 5 en Madrid", () => {
    expect(textoSinConexion("2026-03-04T23:30:00Z", now)).toBe(
      "Sin conexión con el servidor. Datos de hoy, 00:30",
    );
  });
  it("sin nada guardado, solo la primera frase", () => {
    expect(textoSinConexion(null, now)).toBe("Sin conexión con el servidor.");
  });
});

describe("marcarSinConexion", () => {
  it("se queda con lo más viejo que se está enseñando", () => {
    let e = marcarSinConexion(EN_LINEA, "2026-11-02T08:00:00Z");
    e = marcarSinConexion(e, "2026-11-03T08:00:00Z");
    expect(e).toEqual({ offline: true, desde: "2026-11-02T08:00:00Z" });
    e = marcarSinConexion(e, "2026-11-01T08:00:00Z");
    expect(e).toEqual({ offline: true, desde: "2026-11-01T08:00:00Z" });
    expect(marcarSinConexion(e, null)).toBe(e);
  });
  it("sin nada guardado al principio, la primera fecha que llegue", () => {
    const e = marcarSinConexion(EN_LINEA, null);
    expect(e).toEqual({ offline: true, desde: null });
    expect(marcarSinConexion(e, "2026-11-01T08:00:00Z")).toEqual({
      offline: true,
      desde: "2026-11-01T08:00:00Z",
    });
  });
});

describe("crearCaja", () => {
  it("guarda y persiste; cambiar de dueño o cerrar sesión la vacía y borra lo guardado", () => {
    const escrito: Array<string | null> = [];
    const caja = crearCaja({ owner: YO, persistir: (t) => escrito.push(t ? t() : null) });
    caja.guardar("GET /a", { n: 1 }, "2026-11-01T08:00:00Z");
    expect(caja.leer("GET /a")?.body).toEqual({ n: 1 });
    expect(JSON.parse(escrito.at(-1) as string).entries["GET /a"].body).toEqual({ n: 1 });
    // Lo escrito se vuelve a leer al abrir la app.
    const otra = crearCaja({ owner: YO, texto: escrito.at(-1) ?? null, persistir: () => {} });
    expect(otra.leer("GET /a")?.savedAt).toBe("2026-11-01T08:00:00Z");

    caja.cambiarDueno(YO);
    expect(caja.leer("GET /a")).toBeDefined();
    caja.cambiarDueno(huellaDe("https://pc.example.ts.net", "nuevo".repeat(8)));
    expect(caja.leer("GET /a")).toBeUndefined();
    expect(escrito.at(-1)).toBeNull();

    caja.guardar("GET /b", 2, "2026-11-01T09:00:00Z");
    caja.vaciar();
    expect(caja.leer("GET /b")).toBeUndefined();
    expect(escrito.at(-1)).toBeNull();
  });

  it("el token no está en lo que se escribe", () => {
    const token = "mi-token-secreto-de-cuarenta-caracteres!";
    const escrito: string[] = [];
    const caja = crearCaja({
      owner: huellaDe("https://pc.example.ts.net", token),
      persistir: (t) => {
        const x = t?.();
        if (x) escrito.push(x);
      },
    });
    caja.guardar("GET /api/panel", { ok: true }, "2026-11-01T08:00:00Z");
    expect(escrito.join("")).not.toContain(token);
  });
});

describe("crearConexion", () => {
  it("avisa al cambiar, no al repetir, y «al volver» solo al recuperar el servidor", () => {
    const cambios: boolean[] = [];
    const c = crearConexion((e) => cambios.push(e.offline));
    let avisos = 0;
    let vueltas = 0;
    const quitar = c.subscribe(() => avisos++);
    c.alVolver(() => vueltas++);

    c.enLinea();
    expect(avisos).toBe(0);
    c.sinConexion("2026-11-02T08:00:00Z");
    c.sinConexion("2026-11-03T08:00:00Z"); // más nuevo: sigue el más viejo, sin aviso
    expect(c.get()).toEqual({ offline: true, desde: "2026-11-02T08:00:00Z" });
    expect(avisos).toBe(1);
    c.sinConexion("2026-11-01T08:00:00Z");
    expect(avisos).toBe(2);
    expect(vueltas).toBe(0);
    c.enLinea();
    expect(c.get()).toBe(EN_LINEA);
    expect(vueltas).toBe(1);
    expect(cambios).toEqual([true, true, false]);

    quitar();
    c.sinConexion(null);
    expect(avisos).toBe(3); // ya no escucha
    c.reiniciar();
    expect(c.get().offline).toBe(false);
  });
});

describe("crearConexion sin quien vigile", () => {
  it("funciona igual y deja de avisar a quien se quita de «al volver»", () => {
    const c = crearConexion();
    let vueltas = 0;
    const quitar = c.alVolver(() => vueltas++);
    c.sinConexion(null);
    quitar();
    c.enLinea();
    expect(vueltas).toBe(0);
  });
});

describe("tope con horas iguales y desordenadas", () => {
  it("borra primero la más vieja aunque lleguen sin orden", () => {
    let caja = cajaVacia(YO);
    caja = guardarEnCaja(caja, YO, "GET /c", "x".repeat(10), "2026-11-03T08:00:00Z", 100);
    caja = guardarEnCaja(caja, YO, "GET /a", "x".repeat(10), "2026-11-01T08:00:00Z", 100);
    caja = guardarEnCaja(caja, YO, "GET /b", "x".repeat(10), "2026-11-01T08:00:00Z", 100);
    caja = guardarEnCaja(caja, YO, "GET /d", "x".repeat(10), "2026-11-02T08:00:00Z", 100);
    caja = guardarEnCaja(caja, YO, "GET /e", "x".repeat(80), "2026-11-04T08:00:00Z", 100);
    expect(Object.keys(caja.entries).sort()).toEqual(["GET /c", "GET /e"]);
  });
});

describe("al abrir la caja", () => {
  it("lo de otro dueño o roto se borra enseguida; lo propio, no", () => {
    const de = (owner: string) => {
      const escrito: (string | null)[] = [];
      const c = crearCaja({ owner: YO, persistir: (t) => escrito.push(t ? t() : null) });
      c.guardar("GET /a", 1, "2026-11-01T08:00:00Z");
      const texto = escrito.at(-1) as string;
      const borrados: (string | null)[] = [];
      crearCaja({ owner, texto, persistir: (t) => borrados.push(t ? t() : null) });
      return borrados;
    };
    expect(de(YO)).toEqual([]);
    expect(de(huellaDe("https://pc.example.ts.net", "otro".repeat(10)))).toEqual([null]);
    const rotos: (string | null)[] = [];
    crearCaja({ owner: YO, texto: "{roto", persistir: (t) => rotos.push(t ? t() : null) });
    expect(rotos).toEqual([null]);
  });
});
