# 020 · Movimientos coherentes

Aprobado: 2026-12-11 · Uso semanal al empezar: 70 %

## Qué se quiere y por qué
Quien usa la app la ha probado con su libro de verdad y se ha encontrado cuatro cosas al trabajar con los movimientos.

La primera es que hay ingresos que no puede categorizar como quiere. Le devuelven parte de un cobro y quiere que la devolución lleve la misma categoría que el gasto, pero a un ingreso la app solo le ofrece las categorías de ingreso. Además, para elegir categoría hay que escribir, y no sabe cuáles hay: quiere abrir una lista y elegir. Y cuando ata un ingreso con su gasto, espera que los dos queden con la misma categoría.

La segunda es que atar movimientos no es coherente. Hay varios caminos (devolución, traspaso propuesto, traspaso a mano, mismo pago) con reglas distintas según desde dónde se haga y en qué aparato. Quiere una sola manera de entenderlo.

La tercera es que no puede dejar un movimiento fuera del análisis. Hay ingresos y gastos que no son de verdad ingreso ni gasto del mes (un movimiento antiguo, dinero que solo pasa por su cuenta camino de otro sitio y que no puede atar) y hoy le hinchan las cifras.

La cuarta es que las cuentas salen en un orden que no ha elegido (por su identificador). Quiere decidir el orden en que se ven en Inicio, en Patrimonio y en el resto.

## Qué no entra
- Elegir banco en Enable Banking, el valor de la vivienda que se actualiza solo y reordenar Ajustes: van en el 021.
- Las propuestas de la inteligencia artificial y del asistente en la Revisión del móvil (hoy solo están en la web).
- Gastos compartidos con otra persona: encargo aparte, ya apuntado.
- Reglas para excluir del análisis: se excluye movimiento a movimiento, a mano.

## Cómo se hace

### Cómo está hoy
- Categorías: tabla `categories` con `kind` (`EXPENSE` | `INCOME`) y `position`. El selector de la web es `apps/web/src/CategoryPicker.tsx`, un campo de texto que filtra hasta 8 coincidencias. La hoja (`apps/web/src/entries/EntrySheet.tsx`, `CambiarCategoria`) filtra por el signo del importe, y por eso un ingreso solo ve las de ingreso. En el móvil, `apps/mobile/src/screens/mes/HojaMovimiento.tsx` hace lo mismo. La API (`correctEntry` en `apps/api/src/books/review.ts`) no mira el tipo.
- El resumen del mes (`ledgerRows`, `dashboard` y `dashboardRange` en `apps/api/src/books/dashboard.ts`) es la fuente de todas las cifras de ingresos y gastos (panel, resultados, flujo, gasto por categoría, serie anual, avisos). Decide ingreso o gasto por el tipo de la categoría, no por el signo.
- Devoluciones: tabla `reimbursements`, lógica en `apps/api/src/books/reimbursements.ts`. Restan del gasto en su categoría (neto en `ledgerRows`) pero no tocan la categoría del ingreso.
- Traspasos: par propuesto (`transfer_candidates`, `apps/api/src/books/transfers.ts`), que al confirmarse limpia la categoría de las dos patas, y marcado a mano (`markTransfer` en `apps/api/src/books/entry-edit.ts`), que solo toca una pata.
- Un movimiento que está en una propuesta de traspaso pendiente no se puede categorizar ni atar hasta decidirla en Revisión, y la hoja no lo explica.
- Qué botones ofrece la hoja lo decide `entrySheetOffers` (`packages/panel/src/entrysheet.ts`), común a web y móvil.
- No hay forma de excluir un movimiento del análisis: `journal_entries` no tiene bandera.
- Cuentas: `accounts` no tiene orden; `apps/api/src/server/accounts.ts` ordena por id y ese orden llega a todas las pantallas.

### Qué se decide

**Categorías**
- El selector pasa a ser una lista desplegable en web y móvil. Al abrirlo se ven todas las categorías que valen para ese movimiento, agrupadas en sus dos niveles, sin escribir nada. Escribir sigue sirviendo para acortar la lista. Se maneja con teclado y lector de pantalla.
- Un gasto ve las categorías de gasto. Un ingreso ve primero las de ingreso y, debajo y separadas («Es la devolución de un gasto de…»), las de gasto. Un ingreso con categoría de gasto cuenta como menos gasto en esa categoría, no como ingreso. Eso ya es lo que hace `ledgerRows`, pero hoy por accidente: se deja escrito, con tests, y se enseña en la hoja con una frase («Resta del gasto en …»).
- La API valida el tipo igual en todos los caminos (corrección, reglas, lote, propuestas del asistente): un gasto solo admite categoría de gasto; un ingreso, cualquiera.
- Al atar un ingreso con un gasto como devolución, el ingreso toma la categoría del gasto y la sigue si después cambia. No crea regla. Al desatar, vuelve a lo que tenía (o a la cola si no tenía nada). Cuidado con contar dos veces: un ingreso atado ya resta por el neto, así que su categoría heredada es lo que se enseña, no un segundo descuento.

**Atar**
- Una sola zona en la hoja, «Atar con otro movimiento», con los resultados posibles dichos en llano: es la devolución de un gasto, o es un traspaso entre cuentas propias. Mismos textos y mismas reglas en web y móvil, desde `entrySheetOffers`.
- Traspaso a mano: al marcarlo, la hoja ofrece la otra pata (candidatos por importe y fechas, como hacen las devoluciones) y marca las dos. Sigue pudiéndose marcar una sola cuando la otra cuenta no está en el libro.
- Si el movimiento está en una propuesta pendiente, la hoja lo dice y deja decidirla ahí mismo, en vez de callar los botones.
- En el móvil, la Revisión ofrece atar una devolución y confirmar de una vez los traspasos exactos, como la web.
- Antes de construir, repasa `reimbursements.ts`, `transfers.ts` y `entry-edit.ts` buscando más diferencias entre caminos (qué pasa con la categoría, qué se puede deshacer, varios ingresos contra un gasto) y deja la tabla de casos en los tests de `packages/panel/src/entrysheet.test.ts`.

