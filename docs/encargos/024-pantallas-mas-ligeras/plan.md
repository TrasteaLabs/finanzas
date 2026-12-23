# 024 · Pantallas más ligeras

Aprobado: 2026-12-22 · Uso semanal al empezar: 28 %

Tercero de tres encargos de la revisión del 2026-12-22. Se lanza al cerrar el [023](../023-encontrar-las-cosas/plan.md); antes de lanzarlo, quien lleva el encargo repasa este plan contra lo que 022 y 023 hayan cambiado (las líneas son las del commit `f098e76`).

## Qué se quiere y por qué
Quien usa la app dice que «se ve recargada o fea». La revisión encuentra pantallas que se saltan las reglas de `DESIGN.md` (una cifra arriba, hasta tres zonas, filas y no cajas), una gráfica que no se lee, un par de fallos de maqueta en pantallas anchas y controles de uso raro siempre a la vista.

Cuando esto esté hecho, cada pantalla principal tiene una cifra, hasta tres zonas y lo secundario en hojas, en web y móvil, y lo que estaba a medias (cambiar un recibo o un préstamo) se puede hacer.

## Lo que dejaron el 022 y el 023 (repasado al cerrar el 023, commit `faf6da7`)
- Las líneas citadas abajo son de antes del 022 y pueden haberse movido: busca por el nombre del fichero y de la función, no por el número.
- El menú ya es Inicio, Movimientos, Recibos, Patrimonio y Ajustes en web y móvil. Revisión ya no es pantalla: es «Por decidir», una línea que se despliega arriba de Movimientos en la web y una pantalla encima de la lista en el móvil. El apartado E la aligera donde está ahora, sin moverla.
- El móvil ya tiene Movimientos (buscador, filtros, total): entra en el repaso del bloque 1 y en el apartado E.
- Cada cifra grande lleva su «?» con la hoja «De dónde sale», y las fichas, categorías y cuentas llevan a Movimientos filtrado. Al quitar zonas de Inicio, Recibos o Patrimonio, esos «?» y esos enlaces se conservan.
- La ficha Préstamos de Inicio lleva al detalle del mes o a Recibos; «Deshacer» existe al poner categoría y en «No es un recibo» (avisos de 8 segundos). No se cambian.
- Apuntado por las dos entregas para este encargo, en la web a 390 px: las pestañas de Recibos se salen de lado; en Patrimonio el icono pisa el nombre de la cuenta; en Ajustes > El mes y el techo, «Usar la media…» se sale de lado y «El mes empieza» sale repetido. También las barras de la gráfica anual y el selector de mes, más estrechos de lo que pide la accesibilidad; textos que no concuerdan con el uno («1 grupos», «1 movimientos más categorizados»); y la ficha del plan de ahorro, que dice «a precio del fondo» en Inicio.
- Compilar la app: Gradle no ve los cambios en `packages/`; hay que forzar `app:createBundleReleaseJsAndAssets --rerun` o la app sale con lo de antes.
- Si otra sesión compila a la vez y el `check` da rojos raros («Cannot find module», «UNKNOWN») o falla el test de velocidad del panel, es carga del PC: se repite por partes.

## Qué no entra
- Cambiar la escena, la letra, los colores o el lenguaje Cristal.
- Cifras (022) y navegación (023).
- Gastos compartidos con otra persona: sigue siendo un encargo aparte.

## Cómo se hace

### A. Repaso visual del móvil, antes de tocar nada
La revisión no pudo mirar el móvil en marcha (la app de desarrollo no estaba instalada en el emulador). El primer bloque la compila, recorre todas las pantallas con datos inventados (`adb reverse tcp:18900 tcp:18900`), guarda capturas en la carpeta temporal y añade a este plan, en un apartado «Visto en el móvil», lo que encuentre: textos cortados, zonas de más, hojas, widgets. Sospecha a confirmar ahí: nombres y estados de recibos largos se cortan (`apps/mobile/src/screens/bills/Filas.tsx:48-54`).

