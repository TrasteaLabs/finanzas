import { MARCAS } from "./marcas";

export type Marca = { title: string; hex: string; path: string };

/** Palabras que sobran en el nombre de un comercio o recibo («Netflix SL», «Spotify.com», «*Uber»). */
const RUIDO = new Set(["sl", "slu", "sa", "sau", "es", "espana", "com", "www", "net", "eu"]);

/** Frases (ya normalizadas) que casan con una marca distinta de su propia clave. */
const ALIAS: Record<string, string> = {
  "hbo max": "max",
  "apple tv": "appletv",
  "apple music": "applemusic",
  "google drive": "googledrive",
  "google one": "google",
  "google play": "google",
  "youtube music": "youtubemusic",
  "youtube premium": "youtube",
  "just eat": "justeat",
  "uber eats": "ubereats",
  "play station": "playstation",
  "paramount plus": "paramountplus",
  paramount: "paramountplus",
  "nord vpn": "nordvpn",
  "mc donalds": "mcdonalds",
  "burger king": "burgerking",
  "caixa bank": "caixabank",
};

const MAX_PALABRAS = 3;

/** Minúsculas, sin tildes ni signos, sin ruido ni números: lista de palabras. */
export function palabrasDe(nombre: string): string[] {
  return nombre
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`]/g, "")
    .replace(/(?<=\b[a-z])\.(?=[a-z]\b)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((p) => p !== "" && !RUIDO.has(p) && !/^\d+$/.test(p));
}

function marcaDeFrase(frase: string): Marca | null {
  const clave = ALIAS[frase] ?? frase.replaceAll(" ", "");
  if (frase.includes(" ") && ALIAS[frase] === undefined) return null;
  return Object.hasOwn(MARCAS, clave) ? (MARCAS[clave] as Marca) : null;
}

/**
 * La marca conocida de un nombre de recibo o comercio, o `null`. Casa por palabras completas
 * (o frases de hasta tres), nunca por trozos: «Máxima» no es Max ni «Ingreso» es ING.
 */
export function marcaDe(nombre: string): Marca | null {
  const palabras = palabrasDe(nombre);
  for (let i = 0; i < palabras.length; i++) {
    for (let n = Math.min(MAX_PALABRAS, palabras.length - i); n >= 1; n--) {
      const marca = marcaDeFrase(palabras.slice(i, i + n).join(" "));
      if (marca) return marca;
    }
  }
  return null;
}
