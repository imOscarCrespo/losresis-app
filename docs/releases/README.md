# Versiones de la app

Un fichero por versión (`<version>.md`) con todo lo que lleva: tareas de ClickUp, otros cambios y
el checklist de publicación. Lo mantiene la skill `/product-task`.

Además, [`LEDGER.md`](LEDGER.md) apunta en una línea **cada** cambio que se sube, en cualquier
repo (app, `losresis-db`, panel, y también las correcciones de datos a mano). Dice qué versión
de la app lo lleva o si ya está en producción sin ella. Ahí se ve qué hay en `main` que aún no
ha salido en tiendas. Al publicar una versión, sus filas pasan a `publicada <fecha>`.

## Ciclo de vida

1. **Abrir versión.** Producto marca cada tarea de ClickUp con un tag de versión (`1.0.93`). La
   primera tarea con un tag que aún no tiene fichero pone esa versión en `expo.version`, suma 1 a
   `ios.buildNumber` y `android.versionCode` en `app.json` y crea `<version>.md` con
   `Estado: en desarrollo`. Solo se sube la versión **una vez por versión**, no por tarea.
2. **Sumar tareas.** Cada tarea de ClickUp añade su entrada en «Tareas» y, idealmente, va en su
   propio commit en `main` con el número de la tarea en el mensaje (`#113 Nóminas: …`). Así una
   tarea se puede revertir sin arrastrar las demás.
3. **Cerrar versión.** Se recorre el «Checklist de publicación» del fichero: tests, regresión con
   todos los flujos de Maestro de la versión, `/bug-review`, migraciones, móvil físico, build y
   envío a tiendas.
4. **Publicada.** `Estado: publicada`, `Publicada: <fecha>` y tag `v<version>` en el commit que se
   compiló. La siguiente tarea abre la versión siguiente.

## Reglas

- La versión de una tarea la da su tag de ClickUp. Puede haber varias versiones `en desarrollo`
  a la vez (p. ej. una en QA y la siguiente abierta); `app.json` lleva siempre la más alta.
- Un build enviado a TestFlight o a una vía de pruebas de Play **no cierra** la versión: mientras
  no esté publicada en tiendas, los cambios siguientes siguen en la misma versión y un build nuevo
  solo suma 1 a `ios.buildNumber` y a `android.versionCode` (`expo.version` no cambia). Lo que sí
  gasta es el número de build: no se puede reutilizar. Cada envío se apunta en el fichero de la
  versión: `Enviada a TestFlight: <fecha> (build N, commit X)`.
- Cuando una versión se publica, lo siguiente abre la versión siguiente (Apple no acepta más builds
  de una versión ya publicada).
- Las migraciones de una versión tienen que funcionar con la versión anterior ya publicada
  (se aplican antes de que salga la app nueva).
- Si algo se publica por EAS Update en vez de por build, se apunta igualmente en la versión cuyo
  runtime lo recibe.
