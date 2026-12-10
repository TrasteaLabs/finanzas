/**
 * El cazador de lo de casa (017). Las palabras de casa (nombres y lugares de quien mantiene la app)
 * van como huellas SHA-256 de la palabra en minúsculas y sin tildes, para no escribir en un repo
 * público lo que se caza. No es un secreto (una lista de nombres las encuentra): solo no se leen de
 * pasada. El test es `casa-fuera.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export const HOME_WORDS = [
  "ee7d81103f122bb171ce1eb2b8da9b44403f2b2da7924b48b3fafe0ba36b5a81",
  "e9b71991b7f947a3467fff8aeb5f6944a34cb9c5f9ab9e605411dd3655190c6c",
  "ba97881310fe0c1488176e532fd7e70ec3548e5b6cdc297492c0f42cf2a23892",
  "24d4b96f58da6d4a8512313bbd02a28ebf0ca95dec6e4c86ef78ce7f01e788ac",
  "91decd0c42b79a764bbc9d12792363115ad4392c5b91e731c772141575daf369",
  "5d61be131f92c97c610a63f0dcbc66f5040b5e1f1f03124d1ccfb65ba3e4440e",
];

export const wordHash = (word: string) =>
  createHash("sha256")
    .update(word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())
    .digest("hex");

/**
 * Las palabras de `text` que son de casa. Una palabra es una tira de letras entera; una letra con
 * la tilde descompuesta (NFD) cuenta como una, y `camelCase` se parte en dos.
 */
export function homeWords(text: string, list: readonly string[] = HOME_WORDS): string[] {
  const words = text.normalize("NFC").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2");
  return (words.match(/\p{L}+/gu) ?? []).filter((w) => list.includes(wordHash(w)));
}

