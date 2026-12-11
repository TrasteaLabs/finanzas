/** La vigilancia del móvil (019): pregunta cada 15 s solo mientras no hay conexión. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { conexion, VIGILANCIA_MS, vigilarCon } from "./conexion";

afterEach(() => {
  vigilarCon(null);
  conexion.reiniciar();
  vi.useRealTimers();
});

describe("vigilar el servidor", () => {
  it("pregunta cada 15 s sin conexión y deja de hacerlo al volver", async () => {
    vi.useFakeTimers();
    let preguntas = 0;
    vigilarCon(async () => {
      preguntas++;
      if (preguntas === 2) conexion.enLinea();
    });
    await vi.advanceTimersByTimeAsync(VIGILANCIA_MS * 2);
    expect(preguntas).toBe(0);

    conexion.sinConexion(null);
    await vi.advanceTimersByTimeAsync(VIGILANCIA_MS);
    expect(preguntas).toBe(1);
    await vi.advanceTimersByTimeAsync(VIGILANCIA_MS);
    expect(preguntas).toBe(2);
    expect(conexion.get().offline).toBe(false);
    await vi.advanceTimersByTimeAsync(VIGILANCIA_MS * 3);
    expect(preguntas).toBe(2);
  });

  it("si ya no había conexión al darle cómo preguntar, empieza enseguida a vigilar", async () => {
    vi.useFakeTimers();
    conexion.sinConexion(null);
    let preguntas = 0;
    vigilarCon(async () => {
      preguntas++;
    });
    await vi.advanceTimersByTimeAsync(VIGILANCIA_MS);
    expect(preguntas).toBe(1);
  });
});
