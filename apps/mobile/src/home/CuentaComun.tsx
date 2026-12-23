import {
  GOAL_TEXTS,
  goalsProgress,
  goalText,
  parsePositiveMoney,
  sharedText,
} from "@finanzas/panel";
import type { GoalView, PlanResponse } from "@finanzas/schema";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { Cristal, campo, Hoja, Pildora, Texto as Text, Tocable, texto, useTema } from "../cristal";
import type { PanelApi } from "./client";

export type PlanApi = Pick<
  PanelApi,
  | "getPlan"
  | "putAppSettings"
  | "createGoal"
  | "patchGoal"
  | "deleteGoal"
  | "restoreGoal"
  | "saveToGoal"
  | "releaseFromGoal"
>;

const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Las tintas del tema de dentro de la hoja (oscuro): se calculan en un hijo, no en quien la abre. */
function ConTinta({
  children,
}: {
  children: (tx: ReturnType<typeof texto>, input: ReturnType<typeof campo>) => ReactNode;
}) {
  const t = useTema();
  return <>{children(texto(t), campo(t))}</>;
}

type Hecho = { ok: true } | { ok: false; error: { message: string } };

/** Crear un objetivo (nombre, meta y fecha opcional). */
function NuevoObjetivo({
  api,
  onClose,
  onDone,
}: {
  api: PlanApi;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const cents = parsePositiveMoney(target);
    if (name.trim() === "") return setError("Ponle un nombre al objetivo");
    if (cents === null) return setError("La meta tiene que ser mayor que 0");
    if (due !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      return setError("La fecha va como 2027-07-15");
    }
    try {
      const r = await api.createGoal({
        name,
        targetCents: cents,
        dueOn: due === "" ? null : due,
      });
      if (!r.ok) return setError(r.error.message);
      onDone();
      onClose();
    } catch (e) {
      setError(problem(e));
    }
  }

  return (
    <Hoja titulo={GOAL_TEXTS.newGoal} onClose={onClose}>
      <ConTinta>
        {(tx, input) => (
          <View style={styles.bloque}>
            <Text style={tx.etiqueta}>Nombre</Text>
            <TextInput
              {...input}
              value={name}
              onChangeText={setName}
              accessibilityLabel="Nombre del objetivo"
              maxLength={60}
            />
            <Text style={tx.etiqueta}>Meta (€)</Text>
            <TextInput
              {...input}
              value={target}
              onChangeText={setTarget}
              keyboardType="decimal-pad"
              accessibilityLabel="Meta del objetivo en euros"
              autoCorrect={false}
            />
            <Text style={tx.etiqueta}>Para cuándo (opcional)</Text>
            <TextInput
              {...input}
              value={due}
              onChangeText={setDue}
              placeholder="2027-07-15"
              accessibilityLabel="Fecha del objetivo, año-mes-día"
              autoCorrect={false}
            />
            {error && (
              <Text style={tx.sub} accessibilityRole="alert">
                {error}
              </Text>
            )}
            <Pildora variante="prim" escribe label="Crear objetivo" onPress={() => void submit()} />
          </View>
        )}
      </ConTinta>
    </Hoja>
  );
}