/** ¿Tiene `iban` (con o sin espacios) dígitos de control válidos (ISO 13616, módulo 97)? */
export function validIban(iban: string): boolean {
  const compact = iban.replace(/[\s-]+/g, "").toUpperCase();
  const moved = compact.slice(4) + compact.slice(0, 4);
  const digits = moved.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

// El plan y la entrega del 017 hablan del repo privado y se quedan en él: la sesión que hace el
// corte quita esta carpeta antes del commit público. Los encargos de después (018 en adelante)
// son públicos y se miran como todo lo demás.
export const PRIVATE = ["docs/encargos/017-publica/"];
/** El test escribe lo que caza para probar que lo caza; la lista de pendientes nombra ficheros. */
const HUNTERS = ["scripts/casa.ts", "scripts/casa-fuera.test.ts", "scripts/casa-pendiente.json"];
/** Se miran a mano (imágenes, fuentes): de ellos solo se lee el nombre. */
const BINARY = /\.(png|jpe?g|webp|gif|ico|woff2?|ttf|otf|jks|keystore|mp4|webm|bin|jar)$/i;
/** Documentos que el cazador no sabe leer: un extracto así no entra sin que alguien lo mire. */
const UNREADABLE = /\.(pdf|xls|ods|odt|docx?|zip|gz|7z|rar)$/i;

/** Equipos de Tailscale de ejemplo, que no son de nadie. */
const EXAMPLE_TAILNETS = /(?:^|\.)(?:example|tu-red)\.ts\.net$/;

const PATTERNS: [string, (line: string) => boolean][] = [
  [
    "ruta del PC",
    (l) =>
      /[A-Za-z]:[\\/]+Users[\\/]|\/c\/Users\//i.test(l) || /(?<![\w.])\/(?:home|Users)\/\w/.test(l),
  ],
  [
    "correo personal",
    (l) => /[\w.+-]+@(?:gmail|googlemail|hotmail|outlook|live|icloud|yahoo)\.\w+/i.test(l),
  ],
  // Con cualquier agrupación (espacios, guiones), en minúsculas y pegado a lo que sea.
  ["IBAN válido", (l) => (l.match(/ES(?:[\s-]*\d){22}/gi) ?? []).some(validIban)],
  [
    "equipo de Tailscale",
    (l) =>
      (l.match(/[\w.-]+\.ts\.net\b/gi) ?? []).some((h) => !EXAMPLE_TAILNETS.test(h.toLowerCase())),
  ],
  ["el móvil de casa", (l) => /\boppo\b|find ?x8|coloros/i.test(l)],
];

/** Lo que sí puede ir, con su porqué: se quita de la línea antes de buscar. */
const ALLOWED: { files: (f: string) => boolean; text: string; why: string }[] = [
  {
    files: (f) =>
      ["packages/panel/src/acerca.ts", "packages/panel/src/acerca.test.ts", "DESIGN.md"].includes(
        f,
      ),
    text: "Hecho en casa por Álvaro · Córdoba, 2026",
    why: "la firma del estudio en Acerca de: quien hace la app, no quien la usa",
  },
  {
    files: (f) => f === "packages/categorizer/src/merchant-noise.ts",
    text: '"CORDOBA",',
    why: "una ciudad más en la lista de ciudades que se quitan del concepto",
  },
  {
    files: (f) => f.endsWith("/CapturePolicy.kt"),
    text: '"com.coloros.mms",',
    why: "el paquete de SMS de un fabricante, en la lista de apps de mensajería que nunca se leen",
  },
  {
    files: (f) => f === "ESTADO.md",
    text: "- [oppo] ",
    why: "la etiqueta de la Bandeja de Becario para «probar con el móvil en la mano»",
  },
];

/**
 * Las líneas de `text` (del fichero `file`) con algo de casa, como `fichero:línea (qué)`. `words`
 * cambia las huellas, para probarlo sin escribir las de verdad.
 */
export function leaks(file: string, text: string, words: readonly string[] = HOME_WORDS): string[] {
  const allowed = ALLOWED.filter((a) => a.files(file));
  return text.split("\n").flatMap((raw, i) => {
    const line = allowed.reduce((l, a) => l.split(a.text).join(" "), raw);
    const found = [
      ...homeWords(line, words).map(() => "palabra de casa"),
      ...PATTERNS.filter(([, test]) => test(line)).map(([what]) => what),
    ];
    return found.length ? [`${file}:${i + 1} (${[...new Set(found)].join(", ")})`] : [];
  });
}

/** El texto de un `.xlsx`: el de sus XML, sin etiquetas, una celda por línea. */
export function xlsxText(bytes: Uint8Array): string {
  return Object.entries(unzipSync(bytes))
    .filter(([name]) => name.endsWith(".xml"))
    .map(([, data]) => strFromU8(data).replace(/<[^>]+>/g, "\n"))
    .join("\n");
}

/** Los ficheros que irían al repo (los de git y los nuevos no ignorados), menos los del cazador. */
export function tree(): string[] {
  return execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((f) => f && !HUNTERS.includes(f) && !PRIVATE.some((p) => f.startsWith(p)));
}

/** Lo que hay de casa en un nombre de fichero (`fichero:0`), y si es un documento que no se lee. */
export function nameLeaks(file: string, words: readonly string[] = HOME_WORDS): string[] {
  const found = leaks(file, file, words).map((l) => l.replace(/:1 \(/, ":0 ("));
  return UNREADABLE.test(file) ? [...found, `${file}:0 (documento que no se sabe leer)`] : found;
}

/** Lo que hay de casa en el árbol, por fichero: en su nombre y en lo que lleva dentro. */
export function scanTree(files = tree()): Map<string, string[]> {
  const byFile = new Map<string, string[]>();
  for (const f of files) {
    const inName = nameLeaks(f);
    if (inName.length) byFile.set(f, inName);
    if (BINARY.test(f) || UNREADABLE.test(f)) continue;
    let bytes: Buffer;
    try {
      bytes = readFileSync(ROOT + f);
    } catch {
      continue; // borrado y aún sin confirmar en git
    }
    const text = f.endsWith(".xlsx") ? xlsxText(new Uint8Array(bytes)) : bytes.toString("utf8");
    const found = [...inName, ...leaks(f, text)];
    if (found.length) byFile.set(f, found);
  }
  return byFile;
}
