# 023 · Encontrar las cosas

Aprobado: 2026-12-22 · Uso semanal al empezar: 24 %

Segundo de tres encargos de la revisión del 2026-12-22. Se lanza al cerrar el [022](../022-cifras-que-cuadran/plan.md); antes de lanzarlo, quien lleva el encargo repasa este plan contra lo que el 022 haya cambiado (las líneas son las del commit `f098e76`).

## Qué se quiere y por qué
Quien usa la app dice que «cuesta encontrar cosas». La causa principal es que la lista de movimientos, lo que más se consulta, está dentro de Ajustes en la web y no existe en el móvil, mientras Revisión ocupa un hueco del menú aunque casi siempre esté vacía. Además hay caminos sin vuelta, avisos que no llevan a su sitio y filtros que no se ven.

Cuando esto esté hecho, el menú es Inicio, Movimientos, Recibos, Patrimonio y Ajustes, igual en web y móvil; lo que hay por revisar es «Por decidir», arriba de Movimientos, con su número en el menú; el móvil tiene su lista de movimientos con buscador; y desde cualquier cifra o aviso se llega a los movimientos que la forman.

## Lo que dejó el 022 (repasado al cerrarlo, commit `63dd39c`)
- Las líneas citadas abajo son de antes del 022 y pueden haberse movido: busca por el nombre del fichero y de la función, no por el número.
- Cada cifra grande tiene ya su hoja «De dónde sale» (textos y partes en `packages/panel`). Donde una parte tenía pantalla, ya lleva a ella; las que no la tenían (Suscripciones por comercio, entre otras) pueden llevar ahora a Movimientos filtrado. El apartado C se apoya en esas hojas, no las duplica.
- El filtro de un grupo ya incluye sus subcategorías y la lista filtrada da lo mismo que el mes: el test «total de la lista frente a la cifra de origen» parte de ahí.
- La ficha Préstamos ya lleva al detalle del mes, o a Recibos si no hay cuota cobrada. No se cambia.
- Los importes se leen con un solo lector (`parseMoney`): los campos nuevos lo usan.
- Compilar la app: Gradle no ve los cambios en `packages/`; hay que forzar `app:createBundleReleaseJsAndAssets --rerun` o la app sale con lo de antes.
- Si otra sesión compila a la vez y el `check` da rojos raros («Cannot find module», «UNKNOWN»), es falta de memoria: se pasa por partes.

## Qué no entra
- Cambiar cómo se calculan las cifras (022) ni aligerar pantallas (024).
- Importar, Categorías y reglas y el Asistente siguen abriéndose en la web desde el móvil.
- Techo y objetivos a la vista, y el widget «Libre hasta la nómina»: se propusieron y no se eligieron.
- Rehacer por dentro las secciones de Revisión: cambian de sitio, no de contenido (su aligerado es del 024).

## Cómo se hace

### A. Menú nuevo (web y móvil)
- Web: Movimientos cuelga hoy de `ajustes` (`apps/web/src/App.tsx:53`); al tocar una cuenta se enciende «Ajustes» en el raíl y no hay botón de volver (`Entries.tsx:180`). Pasa a sección propia del raíl. La ruta `#/cola` redirige a Movimientos con «Por decidir» abierto (`REDIRECTS`).
- Móvil: pestañas en `apps/mobile/src/navigation.tsx` y `cristal/BarraPestanas.tsx`. Mismo orden. `scripts/medir-movil.ts` toca las pestañas por proporción: ajustar `PESTANAS` si cambia.
- «Por decidir»: una zona arriba de Movimientos con lo que hoy enseña Revisión (`Review.tsx`, `ReviewScreen.tsx`); si no hay nada, no ocupa sitio. Importar y Categorías y reglas se enlazan también desde Movimientos (siguen en Ajustes).
- El número del menú cuenta decisiones (`apps/api/src/books/review.ts:250`) en todos los sitios: hoy el raíl y Ajustes suman movimientos y las dos partes de cada traspaso (`App.tsx:82`, `Settings.tsx:494`) y la campana lo llama «movimientos que no sé clasificar» (`packages/panel/src/view.ts:149`). Las propuestas del asistente cuentan (`review/ClaudeProposals.tsx:51`, `Review.tsx:291-312`), y en el móvil los avisos de préstamos y del fondo también (`ReviewScreen.tsx:314-319`). Baja al momento tras cada acción (hoy solo al cambiar de pantalla, `App.tsx:88,224`, `HomeScreen.tsx:165`).
- `DESIGN.md`: el menú de 5 cambia; se reescribe esa parte.

### B. Movimientos en el móvil (función nueva)
- Hoy «Movimientos» y cada cuenta de Patrimonio abren la web (`apps/mobile/src/screens/SettingsScreen.tsx:57`, `App.tsx:205`), y los ingresos no se listan en ningún sitio.
- Pantalla con buscador, filtro por cuenta, categoría y mes, lista por días y «cargar más»; cada fila abre `screens/mes/HojaMovimiento.tsx`. Arriba, el total de lo filtrado. Lo que está fuera del análisis, atenuado como en la web. Sin servidor, enseña lo último (decisión 0006).
- La lógica de filtros y totales, en `packages/panel`, compartida con la web.

### C. Del número a sus movimientos
- Cada categoría del mes, cada ficha de Inicio, cada cuenta y «Entraron X» abren Movimientos ya filtrado, con el total arriba; ese total coincide con la cifra de origen (test).
- Los totales por día de la web mezclan traspasos y lo que está fuera del análisis (`Entries.tsx:104-116`): fuera.
- Filtros a la vista: los activos salen como etiquetas con su ✕ y hay «Quitar filtros» (hoy, viniendo de un aviso, el filtro no se ve: `Entries.tsx:119,221`). El vacío con filtros ofrece quitarlos, no «Importa un extracto» (`Entries.tsx:260`).
- Tras «Cargar más», cambiar un movimiento devuelve la lista a los primeros 100 (`Entries.tsx:156,321`): se actualiza solo la fila.