### B. Inicio y el mes
- Inicio en la web tiene seis bloques y dos cifras grandes, y el gasto lleva cajas dentro de una caja (`apps/web/src/screens/Home.tsx:76-107`, `home/Gasto.tsx:45`); en el móvil, cuatro zonas, y la gráfica anual arranca repitiendo el mes actual (`cristal/GraficaApilada.tsx:61`). Arreglo: Inicio se queda con saldo y cuentas, gasto del mes (fichas como filas) y próximos recibos; la gráfica de 12 meses pasa al detalle del mes y el patrimonio se queda en su pantalla. Esto cambia lo que `DESIGN.md` describe del panel del 014: se reescribe.
- «Adónde fue el dinero» (`home/Flujo.tsx`) se ve, con datos inventados y sin ingresos en el periodo, como bloques grises sin rótulo, y repite las categorías de arriba; «Ver las cifras en lista» repite la leyenda (`Flujo.tsx:180-187`). Arreglo: plegado por defecto, con los colores de las series y rótulos, y sin ese botón; sin ingresos, una frase en vez del diagrama.
- En el mes, las barras de categoría comparten escala con Préstamos y las demás quedan diminutas: escala que deje leer las pequeñas (visto en el navegador).

### C. Patrimonio y sus fichas
- En pantalla ancha, la tarjeta «Cuentas» de Patrimonio descoloca el nombre y el importe, y «Debo» deja una caja pequeña en un hueco grande (visto en el navegador a 1600 px, `Worth.tsx`). La hipoteca sale dos veces, en la vivienda y en «Debo».
- Una plantilla para fondo, plan de ahorro, vivienda y préstamo: arriba el valor y su cambio, después el historial, y «Actualizar» y «Configurar» en hojas.
- La ficha del préstamo tiene hasta seis zonas y lista todas las cuotas (`Loan.tsx:70-163`, `LoanScreen.tsx:478-520`); un préstamo que no es hipoteca también enseña «Vivienda». Arreglo: simulador, ajustes finos y «Todas las cuotas» en hojas; «Vivienda» solo donde toca.
- Un préstamo mal dado de alta no se corrige: no hay ruta para editar nombre, concepto o día de cobro, ni para borrarlo (`apps/api/src/server/routes.ts:836-888`); tras guardar, el formulario se vacía y la fecha sale como «2048-01-31» (`LoanNew.tsx:231,261`). Arreglo: «Editar» (nombre, concepto, día de cobro) y abrir la ficha al guardar. Borrar no entra: toca el libro.

### D. Recibos
- Hasta diez bloques en el móvil (`Listo.tsx:89-235`) y dos cifras grandes más un total en la web. Arreglo: cifra, lista y una línea de «Libre»; agenda, propuestas y parados, plegados o en hojas.
- Un recibo no se puede renombrar ni cambiar de periodo aunque el servidor lo admite (`apps/web/src/api.ts:379-385`, `bills/BillSheet.tsx`); en el móvil no se puede parar. Recibos no explica que se añaden desde un movimiento. Arreglo: «Cambiar» en la hoja (web y móvil), «Parar» en el móvil y una frase con el camino.

### E. Movimientos, «Por decidir» y Categorías
- Movimientos en la web: una caja por día con el total repetido cuando hay un solo movimiento. Filas agrupadas por día con un rótulo, sin cajas.
- La hoja de un movimiento enseña a la vez categoría, regla, atar, análisis, recibo y texto original, con párrafos de ayuda (`entries/EntrySheet.tsx`): categoría arriba y lo demás en filas que se abren.
- «Por decidir» puede apilar hasta ocho secciones y cada comercio lleva hasta tres controles abiertos (`Review.tsx:254-340`, `review/UncategorizedSection.tsx:111-145`); el «% a revisión» no ayuda a decidir (`Review.tsx:57`). Arreglo: una lista de decisiones, el detalle en hoja, sin el porcentaje.
- Categorías es un muro de botones: color y cuatro botones por categoría, tres más selector por regla, fusionar y borrar sin confirmar, el error lejos de la fila (`Categories.tsx:92-220,288-360`); sospecha: arrastrar el selector de color guarda en cada movimiento (`:105`). Arreglo: filas limpias que abren una hoja, reglas en otra pestaña, confirmación en fusionar y borrar.

### F. Ajustes, Bancos, Importar y entrada
- Avisos tiene cinco tarjetas y sus interruptores no se guardan solos (`Settings.tsx:287-386,293-300,388`): guardar al tocar, como techo y privacidad.
- En Asistente, «Volver al valor por defecto» vacía el texto (`AssistantSettings.tsx:55`): se llama «Vaciar».
- Privacidad sobra como página: el ojo ya está en cada cabecera; queda como una fila con interruptor.
- Bancos deja siempre abierto el buscador de «Añadir un banco» (`Bank.tsx:239`): en hoja. El motivo de un error de sincronización solo sale al pasar el ratón (`Bank.tsx:290`): escrito en la fila.
- Importar termina en un informe sin siguiente paso y habla de «duplicados» y «transferencias propuestas» sin enlaces (`Import.tsx:122-163`); soltar otro fichero durante una subida lanza otra (`:67-72`). Arreglo: «Ver los nuevos», «Decidir N» y bloqueo mientras sube.
- La entrada pide un «Token de acceso» sin decir dónde está y no enseña que comprueba (`Login.tsx:27`, `App.tsx:231`): una línea de ayuda y «Comprobando…».
- Los objetivos de ahorro, si fallan al cargar, desaparecen sin aviso (`home/Plan.tsx`): error con causa.

