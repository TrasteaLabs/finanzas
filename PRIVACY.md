# Privacidad de Finanzas

Última actualización: 10 de diciembre de 2026.

Finanzas la instala cada persona en su propio servidor (su PC, un mini PC, una Raspberry). La hace Trastea Labs, sin anuncios ni nada que pagar.

**Trastea Labs no recoge nada.** Finanzas no tiene cuentas, ni analíticas, ni anuncios, ni rastreo, y el estudio no tiene ningún servidor al que la app envíe datos tuyos.

## Qué se guarda y dónde

Tus cuentas, movimientos, categorías, reglas, préstamos, recibos y ajustes se guardan en tu servidor, en un fichero de SQLite dentro de un volumen de Docker. La web y la app de Android no guardan copia, leen del servidor cada vez. En el móvil solo se guardan la dirección del servidor y el token, en el almacenamiento seguro de Android.

## Qué sale del servidor, cuándo y a dónde

Nada sale si no lo configuras tú. Cada salida usa tu propia cuenta o tu propia clave, nunca una del estudio.

- **Tu banco, por Enable Banking (opcional).** Si lo conectas, el servidor pide cada mañana tus movimientos y saldos a [Enable Banking](https://enablebanking.com/), un proveedor autorizado de acceso a cuentas (PSD2), con tu propia aplicación y tu clave privada, que no sale de tu servidor. Para dar el permiso entras en la web de tu banco; Finanzas no ve nunca tu usuario ni tu contraseña del banco.
- **La inteligencia artificial que clasifica (opcional).** Si pones tu clave de la API de Anthropic, el servidor manda a Claude los movimientos que ninguna regla reconoce, para proponer una categoría. Sale el concepto sin IBAN ni números largos (referencias, cuentas, teléfonos), el importe, si es gasto o ingreso, cada cuánto se repite ese comercio y ejemplos de comercios que ya clasificaste. No salen los Bizum ni las transferencias, que son movimientos con personas y van siempre a Revisión. Se apaga con `AI_PROVIDER=none` o quitando la clave.
- **El precio del fondo (si tienes el fondo indexado que la app sigue).** Una vez al día pregunta el valor liquidativo a Yahoo Finance o, si falla, a markets.ft.com. Solo se manda el identificador del fondo, nada tuyo.
- **Las copias de seguridad (opcional).** Si configuras `rclone`, cada día sube una copia de la base a tu Google Drive, cifrada antes de salir con tu contraseña, así que Google solo ve ficheros ilegibles con nombres ilegibles.
- **El asistente (opcional).** Si añades el MCP a la app de escritorio de Claude, Claude lee tus cifras cuando le preguntas, en esa conversación, como cualquier cosa que le cuentes. El MCP solo puede leer y proponer.

## Cómo se entra

El servidor solo escucha en el propio equipo (`127.0.0.1`). Desde el móvil y desde otros equipos se entra por Tailscale, una red privada entre tus aparatos, sin abrir nada a internet. Todo pide el token que pusiste al instalar.

## Contacto

Para cualquier duda, hola@trastealabs.com.
