# Roadmap

Cada fase termina con un **criterio de salida verificable** que se usa como `/goal` y como condición del Stop hook. Una fase puede empezar con cosas pendientes de la anterior si su spec no depende de ellas; lo pendiente pasa a ser requisito de la fase que lo necesita (constitución, regla 28). Duraciones orientativas trabajando a ratos con agentes.

**Hito "ya me sirve": final de la fase 2.** Todo lo demás añade automatización, no utilidad básica.

| Fase | Entregable | Criterio de salida | Spec | Duración |
|---|---|---|---|---|
| **0. Preparación** | Repo con `pnpm check` verde; constitución; `CLAUDE.md`, hooks y permisos; cuenta en Enable Banking (sandbox); **12 meses de CSV y N43 de cada banco** para probar; app móvil "grabadora" de notificaciones (Expo + módulo nativo) | CI verde; ficheros de prueba de todos los bancos y `saldos.json` (hoy, inventados en `fixtures/inventados/`); ≥ 20 notificaciones reales guardadas (requisito de la fase 3, no bloquea las fases 1 y 2) | historial | 1 semana |
| **1. Núcleo** | `schema`, `ledger-engine`, `parsers` (CSV de mis bancos + N43), CLI que importa a SQLite | Importar los 12 meses de todos los bancos y que el **saldo calculado coincida con el real al céntimo**; 100 % cobertura en `ledger-engine`; reimportar no duplica | historial | 2-3 semanas |
| **2. Servidor + web** | `api` + `web`: cuentas, movimientos, categorías, reglas, cola de revisión, dashboard mensual, importador por arrastrar; Docker en casa con Tailscale y backup diario | Uso real: importo el CSV del mes, reviso la cola en 5 min, veo gasto por categoría. E2E Playwright de importar→revisar→ver | historial | 3-4 semanas |
| **3. App móvil (Android)** | App Expo: listener nativo con lista blanca, plantillas para mis bancos y Wallet, cola offline, envío idempotente, cola de revisión táctil, alta rápida de efectivo, widget | Pago en modo avión → al volver la red aparece el borrador; el CSV posterior se **fusiona sin duplicar** (test con fixtures); 0 OTPs almacenados (test del manifest y del filtro) | historial | 3-4 semanas |
| **4. Enable Banking** | Conector PSD2 tras `BankConnector`; alta de consentimiento desde el móvil (Custom Tabs); sync diario; cola serializada por banco (Redsys); aviso de caducidad | Las dos cuentas de BBVA sincronizando a diario 14 días sin intervención y sin duplicados con ficheros ni notificaciones (MyInvestor no está en Enable Banking); test de que nunca hay dos autenticaciones concurrentes; renovación de consentimiento probada desde el móvil | historial | 2-3 semanas |
| **5. IA y asistente** | `categorizer` con Haiku 5.5, explicaciones, reglas desde correcciones; `mcp` con lectura y propuestas; resumen semanal programado | Tras un mes, < 10 % de movimientos en revisión; desde Claude respondo "¿cuánto gasté en X?"; el MCP no puede escribir asientos directos (test) | historial | 2 semanas |
| **6. Acabados** | Presupuesto automático con avisos, recurrentes editables, Sankey, exportación, Tauri opcional; **gastos compartidos con otra persona** (sustituye a Splitwise: cada uno apunta lo que paga, la app calcula quién debe a quién y asocia las liquidaciones a movimientos del banco; requiere un segundo usuario invitado limitado a esa sección, a valorar en su spec y ADR) | Lo útil tras dos meses de uso real | — | abierto |
| **7. Extras** | **iOS** (misma app Expo, sin captura de notificaciones), tickets por foto, emails, multidivisa ligera, Ghostfolio al lado para inversiones | Según necesidad | — | abierto |

## Lo que viene tras el 005 (plan del 2026-11-11)

Sale de la [investigación de Sure](investigacion/sure.md) y concreta la fase 6. Son encargos de Becario, en serie y en este orden; cada uno empieza con `/becario:encargo`. Las fases 0-5 de arriba están hechas (la 4 cierra con 4g el 2026-11-23).

| Encargo | Qué consigue | Depende de | Apetito |
|---|---|---|---|
| **003 · MyInvestor por reglas** (ya pendiente) | Transferencia «inversión», posición del fondo con precio diario y saldo total. | — | 3-4 paquetes |
| **006 · Deudas y patrimonio** | Hipoteca y préstamos como cuentas de deuda: cuota partida en capital e intereses, saldo pendiente, fecha de fin, cuadro de amortización, tipo variable y simulador «¿y si amortizo X?». Vivienda con valor puesto a mano y PIAs. Pantalla Patrimonio («Tengo» y «Debo») y patrimonio neto en el panel. | 003 (para la parte de inversión) | 5-6 paquetes |
| **007 · Recibos y recurrentes** | Detecta cargos que se repiten (3 o más) y los propone; «pagado / queda por pagar» del mes, calendario, subidas de precio y «libre hasta la próxima nómina». Herramienta del MCP para consultarlos. | — | 4-5 paquetes |
| **008 · Avisos y resumen** | Avisos nocturnos sin IA (gasto fuera de ritmo, recibo que sube o no llega, dinero parado, tasa de ahorro, hito de patrimonio) en el panel y en el móvil; resumen semanal. | 007; mejor tras 006 | 3-4 paquetes |
| **009 · Asistente con contexto** | Más herramientas de lectura en el MCP (resultados con comparación, patrimonio, préstamos, inversión, avisos) y un perfil del usuario que se pasa siempre. El MCP sigue sin escribir (R16). El chat dentro de la app, sin decidir. | 006-008 | 3 paquetes |
| **010 · Acabados de uso** | Modo privado, mes que empieza el día de cobro, objetivos sencillos sobre la cuenta común («apartado» y «libre»), diagrama de flujo del mes, exportación. | — (el modo privado puede adelantarse) | 3-4 paquetes |

**En todos:** los criterios de accesibilidad de la investigación (§6) son criterios de hecho: resumen en texto de cada gráfica, estados con palabra además de color, teclado y lector de pantalla.

**Sigue en la fase 6, sin fecha:** gastos compartidos con otra persona. **No se hace:** multidivisa, cripto, vehículos, más proveedores, presupuesto por categoría al detalle.

## Fuera de alcance (decidido)

Multiusuario general (excepción a valorar: un invitado para gastos compartidos, fase 6), pagos (PIS), asesoramiento financiero, publicación en tiendas, inferencia local en el móvil, módulo propio de inversiones con TWR/MWR, cifrado por sobres por usuario, Postgres + Redis mientras SQLite baste.

## Riesgos vigilados

- **Enable Banking modo restringido**: confirmar límite de cuentas y cobertura de mis bancos (fase 0). Plan B: archivos + notificaciones.
- **Texto de las notificaciones cambia**: plantillas en datos, cola de revisión, grabadora desde la fase 0.
- **Exceso de ambición**: regla 28 de la constitución.
