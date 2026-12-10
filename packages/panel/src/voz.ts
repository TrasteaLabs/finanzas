/**
 * La voz de la casa (Cristal §9 y §14.1; encargo 016): lo que ningún texto de la app dice. Lo usan
 * los tests de voz de la web y del móvil, que leen su código sin comentarios.
 */
export const VOZ_PROHIBIDA: readonly (readonly [string, RegExp])[] = [
  ["¿Estás seguro?", /¿\s*Est[áa]s\s+segur[oa]/i],
  ["Cargando…", /Cargando[^"'`\n]*?(?:…|\.\.\.)/i],
  ["pronto", /\bpronto\b/i],
  ["¡Ups!", /¡\s*Ups/i],
  ["¡Atención!", /¡\s*Atenci[óo]n/i],
  ["el «nosotros» de empresa", /\b(?:nosotros|nosotras|hemos|nuestr[oa]s?)\b/i],
];

/**
 * Quita los comentarios de un fichero de código (`//`, `/* … *\/` y `{/* … *\/}` de JSX), para que
 * una explicación como «nada de "Cargando…"» no cuente como texto de la app. Respeta lo que va entre
 * comillas: una URL `https://` no es un comentario.
 */
export function sinComentarios(codigo: string): string {
  let fuera = "";
  let i = 0;
  let comilla: string | null = null;
  while (i < codigo.length) {
    const c = codigo[i] as string;
    const d = codigo[i + 1];
    if (comilla) {
      fuera += c;
      if (c === "\\") {
        fuera += d ?? "";
        i += 2;
        continue;
      }
      if (c === comilla) comilla = null;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      comilla = c;
      fuera += c;
      i += 1;
      continue;
    }
    if (c === "/" && d === "/") {
      while (i < codigo.length && codigo[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && d === "*") {
      const fin = codigo.indexOf("*/", i + 2);
      const trozo = codigo.slice(i, fin < 0 ? codigo.length : fin + 2);
      fuera += trozo.replace(/[^\n]/g, "");
      i = fin < 0 ? codigo.length : fin + 2;
      continue;
    }
    fuera += c;
    i += 1;
  }
  return fuera;
}

/** Las líneas de `codigo` (sin comentarios) que dicen algo prohibido: «n: qué · la línea». */
export function vozProhibida(codigo: string): string[] {
  return sinComentarios(codigo)
    .split("\n")
    .flatMap((linea, i) =>
      VOZ_PROHIBIDA.filter(([, re]) => re.test(linea)).map(
        ([que]) => `${i + 1}: ${que} · ${linea.trim().slice(0, 100)}`,
      ),
    );
}
