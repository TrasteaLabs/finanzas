# Diseño de Finanzas

Cristal aplicado a esta app. El manual completo es `estilo/cristal.md` del plugin Becario (versión 1.6, D27; al día desde el encargo 016); aquí va solo lo que decide cómo se ve y se mueve **esta** app. Lo leen la construcción y, si se usa, Impeccable (este fichero manda sobre su gusto). Ante una duda manda la app en marcha, no la maqueta.

## Naturaleza
- Qué es y dónde se usa: cuadro de mandos del dinero de casa. Web en el PC (`apps/web`, React) y Android (`apps/mobile`, Expo/React Native) con dos widgets nativos (Kotlin). Una sola persona, a diario. No hay app de Windows: en el PC es la web en el navegador, así que Mica, Acrylic y los menús contextuales de Windows no se usan.
- Acerca de (016): una línea al pie de Ajustes, en web y móvil, con «Finanzas · versión <NNN>» y «Hecho en casa por Álvaro · Córdoba, 2026» (`packages/panel/src/acerca.ts`). Las `package.json` dicen 0.0.0: la versión es el número del último encargo y cada entrega sube `VERSION_APP`.
- Escena: **la luz del mes**. Base verde bosque, una luz jade arriba y una canela que baja y se calienta según avanza el mes; quieta, solo luz y color. En claro, la misma sobre cal verdosa. Web: `cristal/Escena.tsx` y `theme/cristal.css`; móvil: `cristal/Escena.tsx`.
- Color: verde bosque. Tokens únicos en `packages/panel/src/tokens.ts` (la web los copia en `theme/tokens.css`; un test lo comprueba). Un acento con un significado: **jade = dinero que entra**. Canela = «hoy».
- Protagonista y momento especial: el **Saldo total** con su línea de datos y la línea de 12 meses; al abrir en frío la cifra viaja desde la última vez (`cristal/Cifra.tsx` en web y móvil).
- Cinco reglas por pantalla (013): **una cifra arriba** (en cristal con halo), **hasta tres zonas** con título corto, **filas** en vez de cajas anidadas, lo secundario en **hojas**, y lo que se mira antes que lo que se configura. Inicio: saldo, cuentas en fichas y «cómo va el mes» (abre `#/mes`); los avisos, en la campana. En el PC (014), Inicio es un **panel a pantalla completa** en dos columnas (≥ 1000 px de contenedor): a la izquierda «Gasto de <mes>» con tres fichas (Préstamos, Suscripciones, el resto), la gráfica anual y la tabla de recibos; a la derecha saldo, cuentas y patrimonio. Cada ficha y cada mes de la gráfica llevan a su página, con la misma cifra. En el móvil (015), el mismo panel resumido en una columna: saldo, «Gasto de <mes>» con sus tres fichas como filas (no cajas: a 360 dp no caben tres), «Gasto del año» y las cuentas; Préstamos lleva a «Debo» de Patrimonio, Suscripciones a esa pestaña de Recibos y el resto al detalle del mes. Patrimonio: neto; «Cuentas», «Inversiones», «Debo». Ajustes (021): una portada corta en tres grupos, «Tu dinero» (Cuentas, Bancos, Importar un extracto), «Tus movimientos» (Movimientos, Categorías y reglas) y «La app» (El mes y el techo, Avisos, Privacidad, Asistente), cada entrada con lo que hay dentro y su estado y con su propia página y «Volver a Ajustes»; el móvil, igual y con «Servidor» al final (`packages/panel/src/ajustes.ts`).
- Bancos (021, `#/banco`, web `screens/Bank.tsx` y móvil `screens/BankSection.tsx`): «Tus bancos» con una tarjeta por conexión y su estado en palabras, y debajo las cuentas sin pareja en el libro con Asociar, Dar de alta y Desasociar; «Añadir un banco» con país, buscador y como mucho 12 filas a la vez, y al elegir uno su detalle con el aviso del modo restringido de Enable Banking y el enlace a su panel; y «Sincronización».
- Vivienda (021, `#/vivienda`, `screens/ManualAsset.tsx`): «Actualizar sola» bajo el valor, con valor de partida, fecha y comunidad autónoma. En Patrimonio, la vivienda estimada lo dice con su trimestre.
- Menú de 5 (web y móvil): Inicio, Patrimonio, Recibos, Revisión, Ajustes. Lo demás cuelga de uno de ellos y las rutas viejas redirigen (`REDIRECTS` en `apps/web/src/App.tsx`).
- Claro y oscuro siguen al sistema; las hojas van siempre en oscuro opaco (`#0f2520`).

