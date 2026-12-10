# Enable Banking: comprobación de la fase 0

Comprobado el 2026-11-01 con la aplicación sandbox `finanzas` (id `<id de la aplicación>`), el panel de control y los términos de servicio (versión del 9 de enero de 2026). Cumple el requisito 6 de la fase 0 (preparación).

## 1. ¿Están mis bancos?

| Banco | Producción | Sandbox | Notas |
|---|---|---|---|
| BBVA | Sí (personal y empresa, sin incidencias) | Sí | Autorización por redirección al banco (`REDIRECT`). |
| MyInvestor | **No** | No | Ni MyInvestor ni Andbank aparecen entre los 80 bancos españoles de "ASPSP status". |

Fuente: panel → ASPSP status → Spain (lista de producción, 80 entidades) y `GET /aspsps?country=ES` con la app sandbox (solo 4 entidades: BBVA, Sabadell, Genome y el banco de pruebas Mock ASPSP).

Consecuencia: MyInvestor (cuenta y fondo) no puede sincronizarse por Enable Banking. Queda la importación del CSV y las notificaciones de la grabadora. Decidirlo en la spec de la fase 4.

## 2. Límite de cuentas en modo restringido

Producción sin contrato = "restringida": solo lee **cuentas vinculadas** (Linked Accounts) por el propio usuario del panel, y solo para evaluación o uso personal de particulares. Los términos dicen que el número de cuentas vinculadas por aplicación "puede estar limitado", **sin dar una cifra**. La documentación de cuentas vinculadas tampoco la da.

Además:
- Prohibido leer cuentas que no sean del usuario del panel, cuentas de empresa o usarlo con fines comerciales.
- Vincular la cuenta no autoriza la lectura: hay que pasar igualmente por la autorización de la API (SCA del banco), como en sandbox.
- Uso gratuito.

Pendiente de la fase 4: al activar la app de producción, mirar en el panel si muestra el límite real. Para nuestro caso bastan pocas cuentas (BBVA personal y la de ahorro compartida).

## 3. Duración del consentimiento

BBVA: `maximum_consent_validity` = 15 552 000 s = **180 días** (igual en Sabadell y el resto de la sandbox). El `valid_until` que pidamos no puede superarlo; al caducar hay que repetir la autorización en el banco. Con BBVA no hay salto automático a la app: usuario, contraseña y aprobar la notificación a mano (ver `README.md` de esta carpeta).

Ojo: el dato sale del listado sandbox. Confirmarlo con el listado de producción en la fase 4.

## Fuentes

- Panel: https://enablebanking.com/cp/aspsps
- Referencia de la API (`maximum_consent_validity`, `access.valid_until`): https://enablebanking.com/docs/api/reference/
- Cuentas vinculadas: https://enablebanking.com/docs/api/linked-accounts/
- Términos de servicio, apartado "Restriction of Use": https://enablebanking.com/terms/