### D. Caminos y vueltas
- Móvil: Atrás en Recibos o Patrimonio saca de la app (`App.tsx:250`): vuelve a Inicio. Tocar la pestaña activa con algo abierto no hace nada (`cristal/BarraPestanas.tsx:71`): vuelve a su portada.
- Móvil: la cifra «Gasto de <mes>» no se toca (`src/home/Gasto.tsx:21-31`): abre el detalle del mes.
- Móvil: al volver a la app las cifras son las de antes (`HomeScreen.tsx:156` solo pide al montarse; `useOverview.ts:78` refresca bandas y widgets): repedir sin vaciar al volver, y tirar para actualizar en las pantallas principales.
- Móvil: la banda del banco dice «Hazlo en Ajustes → Bancos» y no se toca, y la notificación no indica destino (`App.tsx:342`, `src/bank/refresh.ts:21`); el aviso «Conectar el banco» lleva a la portada de Ajustes: los tres van directos a Bancos.
- Móvil: los avisos de gasto abren la web sin el mes (`src/home/sections.ts:82`): abren el detalle de ese mes en el móvil.
- Móvil: Ajustes dice «Conectado» solo porque hay token (`SettingsScreen.tsx:178`): estado real.
- Web: sin «Volver» en plan de ahorro, Vivienda y Nuevo préstamo (`ManualAsset.tsx:185,517`, `LoanNew.tsx:257`); «Ver la vivienda» lleva a Patrimonio (`loan/Vivienda.tsx:59`); sin cuentas, Patrimonio dice que «se dan de alta al empezar» (`Worth.tsx:213`); «En Reglas» es «Categorías y reglas» (`review/ClaudeProposals.tsx:130`).
- Web: los recibos de Inicio no se pulsan (`home/RecibosTabla.tsx:67`) y un aviso de recibo lleva a la lista general (`packages/panel/src/alerts.ts:287`): abren el recibo.
- Web: el descuadre con el banco no tiene salida; «Ver» lleva a Bancos, que repite la frase (`Bank.tsx:91-103,249-259`): enlaza a los movimientos de esa cuenta y dice las causas habituales.
- Web: la nómina solo se marca en Ajustes si no se conoce ninguna; cambiarla está en Recibos (`home/Periodo.tsx:109`): «Mi nómina» fija en Ajustes > El mes y el techo.
- Web: la web no lista lo «Fuera del análisis» en el mes y el móvil sí (`packages/panel/src/monthdetail.ts:147`, `MesScreen.tsx:191`): la misma lista en `Mes.tsx`.

### E. Deshacer en lo que actúa al primer toque
- En «Por decidir», elegir categoría guarda para todo el comercio y crea una regla sin deshacer (`review/UncategorizedSection.tsx:126`); «Deshacer» solo existe para préstamos (`Review.tsx:202`). Aviso con «Deshacer» aquí y en «Aceptar todo el grupo».
- «No es un recibo» quita el recibo sin confirmar ni deshacer, en web y móvil (`bills/BillSheet.tsx:191`, `HojaRecibo.tsx:77`): «Deshacer».

## Bloques
Construcción: Opus, esfuerzo alto (cambia la navegación de las dos apps y toca mucho código existente). Una sesión.

1. **Menú nuevo y «Por decidir»** · normal · apartado A, web y móvil, con las rutas viejas redirigidas.
2. **Movimientos en el móvil** · normal · apartado B.
3. **Del número a sus movimientos** · normal · apartado C.
4. **Caminos y vueltas en el móvil** · normal · apartado D, parte del móvil.
5. **Deshacer** · normal · apartado E.
6. **Enlaces y vueltas de la web** · rutinario · apartado D, parte de la web; el patrón es el «Volver a Ajustes» de las páginas de Ajustes.

Al cerrar: `VERSION_APP` a 023, `DESIGN.md`, `ESTADO.md`.

## Cómo se comprueba
- `pnpm check` y `pnpm ci:local` en verde; los e2e que navegan por el raíl se adaptan, no se quitan.
- Tests nuevos: el recuento de «Por decidir» igual en menú, campana y pantalla; el total de la lista filtrada frente a la cifra de origen; redirecciones de rutas viejas; deshacer deja reglas y categorías como estaban.
- En el navegador con datos inventados: llegar a un movimiento desde Inicio, desde una categoría del mes, desde una cuenta y desde un aviso, y volver; teclado.
- En el emulador: las cinco pestañas, Atrás en cada una, pestaña activa, Movimientos con buscador y filtros, la hoja de un movimiento (teclado abierto incluido), tirar para actualizar, sin servidor.

## Ayudas externas
Ninguna.

## Trampas
- Al quitar Revisión del menú, inventariar todo lo que la nombra: tests, e2e, textos, avisos y notificaciones que llevan a `cola`, `scripts/medir-movil.ts`.
- Con el teclado abierto en una hoja nativa, el primer toque solo lo cierra (pendiente del 020): el buscador va en la pantalla, no en una hoja.
- No hay hojas dentro de hojas en el móvil.
- La lista del móvil con muchos movimientos: lista virtual y páginas, no todo de golpe.

## Del usuario
- Nada antes. Después de la entrega: desplegar y la pasada en el móvil, como decisión en `ESTADO.md`.
