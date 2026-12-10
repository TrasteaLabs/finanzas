import { describe, expect, it } from "vitest";
import { sinComentarios, VOZ_PROHIBIDA, vozProhibida } from "./voz";

describe("la voz prohibida caza lo que promete", () => {
  it.each([
    "¿Estás seguro de que quieres borrarlo?",
    "¿Estas segura?",
    "Cargando…",
    "Cargando...",
    "Cargando la cola…",
    "Llega pronto",
    "¡Ups! Algo ha fallado",
    "¡Atención!",
    "Lo hemos guardado",
    "Nuestro equipo",
    "nosotros te avisamos",
  ])("«%s»", (texto) => {
    expect(vozProhibida(`const t = "${texto}";`)).toHaveLength(1);
  });

  it.each([
    "Te avisaré el 2 dic",
    "Cargando el panel",
    "Cargando los datos",
    "No sé de qué cuenta es",
    "Prontuario", // palabra que empieza igual
  ])("deja pasar «%s»", (texto) => {
    expect(vozProhibida(`const t = "${texto}";`)).toEqual([]);
  });

  it("no cuenta los comentarios, ni de línea ni de bloque ni de JSX", () => {
    const codigo = [
      "// nada de «Cargando…»",
      "/* el «nosotros» de empresa,",
      "   tampoco */",
      "<p>{/* ¡Ups! */}Hola</p>",
      'const url = "https://ejemplo.test"; // como pronto',
    ].join("\n");
    expect(vozProhibida(codigo)).toEqual([]);
    expect(sinComentarios(codigo)).toContain('"https://ejemplo.test"');
    // Las líneas se conservan para poder decir dónde está cada cosa.
    expect(sinComentarios(codigo).split("\n")).toHaveLength(5);
  });

  it("dice la línea y qué ha encontrado", () => {
    expect(vozProhibida('a\nconst t = "¡Ups!";')).toEqual(['2: ¡Ups! · const t = "¡Ups!";']);
  });

  it("un comentario dentro de comillas es texto", () => {
    expect(vozProhibida('const t = "// pronto";')).toHaveLength(1);
    expect(vozProhibida("const t = 'a\\'b pronto';")).toHaveLength(1);
  });

  it("aguanta un comentario sin cerrar y una barra al final de unas comillas", () => {
    expect(vozProhibida("a\n/* pronto, sin cerrar")).toEqual([]);
    expect(sinComentarios("a\n/* x\ny")).toBe("a\n\n");
    expect(sinComentarios('"\\')).toBe('"\\');
  });

  it("tiene las seis reglas de §9", () => {
    expect(VOZ_PROHIBIDA.map(([q]) => q)).toHaveLength(6);
  });
});
