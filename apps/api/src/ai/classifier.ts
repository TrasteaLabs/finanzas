/**
 * Clasificador con IA (encargo 001, P1). Va justo detrás de la ingesta, nunca dentro: la ingesta
 * es síncrona y transaccional, y una llamada de red no puede ir ahí.
 *
 * 1. La ingesta deja «sin categoría» lo que ninguna regla reconoce, como siempre.
 * 2. Al terminar una importación o una sincronización, y al arrancar, se «despierta» el trabajo
 *    (`kickClassifier`). Corre fuera de la transacción, uno cada vez, sin bloquear la respuesta.
 * 3. Recoge los movimientos sin categoría y sin propuesta, los agrupa por comercio y hace una
 *    llamada por comercio, de una en una, mirando el tope antes de cada una (H5).
 * 4. Cada resultado se aplica en su propia transacción corta: con confianza ≥ 0,90 se categoriza
 *    todo el grupo con origen `AI`; con menos, queda la propuesta y el grupo sigue en la cola.
 *
 * H3: a la IA solo va `toAiMovement` (concepto saneado, importe y dirección). Bizum, transferencias
 * y traspasos no se mandan: se quedan en la cola como hoy.
 * H6: sin proveedor, con error o con una respuesta que no vale, el movimiento sigue «sin
 * categoría» y el log lleva solo un código, nunca el concepto.
 */

import {
  type AiCategoryOption,
  type AiProvider,
  AiUnavailableError,
  CLAUDE_TIMEOUT_MS,
  type ClassifyResult,
  estimateCostMicroEur,
} from "@finanzas/ai";
import { normalizeMerchant } from "@finanzas/categorizer";
import { type AiDecision, resolveAiAnswer } from "@finanzas/categorizer/ai-decision";
import { type AiMovement, isPersonMovement, toAiMovement } from "@finanzas/categorizer/ai-input";
import { type EntryRow, selectEntryRows, UNCATEGORIZED_SQL, withChanges } from "../books/entries";
import { type Db, inTransaction } from "../db/db";
import { loadEntry, updateEntry } from "../import/ledger";
import { budgetReached, monthOf, recordAiCall } from "./budget";
import { bookContext, withDescriptions } from "./context";

/** Intentos de un movimiento que acabó en ERROR; después ya no se manda. */
export const MAX_ERROR_ATTEMPTS = 3;

/**
 * Movimientos que se pueden mandar: sin categoría, del banco, sin propuesta de la IA y con < 3
 * errores. Una propuesta de Claude por el MCP (P3) no impide que la IA lo clasifique.
 */
const CANDIDATE_SQL = `${UNCATEGORIZED_SQL}
  AND NOT EXISTS (SELECT 1 FROM category_proposals p WHERE p.entry_id = e.id AND p.source = 'AI' AND p.status <> 'ERROR' AND p.superseded_at IS NULL)
  AND (SELECT COUNT(*) FROM category_proposals p WHERE p.entry_id = e.id AND p.status = 'ERROR' AND p.superseded_at IS NULL) < ${MAX_ERROR_ATTEMPTS}`;

/**
 * Reclasificar (encargo 014): las propuestas de la IA, pendientes o con error, de lo que sigue sin
 * categoría quedan caducadas (`superseded_at`; las pendientes, además, `REJECTED`) y esos
 * movimientos vuelven a ser candidatos. Las de Claude por el MCP no se tocan. Devuelve cuántas.
 */
export function supersedeAiProposals(db: Db, now: string): number {
  return Number(
    db
      .prepare(
        `UPDATE category_proposals
           SET superseded_at = ?, resolved_at = COALESCE(resolved_at, ?),
               status = CASE WHEN status = 'PENDING' THEN 'REJECTED' ELSE status END
         WHERE source = 'AI' AND superseded_at IS NULL AND status IN ('PENDING', 'ERROR')
           AND entry_id IN (SELECT e.id FROM journal_entries e WHERE ${UNCATEGORIZED_SQL})`,
      )
      .run(now, now).changes,
  );
}

export interface AiClassifierDeps {
  db: Db;
  /** `null`: sin IA (sin clave o `AI_PROVIDER=none`); todo se queda en la cola como hoy. */
  provider: AiProvider | null;
  /** Tope de gasto al mes, en euros; `null`: sin tope. */
  budgetEur: number | null;
  now: () => string;
  newId: () => string;
  log: (line: string) => void;
  timeoutMs?: number;
}

export interface ClassifierRun {
  calls: number;
  auto: number;
  pending: number;
  errors: number;
  budgetReached: boolean;
}

interface Group {
  merchantKey: string;
  movement: AiMovement;
  entryIds: string[];
  rows: EntryRow[];
}

export class AiClassifier {
  private readonly deps: AiClassifierDeps;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private readonly stopper = new AbortController();