**Fuera del análisis**
- Columna nueva en `journal_entries` (migración que solo añade), campo en el tipo de `@finanzas/schema` y `PATCH /api/entries/:id` para ponerla y quitarla.
- `ledgerRows` deja fuera esos movimientos, con lo que salen de todas las cifras de ingresos y gastos a la vez. Los saldos, el patrimonio y la conciliación con el banco no cambian.
- Un movimiento excluido sale de la cola de Revisión (no hace falta categorizarlo) y no dispara avisos de gasto.
- En las listas se ve atenuado y con la marca «Fuera del análisis». En Movimientos de la web hay un filtro para verlos todos juntos. Se pone y se quita desde la hoja, en web y móvil.
- El asistente (MCP) ve la marca al listar movimientos. No puede ponerla.

**Orden de las cuentas**
- Columna `position` en `accounts` (migración que solo añade; las existentes conservan el orden de hoy; una cuenta nueva va al final) y un endpoint para guardar el orden entero.
- La API ordena por esa posición en todo lo que devuelve cuentas, y así lo respetan Inicio, Patrimonio, los selectores y el móvil sin tocar cada pantalla. Comprueba que ninguna reordena por su cuenta.
- Se cambia en Ajustes > Cuentas de la web (`apps/web/src/screens/CuentasAjustes.tsx`), con botones de subir y bajar que funcionen con teclado. Arrastrar es opcional.

## Bloques
Construcción: Opus, esfuerzo alto (migraciones y código existente con muchos casos límite). Una sesión.

1. **Datos y cifras** · normal · migración, tipos, validación del tipo de categoría, ingreso con categoría de gasto, herencia al atar, fuera del análisis en `ledgerRows`, orden de cuentas en la API.
2. **Atar, una sola lógica** · normal · traspaso a mano con su pareja, decidir la propuesta desde la hoja, `entrySheetOffers` con la tabla de casos.
3. **Web** · normal · selector desplegable, hoja de movimiento, Revisión, marca y filtro en Movimientos, orden en Ajustes > Cuentas.
4. **Móvil** · normal · selector, hoja y Revisión con las mismas reglas; la marca en las listas.
5. **Asistente y textos** · rutinario · la marca en el MCP, `DESIGN.md` si cambia algo del selector, `docs/` que nombre lo viejo.
6. **Prueba con el libro real y despliegue** · normal · ver «Cómo se comprueba».

## Cómo se comprueba
- `pnpm check` y `pnpm e2e` en verde. Si se toca el arranque o las migraciones, `bash infra/ci-docker-test.sh`.
- Tests nuevos: tipo de categoría por camino; ingreso con categoría de gasto en el resumen (resta, no suma dos veces estando atado); heredar y devolver la categoría al atar y desatar; excluido fuera de ingresos, gastos, cola y avisos y dentro de saldos; orden de cuentas (migración sobre una base anterior, cuenta nueva al final); tabla de casos de `entrySheetOffers`. Si se toca `packages/ledger-engine`, cobertura al 100 %.
- Con una copia del libro real, en local y fuera del repo: la migración pasa sin perder nada; los saldos y el patrimonio son idénticos antes y después; las cifras de ingresos y gastos de los últimos meses solo cambian por lo que se ate o se excluya. Los ejemplos concretos de quien usa la app están en `CLAUDE.local.md` («Ejemplos del 020»): hazlos sobre la copia y comprueba el resultado. En el informe, «coincide / no coincide», sin comercios ni importes.
- En el navegador, con la copia: recorrer el selector con ratón y teclado, atar y desatar una devolución, marcar un traspaso con su pareja, excluir y volver a incluir, reordenar cuentas y verlo en Inicio y Patrimonio.
- En el emulador (`es.finanzas.mobile.dev`): la hoja y la Revisión con lo mismo. Las hojas nativas se miran en el emulador, no solo en tests.
- Despliegue al final: copia antes, compose desde la raíz, `/health`, y la web de verdad abre con el orden y las cifras esperadas. La app del móvil se compila en release y se deja lista; instalarla es del cierre.

## Ayudas externas
Modern Web Guidance para el selector desplegable de la web (patrón accesible actual). Impeccable `audit` sobre la hoja de movimiento y Ajustes > Cuentas antes de la revisión.

## Trampas
- Contar dos veces una devolución: neto por la atadura y, además, categoría de gasto en el ingreso. Un test con cifras lo fija.
- El resumen decide por el tipo de la categoría: al abrir las de gasto a los ingresos, repasa todo lo que suponía «ingreso = categoría de ingreso» (reglas, la inteligencia artificial con `WRONG_KIND`, textos).
- Hojas nativas del móvil: las tintas se calculan en un hijo de la hoja; las etiquetas de más de unos 14 caracteres en filas de dos columnas salen cortadas («Fuera del análisis» lo es).
- Los datos de prueba inventados son deterministas: si hace falta un caso nuevo (una devolución parcial, un movimiento excluido), se cambia el generador, se reescriben y se recalculan las cifras de los tests que dependan.
- La copia del libro real vive en la carpeta temporal de la sesión y se borra al acabar, con su ruta exacta.
- Android se compila desde un worktree de ruta corta.

## Del usuario
- Nada antes de empezar. Después de la entrega, probarlo en la web con su libro y, si quiere, una pasada en el móvil.
