# Privacidad de Finanzas

Última actualización: 11 de diciembre de 2026.

Finanzas la instala cada persona en su propio servidor (su PC, un mini PC, una Raspberry). La hace Trastea Labs, sin anuncios ni nada que pagar.

**Trastea Labs no recoge nada.** Finanzas no tiene cuentas, ni analíticas, ni anuncios, ni rastreo, y el estudio no tiene ningún servidor al que la app envíe datos tuyos.

## Qué se guarda y dónde

Tus cuentas, movimientos, categorías, reglas, préstamos, recibos y ajustes se guardan en tu servidor, en un fichero de SQLite dentro de un volumen de Docker. La web y la app de Android no guardan una copia del libro, leen del servidor cada vez. En el móvil se guardan la dirección del servidor y el token, en el almacenamiento seguro de Android.

## Qué queda guardado en tu aparato

Para poder mirar lo último que viste cuando el servidor no contesta, la web y la app guardan la **última respuesta de cada pantalla**, tal cual llegó y con su hora. Son cifras de tu dinero, así que se tratan con cuidado.

- **Qué no es.** No es una copia del libro ni se sincroniza. No se edita ni se calcula nada con ello, y sin servidor no se puede cambiar nada.
- **El token no se guarda ahí.** Solo una huella del servidor y el token juntos, que no permite recuperar el token, para saber de quién es lo guardado.
- **Dónde.** En el móvil, en un fichero dentro de la carpeta privada de la app, que no entra en las copias de seguridad de Android. En la web, en el almacenamiento del navegador (IndexedDB). Además, la web guarda la propia web (la página, el código, las fuentes y los iconos), nunca tus datos, para poder abrir sin servidor.
- **Cuánto.** Unos 2 MB por aparato. Si no cabe, se borra lo más viejo.
- **Cómo se borra.**
  - En la web, al pulsar «Salir».
  - En la web y en el móvil, al cambiar de servidor o de token (en el móvil, al guardar otra dirección u otro token en Ajustes).
  - Borrando los datos del sitio en el navegador, o desinstalando la app.

## Qué sale del servidor, cuándo y a dónde

Nada sale si no lo configuras tú. Cada salida usa tu propia cuenta o tu propia clave, nunca una del estudio.

- **Tu banco, por Enable Banking (opcional).** Si lo conectas, el servidor pide cada mañana tus movimientos y saldos a [Enable Banking](https://enablebanking.com/), un proveedor autorizado de acceso a cuentas (PSD2), con tu propia aplicación y tu clave privada, que no sale de tu servidor. Para dar el permiso entras en la web de tu banco; Finanzas no ve nunca tu usuario ni tu contraseña del banco.
- **La inteligencia artificial que clasifica (opcional).** Si pones tu clave de la API de Anthropic, el servidor manda a Claude los movimientos que ninguna regla reconoce, para proponer una categoría. Sale el concepto sin IBAN ni números largos (referencias, cuentas, teléfonos), el importe, si es gasto o ingreso, cada cuánto se repite ese comercio y ejemplos de comercios que ya clasificaste. No salen los Bizum ni las transferencias, que son movimientos con personas y van siempre a «Por decidir». Se apaga con `AI_PROVIDER=none` o quitando la clave.
- **El precio del fondo (si tienes el fondo indexado que la app sigue).** Una vez al día pregunta el valor liquidativo a Yahoo Finance o, si falla, a markets.ft.com. Solo se manda el identificador del fondo, nada tuyo.
- **Las copias de seguridad (opcional).** Si configuras `rclone`, cada día sube una copia de la base a tu Google Drive, cifrada antes de salir con tu contraseña, así que Google solo ve ficheros ilegibles con nombres ilegibles.
- **El asistente (opcional).** Si añades el MCP a la app de escritorio de Claude, Claude lee tus cifras cuando le preguntas, en esa conversación, como cualquier cosa que le cuentes. El MCP solo puede leer y proponer.

## Cómo se entra

El servidor solo escucha en el propio equipo (`127.0.0.1`). Desde el móvil y desde otros equipos se entra por Tailscale, una red privada entre tus aparatos, sin abrir nada a internet. Todo pide el token que pusiste al instalar.

## Contacto

Para cualquier duda, hola@trastealabs.com.