  constructor(deps: AiClassifierDeps) {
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

  /** Para el escritor de la frase del mes (P5): espera a que lo recién importado esté clasificado. */
  whenIdle(): Promise<void> {
    return this.idle();
  }

  /** Corta la llamada en curso y no hace más pasadas (al cerrar el servidor). */
  stop(): void {
    this.stopped = true;
    this.stopper.abort();
  }

  /** Comercios que se mandarían ahora a la IA (para la cola y para reclasificar). */
  waiting(): number {
    return this.deps.provider === null ? 0 : this.groups().length;
  }

  /** Para la cola: hay IA y este mes ya se llegó al tope. */
  budgetReached(): boolean {
    const { db, provider, budgetEur, now } = this.deps;
    return provider !== null && budgetReached(db, monthOf(now()), budgetEur);
  }

  private async loop(): Promise<void> {
    // Empieza después de lo que esté haciendo quien despierta (p. ej. responder a la importación).
    await Promise.resolve();
    do {
      this.again = false;
      try {
        await this.runOnce();
      } catch (error) {
        // Solo el tipo de error: nada del movimiento (H6).
        this.deps.log(`clasificador IA: fallo inesperado (${(error as Error).name})`);
      }
    } while (this.again && !this.stopped);
  }

  /** Una pasada sobre todo lo pendiente. */
  async runOnce(): Promise<ClassifierRun> {
    const run: ClassifierRun = { calls: 0, auto: 0, pending: 0, errors: 0, budgetReached: false };
    const { db, provider, budgetEur, now, log } = this.deps;
    if (provider === null) return run;

    const groups = this.groups();
    // El contexto se calcula una vez por pasada y solo si hay algo que mandar.
    const book = groups.length > 0 ? bookContext(db) : null;
    for (const group of groups) {
      if (this.stopped) break;
      // Un comercio que ya espera en la cola con una propuesta no se vuelve a pagar.
      const reused = this.pendingFor(group);
      if (reused) {
        run.pending += this.save(group, reused.decision, reused.result);
        continue;
      }
      const month = monthOf(now());
      if (budgetReached(db, month, budgetEur)) {
        run.budgetReached = true;
        log("clasificador IA: tope de gasto del mes alcanzado; lo nuevo se queda en la cola");
        break;
      }
      // Las categorías se leen en cada llamada: una nueva entra en la siguiente.
      const categories = activeCategories(db);
      let result: ClassifyResult;
      try {
        const signal = AbortSignal.any([
          this.stopper.signal,
          AbortSignal.timeout(this.deps.timeoutMs ?? CLAUDE_TIMEOUT_MS),
        ]);
        run.calls++;
        result = await provider.classify(
          {
            movement: group.movement,
            categories,
            allowSearch: provider.canSearch,
            context: {
              ...book?.forGroup(group.rows),
              examples: book?.examples(group.movement.direction) ?? [],
            },
          },
          signal,
        );
      } catch (error) {
        if (this.stopped) break;
        run.errors++;
        if (error instanceof AiUnavailableError) {
          // El proveedor no está (clave, red, 429…): no es culpa del movimiento, así que no gasta
          // sus intentos; se reintenta en la siguiente pasada. Y no se sigue con los demás.
          log(`clasificador IA: no se pudo llamar (${error.code})`);
          break;
        }
        log("clasificador IA: no se pudo llamar (UNEXPECTED)");
        this.save(group, { kind: "ERROR" }, null);
        continue;
      }
      recordAiCall(db, month, {
        searches: result.usage.searchRequests,
        costMicroEur: estimateCostMicroEur(result.model, result.usage),
      });
      if (this.stopped) break;
      // Un corte o una negativa: la respuesta no vale y el comercio se queda en la cola.
      if (result.stop) log(`clasificador IA: la respuesta paró antes de tiempo (${result.stop})`);
      const decision = resolveAiAnswer(result.answer, categories, group.movement.direction);
      if (decision.kind === "INVALID") {
        log(`clasificador IA: respuesta no válida (${decision.reason})`);
        this.save(group, { kind: "ERROR" }, result);
        run.errors++;
        continue;
      }
      const applied = this.save(group, decision, result);
      if (decision.kind === "AUTO") run.auto += applied;
      else run.pending += applied;
    }
    return run;
  }

  /**
   * La propuesta pendiente más reciente de la IA para el mismo comercio y la misma dirección, si
   * sigue valiendo con las categorías de hoy (una categoría archivada obliga a preguntar otra vez).
   */
  private pendingFor(
    group: Group,
  ): { decision: Extract<AiDecision, { kind: "REVIEW" }>; result: ClassifyResult } | null {
    const { db } = this.deps;
    const row = db
      .prepare(
        `SELECT p.category_id, p.confidence, p.explanation, p.searches_json, p.model
         FROM category_proposals p JOIN splits s ON s.entry_id = p.entry_id AND s.position = 0
         WHERE p.source = 'AI' AND p.status = 'PENDING' AND p.merchant_key = ?
           AND (s.amount_cents > 0) = ?
         ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
      )
      .get(group.merchantKey, group.movement.direction === "INCOME" ? 1 : 0) as
      | {
          category_id: string | null;
          confidence: number | null;
          explanation: string | null;
          searches_json: string;
          model: string | null;
        }
      | undefined;
    if (!row) return null;
    const decision = resolveAiAnswer(
      { categoryId: row.category_id, confidence: row.confidence, explanation: row.explanation },
      activeCategories(db),
      group.movement.direction,
    );
    if (decision.kind !== "REVIEW") return null;
    const searches = JSON.parse(row.searches_json) as string[];
    return {
      decision,
      result: {
        answer: null,
        searches,
        usage: { inputTokens: 0, outputTokens: 0, searchRequests: 0 },
        model: row.model ?? "",
      },
    };
  }

  /**
   * Movimientos pendientes agrupados por comercio y dirección. Los de personas (Bizum,
   * transferencias, traspasos) y los de concepto vacío no se mandan.
   */
  private groups(): Group[] {
    const groups = new Map<string, Group>();
    for (const row of selectEntryRows(this.deps.db, CANDIDATE_SQL, [], "ORDER BY e.id")) {
      // Solo lo que viene del banco (fichero o Enable Banking): ni efectivo ni notificaciones.
      if (row.origin !== "FILE") continue;
      if (isPersonMovement(row.description) || isPersonMovement(row.raw_text ?? "")) continue;
      const movement = toAiMovement({
        description: row.description,
        amountCents: row.amount_cents,
      });
      if (movement === null) continue;
      const key = `${movement.direction}|${movement.description}`;
      const group = groups.get(key) ?? {
        merchantKey: normalizeMerchant(row.description),
        movement,
        entryIds: [],
        rows: [],
      };
      group.entryIds.push(row.id);
      group.rows.push(row);
      groups.set(key, group);
    }
    return [...groups.values()];
  }

  /**
   * Aplica el resultado al grupo en una transacción corta. Solo a los movimientos que siguen sin
   * categoría (mientras se llamaba, alguien pudo corregirlos). Devuelve cuántos.
   */
  private save(
    group: Group,
    decision: Exclude<AiDecision, { kind: "INVALID" }> | { kind: "ERROR" },
    result: ClassifyResult | null,
  ): number {
    const { db, now, newId, provider } = this.deps;
    return inTransaction(db, () => {
      const at = now();
      const placeholders = group.entryIds.map(() => "?").join(", ");
      const rows = selectEntryRows(db, `e.id IN (${placeholders}) AND ${UNCATEGORIZED_SQL}`, [
        ...group.entryIds,
      ]);
      const insert = db.prepare(
        `INSERT INTO category_proposals (id, entry_id, merchant_key, source, status, category_id,
           confidence, explanation, searches_json, provider, model, created_at, resolved_at)
         VALUES (?, ?, ?, 'AI', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const status =
        decision.kind === "AUTO" ? "AUTO" : decision.kind === "REVIEW" ? "PENDING" : "ERROR";
      const proposal = decision.kind === "ERROR" ? null : decision;
      for (const row of rows) {
        if (decision.kind === "AUTO") {
          const entry = loadEntry(db, row.id);
          if (!entry) continue;
          updateEntry(
            db,
            withChanges(entry, {
              categoryId: decision.categoryId,
              categorySource: "AI",
              ruleId: undefined,
              explanation: decision.explanation,
            }),
          );
        }
        insert.run(
          newId(),
          row.id,
          group.merchantKey,
          status,
          proposal?.categoryId ?? null,
          proposal?.confidence ?? null,
          proposal?.explanation ?? null,
          JSON.stringify(result?.searches ?? []),
          provider?.id ?? null,
          result?.model || null,
          at,
          decision.kind === "AUTO" ? at : null,
        );
      }
      return rows.length;
    });
  }
}

/** Categorías activas con su grupo, para ofrecérselas a la IA. */
function activeCategories(db: Db): (AiCategoryOption & { kind: "EXPENSE" | "INCOME" })[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.kind, p.name AS parent FROM categories c
       LEFT JOIN categories p ON p.id = c.parent_id
       WHERE c.archived = 0 AND (p.id IS NULL OR p.archived = 0)
       ORDER BY COALESCE(p.position, c.position), c.parent_id IS NOT NULL, c.position, c.id`,
    )
    .all() as Array<{
    id: string;
    name: string;
    kind: "EXPENSE" | "INCOME";
    parent: string | null;
  }>;
  return withDescriptions(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      ...(r.parent === null ? {} : { parent: r.parent }),
    })),
  );
}

// ---------------------------------------------------------------------------
// Un clasificador por base: la importación y la sincronización lo despiertan sin conocerlo.
// ---------------------------------------------------------------------------

const registry = new WeakMap<Db, AiClassifier>();

/** Lo registra el servidor al arrancar. En la CLI no hay ninguno: despertar no hace nada. */
export function registerClassifier(db: Db, classifier: AiClassifier): void {
  registry.set(db, classifier);
}

export function classifierFor(db: Db): AiClassifier | undefined {
  return registry.get(db);
}

/** Despierta al clasificador de esta base, si hay. No espera ni lanza. */
export function kickClassifier(db: Db): void {
  registry.get(db)?.kick();
}
