# Investigación

Aquí solo se guarda lo que el código necesita a mano.

## Hechos verificados que condicionan el diseño (2026-11)

- **GoCardless Bank Account Data** cerrado a nuevos registros desde julio de 2025.
- **Enable Banking**: uso del panel y la API gratis; producción "restringida" limitada a cuentas vinculadas por el propio usuario, pensada para evaluación o uso personal (términos de servicio y changelog dic-2025). Hasta 12 meses de histórico; consentimientos de hasta 6 meses. Detalle y comprobación del 2026-11-01 (MyInvestor no está): [enable-banking.md](enable-banking.md).
- **Redsys** (CaixaBank, BBVA, Santander, Sabadell, Bankinter, Kutxabank, Unicaja…): una única sesión de autenticación activa por usuario y TPP; una nueva invalida la anterior. CaixaBank soporta cambio automático a su app; BBVA no (usuario + contraseña y luego aprobar push a mano). Los WebView embebidos pueden bloquear la redirección: usar navegador por defecto o Custom Tabs.
- **Google Play** restringe `NotificationListenerService` y `READ_SMS` para apps publicadas. No publicamos, pero cumplimos las reglas R20 y R21 igualmente.

## Norma 43 (Cuaderno 43 de la AEB), resumen

Fichero de texto de ancho fijo, 80 caracteres por línea, codificación ISO-8859-1. Tipos de registro por los dos primeros caracteres:

| Código | Registro | Contenido principal |
|---|---|---|
| 11 | Cabecera de cuenta | entidad, oficina, número de cuenta, fechas inicial y final, clave debe/haber del saldo inicial, saldo inicial, divisa |
| 22 | Movimiento | oficina origen, fecha operación (YYMMDD, pos. 11-16), fecha valor (17-22), concepto común (23-24), concepto propio (25-27), clave debe/haber (28: 1 = debe, 2 = haber), importe (29-42, 2 decimales implícitos), nº documento, referencias |
| 23 | Concepto complementario | hasta 5 por movimiento, texto libre (el nombre del comercio suele venir aquí) |
| 24 | Información de equivalencia | divisa e importe en divisa origen (raro) |
| 33 | Final de cuenta | nº apuntes debe, total debe, nº apuntes haber, total haber, clave y saldo final |
| 88 | Final de fichero | nº total de registros |

Las posiciones exactas varían un carácter según la fuente: **validar contra ficheros reales** y contra los totales del registro 33. Parsers de referencia: `enricopesce/norma43` y `csb43` (Python).

## Pendiente de documentar en la fase 0

- `bancos.md`: por cada banco, qué formatos exporta, cómo se descargan, rarezas del CSV.
- `enable-banking.md`: bancos del usuario presentes, límite de cuentas en modo restringido, duración del consentimiento, notas del sandbox.
- `notificaciones.md`: formato real de las notificaciones de cada app (a partir de la grabadora).
