---
paths:
  - "apps/mobile/**"
---

# Reglas de la app móvil (Expo)

- Prohibido declarar `READ_SMS` ni `RECEIVE_SMS` en el manifest. Hay un test que falla si aparecen.
- La app de producción no lee notificaciones (encargo 004): `permissions.test.ts` falla si vuelve el `NotificationListenerService`. El lector, la cola y sus reglas están en `reserva/lector-notificaciones/LEEME.md`; si vuelve, se siguen.
- Tokens y claves se muestran enmascarados en la UI y se guardan en `expo-secure-store`.
- Stack: Expo (React Native + TypeScript), `expo-background-task` para el refresco en segundo plano (widgets y estado del banco). Módulo nativo: `modules/finance-widgets` (Kotlin, widgets).
- Nada específico de Android en el código TypeScript sin `Platform.OS === "android"`: la misma app tiene que compilar para iOS.
- Antes de tocar un módulo nativo, consulta los skills `android/skills` y `chrisbanes/skills` si están instalados.
