# Ledger de cambios de LosResis

Este fichero registra, en una línea, cada cambio que llega a `main` o a producción en
cualquiera de los tres repos (app, `losresis-db` y panel). Dice qué versión de la app lo lleva
o, si no la necesita, que ya está en producción.

Sirve para dos preguntas:

- **¿Qué hay en `main` que aún no ha salido en tiendas?** Las filas con estado «en main».
- **¿Qué se ha cambiado y dónde?** Fecha, commits y versión de cada cambio.

El detalle de cada cambio de la app está en `<versión>.md`. Este fichero es solo el índice.

## Cómo se mantiene

- **Se añade una fila por cada cambio** que se sube, arriba del todo (lo más nuevo primero).
  También los que solo tocan base de datos o panel, y las correcciones de datos a mano en
  producción.
- **Columna App:** la versión que lo lleva (`1.0.99`), o `—` si no toca la app.
- **Estado:**
  - `en producción`: lo que no depende de la app (base de datos, panel, datos), una vez aplicado
    o desplegado.
  - `en main → <versión>`: el cambio de la app está en `main` y sale con esa versión.
  - `publicada <fecha>`: cuando se publica la versión, se cambian a esto todas sus filas
    `en main`. Antes se comprueba en `app_versions` (abajo).
- **Compatibilidad:** si la base de datos o el panel cambian algo que la app publicada ve de
  otra forma, se dice en la fila (p. ej. «la 1.0.98 no ve el aviso nuevo»).
- El historial anterior al 2026-11-21 está solo en los ficheros de cada versión (1.0.91–1.0.98).

## Versión en producción

La fuente de verdad es la tabla `app_versions` de Supabase: una fila por plataforma con
`min_required_version` (la mínima que la app obliga a tener) e `is_force_update`. Se consulta
antes de tocar este ledger o el estado de una versión, y al empezar cualquier cambio de la app:

```bash
cd ~/code/losresis-shared/losresis-app
supabase db query --linked "select platform, min_required_version, is_force_update, updated_at from app_versions where is_active"
```

Última comprobación (2026-11-30): **1.0.98** en iOS y Android, actualización forzada, desde el
2026-11-22. `min_required_version` es la mínima, no necesariamente la última publicada: si una
versión sale sin subir la mínima, se apunta su fecha de publicación a mano.

## Cambios

| Fecha | Cambio | App | BD | Panel | Estado |
|---|---|---|---|---|---|
| 2026-12-10 | Tutorías · botón para eliminar una tutoría desde el listado del panel. La RPC `delete_hospital_tutoring` comprueba el alcance y borra también el evento de la Agenda del residente y sus avisos. | — | `3fcbce8` | `791ca4a` | BD en producción; panel en main, pendiente de `vercel --prod` |
| 2026-12-10 | Datos · Sant Pau: borradas a mano las 4 autoevaluaciones de rotación de la cuenta de pruebas `losresis1` y las 2 rotaciones retiradas de R1 Medicina Intensiva. | — | — | — | en producción |
| 2026-12-10 | Cursos · bot de cursos `/buscar-cursos` (Claude, a mano) con 89 fuentes en `course_sources`; fuera el bot de Kimi (cron, edge function y sus 57 cursos archivados). Importados 60 cursos del informe del 2026-12-09 y 3 de la primera prueba del bot, publicados sin notificar. El catálogo de la app enseña solo cursos publicados. | 1.0.99 `26eb4f4` (catálogo solo publicados) | `8c3728e` | — | BD y datos en producción; app en main → 1.0.99. La 1.0.98 sigue enseñando borradores y archivados con fecha futura (4 cursos de Kimi hasta que pasen). |
| 2026-11-30 | Cursos · la encuesta se abre al acabar la última sesión, no a las 00:00 del último día. Si se registra asistencia después de emitir el certificado, el certificado se actualiza solo (Althaia). | 1.0.99 `62ddd0a` (aviso «se abrirá hoy a las 10:00») | `6eaa44c` | `e055892` (texto) | BD y panel en producción; app en main → 1.0.99. La 1.0.98 funciona: el último día, antes de acabar la sesión, no ve el botón de la encuesta. |
| 2026-11-30 | Cursos · el panel ordena los inscritos alfabéticamente («Apellidos, Nombre», también en el CSV) y permite descargar el certificado de cada residente (Althaia). | — | `0aeb764` (`get_course_certificates`) | `72bf13c` | en producción |
| 2026-11-30 | Datos · certificado de Diego Ramirez Vergaray (Farmacologia M1) corregido a mano de 5/6 a 6/6; había respondido la encuesta antes de la Sessió 6. | — | update a mano | — | en producción |
| 2026-11-25 | Autoevaluación de rotaciones · solo para Sant Pau, y el hospital de la org se lee por `employer_org_hospital_id_fkey`. | — | — | `c7f5d1f`, `dbbc683` | en producción |
| 2026-11-25 | Cursos · la asistencia media solo cuenta las sesiones ya empezadas, y el mínimo dice cuántos residentes aún pueden llegar (Althaia). | — | — | `844f032` | en producción |
| 2026-11-23 | Acceso · unir la cuenta propia (Google o Apple) con el acceso del hospital (Althaia). | 1.0.99 `51ba064` | `b9fc4bc` | — | BD en producción; app en main → 1.0.99 |
| 2026-11-23 | Acceso · «Elige tu contraseña» no responde en iPhone tras entrar con el acceso del hospital. Mientras no salga: cerrar la app del todo y volver a abrirla. | 1.0.99 `e47ae56` | — | — | en main → 1.0.99 |
| 2026-11-23 | Fichaje · bloquear la tablet en la pantalla del QR (`/pantalla-fichaje/<token>`, sin sesión) (Irantzu). | — | `0834714` | `aff6b96` | en producción |
| 2026-11-23 | Acceso · salir del onboarding si se entró con Google o Apple por error. La cuenta vacía se borra (Althaia). El email de alta avisa de no entrar con Google ni con Apple. | 1.0.99 `60cef8c` | `e0b1dd6` | `460317a` | BD y panel en producción; app en main → 1.0.99 |
| 2026-11-23 | Android · pantalla vertical opcional para Play Console. | 1.0.99 `fee3cd4` | — | — | en main → 1.0.99 |
| 2026-11-20 | Cursos · «Fichar» sigue visible en la 1.0.97 mientras falten sesiones de hoy (Althaia). | — | `c81a979` | — | en producción |
| 2026-11-20 | Panel · tablas de cursos y ofertas sin scroll horizontal, favicon, `.vercelignore`. | — | — | `52e58fa`, `1745543`, `c114f6c` | en producción |
