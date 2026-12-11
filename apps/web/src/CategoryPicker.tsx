import {
  categorySections,
  flatOptions,
  PICKER_TEXTS,
  type PickerSection,
  plainSections,
} from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import { type KeyboardEvent, useId, useRef, useState } from "react";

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
 * Selector de categoría (encargo 020): una lista desplegable. Al abrirla (clic, flecha abajo o el
 * botón) se ven todas las que valen, agrupadas en sus dos niveles, sin escribir nada; escribir
 * acorta la lista. Con `amountCents`, las de un movimiento (`categorySections`: un ingreso ve
 * también las de gasto, aparte); sin él, las que llegan.
 *
 * Es el patrón de combobox editable con lista (WAI-ARIA APG): el foco se queda en el campo y la
 * opción activa se anuncia con `aria-activedescendant`. Flechas para moverse (Inicio y Fin con la
 * lista abierta), Intro elige, Esc cierra (sin cerrar la hoja) y Tab sale. La lista va en el flujo,
 * debajo del campo, y no flotando: dentro de una hoja que se desplaza no queda cortada.
 */
export function CategoryPicker({
  categories,
  onPick,
  label,
  disabled,
  amountCents,
}: {
  categories: Category[];
  onPick: (categoryId: string) => void;
  label: string;
  disabled?: boolean;
  /** El importe del movimiento: decide qué categorías se ofrecen y en qué secciones. */
  amountCents?: number;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const base = useId();
  const listId = `${base}-lista`;
  const sections: PickerSection[] =
    amountCents === undefined
      ? plainSections(categories, text)
      : categorySections(categories, amountCents, text);
  const options = flatOptions(sections);
  const current = Math.min(active, Math.max(options.length - 1, 0));
  const optionId = (i: number) => `${base}-op-${i}`;
  const color = new Map(categories.map((c) => [c.id, c.color]));

  function pick(id: string) {
    setText("");
    setActive(0);
    setOpen(false);
    onPick(id);
  }

  function show(index = current) {
    setOpen(true);
    setActive(index);
    requestAnimationFrame(() =>
      document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" }),
    );
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const last = options.length - 1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open || e.altKey) show(open ? current : 0);
      else show(Math.min(current + 1, last));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) show(last);
      else show(Math.max(current - 1, 0));
    } else if (open && e.key === "Home") {
      e.preventDefault();
      show(0);
    } else if (open && e.key === "End") {
      e.preventDefault();
      show(last);
    } else if (e.key === "Enter") {
      const o = open ? options[current] : undefined;
      if (o) {
        e.preventDefault();
        pick(o.id);
      }
    } else if (e.key === "Escape") {
      if (open || text !== "") {
        // Que no cierre también la hoja: primero se cierra la lista, luego se borra el texto.
        e.preventDefault();
        e.stopPropagation();
        if (open) setOpen(false);
        else setText("");
      }
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  let index = -1;
  return (
    <div className={`picker${open ? " abierto" : ""}`}>
      <div className="picker-campo">
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options.length > 0 ? optionId(current) : undefined}
          autoComplete="off"
          placeholder={PICKER_TEXTS.placeholder}
          value={text}
          disabled={disabled}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        <button
          type="button"
          className="picker-abrir"
          tabIndex={-1}
          aria-label={open ? "Cerrar la lista" : "Ver las categorías"}
          disabled={disabled}
          onMouseDown={(e) => {
            // El foco se queda en el campo (sin `blur` que cierre la lista).
            e.preventDefault();
            input.current?.focus();
            setOpen((o) => !o);
          }}
        >
          <span aria-hidden="true">▾</span>
        </button>
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label="Categorías"
        className="options cristal-osc osc"
        hidden={!open}
      >
        {options.length === 0 && (
          <p className="muted" role="presentation">
            {PICKER_TEXTS.empty}
          </p>
        )}
        {sections.map((s, n) => {
          const titleId = `${base}-grupo-${n}`;
          return (
            // biome-ignore lint/a11y/useSemanticElements: un grupo de opciones dentro de un listbox (patrón ARIA), no un fieldset de formulario.
            <div
              key={s.title ?? "todas"}
              role="group"
              aria-labelledby={s.title ? titleId : undefined}
            >
              {s.title && (
                <p id={titleId} className="picker-titulo" role="presentation">
                  {s.title}
                </p>
              )}
              {s.options.map((o) => {
                index++;
                const i = index;
                return (
                  // biome-ignore lint/a11y/useFocusableInteractive: el foco se queda en el cuadro de texto y la opción activa va por aria-activedescendant (patrón ARIA de combobox).
                  <div
                    key={o.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === current}
                    aria-label={o.label}
                    className={`picker-op nivel-${o.depth}${i === current ? " active" : ""}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(o.id);
                    }}
                    onMouseMove={() => {
                      if (i !== current) setActive(i);
                    }}
                  >
                    <span className="dot" style={{ background: color.get(o.id) }} /> {o.name}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
