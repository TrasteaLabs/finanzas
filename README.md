# Finanzas

Finanzas es una aplicación para llevar tu dinero desde tu propio servidor, de Trastea Labs. Tiene una web para el ordenador y una app de Android, es de código abierto, no tiene cuentas ni anuncios y tus datos no salen de tu casa.

Empezó porque quería saber de un vistazo dónde está mi dinero y en qué se va cada mes, y ninguna aplicación me terminaba de encajar. Las de los bancos solo ven su banco, las que juntan varios piden tus claves o se quedan con tus movimientos, y casi todas clasifican los gastos a ojo y se equivocan sin decírtelo. Así que hice la mía. Corre en un PC de casa, lee los extractos y los movimientos del banco, y lo que no entiende te lo pregunta en vez de adivinarlo. Cuando le corriges algo, se acuerda para la próxima.

## Qué hace

- **Cuentas y movimientos:** las cuentas se dan de alta desde la web, con un asistente la primera vez y después desde Ajustes. Importa los extractos que bajas del banco (de momento, BBVA y MyInvestor, y Norma 43) o los trae solo cada mañana por Enable Banking. Lleva una contabilidad de partida doble, así que los saldos cuadran al céntimo con los del banco, y las transferencias entre tus cuentas no cuentan como gasto.
- **Por decidir:** lo que no sabe clasificar con seguridad va a una cola. Al corregir uno se crea una regla y los parecidos se clasifican solos. Si quieres, una inteligencia artificial (Claude, con tu clave) propone la categoría de lo que ninguna regla reconoce, pero lo dudoso sigue pasando por ti.
- **El mes:** lo que entra, lo que sale, por categorías, y cuánto te queda libre hasta la nómina.
- **Recibos:** detecta los que se repiten (la luz, el teléfono, el seguro) y avisa si uno no llega o sube.
- **Préstamos e hipoteca:** cuadro de amortización, cuánto llevas pagado y un simulador de amortizar antes.
- **Patrimonio:** cuentas, inversión, vivienda y deudas, con su evolución.
- **App de Android:** el resumen, la revisión desde el móvil y dos widgets.
- **Sin servidor, para mirar:** si el servidor no contesta, la web y la app enseñan lo último que vieron, con una banda que dice de cuándo es, y no dejan cambiar nada hasta que vuelva. La web se puede instalar como aplicación.
- **Asistente (opcional):** un servidor MCP para preguntarle a Claude por tus cuentas desde su app de escritorio. Solo lee y propone; no puede cambiar nada.

## Qué no hace

- **No es para varios usuarios.** Una persona, su servidor. No hay registro, ni nube del estudio, ni modo demo.
- **No funciona con cualquier banco.** De momento, las plantillas son las de BBVA y MyInvestor. Otro banco necesita su plantilla (son datos, no código; ver [CONTRIBUTING.md](CONTRIBUTING.md)).
- **No se reparte compilada.** El servidor se monta con Docker y la app de Android se compila en tu PC.
- **No da consejos de inversión.** Cuenta lo que tienes; lo que hagas con ello es cosa tuya.

## Instalarla

Lo que hace falta es un PC o un servidor con Docker, y Tailscale si la quieres ver desde el móvil o desde fuera de casa (el servidor no se abre a internet). La guía, paso a paso, está en [docs/setup.md](docs/setup.md). Empieza por su apartado 1: en cinco órdenes ves la app funcionando con datos inventados, sin Docker ni cuentas de nada. Para usarla de verdad, arrancas el servidor, abres la web y sigues los pasos, que son dar de alta tus cuentas y traer tus movimientos; no hay que escribir ningún fichero antes.

## Cómo está hecha

Todo es TypeScript: el servidor en Node con SQLite, la web en React y la app de Android con Expo, más un módulo pequeño en Kotlin para los widgets.

```
packages/
  schema/        tipos y esquemas del dominio
  ledger-engine/ partida doble, saldos y conciliación, sin entrada ni salida
  parsers/       extractos por banco, Norma 43 y Enable Banking
  categorizer/   comercios, reglas y la inteligencia artificial de respaldo
  ai/            proveedores de inteligencia artificial
  panel/         cifras y textos que comparten la web y el móvil
apps/
  api/           el servidor (HTTP, SQLite y tareas diarias)
  web/           la web, servida por el servidor
  mobile/        la app de Android
  mcp/           el asistente
fixtures/        datos de prueba inventados
infra/           Docker, copias de seguridad cifradas y Tailscale
reserva/         código apartado (el lector de notificaciones de Android)
```

Por qué está hecha así, en [docs/arquitectura.md](docs/arquitectura.md) y [docs/decisiones/](docs/decisiones/). Lo que se trabaja ahora, en [ESTADO.md](ESTADO.md).

No soy programador. El código lo escriben modelos de inteligencia artificial, sobre todo Claude, con [Claude Code](https://claude.com/claude-code); la idea, el diseño y qué entra y qué no son míos. Cada cambio grande empieza con un plan en `docs/encargos/` y no llega a `main` sin pasar `pnpm check`.

## Privacidad y seguridad

Qué sale de tu servidor y a dónde (solo lo que configures, con tus propias claves), en [PRIVACY.md](PRIVACY.md). Para avisar de un fallo de seguridad, [SECURITY.md](SECURITY.md).

## Licencia

GPL-3.0 (ver [LICENSE](LICENSE)). Lo que lleva dentro de otros, en [TERCEROS.md](TERCEROS.md).
