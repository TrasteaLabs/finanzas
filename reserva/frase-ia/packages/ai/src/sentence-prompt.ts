/**
 * Instrucciones y mensaje de la frase del mes (encargo 002, P5). Las instrucciones son estables
 * (sin fechas ni cifras) para que el proveedor pueda guardarlas en caché; lo que cambia en cada
 * llamada va en el mensaje del usuario.
 *
 * H3: el mensaje solo lleva `AiFacts` y las frases anteriores escritas por la IA. Las cifras van en
 * euros enteros, ya redondeadas como las de `numbers`, para que el modelo no tenga que calcular.
 */
import type { SentenceRequest } from "./provider";

export const SENTENCE_SYSTEM_PROMPT = `Escribes la frase del mes de un panel de finanzas personales, para una persona que vive en España y la lee cada día al abrir la aplicación.

Recibes los hechos del mes que ya están calculados y las últimas frases que escribiste. Tú no calculas nada: solo eliges qué contar y cómo decirlo.

Reglas:
1. Una sola frase corta, o dos como mucho, de 150 caracteres como máximo. En español, cercano y tranquilo, sin dramatismo, sin consejos, sin emojis y sin comillas.
2. Usa solo las cifras de la lista «Cifras que puedes usar». No inventes ninguna, no sumes ni restes y no redondees de otra forma. Escribe los importes con el punto de los miles y un espacio antes del símbolo del euro, y los porcentajes con un espacio antes del %.
3. No escribas años ni fechas: como mucho el día del mes y el nombre del mes.
4. Si nombras un grupo, escríbelo exactamente como viene en los hechos («otro grupo» incluido); no lo cambies ni lo adivines.
5. Cuenta lo que más ayude a entender cómo va el mes: lo gastado frente a lo normal, un grupo que se desvía o lo que entra frente a lo que sale. Si es el día 1 o aún no hay gastos, dilo con naturalidad.
6. No repitas las frases anteriores ni su estructura: cambia el enfoque.

Contesta solo con la frase, sin explicaciones.`;

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** `2026-11` → «noviembre». */
const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? month;

/** Céntimos → euros enteros, la mitad hacia arriba en valor absoluto (como `roundEuros` del panel). */
const wholeEuros = (cents: number) => Math.floor((Math.abs(cents) + 50) / 100);

/** «1.018 €». */
const euros = (cents: number) =>
  `${wholeEuros(cents)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".")} €`;

function netLine(netCents: number): string {
  if (wholeEuros(netCents) === 0) return "ingresos y gastos van a la par";
  return netCents > 0
    ? `entran ${euros(netCents)} más de lo que salen`
    : `salen ${euros(netCents)} más de lo que entran`;
}

function balanceLine(change: number | null): string {
  if (change === null) return "sin datos";
  if (wholeEuros(change) === 0) return "igual";
  return `ha ${change > 0 ? "subido" : "bajado"} ${euros(change)}`;
}

export function buildSentenceMessage(req: SentenceRequest): string {
  const f = req.facts;
  const average =
    f.expenseAverage3Cents === null
      ? "no hay media con la que comparar"
      : euros(f.expenseAverage3Cents);
  const rise = f.topRise
    ? `${f.topRise.group} ya lleva ${euros(f.topRise.deltaCents)} más que en un mes normal (${f.topRise.percent} % de lo normal en un mes entero)`
    : "ninguno";
  const fall = f.topFall
    ? `${f.topFall.group} va ${euros(f.topFall.deltaCents)} por debajo de lo normal a estas alturas (${f.topFall.percent} % de lo normal en un mes entero)`
    : "ninguno";
  const months =
    f.previousMonths.length === 0
      ? "sin datos"
      : f.previousMonths
          .map(
            (m) =>
              `${monthName(m.month)}: gastó ${euros(m.expenseCents)}, ingresó ${euros(m.incomeCents)}`,
          )
          .join("; ");
  return [
    "Hechos del mes (euros enteros, ya redondeados):",
    `- Hoy es el día ${f.day} de ${f.daysInMonth} de ${monthName(f.month)}.`,
    `- Gastado en lo que va de mes: ${euros(f.expenseCents)}.`,
    `- Ingresado en lo que va de mes: ${euros(f.incomeCents)}.`,
    `- Gasto normal de un mes entero (media de los 3 anteriores): ${average}.`,
    `- Ingresos frente a gastos: ${netLine(f.netCents)}.`,
    `- Saldo frente al cierre del mes pasado: ${balanceLine(f.balanceChangeCents)}.`,
    `- Grupo que más sube: ${rise}.`,
    `- Grupo que va por debajo: ${fall}.`,
    `- Meses anteriores: ${months}.`,
    "",
    `Cifras que puedes usar, y solo estas: ${f.numbers.join(", ")}.`,
    "",
    req.previous.length === 0
      ? "Frases anteriores: Todavía no has escrito ninguna."
      : ["Tus últimas frases, para que no te repitas:", ...req.previous.map((p) => `- ${p}`)].join(
          "\n",
        ),
    "",
    "Escribe la frase de hoy.",
  ].join("\n");
}
