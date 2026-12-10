import { describe, expect, it } from "vitest";
import { contarFotogramas, type EventoTraza } from "./traza";

const frame = (
  state: string,
  ph = "b",
  name = "PipelineReporter",
  clave = "frame_reporter",
): EventoTraza => ({ name, ph, ts: 1, args: { [clave]: { state } } });

describe("contarFotogramas", () => {
  it("cuenta como lentos los perdidos y los parciales", () => {
    const t = contarFotogramas([
      frame("STATE_PRESENTED_ALL"),
      frame("STATE_PRESENTED_ALL"),
      frame("STATE_PRESENTED_PARTIAL"),
      frame("STATE_DROPPED"),
    ]);
    expect(t).toEqual({ total: 4, lentos: 2, porcentaje: 50 });
  });

  it("lee también el nombre antiguo de Chrome (chrome_frame_reporter)", () => {
    const t = contarFotogramas([
      frame("STATE_PRESENTED_ALL", "b", "PipelineReporter", "chrome_frame_reporter"),
      frame("STATE_DROPPED", "b", "PipelineReporter", "chrome_frame_reporter"),
    ]);
    expect(t).toEqual({ total: 2, lentos: 1, porcentaje: 50 });
  });

  it("ignora el cierre de cada fotograma, los sin cambio y otros eventos", () => {
    const t = contarFotogramas([
      frame("STATE_PRESENTED_ALL"),
      frame("STATE_PRESENTED_ALL", "e"),
      frame("STATE_NO_UPDATE_DESIRED"),
      frame("STATE_DROPPED", "b", "OtroEvento"),
      { name: "PipelineReporter", ph: "b", ts: 2 },
      { name: "PipelineReporter", ph: "b", ts: 3, args: { chrome_frame_reporter: 7 } },
      { name: "PipelineReporter", ph: "b", ts: 4, args: { chrome_frame_reporter: {} } },
    ]);
    expect(t).toEqual({ total: 1, lentos: 0, porcentaje: 0 });
  });

  it("cuenta solo el árbol con más fotogramas (la página, no la interfaz del navegador)", () => {
    const de = (id: number, state: string): EventoTraza => ({
      name: "PipelineReporter",
      ph: "b",
      ts: 1,
      args: { frame_reporter: { state, layer_tree_host_id: id } },
    });
    const t = contarFotogramas([
      de(2, "STATE_PRESENTED_ALL"),
      de(2, "STATE_PRESENTED_ALL"),
      de(2, "STATE_DROPPED"),
      de(1, "STATE_DROPPED"),
      de(3, "STATE_DROPPED"),
    ]);
    expect(t.total).toBe(3);
    expect(t.lentos).toBe(1);
    expect(t.porcentaje).toBeCloseTo(33.33, 1);
  });

  it("una traza sin fotogramas da cero de cero", () => {
    expect(contarFotogramas([])).toEqual({ total: 0, lentos: 0, porcentaje: 0 });
  });
});
