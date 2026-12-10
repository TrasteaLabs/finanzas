# Seguridad

## Cómo avisar de un fallo

Si encuentras un fallo de seguridad, no lo publiques en un issue. Avisa en privado con los avisos de seguridad de GitHub: en el repositorio, pestaña **Security** › **Report a vulnerability**. Si no tienes cuenta de GitHub, escribe a hola@trastealabs.com.

Cuenta qué has visto, cómo repetirlo y en qué versión (Ajustes › Acerca de, en la web o en el móvil). No incluyas tokens, claves de Enable Banking o de Anthropic, extractos ni datos de nadie.

## Qué versión se cuida

Solo la última versión de la rama `main`.

## Cómo está pensado

- **El servidor no se expone a internet.** El puerto solo escucha en `127.0.0.1`; desde fuera se entra por Tailscale.
- **Todo pide token.** La web, la app y el asistente entran con un token largo (al menos 32 caracteres). El del asistente es otro y solo puede leer y proponer, porque la API le prohíbe escribir asientos o cambiar saldos.
- **Los secretos viven en el servidor.** El token, las claves de Enable Banking y de Anthropic están en el `.env` y en la carpeta de configuración, fuera del repo; nunca en el móvil, en los logs ni en Git. En el móvil, la dirección y el token van en el almacenamiento seguro de Android.
- **Las copias se cifran antes de salir.** Con `rclone crypt` y tu contraseña. Si se pierde la contraseña, no hay forma de abrir las copias.
- **Sin permisos de SMS.** La app de Android no puede leer SMS (un test falla si aparece ese permiso) y nunca guarda un texto que parezca un código de un solo uso.
