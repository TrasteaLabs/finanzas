import { describe, expect, it } from "vitest";
import { buscarNodo, buscarNodos, leerArranque, leerGfxinfo } from "./medidas-gfxinfo";

const GFXINFO = `
Applications Graphics Acceleration Info:
Uptime: 1000 Realtime: 1000

** Graphics info for pid 1234 [es.finanzas.mobile] **

Stats since: 123456789ns
Total frames rendered: 400
Janky frames: 60 (15.00%)
Janky frames (legacy): 90 (22.50%)
50th percentile: 8ms
`;

describe("leerGfxinfo", () => {
  it("lee los fotogramas y los lentos, con la línea «legacy» delante o detrás", () => {
    expect(leerGfxinfo(GFXINFO)).toEqual({ total: 400, lentos: 60, porcentaje: 15 });
    const al_reves = GFXINFO.replace(
      /Janky frames: .*\nJanky frames \(legacy\): .*\n/,
      "Janky frames (legacy): 90 (22.50%)\nJanky frames: 60 (15.00%)\n",
    );
    expect(leerGfxinfo(al_reves).lentos).toBe(60);
  });

  it("sin la línea «legacy» sigue funcionando", () => {
    const sin = GFXINFO.replace(/Janky frames \(legacy\).*\n/, "");
    expect(leerGfxinfo(sin)).toEqual({ total: 400, lentos: 60, porcentaje: 15 });
  });

  it("redondea el porcentaje a dos decimales", () => {
    const s = "Total frames rendered: 7\nJanky frames: 1 (14.28%)\n";
    expect(leerGfxinfo(s).porcentaje).toBe(14.29);
  });

  it("con cero fotogramas el porcentaje es 0", () => {
    expect(leerGfxinfo("Total frames rendered: 0\nJanky frames: 0 (0.00%)\n")).toEqual({
      total: 0,
      lentos: 0,
      porcentaje: 0,
    });
  });

  it("lanza si falta alguna de las dos líneas", () => {
    expect(() => leerGfxinfo("Janky frames: 3 (1.00%)\n")).toThrow(/Total frames rendered/);
    expect(() => leerGfxinfo("Total frames rendered: 10\nJanky frames (legacy): 3 (1%)\n")).toThrow(
      /Janky frames/,
    );
  });
});

describe("leerArranque", () => {
  it("saca el TotalTime en ms", () => {
    const s =
      "Starting: Intent { cmp=x/.Main }\nStatus: ok\nThisTime: 640\nTotalTime: 812\nWaitTime: 830\nComplete";
    expect(leerArranque(s)).toBe(812);
  });

  it("lanza si no hay TotalTime", () => {
    expect(() => leerArranque("Error: Activity not started")).toThrow(/TotalTime/);
  });
});

const XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.view.View" content-desc="Inicio" clickable="true" bounds="[0,2000][360,2200]" />
  <node index="1" text="" class="android.view.View" content-desc="Revisión, 3 por revisar" bounds="[360,2000][720,2200]" />
  <node index="2" text="Elegir categoría" class="android.widget.TextView" content-desc="" bounds="[100,100][300,200]" />
  <node index="3" text="" content-desc="Cerrar" bounds="[0,0][1080,2376]" />
  <node index="4" text="" content-desc="Cerrar" bounds="[900,300][1000,400]" />
  <node index="5" text="" content-desc="Cosa, 12 &amp; 3" bounds="[0,10][100,20]" />
</hierarchy>`;

describe("buscarNodo", () => {
  it("encuentra por content-desc exacto y devuelve el centro", () => {
    expect(buscarNodo(XML, { desc: "Inicio" })).toEqual({ x: 180, y: 2100 });
  });

  it("encuentra por patrón", () => {
    expect(buscarNodo(XML, { desc: /^Revisión/ })).toEqual({ x: 540, y: 2100 });
  });

  it("encuentra por texto", () => {
    expect(buscarNodo(XML, { texto: "Elegir categoría" })).toEqual({ x: 200, y: 150 });
  });

  it("deshace las entidades XML", () => {
    expect(buscarNodo(XML, { desc: "Cosa, 12 & 3" })).toEqual({ x: 50, y: 15 });
  });

  it("devuelve el primero si hay varios, y null si no está", () => {
    expect(buscarNodo(XML, { desc: "Cerrar" })).toEqual({ x: 540, y: 1188 });
    expect(buscarNodo(XML, { desc: "No existe" })).toBeNull();
    expect(buscarNodo(XML, {})).toBeNull();
  });
});

describe("buscarNodos", () => {
  it("devuelve todos en el orden del árbol", () => {
    expect(buscarNodos(XML, { desc: "Cerrar" })).toEqual([
      { x: 540, y: 1188 },
      { x: 950, y: 350 },
    ]);
  });
});
