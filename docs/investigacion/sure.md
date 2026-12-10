# Sure (we-promise/sure): qué tiene y qué nos llevamos

Investigado el 2026-11-11: repositorio (rama `main`, versión v0.7.6 del 31/10/2026), web [sure.am](https://sure.am) y demo pública [app.sure.am](https://app.sure.am) probada en el navegador. No se ha copiado código; solo ideas.

## 1. Qué es

- Bifurcación comunitaria de Maybe Finance (archivado). Licencia AGPLv3. Unas 12.800 estrellas y commits a diario.
- Ruby on Rails + PostgreSQL + Redis + Sidekiq; web con Hotwire; app móvil en Flutter; app de escritorio (Tauri, macOS).
- Pensada para muchos usuarios («familias»), muchas divisas y más de 30 conexiones (Plaid, SimpleFIN, **Enable Banking**, Indexa Capital, Trade Republic, cripto…). MyInvestor no está.
- Tamaño: unos 9.000 ficheros. Es un producto general, con mucho peso de EE. UU. (401k, HSA, tarjetas de crédito).

**Conclusión de planteamiento:** no compensa cambiarnos a Sure ni portar su código (otro lenguaje, otra escala, AGPL). Sí compensa copiar ideas concretas. Lo nuestro ya tiene cosas que Sure no: partida doble, cola de revisión con confianza, «el MCP solo propone», español y Cristal.

## 2. Cómo está diseñada la web (demo)

- **Tres columnas fijas:** raíl estrecho (Inicio, Movimientos, Recibos, Informes, Plan), columna de cuentas siempre visible (pestañas Todo / Activos / Deudas, con mini-gráfica por grupo) y contenido. El chat de IA es una cuarta columna plegable, presente en todas las pantallas.
- **Inicio:** secciones que se reordenan, se ocultan y se ponen a media o a toda anchura. Selector de periodo. Diagrama de flujo (Sankey) de ingresos a categorías, reparto de gastos, patrimonio neto, balance (activos y deudas con su peso) e inversiones.
- **Modo privado:** un botón oculta todos los importes.
- **Recibos (Bills):** «pagado / queda por pagar» del mes, calendario, próximos cargos con su rango habitual, «posibles recibos nuevos» detectados (añadir o «no es un recibo») y plan por nómina (qué vence antes del próximo cobro, qué hay que reservar, qué queda libre).
- **Informes:** mensual, trimestral, año; tasa de ahorro; «gasto frente a lo normal» (qué categorías van por encima y cuánto ha cambiado cada una); rentabilidad de inversiones; imprimir y CSV.
- **Plan:** presupuesto y objetivos de ahorro en una pantalla. «Dinero en cuenta − apartado para objetivos = realmente libre». El mes puede empezar el día de cobro (la demo va del 21 al 20).
- **Préstamos:** saldo pendiente, fecha prevista de fin, «intereses ahorrados», gráfica de capital frente a intereses, cuadro de amortización completo, tipo variable (recalcula en cada cambio), seguro y simulador de amortización anticipada.
- **Inversiones:** posiciones, rentabilidad total, aportaciones y retiradas del periodo.

Pegas vistas: la demo es compartida y tiene datos basura; «Insights» salía vacío; el chat no contestó a una pregunta en más de dos minutos (usa tokens gratuitos).

## 3. Cómo integra la IA

- **Dos circuitos separados:** el chat, y la categorización y detección de comercios en segundo plano.
- **Tres modos de chat:** integrado (OpenAI, Anthropic o modelo local), agente externo, o **«solo MCP»** (sin chat en la app; cada uno conecta su Claude). Este último es lo que ya tenemos.
- **Un único registro de herramientas** (unas 60) que sirve igual al chat integrado y al MCP. De lectura: cuentas, movimientos, cuenta de resultados con comparación, balance, presupuesto, posiciones, recurrentes, avisos, plan por nómina. De escritura: movimientos, categorías, reglas (previsualizar → aplicar con un vale que caduca), objetivos, recibos, emparejar transferencias; varias con ensayo (`dry_run`).
- **Instrucciones del asistente:** una parte fija (cacheable) y un bloque de sesión con fecha, moneda, lista de cuentas con saldo y categorías. Clasifica la petición (charla / dato / análisis), da solo las cifras clave, dice de qué periodo son los datos y **no recomienda comprar ni vender productos concretos**.
- **Charla de bienvenida:** el asistente pregunta por la etapa vital, las obligaciones y los objetivos, para dar contexto a lo demás.
- **Los avisos («insights») no usan IA:** son cálculos nocturnos con plantillas. Tipos: gasto fuera de ritmo (frente a la media de 3 meses, ±25 %), aviso de liquidez, suscripción que no llega o cambia, cambio de tasa de ahorro, dinero parado (≥ 5.000 durante 60 días), hito de patrimonio, presupuesto en riesgo.
- Control de coste (tabla de precios y uso), tope de rondas de herramientas y evaluaciones.

## 4. Qué tenemos y qué no

| | Nosotros hoy | Sure |
|---|---|---|
| Cuentas, movimientos, reglas, IA que categoriza | Sí | Sí |
| Enable Banking | Sí (BBVA) | Sí |
| Asistente | MCP con 8 herramientas (lectura y propuesta) | Chat propio + MCP con ~60 |
| Hipoteca y préstamos | No | Sí, muy completo |
| Patrimonio neto (casa, deudas, inversión) | Solo saldo total de cuentas | Sí |
| Inversiones | Pendiente (003) | Sí |
| Recibos y recurrentes | No («para más adelante» en el 001) | Sí |
| Avisos automáticos | Una frase del mes en el panel | Sí |
| Presupuesto y objetivos | No | Sí |

## 5. Propuesta para nuestra app (por orden)

1. **Hipoteca y préstamos** como cuentas de deuda: cada cuota partida en capital e intereses, saldo pendiente, fecha de fin, cuadro de amortización y simulador «¿y si amortizo X?». Es el hueco más grande para la situación del usuario y encaja con la partida doble.
2. **Patrimonio neto:** vivienda (valor puesto a mano), deudas, MyInvestor y PIAs junto a las cuentas. Va de la mano del 003.
3. **Recibos y recurrentes:** detección (3 o más repeticiones), «queda por pagar este mes», calendario, subidas de precio y «libre hasta la próxima nómina».
4. **Avisos deterministas nocturnos** (sin IA): alimentan la frase del panel y el resumen semanal pendiente.
5. **Asistente con contexto:** más herramientas de lectura en el MCP (resultados con comparación, patrimonio, préstamos, recurrentes, inversión, avisos) y un «perfil» escrito una vez (hipoteca, préstamos, objetivos, ahorro común) que se le pasa siempre.
6. **Detalles baratos:** modo privado (útil para las capturas del móvil de pruebas), mes que empieza el día de cobro, objetivos sobre la cuenta común («apartado» frente a «libre»).

**No copiar:** multiusuario y permisos, multidivisa, decenas de proveedores, cripto, vehículos, archivo de extractos, presupuestos por categoría al detalle.

## 6. Propuesta de diseño y accesibilidad

Lo que Sure hace bien en cómo se usa, llevado a Cristal (PC y móvil):

- **Secciones.** Inicio, Movimientos, Recibos, Patrimonio (cuentas, deudas e inversión juntas) y Revisión. En el PC, las cuentas agrupadas en «Tengo» y «Debo» con su total; en el móvil, lo mismo dentro de Patrimonio.
- **Detalle sin salir de la lista.** Un recibo, una cuota o un movimiento se abren en una hoja; ya es nuestra forma de trabajar.
- **Modo privado.** Un botón que tapa todos los importes, en web y móvil.
- **Periodo coherente.** El mismo selector de periodo en todas las pantallas, con la opción de que el mes empiece el día de cobro.
- **Pantallas vacías que guían.** Cuando no hay datos, una frase que dice qué hacer y un solo botón.
- **Preguntas sugeridas.** En Recibos y Patrimonio, dos o tres preguntas ya escritas para el asistente.
- **Accesibilidad, como criterio de hecho de cada encargo:**
  - cada gráfica lleva su resumen en texto (Sure describe la del préstamo con saldo, fecha de fin y reparto de intereses);
  - nada se entiende solo por el color: los estados llevan palabra («Pagado», «Pendiente», «Sube»);
  - todo se alcanza con teclado en el PC y con lector de pantalla en el móvil (`content-desc` en cada botón);
  - letra y contraste según el manual Cristal; los importes siempre con signo y moneda.

## 7. Plan

Está en [docs/roadmap.md](../roadmap.md), «Lo que viene tras el 005».

## 8. Decisión abierta (del usuario)

Un chat dentro de la web choca con la regla 6 de la constitución («el asistente es un MCP, no un chatbot propio») y con los no-gos del 001. Sure demuestra que se puede tener las dos cosas con el mismo registro de herramientas. Si se quiere, hay que cambiar la regla 6 a mano; el chat sería una capa fina sobre las herramientas del MCP, con `packages/ai` y su tope mensual.
