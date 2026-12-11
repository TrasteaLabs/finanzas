/**
 * A qué cuenta va un extracto cuando no se elige (encargo 019): «Detectar por el fichero» y los
 * Norma 43 de varias cuentas. Sirve igual para las cuentas del manifiesto y para las dadas de alta
 * desde la web, que no tienen lista de ficheros ni referencia, pero sí IBAN o últimos dígitos.
 *
 * Solo se devuelve una cuenta si la coincidencia es segura (una y solo una); si no, `undefined` y
 * se pregunta la cuenta, como siempre.
 */
import type { Manifest, ManifestAccount } from "./manifest";

/** Una cuenta y solo una, o ninguna. */
const only = (list: readonly ManifestAccount[]): ManifestAccount | undefined =>
  list.length === 1 ? list[0] : undefined;

/**
 * La referencia de Norma 43 (`banco-oficina-cuenta`) de un IBAN español: ES, dos de control, 4 de
 * banco, 4 de oficina, 2 de control y 10 de cuenta. `undefined` si no es español.
 */
export function ibanRef(iban: string): string | undefined {
  const m = /^ES\d{2}(\d{4})(\d{4})\d{2}(\d{10})$/.exec(iban);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}

/** Un IBAN dentro de un texto, entero o en grupos separados por espacios, sin letras ni cifras pegadas. */
const IBAN_IN_TEXT = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![A-Z0-9])/g;

/** Los IBAN que trae un nombre de fichero (en mayúsculas y sin espacios). */
function ibansIn(fileName: string): string[] {
  return (fileName.toUpperCase().match(IBAN_IN_TEXT) ?? []).map((i) => i.replace(/ /g, ""));
}

/** Los números del nombre de fichero, cada uno por separado (`12-2025` son dos). */
const numbersIn = (fileName: string): string[] => fileName.match(/\d+/g) ?? [];

/** Un número que parece de cuenta (10 o más cifras): no una fecha como `20261125`. */
const CUENTA_MIN_CIFRAS = 10;

/**
 * ¿Es `digits` la cola de la cuenta en este número? Un número suelto tiene que ser exactamente esos
 * dígitos («ahorro 0002»); uno largo, de cuenta, puede acabar en ellos. Así una fecha del nombre
 * no se confunde con la cola de una cuenta.
 */
const cierra = (n: string, digits: string): boolean =>
  n === digits || (n.length >= CUENTA_MIN_CIFRAS && n.endsWith(digits));

/**
 * La cuenta de un extracto de una sola cuenta, sin elegirla:
 *  1. la que lo lista en `files` (manifiesto);
 *  2. la que tiene el IBAN que trae el nombre del fichero;
 *  3. la cuya cola de dígitos cierra uno de los números del nombre (o de su IBAN);
 *  4. si el nombre no trae ningún IBAN, la única cuenta que admite ese formato de extracto.
 */
export function accountForStatement(
  manifest: Manifest,
  fileName: string,
  parserId: string,
): ManifestAccount | undefined {
  const accounts = manifest.accounts;
  const listed = accounts.find((a) => a.files.includes(fileName));
  if (listed !== undefined) return listed;

  const ibans = ibansIn(fileName);
  const byIban = only(accounts.filter((a) => a.iban !== undefined && ibans.includes(a.iban)));
  if (byIban !== undefined) return byIban;

  const numbers = [...numbersIn(fileName), ...ibans.map((i) => i.replace(/\D/g, ""))];
  const byDigits = accounts.filter(
    (a) => a.digits !== undefined && numbers.some((n) => cierra(n, a.digits ?? "")),
  );
  if (byDigits.length > 0) return only(byDigits);

  // Un IBAN que no es de ninguna cuenta: es de otra que no está dada de alta. No se adivina.
  if (ibans.length > 0) return undefined;
  return only(accounts.filter((a) => a.parsers?.includes(parserId) === true));
}

/** La cuenta de un grupo de un Norma 43: por su referencia, por su IBAN o por sus últimos dígitos. */
export function accountForRef(manifest: Manifest, ref: string): ManifestAccount | undefined {
  const accounts = manifest.accounts;
  const byRef = accounts.find((a) => a.accountRef === ref);
  if (byRef !== undefined) return byRef;
  const byIban = only(accounts.filter((a) => a.iban !== undefined && ibanRef(a.iban) === ref));
  if (byIban !== undefined) return byIban;
  const number = ref.replace(/\D/g, "");
  return only(accounts.filter((a) => a.digits !== undefined && number.endsWith(a.digits)));
}