## Bloques
Construcción: Opus, esfuerzo medio. Una sesión; si tras el bloque 1 lo visto en el móvil añade mucho, el bloque 1 lo dice y se parte en dos encargos.

1. **Repaso visual del móvil** · normal · apartado A; deja el apartado «Visto en el móvil» en este plan.
2. **Inicio y el mes** · normal · apartado B.
3. **Patrimonio y fichas** · normal · apartado C.
4. **Recibos** · normal · apartado D.
5. **Movimientos, «Por decidir» y Categorías** · normal · apartado E.
6. **Ajustes, Bancos, Importar y entrada** · rutinario · apartado F; el patrón es el guardado al tocar del techo y las hojas ya hechas.

Al cerrar: `VERSION_APP` a 024, `DESIGN.md` (Inicio, plantilla de fichas), `ESTADO.md`.

## Visto en el móvil

Repaso del bloque 1: la app del 023 en un emulador de 360 × 792 dp, en oscuro, con los dos servidores de datos inventados. No añade tanto como para partir el encargo; cada cosa va en el bloque de su pantalla.

- **Barra de pestañas** (bloque 2): «Movimientos» sale «Movimient…».
- **Inicio** (bloque 2): la gráfica de 12 meses ocupa más de una pantalla, repite el desglose del mes y corta «may» en «m…»; las cuentas quedan al final, sueltas de su saldo.
- **Widgets** (bloque 2): en el de gasto, «Gasto de nov…» y «Lo normal: 1.222,7…» salen cortados a 2 × 2; en la lista de widgets se cortan los dos nombres.
- **Patrimonio** (bloque 3): la nota de la cuenta sin cuadrar se corta («esto tras 4 …»); la hipoteca sale en «Inversiones y vivienda» y otra vez en «Debo», con una caja dentro de otra; el fondo solo abre «De dónde sale».
- **Ficha del préstamo** (bloque 3): cinco zonas y, debajo, todas las cuotas seguidas (cientos de filas).
- **Recibos** (bloque 4): cuatro filas de mandos antes de la primera cifra, dos cifras grandes, y «Este mes solo tienes cuotas» en una caja alta. La hoja de un recibo solo deja decir «No es un recibo», y con todos los cargos iguales dibuja una raya. En el recorrido no se ha cortado ningún nombre ni estado, pero los datos inventados no traen nombres largos: se prueba con uno al tocar `Filas.tsx`.
- **Movimientos** (bloque 5): una caja por día con el total repetido cuando solo hay uno; la hoja del movimiento abre con la regla, atar, análisis y recibo a la vez, y «Recibo» queda debajo de la barra del sistema.
- **«Por decidir»** (bloque 5): cada grupo ocupa una pantalla, con tres movimientos de muestra y tres botones.
- **El mes y el techo** (bloque 6): «El mes empieza» sale dos veces y «Usar la media…» queda apretado en dos líneas.

## Cómo se comprueba
- `pnpm check` y `pnpm ci:local` en verde.
- Tests nuevos: editar préstamo y recibo; guardar al tocar en Avisos; el bloqueo de Importar; los de accesibilidad y contraste siguen pasando.
- En el navegador con datos inventados, a 1280 y a 1600-2560 px: cada pantalla principal con una cifra y hasta tres zonas; claro y oscuro; movimiento y transparencia reducidos.
- En el emulador: las mismas pantallas, hojas incluidas, comparadas con las capturas del bloque 1.

## Ayudas externas
Impeccable (audit), una pasada sobre la web al final de los bloques 2 a 5; `DESIGN.md` manda sobre su gusto.

## Trampas
- En un rediseño, los e2e y los tests que fijan la estructura de Inicio y Recibos se adaptan, no se quitan.
- Lo que añade campos o botones a una hoja del móvil se mira en el emulador; las tintas, dentro de la hoja.
- Un botón flotante en una esquina (el ojo) tapa lo de debajo: mirar con un aviso real.
- Editar el día de cobro de un préstamo mueve fechas de cuotas: probar con historial incluido y con datos reales en local, sin copiarlos.

## Del usuario
- Nada antes. Después de la entrega: desplegar y la pasada en el móvil, como decisión en `ESTADO.md`.
