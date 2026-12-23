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
import { type ReactNode, useCallback, useState } from "react";
import { useApi } from "../ApiContext";
import { CategoryPicker, categoryLabel } from "../CategoryPicker";
import { useSinServidor } from "../conexion";
import { Aviso, Cristal, Hoja, Pildora } from "../cristal";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";

const OPERATORS = {
  CONTAINS: "contiene",
  EQUALS: "es igual a",
  STARTS_WITH: "empieza por",
  REGEX: "expresión regular",
} as const;
const FIELDS = { description: "el comercio", rawText: "el texto original" } as const;
const KINDS = [
  ["EXPENSE", "Gastos"],
  ["INCOME", "Ingresos"],
] as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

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

/** Hace algo en el servidor; si va bien, cierra la hoja y lo dice. El fallo se queda en la hoja. */
type Act = (run: () => Promise<string>) => Promise<void>;

/** Un botón que no se puede deshacer: el primer toque dice qué pasa y el segundo lo hace (024). */
function Confirmar({
  label,
  aviso,
  disabled = false,
  onSi,
}: {
  label: string;
  aviso: ReactNode;
  disabled?: boolean;
  onSi: () => void;
}) {
  const [pregunta, setPregunta] = useState(false);
  if (!pregunta)
    return (
      <Pildora escribe disabled={disabled} onClick={() => setPregunta(true)}>
        {label}
      </Pildora>
    );
  return (
    <div className="confirmar" role="alert">
      <p>{aviso}</p>
      <div className="acc">
        <Pildora variante="prim" escribe disabled={disabled} onClick={onSi}>
          Sí, {label.toLowerCase()}
        </Pildora>
        <Pildora onClick={() => setPregunta(false)}>No</Pildora>
      </div>
    </div>
  );
}

/** La hoja de una categoría: nombre y color, archivarla, fusionarla con otra o borrarla. */
function HojaCategoria({
  cat,
  categories,
  act,
}: {
  cat: Category;
  categories: Category[];
  act: Act;
}) {
  const api = useApi();
  const [name, setName] = useState(cat.name);
  const [color, setColor] = useState(cat.color);
  const [into, setInto] = useState("");
  const path = `/api/categories/${encodeURIComponent(cat.id)}`;
  const change = {
    ...(name.trim() === cat.name ? {} : { name: name.trim() }),
    ...(color === cat.color ? {} : { color }),
  };
  const patch = (body: Partial<Category>, text: string) =>
    act(async () => {
      await api.send("PATCH", path, CategoryResponse, body);
      return text;
    });
  return (
    <>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          void patch(change, `«${name.trim()}» guardada.`);
        }}
      >
        <label>
          Nombre
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Color
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
        <Pildora
          type="submit"
          variante="prim"
          escribe
          disabled={name.trim() === "" || Object.keys(change).length === 0}
        >
          Guardar
        </Pildora>
      </form>
      <section className="hm-bloque" aria-label="Fusionar">
        <h3>Fusionar con otra</h3>
        <p className="hm-nota">
          Sus movimientos, sus reglas y sus recibos pasan a la otra, y «{cat.name}» desaparece.
        </p>
        <select
          aria-label={`Fusionar «${cat.name}» con`}
          value={into}
          onChange={(e) => setInto(e.target.value)}
        >
          <option value="">Elige con cuál…</option>
          {categories
            .filter((o) => o.id !== cat.id && o.kind === cat.kind && !o.archived)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {categoryLabel(o, categories)}
              </option>
            ))}
        </select>
        <Confirmar
          key={into}
          label="Fusionar"
          disabled={into === ""}
          aviso={`¿Pasar todo lo de «${cat.name}» a «${categories.find((c) => c.id === into)?.name ?? ""}»? No se puede deshacer.`}
          onSi={() =>
            void act(async () => {
              const r = await api.send("POST", `${path}/merge`, MergeCategoryResponse, { into });
              return `«${cat.name}» fusionada con «${r.into.name}»: ${plural(r.entries, "movimiento", "movimientos")} y ${plural(r.rules, "regla", "reglas")} cambiados de sitio.`;
            })
          }
        />
      </section>
      <section className="hm-bloque" aria-label="Archivar o borrar">
        <h3>{cat.archived ? "Está archivada" : "Archivar o borrar"}</h3>
        <p className="hm-nota">
          Archivada deja de ofrecerse y lo que ya la tiene la conserva. Solo se puede borrar si no
          la usa nada.
        </p>
        <div className="acc">
          <Pildora
            escribe
            onClick={() =>
              void patch(
                { archived: !cat.archived },
                cat.archived ? `«${cat.name}» restaurada.` : `«${cat.name}» archivada.`,
              )
            }
          >
            {cat.archived ? "Restaurar" : "Archivar"}
          </Pildora>
          <Confirmar
            label="Borrar"
            aviso={`¿Borrar «${cat.name}»? No se puede deshacer.`}
            onSi={() =>
              void act(async () => {
                await api.send("DELETE", path, OkResponse);
                return `«${cat.name}» borrada.`;
              })
            }
          />
        </div>
      </section>
    </>
  );
}