## Letra, material y forma
- Google Sans Flex, redondez 0. Escala de M3 (`packages/panel/src/type.ts`, `theme/m3.css`): saldo en `displayLarge` 300, títulos `headlineMedium` 700, tarjeta `titleMedium` 600, filas `bodyLarge`, apoyo `bodyMedium`, pie `bodySmall`, etiquetas `labelMedium`. `labelSmall` (11) solo en la insignia y en ejes de gráfica.
- Texto: principal `ink`, secundario `ink2` (76 %), terciario `ink3` (68 %). El contraste se mide en el peor punto de la escena (`packages/panel/src/contrast.ts` y su test): 4,5:1 sobre escena, cristal, hoja y opaco.
- Desenfoque en las tarjetas quietas: recurso elegido por esta app (Cristal §6, decisión 4), no regla del cristal. Web `.cristal` con `backdrop-filter` (Vite pone el prefijo); móvil, el saldo y las fichas de cuentas (`Cristal` con `desenfoque`, `HomeScreen`). Siempre con su versión opaca y nunca en lo que se mueve (hojas, avisos, lo que se arrastra o se anima); las tarjetas de cristal que se pulsan no se hunden. La protagonista lleva **halo** (luz de color en una esquina). Hojas opacas. Con transparencia reducida (web `prefers-reduced-transparency`, móvil `useTransparenciaReducida`) y, en la web, con más contraste (`prefers-contrast: more`, además con el borde marcado en `ink3`), relleno opaco. `theme/barras.test.ts` solo permite el desenfoque en `.cristal` y en la tira estrecha del raíl.
- Espaciado entre letras (D27): −0,02 em (`--s-display`) en lo que va en `display` (la cifra, `.mes-v`, `.gm-v`); 0 en el resto. No hay cifra fuera de escala.
- Dinero: lo que entra, con «+» y en jade; lo que sale, con «−» y en tinta. Nunca rojo para un gasto; el rojo es de avisos y deudas. Siempre signo o palabra además del color. Formato en `packages/panel/src/format.ts`.
- Gráficas (SVG propio, sin librería): etiquetas a 12 como mínimo en pantalla, 11 solo ejes; etiqueta directa antes que leyenda; siempre con su eje y su referencia («lo normal»). La línea de 12 meses lleva una línea fina punteada con la media y su cifra, y el máximo y el mínimo rotulados (`referenciaLinea` en `packages/panel/src/chart.ts`); en la web los rótulos van en HTML sobre el SVG para medir 12 px reales en cualquier ancho.
- Ancho (014): `.vista` sin tope; el contenido se centra con 1080 px de máximo, y las pantallas `.pantalla.ancha` (Inicio, Mes, Recibos, Patrimonio, Movimientos) hasta 2240 px (en 2560 px llena la pantalla).
- Gráfica anual del gasto (014): barras apiladas por categoría de primer nivel, 12 meses, en HTML (botones por mes con su `aria-label`, tooltip al pasar o enfocar, tabla `sr-only`). Cinco series en orden fijo más «Otras» y «Sin clasificar»; paleta validada con `dataviz` (`--serie-0..4`: claro #2a78d6 #eb6834 #6250d6 #eda100 #e87ba4, oscuro #3987e5 #d95926 #9085e9 #c98500 #d55181), sin verde (jade es ingreso) ni rojo. Las etiquetas van en tinta, nunca del color de la serie.
- Gráfica anual en el móvil (015, `cristal/GraficaApilada.tsx`): las mismas series (`SERIES` de `packages/panel/src/series.ts`, que un test compara con `cristal.css`); barras de `View` y SVG solo para la rejilla y la media. Cada mes es una columna tocable de arriba abajo (unos 21 dp de ancho: 12 a 48 dp no caben; la altura entera da la zona). Al tocarla, debajo su desglose de mayor a menor y «Ver mes». Empieza en el mes en curso.
- Logos (014): marcas conocidas empaquetadas (`packages/panel/src/logos/marcas.ts` desde el 015, simple-icons CC0, 49), casadas por palabra completa del nombre (`casar.ts`); el color de la marca sobre círculo blanco con borde fino. Sin marca, círculo con la inicial. Nada se pide a internet. En el móvil (015, `cristal/Logo.tsx`) van en las filas de Recibos; la inicial lleva el color de la categoría de primer nivel y el icono del estado pasa a insignia en la esquina (`FilaDato` con `logo`).
- Categoría en una fila (014): etiqueta con un punto de su color y el nombre en tinta.
- Selector de categoría (020): el mismo en web (`CategoryPicker.tsx`, combobox con la lista en su sitio, no flotante) y móvil (`SelectorCategoria.tsx`), con la lógica en `packages/panel/src/categorypicker.ts`. Al abrir se ven todas las que valen, en dos niveles. Un gasto ve las de gasto; un ingreso ve «De ingreso» y, aparte, «Es la devolución de un gasto de…».
- Fuera del análisis (020): marca por movimiento, puesta a mano. No cuenta como gasto ni ingreso, sí en el saldo. En la web, la fila de Movimientos va atenuada con la marca y hay un filtro «Solo los que están fuera del análisis». En el móvil, el detalle del mes los lista aparte, atenuados, bajo «Fuera del análisis».
- Zona táctil: 48 dp en el móvil (lo más bajo lleva margen táctil); 40 px en el PC.
- Radios y espaciado, los de Cristal (6 · 12 · 18 · 22 · 28 · píldora; pasos de 4, margen 16 en el móvil). Se quedan fuera de la escala, a propósito, las marcas de gráfica (barras, columnas y puntos de 1 a 5 px, y la barra semanal de 8/4): son trazos de datos, no superficies.

## Movimiento
- Web (Cristal 1.6, D27; curvas `--ease-out` y `--ease-hoja` en `theme/m3.css`, números en `packages/panel/src/motion.ts`); solo `transform` y `opacity`:
  - Entre secciones del raíl, el *fade through*. Las pantallas que cuelgan de una sección (`#/mes`, el préstamo, Inversión, Movimientos…) entran por el eje X: 30 px con fundido, 300 ms con la curva estándar; al volver a su sección, desde la izquierda (`transicion` en `App.tsx`).
  - Pulsar: todo lo que se pulsa se hunde a 0,97 en 160 ms con `--ease-out`, con la capa del 10 %; el resalte al pasar, solo con ratón (`@media (hover: hover)`).
  - La cifra que viaja: 500 ms con `--ease-out`, 40 pasos como mucho. No lleva indicador al lado.
  - La hoja: panel desde la derecha (también en estrecho, a todo el ancho menos 16 px). Abre en 500 ms y cierra en 350 con `--ease-hoja`; soltada, se cierra si ha salido más del 40 % o va hacia fuera a más de 0,11 px/ms, y sale a la velocidad del puntero; si no, vuelve en 250 con `--ease-out`. Velo de su posición, goma hacia dentro y, agarrada a medio camino, sigue desde donde está.
- Móvil: lo de la plataforma (hoja nativa `cristal/Hoja.tsx`, onda al tocar). La barra de pestañas es propia (`cristal/BarraPestanas.tsx`, con `Animated` y la píldora de M3), no la de Expo.
- Con movimiento reducido: fundidos de 150 ms, la cifra no cuenta (entra con un fundido) y nada se hunde. Con transparencia reducida o más contraste: todo desenfoque pasa a opaco. Todo, con test.

## Lector y teclado
- La cifra que viaja se anuncia una vez, con valor final y referencia. Todo botón de solo icono lleva su verbo («Cerrar», «Mes anterior»).
- Web: aro de foco de 2 px a 2 px (`:focus-visible`), orden visual; la hoja mete el foco dentro, no lo deja salir (lo de fuera queda `inert`), lo devuelve al cerrar y se cierra con Esc.

## Componentes y estados
- Web: `Saldo` y fichas de Inicio (`screens/home/`, en el PC `Gasto.tsx`, `RecibosTabla.tsx`), `Mes` (detalle del mes: categorías que se abren en su sitio), la hoja de un movimiento (`entries/EntrySheet.tsx`, por zonas: categoría y su regla, atar con otro movimiento, análisis, recibo y texto original), burbuja y hoja de avisos (`home/Alerts.tsx`), `GraficaLinea`, `Flujo`, `FilaGrupo`, `Hoja`, raíl. Filas que llevan a otra pantalla: `a.fila-d`. Móvil: `cristal/` (`Cifra`, `Cristal`, `Pildora`, `FilaDato`, `Hoja`, `Aviso`, `Banda`, `BarraPestanas`, `GraficaApilada`, `Logo`), `BurbujaAvisos`, `MesScreen` (selector de mes, categorías que se abren en su sitio) y la hoja de un movimiento (`screens/mes/HojaMovimiento.tsx`, lo mismo que la de la web con los textos de `packages/panel/src/entrysheet.ts`; el selector de categoría (`screens/SelectorCategoria.tsx`) va dentro de la hoja, porque no hay hojas dentro de hojas).
- Títulos de zona en `titleMedium` (las zonas de Ajustes, `titleLarge` sobre la escena); apoyo en `ink2`; sin pies ni subtítulos que repitan el título.
- Cada pantalla tiene cargando (esqueletos del tamaño de lo que viene), vacío (una frase y un paso), sin conexión y error con causa y salida.
- Avisos del banco: banda amarilla `#F4C20D` con texto `#2A1804`.

## Lo que no hacemos
- Gastos en rojo, cifras sin referencia, datos sin hora.
- Desenfoque en hojas o en lo que se mueve; escena en movimiento.
- Más de tres zonas por pantalla, cajas dentro de cajas, la misma cifra dos veces en una pantalla.
- Frase escrita por una IA en Inicio (retirada en 013; el código está en `reserva/frase-ia/`).
- Luz que sigue al dedo, rebotes, mayúsculas con espaciado, emojis.
- Bandera de meta (es de otra app) y la aguja del gasto (variante descartada).

## Excepciones aceptadas
- Móvil en React Native, no Compose: la hoja es la nativa que da Expo (`@expo/ui`); la barra de pestañas es propia (`cristal/BarraPestanas.tsx`, con `Animated`), no la nativa de Expo; el predictive back mientras se arrastra no se hace.
- La hoja web lleva los números de la D27 en su eje (horizontal), no en el vertical del manual.
- Las hojas del móvil van siempre en oscuro aunque el sistema esté en claro.
- Los widgets de Android usan los colores del sistema de widgets (fondo blanco o gris oscuro), no la escena.
- Capital e intereses del préstamo (web y móvil): leyenda aparte, no etiqueta directa. Con barras de 2 a 14 px por año, un rótulo sobre ellas tapa las barras o no se lee (012).
- Paleta de la gráfica en claro (014): tres series quedan por debajo de 3:1 sobre la escena (aviso del validador); se compensa con leyenda, tooltip y tabla para lector, y la cifra de cada mes siempre en texto.
- La hoja web no tiene asa: siempre entra por la derecha (no hay versión que suba desde abajo) y se cierra con la ✕, Esc, el velo o arrastrando la cabecera (012).
- El «↻» de los widgets mide 48 × 48 dp encima del contenido, en la esquina (raíz `FrameLayout`); el título le deja sitio. Un toque en esa esquina actualiza, no abre la app (012).
