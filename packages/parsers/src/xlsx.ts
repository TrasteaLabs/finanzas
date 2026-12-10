/**
 * Lector mínimo de .xlsx: devuelve las filas de una hoja como texto crudo.
 * Un .xlsx es un zip con XML; se lee con `fflate` (el mismo que escribe los datos de prueba),
 * sin añadir una librería de hojas de cálculo entera. Los números se devuelven
 * tal cual vienen en el XML, sin pasar por `float`, pero con el separador decimal de la
 * configuración del banco (`decimal`), para convertirlos a
 * céntimos sin errores de redondeo.
 */
import { strFromU8, unzipSync } from "fflate";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, body: string) => {
    if (body.startsWith("#x")) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return ENTITIES[body] ?? whole;
  });
}

/** Texto de un `<si>`/`<is>`: concatena los `<t>` (también los de texto enriquecido) y salta la fonética. */
function textOf(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of withoutPhonetic.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) {
    out += decodeXml(m[1] ?? "");
  }
  return out;
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/[^A-Z]/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function isXlsx(bytes: Uint8Array): boolean {
  return (
    bytes.length > 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/** Filas de la primera hoja. Las celdas vacías son "". */
export function readXlsxRows(bytes: Uint8Array, decimal: "," | "." = "."): string[][] {
  const files = unzipSync(bytes);
  const sheetFile = Object.keys(files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]))[0];
  if (!sheetFile) throw new Error("El .xlsx no tiene hojas");

  const sharedFile = files["xl/sharedStrings.xml"];
  const shared = sharedFile
    ? [...strFromU8(sharedFile).matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) =>
        textOf(m[1] ?? ""),
      )
    : [];

  const sheetXml = strFromU8(files[sheetFile] as Uint8Array);
  const rows: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const c of (rowMatch[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? "";
      const body = c[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
      if (ref === undefined) continue;
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (type === "inlineStr") value = textOf(body);
      else if (v !== undefined && type === "s") value = shared[Number(v)] ?? "";
      else if (v !== undefined)
        value = type === "str" ? decodeXml(v) : decodeXml(v).replace(".", decimal);
      row[columnIndex(ref)] = value;
    }
    rows.push(Array.from(row, (x) => x ?? ""));
  }
  return rows;
}