/** Un objetivo: apartar, quitar y borrar (con «Deshacer» en la tarjeta). */
function ObjetivoHoja({
  api,
  goal,
  onClose,
  onChanged,
  onDeleted,
}: {
  api: PlanApi;
  goal: GoalView;
  onClose: () => void;
  onChanged: () => void;
  onDeleted: (g: GoalView) => void;
}) {
  const t = goalText(goal);
  const [move, setMove] = useState("");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(String(goal.targetCents / 100).replace(".", ","));
  const [due, setDue] = useState(goal.dueOn ?? "");
  const [error, setError] = useState<string | null>(null);

  function edit() {
    const cents = parsePositiveMoney(target);
    if (name.trim() === "") return setError("Ponle un nombre al objetivo");
    if (cents === null) return setError("La meta tiene que ser mayor que 0");
    if (due !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      return setError("La fecha va como 2027-07-15");
    }
    void run(async () => {
      const r = await api.patchGoal(goal.id, {
        name,
        targetCents: cents,
        dueOn: due === "" ? null : due,
      });
      return r.ok ? { ok: true } : r;
    }, true);
  }

  async function run(fn: () => Promise<Hecho>, close = false) {
    setError(null);
    try {
      const r = await fn();
      if (!r.ok) return setError(r.error.message);
      onChanged();
      if (close) onClose();
    } catch (e) {
      setError(problem(e));
    }
  }

  function moveAmount(kind: "save" | "release") {
    const cents = parsePositiveMoney(move);
    if (cents === null) return setError("El importe tiene que ser mayor que 0");
    void run(async () => {
      const r =
        kind === "save"
          ? await api.saveToGoal(goal.id, cents)
          : await api.releaseFromGoal(goal.id, cents);
      if (r.ok) setMove("");
      return r.ok ? { ok: true } : r;
    });
  }

  return (
    <Hoja titulo={goal.name} onClose={onClose}>
      <ConTinta>
        {(tx, input) => (
          <View style={styles.bloque}>
            <Text style={tx.sub} numberOfLines={2}>
              {t.amounts}
            </Text>
            {t.rate && <Text style={tx.pie}>{t.rate}</Text>}
            <Text style={tx.etiqueta}>Importe (€)</Text>
            <TextInput
              {...input}
              value={move}
              onChangeText={setMove}
              keyboardType="decimal-pad"
              accessibilityLabel="Importe a apartar o quitar en euros"
              autoCorrect={false}
            />
            <View style={styles.fila} accessibilityLabel="Cantidades rápidas">
              {QUICK_EUROS.map((euros) => (
                <Pildora key={euros} label={`${euros} €`} onPress={() => setMove(String(euros))} />
              ))}
            </View>
            {editing && (
              <View style={styles.bloque}>
                <Text style={tx.etiqueta}>Nombre</Text>
                <TextInput
                  {...input}
                  value={name}
                  onChangeText={setName}
                  accessibilityLabel="Nombre del objetivo"
                  maxLength={60}
                />
                <Text style={tx.etiqueta}>Meta (€)</Text>
                <TextInput
                  {...input}
                  value={target}
                  onChangeText={setTarget}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Meta del objetivo en euros"
                  autoCorrect={false}
                />
                <Text style={tx.etiqueta}>Para cuándo (vacío = sin fecha)</Text>
                <TextInput
                  {...input}
                  value={due}
                  onChangeText={setDue}
                  placeholder="2027-07-15"
                  accessibilityLabel="Fecha del objetivo, año-mes-día"
                  autoCorrect={false}
                />
                <Pildora variante="prim" escribe label="Guardar cambios" onPress={edit} />
              </View>
            )}
            {error && (
              <Text style={tx.sub} accessibilityRole="alert">
                {error}
              </Text>
            )}
            <View style={styles.fila}>
              <Pildora variante="prim" escribe label="Apartar" onPress={() => moveAmount("save")} />
              <Pildora escribe label="Quitar" onPress={() => moveAmount("release")} />
              <Pildora label="Editar" onPress={() => setEditing(!editing)} />
              <Pildora
                escribe
                label="Borrar objetivo"
                onPress={() =>
                  void run(async () => {
                    const r = await api.deleteGoal(goal.id);
                    if (r.ok) onDeleted(goal);
                    return r.ok ? { ok: true } : r;
                  }, true)
                }
              />
            </View>
          </View>
        )}
      </ConTinta>
    </Hoja>
  );
}

