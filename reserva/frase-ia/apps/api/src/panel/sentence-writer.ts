/**
 * Escritor de la frase del mes (encargo 002, P5). Una vez al día, cuando entran datos, le pide a la
 * IA que redacte la frase a partir de los hechos del mes y de sus 7 frases anteriores.
 *
 * 1. La importación y la sincronización lo despiertan (`kickSentence`) justo después del
 *    clasificador. No espera nadie: corre fuera de la transacción, como el clasificador.
 * 2. Espera a que el clasificador termine (`whenIdle`): la frase tiene que contar lo ya categorizado.
 * 3. Si ya hay frase de hoy (fecha de Madrid), no hace nada: una al día.
 * 4. Mira el tope de gasto del mes (el mismo que la categorización). Con el tope alcanzado, sin
 *    proveedor o si la IA no responde (clave, red, 429, 5xx, tiempo), no se guarda nada: el panel
 *    enseña la frase de respaldo y el siguiente aviso del día lo vuelve a intentar.
 * 5. Si responde, la frase se valida con `checkSentence` contra los hechos. Si vale, se guarda con
 *    origen `AI`; si no (cifra inventada, vacía, larga), se guarda la de respaldo con origen `RULES`
 *    y no se vuelve a pagar ese día. El coste se apunta en `ai_usage` en cualquier caso.
 *
 * H3: al proveedor solo van `AiFacts` (cifras y nombres de grupo por defecto) y las frases
 * anteriores escritas por la IA. H6: el log lleva códigos, nunca texto de la frase ni del libro.
 */
import {
  type AiFacts,
  type AiProvider,
  AiUnavailableError,
  CLAUDE_TIMEOUT_MS,
  estimateCostMicroEur,
} from "@finanzas/ai";
import { checkSentence, fallbackSentence, localDate, type MonthFacts } from "@finanzas/panel";
import { budgetReached, monthOf, recordAiCall } from "../ai/budget";
import type { Db } from "../db/db";
import { toAiFacts } from "./ai-facts";

/** Cuántas frases anteriores se mandan. */
export const PREVIOUS_SENTENCES = 7;

export interface SentenceWriterDeps {
  db: Db;
  /** `null`: sin IA (sin clave o `AI_PROVIDER=none`); el panel enseña siempre la de respaldo. */
  provider: AiProvider | null;
  budgetEur: number;
  now: () => string;
  newId: () => string;
  log: (line: string) => void;
  /** Los hechos del mes de `now` (Madrid). Los calcula `panelFacts`. */
  facts: (now: string) => MonthFacts;
  /** Se resuelve cuando el clasificador no tiene nada en marcha (`AiClassifier.whenIdle`). */
  whenIdle: () => Promise<void>;
  timeoutMs?: number;
}

/** Qué se guardó: la frase de la IA, la de respaldo, o nada (ya había, o no se pudo). */
export type SentenceRun = "AI" | "RULES" | null;