/** La hoja para crear una categoría. */
function HojaNueva({ categories, act }: { categories: Category[]; act: Act }) {
  const api = useApi();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [color, setColor] = useState("#4c78a8");
  const [parentId, setParentId] = useState("");
  return (
    <form
      className="filters"
      onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          await api.send("POST", "/api/categories", CategoryResponse, {
            name: name.trim(),
            kind,
            color,
            ...(parentId ? { parentId } : {}),
          });
          return `«${name.trim()}» creada.`;
        });
      }}
    >
      <label>
        Nombre
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Es
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as "EXPENSE" | "INCOME");
            setParentId("");
          }}
        >
          <option value="EXPENSE">Un gasto</option>
          <option value="INCOME">Un ingreso</option>
        </select>
      </label>
      <label>
        Dentro de
        <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
          <option value="">Ninguna, va suelta</option>
          {categories
            .filter((c) => !c.parentId && !c.archived && c.kind === kind)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        Color
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </label>
      <Pildora type="submit" variante="prim" escribe disabled={name.trim() === ""}>
        Añadir
      </Pildora>
    </form>
  );
}

/** La hoja de una regla: su categoría, aplicarla a lo que ya hay, pararla o borrarla. */
function HojaRegla({
  rule,
  texto,
  categories,
  act,
}: {
  rule: Rule;
  texto: string;
  categories: Category[];
  act: Act;
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const path = `/api/rules/${encodeURIComponent(rule.id)}`;
  const patch = (body: unknown, text: string) =>
    act(async () => {
      await api.send("PATCH", path, RuleResponse, body);
      return text;
    });
  return (
    <>
      <p>{texto}</p>
      <CategoryPicker
        label={`Cambiar categoría de la regla ${rule.match.value}`}
        categories={categories}
        disabled={sinServidor}
        onPick={(id) =>
          void patch(
            { action: { categoryId: id } },
            `La regla pone ahora ${categories.find((c) => c.id === id)?.name ?? id}. Vale para lo que entre desde hoy.`,
          )
        }
      />
      <section className="hm-bloque" aria-label="Más de esta regla">
        <div className="acc">
          <Pildora
            escribe
            onClick={() =>
              void act(async () => {
                const res = await api.send("POST", `${path}/apply`, ApplyRuleResponse);
                return `Regla aplicada: ${plural(res.applied, "movimiento categorizado", "movimientos categorizados")}.`;
              })
            }
          >
            Aplicar a lo que no tiene categoría
          </Pildora>
          <Pildora
            escribe
            onClick={() =>
              void patch(
                { enabled: !rule.enabled },
                rule.enabled ? "Regla parada." : "Regla activada.",
              )
            }
          >
            {rule.enabled ? "Desactivar" : "Activar"}
          </Pildora>
          <Confirmar
            label="Borrar"
            aviso="¿Borrar la regla? Lo que ya categorizó se queda como está."
            onSi={() =>
              void act(async () => {
                await api.send("DELETE", path, OkResponse);
                return "Regla borrada.";
              })
            }
          />
        </div>
      </section>
    </>
  );
}

type Abierta = { kind: "cat"; id: string } | { kind: "rule"; id: string } | { kind: "nueva" };

/**
 * Categorías y reglas (024): dos pestañas de filas limpias. Todo lo que se puede hacer con una
 * categoría o una regla está en su hoja; fusionar y borrar se confirman, y el color no se guarda
 * hasta «Guardar».
 */
export function Categories() {
  const api = useApi();
  const sinServidor = useSinServidor();
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats");
  const rules = useLoad(() => api.get("/api/rules", RulesResponse), "rules");
  const [tab, setTab] = useState<"categorias" | "reglas">("categorias");
  const [open, setOpen] = useState<Abierta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => setMessage(null), []);
  const categories = cats.data?.categories ?? [];

  const abrir = (a: Abierta | null) => {
    setError(null);
    setOpen(a);
  };
  const act: Act = async (run) => {
    setError(null);
    setMessage(null);
    try {
      const text = await run();
      setOpen(null);
      setMessage(text);
      cats.reload();
      rules.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const catName = (id: string | undefined) =>
    categories.find((c) => c.id === id)?.name ?? id ?? "—";
  const ruleText = (r: Rule) =>
    `Si ${FIELDS[r.match.field]} ${OPERATORS[r.match.operator]} «${r.match.value}», ${catName(r.action.categoryId)}`;
  const cat = open?.kind === "cat" ? categories.find((c) => c.id === open.id) : undefined;
  const rule = open?.kind === "rule" ? rules.data?.rules.find((r) => r.id === open.id) : undefined;
  const fallo = error && (
    <p role="alert" className="error">
      {error}
    </p>
  );

  return (
    <section className="pantalla">
      <Cabecera titulo="Categorías y reglas">
        <Pildora mini href="#/ajustes">
          Volver a Ajustes
        </Pildora>
      </Cabecera>
      {message && <Aviso className="ok" texto={message} onClose={closeMessage} />}
      <div className="pestanas-rec">
        <div className="seg" role="toolbar" aria-label="Qué ver">
          <button
            type="button"
            aria-pressed={tab === "categorias"}
            onClick={() => setTab("categorias")}
          >
            Categorías
          </button>
          <button type="button" aria-pressed={tab === "reglas"} onClick={() => setTab("reglas")}>
            Reglas {rules.data && <span className="n">{rules.data.rules.length}</span>}
          </button>
        </div>
        {tab === "categorias" && (
          <Pildora
            icono="add"
            disabled={sinServidor || !cats.data}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onClick={() => abrir({ kind: "nueva" })}
          >
            Añadir categoría
          </Pildora>
        )}
      </div>
      {tab === "categorias" ? (
        <Cristal>
          <Status s={cats} filas={6}>
            {({ categories }) => (
              <div className="lista-cats">
                {KINDS.map(([kind, titulo]) => {
                  const filas = tree(categories).filter(({ cat }) => cat.kind === kind);
                  if (filas.length === 0) return null;
                  return (
                    <section key={kind} aria-label={titulo}>
                      <h3>{titulo}</h3>
                      <ul className="tree">
                        {filas.map(({ cat, depth }) => (
                          <li key={cat.id}>
                            <button
                              type="button"
                              className="fila-cat t"
                              style={{ paddingLeft: `${depth * 28}px` }}
                              onClick={() => abrir({ kind: "cat", id: cat.id })}
                            >
                              <span
                                className="punto-cat"
                                style={{ background: cat.color }}
                                aria-hidden="true"
                              />
                              <span>{cat.name}</span>
                              {cat.archived && <span className="muted small">archivada</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )}
          </Status>
        </Cristal>
      ) : (
        <Cristal>
          <Status s={rules}>
            {({ rules: list }) =>
              list.length === 0 ? (
                <Empty>
                  Aún no hay reglas. Se crean solas al elegir la categoría de un movimiento.
                </Empty>
              ) : (
                <ul className="tree">
                  {list.map((r) => (
                    <li key={r.id} data-testid="rule">
                      <button
                        type="button"
                        className="fila-cat t"
                        onClick={() => abrir({ kind: "rule", id: r.id })}
                      >
                        <span>{ruleText(r)}</span>
                        {!r.enabled && <span className="muted small">parada</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )
            }
          </Status>
        </Cristal>
      )}
      {cat && (
        <Hoja titulo={cat.name} onClose={() => abrir(null)}>
          {fallo}
          <HojaCategoria key={cat.id} cat={cat} categories={categories} act={act} />
        </Hoja>
      )}
      {rule && (
        <Hoja titulo="Regla" onClose={() => abrir(null)}>
          {fallo}
          <HojaRegla rule={rule} texto={ruleText(rule)} categories={categories} act={act} />
        </Hoja>
      )}
      {open?.kind === "nueva" && (
        <Hoja titulo="Añadir categoría" onClose={() => abrir(null)}>
          {fallo}
          <HojaNueva categories={categories} act={act} />
        </Hoja>
      )}
    </section>
  );
}
