import { SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { Category, Rule } from "@finanzas/schema";
import {
  ApplyRuleResponse,
  CategoriesResponse,
  CategoryResponse,
  MergeCategoryResponse,
  OkResponse,
  RuleResponse,
  RulesResponse,
} from "@finanzas/schema/api";
import { useCallback, useState } from "react";
import { useApi } from "../ApiContext";
import { CategoryPicker, categoryLabel } from "../CategoryPicker";
import { useSinServidor } from "../conexion";
import { Aviso, Cristal, Pildora } from "../cristal";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";

const OPERATORS = {
  CONTAINS: "contiene",
  EQUALS: "es igual a",
  STARTS_WITH: "empieza por",
  REGEX: "expresión regular",
} as const;
const FIELDS = { description: "el comercio", rawText: "el texto original" } as const;

function tree(cats: Category[]): { cat: Category; depth: number }[] {
  const out: { cat: Category; depth: number }[] = [];
  const walk = (parent: string | undefined, depth: number) => {
    for (const c of cats.filter((x) => x.parentId === parent)) {
      out.push({ cat: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

export function Categories() {
  const api = useApi();
  const sinServidor = useSinServidor();
  const sinServidorTitulo = sinServidor ? SIN_CONEXION_ESCRIBIR : undefined;
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats");
  const rules = useLoad(() => api.get("/api/rules", RulesResponse), "rules");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => setMessage(null), []);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [color, setColor] = useState("#4c78a8");
  const [parentId, setParentId] = useState("");
  /** Categoría que se está fusionando y la elegida para recibirla. */
  const [merging, setMerging] = useState<{ id: string; into: string } | null>(null);

  async function act(run: () => Promise<unknown>) {
    setError(null);
    setMessage(null);
    try {
      const r = await run();
      setMessage(typeof r === "string" ? r : null);
      cats.reload();
      rules.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const catName = (id: string | undefined) =>
    cats.data?.categories.find((c) => c.id === id)?.name ?? id ?? "—";
  const ruleText = (r: Rule) =>
    `Si ${FIELDS[r.match.field]} ${OPERATORS[r.match.operator]} «${r.match.value}» → ${catName(r.action.categoryId)}`;

  return (
    <section className="pantalla">
      <Cabecera titulo="Categorías y reglas">
        <Pildora mini href="#/ajustes">
          Volver a Ajustes
        </Pildora>
      </Cabecera>
      {message && <Aviso className="ok" texto={message} onClose={closeMessage} />}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <Cristal>
        <h3>Categorías</h3>
        <Status s={cats} filas={6}>
          {({ categories }) => (
            <>
              <ul className="tree">
                {tree(categories).map(({ cat, depth }) => (
                  <li
                    key={cat.id}
                    style={{ paddingLeft: `${depth * 1.5}rem` }}
                    className={cat.archived ? "archived" : undefined}
                  >
                    <input
                      type="color"
                      aria-label={`Color de ${cat.name}`}
                      value={cat.color}
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onChange={(e) =>
                        act(async () => {
                          await api.send(
                            "PATCH",
                            `/api/categories/${encodeURIComponent(cat.id)}`,
                            CategoryResponse,
                            { color: e.target.value },
                          );
                        })
                      }
                    />{" "}
                    {cat.name}{" "}
                    <span className="muted small">
                      ({cat.kind === "EXPENSE" ? "gasto" : "ingreso"})
                    </span>{" "}
                    <button
                      type="button"
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onClick={() => {
                        const n = window.prompt("Nuevo nombre", cat.name)?.trim();
                        if (n && n !== cat.name)
                          act(async () => {
                            await api.send(
                              "PATCH",
                              `/api/categories/${encodeURIComponent(cat.id)}`,
                              CategoryResponse,
                              { name: n },
                            );
                          });
                      }}
                    >
                      Renombrar
                    </button>{" "}
                    <button
                      type="button"
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onClick={() =>
                        act(async () => {
                          await api.send(
                            "PATCH",
                            `/api/categories/${encodeURIComponent(cat.id)}`,
                            CategoryResponse,
                            { archived: !cat.archived },
                          );
                        })
                      }
                    >
                      {cat.archived ? "Restaurar" : "Archivar"}
                    </button>{" "}
                    <button
                      type="button"
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onClick={() =>
                        act(async () => {
                          await api.send(
                            "DELETE",
                            `/api/categories/${encodeURIComponent(cat.id)}`,
                            OkResponse,
                          );
                          return `«${cat.name}» borrada.`;
                        })
                      }
                    >
                      Borrar
                    </button>{" "}
                    {merging?.id === cat.id ? (
                      <span className="fusion">
                        <select
                          aria-label={`Fusionar «${cat.name}» con`}
                          value={merging.into}
                          onChange={(e) => setMerging({ id: cat.id, into: e.target.value })}
                        >
                          <option value="">Elige con cuál…</option>
                          {categories
                            .filter((o) => o.id !== cat.id && o.kind === cat.kind && !o.archived)
                            .map((o) => (
                              <option key={o.id} value={o.id}>
                                {categoryLabel(o, categories)}
                              </option>
                            ))}
                        </select>{" "}
                        <button
                          type="button"
                          disabled={merging.into === "" || sinServidor}
                          title={sinServidorTitulo}
                          onClick={() => {
                            const into = merging.into;
                            setMerging(null);
                            act(async () => {
                              const r = await api.send(
                                "POST",
                                `/api/categories/${encodeURIComponent(cat.id)}/merge`,
                                MergeCategoryResponse,
                                { into },
                              );
                              return `«${cat.name}» fusionada con «${r.into.name}»: ${r.entries} movimientos y ${r.rules} reglas movidos.`;
                            });
                          }}
                        >
                          Fusionar
                        </button>{" "}
                        <button type="button" onClick={() => setMerging(null)}>
                          Cancelar
                        </button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setMerging({ id: cat.id, into: "" })}>
                        Fusionar con…
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <form
                className="inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!name.trim()) return;
                  act(async () => {
                    await api.send("POST", "/api/categories", CategoryResponse, {
                      name: name.trim(),
                      kind,
                      color,
                      ...(parentId ? { parentId } : {}),
                    });
                    setName("");
                    return "Categoría creada.";
                  });
                }}
              >
                <label>
                  Nueva categoría <input value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <select
                  aria-label="Tipo"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as "EXPENSE" | "INCOME")}
                >
                  <option value="EXPENSE">Gasto</option>
                  <option value="INCOME">Ingreso</option>
                </select>
                <select
                  aria-label="Dentro de"
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                >
                  <option value="">Sin madre</option>
                  {categories
                    .filter((c) => !c.parentId && !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
                <input
                  type="color"
                  aria-label="Color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
                <button type="submit" disabled={sinServidor} title={sinServidorTitulo}>
                  Añadir
                </button>
              </form>
            </>
          )}
        </Status>
      </Cristal>

      <Cristal>
        <h3>Reglas</h3>
        <Status s={rules}>
          {({ rules: list }) =>
            list.length === 0 ? (
              <Empty>
                Aún no hay reglas. Se crean solas al corregir una categoría en la cola de revisión.
              </Empty>
            ) : (
              <ul className="rules">
                {list.map((r) => (
                  <li key={r.id} data-testid="rule">
                    <span className={r.enabled ? undefined : "archived"}>{ruleText(r)}</span>{" "}
                    <span className="muted small">
                      ({r.origin === "CORRECTION" ? "de una corrección" : "manual"})
                    </span>{" "}
                    <button
                      type="button"
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onClick={() =>
                        act(async () => {
                          const res = await api.send(
                            "POST",
                            `/api/rules/${encodeURIComponent(r.id)}/apply`,
                            ApplyRuleResponse,
                          );
                          return `Regla aplicada: ${res.applied} movimientos categorizados.`;
                        })
                      }
                    >
                      Aplicar a lo que no tiene categoría
                    </button>{" "}
                    <button
                      type="button"
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onClick={() =>
                        act(async () => {
                          await api.send(
                            "PATCH",
                            `/api/rules/${encodeURIComponent(r.id)}`,
                            RuleResponse,
                            { enabled: !r.enabled },
                          );
                        })
                      }
                    >
                      {r.enabled ? "Desactivar" : "Activar"}
                    </button>{" "}
                    <CategoryPicker
                      label={`Cambiar categoría de la regla ${r.match.value}`}
                      categories={cats.data?.categories ?? []}
                      disabled={sinServidor}
                      onPick={(id) =>
                        act(async () => {
                          await api.send(
                            "PATCH",
                            `/api/rules/${encodeURIComponent(r.id)}`,
                            RuleResponse,
                            { action: { categoryId: id } },
                          );
                        })
                      }
                    />{" "}
                    <button
                      type="button"
                      disabled={sinServidor}
                      title={sinServidorTitulo}
                      onClick={() =>
                        act(async () => {
                          await api.send(
                            "DELETE",
                            `/api/rules/${encodeURIComponent(r.id)}`,
                            OkResponse,
                          );
                          return "Regla borrada.";
                        })
                      }
                    >
                      Borrar
                    </button>
                  </li>
                ))}
              </ul>
            )
          }
        </Status>
      </Cristal>
    </section>
  );
}