/** Junta las líneas (sin tocar los espacios duros de «350 €») y quita unas comillas que rodeen toda la frase. */
function cleanSentence(raw: string): string {
  const text = raw.replace(/[ \t\r\n]+/g, " ").trim();
  const quoted = /^["“«](.*)["”»]$/.exec(text);
  const inner = quoted?.[1];
  return inner !== undefined && !/["“”«»]/.test(inner) ? inner.trim() : text;
}

export class SentenceWriter {
  private readonly deps: SentenceWriterDeps;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private readonly stopper = new AbortController();

  constructor(deps: SentenceWriterDeps) {
    this.deps = deps;
  }

  /** Despierta el trabajo. Si ya está corriendo, hará otra pasada al acabar. No espera. */
  kick(): void {
    if (this.deps.provider === null || this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
  }

  /** Para los tests y el cierre: se resuelve cuando no queda ninguna pasada en marcha. */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  /** Corta la llamada en curso y no hace más pasadas (al cerrar el servidor). */
  stop(): void {
    this.stopped = true;
    this.stopper.abort();
  }

  private async loop(): Promise<void> {
    // Empieza después de lo que esté haciendo quien despierta (p. ej. responder a la importación).
    await Promise.resolve();
    do {
      this.again = false;
      await this.runOnce();
    } while (this.again && !this.stopped);
  }

  /** Una pasada: escribe la frase de hoy si falta y se puede. Nunca lanza. */
  async runOnce(): Promise<SentenceRun> {
    try {
      return await this.attempt();
    } catch (error) {
      if (this.stopped) return null;
      // Solo el tipo de error: nada del libro (H6).
      this.deps.log(`frase del mes: fallo inesperado (${(error as Error).name})`);
      return null;
    }
  }

  private async attempt(): Promise<SentenceRun> {
    const { db, provider, budgetEur, now, log } = this.deps;
    if (provider === null || this.stopped) return null;
    await this.deps.whenIdle();
    if (this.stopped) return null;

    const at = now();
    const today = localDate(new Date(at));
    if (this.hasSentence(today)) return null;
    const month = monthOf(at);
    if (budgetReached(db, month, budgetEur)) {
      log("frase del mes: tope de gasto del mes alcanzado; va la de respaldo");
      return null;
    }

    const facts = this.deps.facts(at);
    const aiFacts = toAiFacts(facts);
    let result: Awaited<ReturnType<AiProvider["writeSentence"]>>;
    try {
      const signal = AbortSignal.any([
        this.stopper.signal,
        AbortSignal.timeout(this.deps.timeoutMs ?? CLAUDE_TIMEOUT_MS),
      ]);
      result = await provider.writeSentence(
        { facts: aiFacts, previous: this.previousSentences() },
        signal,
      );
    } catch (error) {
      if (this.stopped) return null;
      if (!(error instanceof AiUnavailableError)) throw error;
      log(`frase del mes: no se pudo llamar (${error.code})`);
      return null;
    }
    recordAiCall(db, month, {
      searches: result.usage.searchRequests,
      costMicroEur: estimateCostMicroEur(result.model, result.usage),
    });
    if (this.stopped) return null;

    const text = cleanSentence(result.text);
    // Los nombres de grupo que puede decir son los que la IA vio, no los reales.
    const names = [aiFacts.topRise?.group, aiFacts.topFall?.group].filter(
      (n): n is string => n !== undefined,
    );
    const check = checkSentence(text, facts, names);
    if (!check.ok) log(`frase del mes: la IA no escribió una frase válida (${check.reason})`);
    const source = check.ok ? "AI" : "RULES";
    const saved = this.save(
      today,
      facts,
      aiFacts,
      check.ok ? text : fallbackSentence(facts),
      source,
    );
    return saved ? source : null;
  }

  private hasSentence(day: string): boolean {
    return (
      this.deps.db.prepare("SELECT 1 FROM panel_sentences WHERE day = ?").get(day) !== undefined
    );
  }

  /** Las últimas frases que escribió la IA, de la más vieja a la más nueva. Las de respaldo no. */
  private previousSentences(): string[] {
    const rows = this.deps.db
      .prepare(
        `SELECT text FROM (
           SELECT text, day FROM panel_sentences WHERE source = 'AI' ORDER BY day DESC LIMIT ?)
         ORDER BY day`,
      )
      .all(PREVIOUS_SENTENCES) as Array<{ text: string }>;
    return rows.map((r) => r.text);
  }

  /** `false` si otra pasada ya había escrito la de hoy mientras se esperaba a la IA. */
  private save(
    day: string,
    facts: MonthFacts,
    aiFacts: AiFacts,
    text: string,
    source: "AI" | "RULES",
  ): boolean {
    const { db, newId, now } = this.deps;
    const info = db
      .prepare(
        `INSERT INTO panel_sentences (id, day, month, text, source, facts_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (day) DO NOTHING`,
      )
      .run(newId(), day, facts.month, text, source, JSON.stringify(aiFacts), now());
    return info.changes > 0;
  }
}

// ---------------------------------------------------------------------------
// Un escritor por base: la importación y la sincronización lo despiertan sin conocerlo.
// ---------------------------------------------------------------------------

const registry = new WeakMap<Db, SentenceWriter>();

/** Lo registra el servidor al arrancar. En la CLI no hay ninguno: despertar no hace nada. */
export function registerSentenceWriter(db: Db, writer: SentenceWriter): void {
  registry.set(db, writer);
}

/** Despierta al escritor de esta base, si hay. No espera ni lanza. */
export function kickSentence(db: Db): void {
  registry.get(db)?.kick();
}
