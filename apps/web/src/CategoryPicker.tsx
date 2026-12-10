import type { Category } from "@finanzas/schema";
import { useState } from "react";

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/**
 * Nombre de una categoría para los selectores: «Grupo › Detalle» si está dentro de un grupo
 * (encargo 001, H17); si no, su nombre.
 */
export function categoryLabel(category: Category, categories: readonly Category[]): string {
  const parent =
    category.parentId === undefined
      ? undefined
      : categories.find((c) => c.id === category.parentId);
  return parent ? `${parent.name} › ${category.name}` : category.name;
}

/**
 * Selector de categoría con búsqueda por teclado: escribir filtra, Enter elige la primera
 * coincidencia (o la resaltada con las flechas).
 */
export function CategoryPicker({
  categories,
  onPick,
  label,
  disabled,
}: {
  categories: Category[];
  onPick: (categoryId: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const needle = fold(text.trim());
  const matches = needle
    ? categories
        .filter((c) => !c.archived && fold(categoryLabel(c, categories)).includes(needle))
        .slice(0, 8)
    : [];
  const current = Math.min(active, Math.max(matches.length - 1, 0));

  function pick(c: Category) {
    setText("");
    setActive(0);
    onPick(c.id);
  }

  return (
    <div className="picker">
      <input
        type="text"
        aria-label={label}
        placeholder="Categoría…"
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive(Math.min(current + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive(Math.max(current - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const m = matches[current];
            if (m) pick(m);
          }
        }}
      />
      {needle && (
        <div className="options cristal-osc osc">
          {matches.length === 0 && <span className="muted">Ninguna categoría coincide</span>}
          {matches.map((c, i) => (
            <button
              type="button"
              key={c.id}
              aria-pressed={i === current}
              className={i === current ? "active" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(c);
              }}
            >
              <span className="dot" style={{ background: c.color }} />{" "}
              {categoryLabel(c, categories)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