/** Elegir cuál de las cuentas propias es la común. */
function ElegirCuenta({
  api,
  candidates,
  onClose,
  onDone,
}: {
  api: PlanApi;
  candidates: PlanResponse["candidates"];
  onClose: () => void;
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  async function elegir(accountId: string) {
    try {
      const r = await api.putAppSettings({ sharedAccountId: accountId });
      if (!r.ok) return setError(r.error.message);
      onDone();
      onClose();
    } catch (e) {
      setError(problem(e));
    }
  }
  return (
    <Hoja titulo={GOAL_TEXTS.chooseShared} onClose={onClose}>
      <ConTinta>
        {(tx) => (
          <View style={styles.bloque}>
            {candidates.length === 0 && (
              <Text style={tx.sub}>No hay ninguna cuenta propia entre las que elegir.</Text>
            )}
            {candidates.map((c) => (
              <Pildora
                key={c.accountId}
                escribe
                label={c.name}
                onPress={() => void elegir(c.accountId)}
              />
            ))}
            {error && (
              <Text style={tx.sub} accessibilityRole="alert">
                {error}
              </Text>
            )}
          </View>
        )}
      </ConTinta>
    </Hoja>
  );
}

/** La cuenta común y sus objetivos (encargo 010, P3; H11-H13). Nada de esto toca el libro. */
export function CuentaComunCard({
  api,
  plan,
  onChanged,
}: {
  api: PlanApi;
  plan: PlanResponse;
  onChanged: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const [open, setOpen] = useState<
    { kind: "goal"; id: string } | { kind: "new" } | { kind: "choose" } | null
  >(null);
  const [undo, setUndo] = useState<GoalView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shared = plan.shared === null ? null : sharedText(plan.shared);
  const progress = goalsProgress(plan.goals);
  const goal = open?.kind === "goal" ? plan.goals.find((g) => g.id === open.id) : undefined;
  const close = () => setOpen(null);

  return (
    <Cristal titulo={shared ? shared.title : GOAL_TEXTS.sharedTitle}>
      {shared ? (
        <>
          <View accessible accessibilityLabel={shared.label} style={styles.bloque}>
            <Text style={tx.sub}>{shared.line}</Text>
            {shared.used && <Text style={tx.pie}>{shared.used}</Text>}
          </View>
          {plan.goals.length === 0 ? (
            <Text style={tx.sub}>{GOAL_TEXTS.noGoals}</Text>
          ) : (
            plan.goals.map((g) => {
              const gt = goalText(g);
              return (
                <Tocable
                  key={g.id}
                  onPress={() => setOpen({ kind: "goal", id: g.id })}
                  accessibilityLabel={gt.label}
                  style={styles.objetivo}
                >
                  <Text style={tx.boton} numberOfLines={2}>
                    {g.name}
                  </Text>
                  <Text style={tx.sub}>{gt.amounts}</Text>
                  <View style={[styles.pista, { backgroundColor: t.c.track }]}>
                    <View
                      style={[styles.relleno, { backgroundColor: t.c.bar, width: `${g.pct}%` }]}
                    />
                  </View>
                  {gt.rate && <Text style={tx.pie}>{gt.rate}</Text>}
                </Tocable>
              );
            })
          )}
          {progress && <Text style={tx.pie}>{progress}</Text>}
          <Pildora
            mini
            variante="prim"
            label={GOAL_TEXTS.newGoal}
            onPress={() => setOpen({ kind: "new" })}
          />
        </>
      ) : (
        <>
          <Text style={tx.sub}>{GOAL_TEXTS.noShared}</Text>
          <Pildora
            mini
            variante="prim"
            label={GOAL_TEXTS.chooseShared}
            onPress={() => setOpen({ kind: "choose" })}
          />
        </>
      )}
      {undo && (
        <View style={styles.bloque}>
          <Text style={tx.pie}>Objetivo «{undo.name}» borrado.</Text>
          <Pildora
            mini
            escribe
            label="Deshacer"
            onPress={() =>
              void api
                .restoreGoal(undo.id)
                .then((r) => {
                  if (!r.ok) return setError(r.error.message);
                  setUndo(null);
                  onChanged();
                })
                .catch((e: unknown) => setError(problem(e)))
            }
          />
        </View>
      )}
      {error && (
        <Text style={tx.sub} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {open?.kind === "new" && <NuevoObjetivo api={api} onClose={close} onDone={onChanged} />}
      {open?.kind === "choose" && (
        <ElegirCuenta api={api} candidates={plan.candidates} onClose={close} onDone={onChanged} />
      )}
      {goal && (
        <ObjetivoHoja
          api={api}
          goal={goal}
          onClose={close}
          onChanged={onChanged}
          onDeleted={setUndo}
        />
      )}
    </Cristal>
  );
}

/**
 * La cuenta común y sus objetivos en Ajustes (013; antes en Inicio). Se piden aparte
 * (`GET /api/plan`): si falla, se dice la causa y se puede reintentar (024).
 */
export function CuentaComunAjustes({ api }: { api: PlanApi }) {
  const t = useTema();
  const tx = texto(t);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.getPlan();
      if (r.ok) setPlan(r.data);
      else setError(r.error.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  if (plan) return <CuentaComunCard api={api} plan={plan} onChanged={() => void load()} />;
  if (error === null) return null;
  return (
    <Cristal titulo={GOAL_TEXTS.sharedTitle}>
      <Text style={tx.sub} accessibilityRole="alert">
        {error}
      </Text>
      <View style={styles.fila}>
        <Pildora mini label="Reintentar" onPress={() => void load()} />
      </View>
    </Cristal>
  );
}

/** Cantidades rápidas de la hoja de un objetivo (euros): rellenan el importe. */
const QUICK_EUROS = [50, 100, 250] as const;

const styles = StyleSheet.create({
  bloque: { gap: 8 },
  fila: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  objetivo: { gap: 4, paddingVertical: 6, minHeight: 48 },
  pista: { height: 10, borderRadius: 5, overflow: "hidden" },
  relleno: { height: 10 },
});
