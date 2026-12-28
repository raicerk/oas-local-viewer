# OAS Local Preview — OpenAPI y Swagger UI en VS Code

Visualiza documentación **OpenAPI (OAS)** mientras editas archivos YAML o JSON.
OAS Local Preview abre **Swagger UI** junto al código y actualiza la vista con
los cambios, incluso antes de guardar. La interfaz se incluye en la extensión:
no necesitas iniciar un servidor local ni descargar Swagger UI desde una CDN.

![Editor de VS Code con una especificación OpenAPI YAML a la izquierda y su vista Swagger UI con operaciones GET y POST a la derecha](images/vista-previa.png)

### Características

- **Vista previa en vivo:** edita el documento y observa la documentación en
  un panel lateral reutilizable.
- **YAML y JSON:** abre especificaciones OpenAPI 3.0.x y 3.1.x; la compatibilidad
  con 3.1 tiene las [limitaciones conocidas](#alcance-y-precauciones) indicadas abajo.
- **Diagnósticos:** consulta errores y advertencias en una tabla con gravedad,
  archivo, línea, código y mensaje, y en el panel **Problemas** de VS Code.
- **Referencias locales y HTTPS:** utiliza archivos locales dentro de los
  límites del espacio de trabajo; las URL externas requieren tu aprobación.
- **Swagger UI integrado:** explora operaciones y, si tu API está disponible,
  utiliza **Try it out** y los mecanismos de autorización admitidos.

> **English:** Preview local OpenAPI and Swagger documentation in VS Code.
> Edit YAML or JSON with a live Swagger UI preview and diagnostics. OpenAPI 3.1
> has limitations described below. The extension's command is in Spanish.

## Requisitos

- VS Code compatible con el requisito declarado por la extensión: `^1.150.0`.
  Se ejecutaron las pruebas en Windows con 1.150.0 y 1.151.1.
- Para compilar o contribuir: Node.js 24.11.1 o posterior y npm. Se verificó la
  compilación con Node.js 24.11.1 y npm 11.6.2.

## Instalación

### Desde VS Code Marketplace

Abre **Extensiones** (`Ctrl+Shift+X` / `Cmd+Shift+X`), busca **OAS Local Preview**,
comprueba que el publicador sea `raicerk` y selecciona **Instalar**. También
puedes abrir la [ficha de Marketplace](https://marketplace.visualstudio.com/items?itemName=raicerk.oas-local-preview)
o ejecutar:

```shell
code --install-extension raicerk.oas-local-preview
```

### Desde un VSIX

Si ya tienes un archivo VSIX compatible, en VS Code abre la vista **Extensiones**,
selecciona el menú `...`, elige **Instalar desde VSIX...** y selecciona el archivo.
También puedes usar:

```powershell
code --install-extension .\oas-local-preview-0.1.0.vsix
```

Para generar el VSIX desde el código fuente, por ejemplo con la versión 0.1.0:

```powershell
npm ci
npm run package:vsix
code --install-extension .\oas-local-preview-0.1.0.vsix
```

`vsce package` ejecuta la preparación de publicación definida en el proyecto,
incluyendo la comprobación de tipos, el lint y la compilación de producción.
El nombre del VSIX cambia si cambia la versión en `package.json`; generar otro
con el mismo nombre puede sobrescribir el anterior. El script usa
los metadatos del repositorio configurado en `package.json`. La licencia MIT
se incluye en el paquete.

## Inicio rápido

1. Crea o abre en el editor un archivo `.yaml`, `.yml` o `.json` con una
   especificación OpenAPI 3.0.x o 3.1.x. Puedes usar el ejemplo siguiente.
2. Con ese archivo activo, pulsa el icono de vista previa en el título del
   editor o ejecuta desde la
   paleta de comandos (`Ctrl+Shift+P` / `Cmd+Shift+P`) **Previsualizar OpenAPI
   (Swagger UI)**.
3. Explora las operaciones en la vista lateral. Modifica el título o una
   operación: la vista se actualiza sin necesidad de guardar.
4. Si aparece un error, revisa la tabla y **Problemas**. Al corregirlo, la
   vista se recupera. Para visualizar otro documento, selecciónalo y ejecuta
   de nuevo el comando; se reutiliza el mismo panel.

### Ejemplo: API de mascotas

Guarda este contenido como `api.yaml` y abre la vista previa:

```yaml
openapi: 3.0.3
info:
  title: API de mascotas
  description: Ejemplo de documentación local
  version: 1.0.0
paths:
  /mascotas:
    get:
      summary: Lista las mascotas
      responses:
        '200':
          description: Lista de mascotas
    post:
      summary: Crea una mascota
      responses:
        '201':
          description: Mascota creada
  /mascotas/{id}:
    get:
      summary: Consulta una mascota
      parameters:
        - in: path
          name: id
          required: true
          schema:
            type: string
      responses:
        '200':
          description: Mascota encontrada
```

El ejemplo describe una API, pero no inicia un servidor ni crea sus endpoints.
**Try it out** envía solicitudes al servidor configurado en la especificación;
úsalo solo con una API disponible y confiable.

### Ejemplo: corregir errores

En el ejemplo de mascotas, elimina los bloques `responses` de `get` y `post`
bajo `/mascotas`. La tabla muestra ambos errores, sus líneas y la regla de
validación; también aparecen en **Problemas**. Al restaurar los bloques,
reaparece la vista previa. Los errores de sintaxis, por ejemplo `version: [`,
se muestran de la misma forma.

![Especificación YAML con dos errores y una tabla de diagnósticos sobre la vista previa](images/validacion.png)

La columna **Archivo** identifica el documento o la referencia donde se detectó
el problema. Las líneas se muestran desde 1; `—` indica que el analizador no
proporcionó una ubicación o un código. Los códigos de validación son los que
proporciona Redocly. La tabla crece con todos los problemas, sin barras de
desplazamiento propias; los textos largos se ajustan al ancho disponible. Cuando
hay errores, Swagger se oculta para no presentar una versión anterior como si
fuera la actual; con solo advertencias, se muestra debajo de la tabla.

### Solución de problemas

- **No aparece la vista:** activa un archivo YAML o JSON y vuelve a ejecutar
  **Previsualizar OpenAPI (Swagger UI)** desde la paleta de comandos.
- **Se muestra un error:** revisa la tabla o **Problemas** y corrige la sintaxis
  o la estructura OpenAPI. Swagger 2.0 no está admitido.
- **No se carga una referencia:** comprueba que el archivo local esté dentro de
  los límites permitidos. Las referencias remotas necesitan HTTPS, un espacio
  de trabajo confiable y aprobación para cada URL solicitada.
- **Una operación no responde:** comprueba el servidor configurado, la red,
  CORS y la autorización. La vista previa no implementa ni inicia tu API.

### Alcance y precauciones

- El botón del editor se muestra para `.yaml`, `.yml` y `.json`. El contenido
  se valida con las reglas de especificación de Redocly antes de enviarlo a
  Swagger UI; los archivos `.json` deben contener JSON estricto. Se admite
  OpenAPI 3.0.x y 3.1.x con las limitaciones indicadas más abajo.
- Las referencias locales pueden apuntar a archivos dentro de cualquiera de
  las carpetas del espacio de trabajo; si no hay ninguna carpeta abierta, se
  limitan a la carpeta del documento. Los enlaces simbólicos no pueden salir
  de esos límites. También se usa el contenido sin guardar de archivos
  referenciados que estén abiertos y se vuelven a validar sus cambios, incluso
  al editar la ruta real de un archivo referenciado mediante un enlace interno.
  En ese caso, los diagnósticos se muestran en el documento abierto que se
  utilizó para validar. Si una referencia descubierta cambia durante la
  validación, se descarta el resultado anterior y se valida de nuevo.
- Las referencias externas solo se cargan en espacios de trabajo confiables.
  Las remotas deben usar HTTPS sin credenciales en la URL y requieren
  confirmación explícita para cada URL completa, incluidas las redirecciones y
  las referencias descubiertas en archivos remotos. La aprobación de una URL
  no autoriza otras del mismo dominio. El aviso de autorización muestra la URL
  completa; los diagnósticos ocultan credenciales, parámetros y fragmentos.
  Cada archivo referenciado está limitado
  a 5 MiB; la lectura local también está limitada si el archivo crece durante
  la operación. Por validación se admiten hasta 200 referencias externas distintas
  y 50 MiB acumulados, incluso cuando una referencia procede de la caché.
  La caché remota tiene los mismos límites y descarta primero las entradas menos
  recientes. La aprobación y la caché remota duran hasta cerrar el panel o
  volver a ejecutar el comando; vuelve a ejecutarlo para solicitar otra vez el
  contenido remoto.
- El documento principal también está limitado a 5 MiB en UTF-8. Si supera el
  límite, se muestra un diagnóstico; al reducirlo se reanuda la validación.
- **Limitación de OpenAPI 3.1:** se acepta `$id` en el documento principal
  cuando no hay referencias o cuando todas son punteros JSON internos situados
  fuera del alcance de cualquier `$id`; no se consulta la URL del identificador.
  Los documentos referenciados con `$id`, las referencias dentro del alcance
  de un `$id`, las referencias externas o por ancla combinadas con `$id` y
  cualquier `$dynamicRef` o `$recursiveRef` se rechazan con un diagnóstico:
  el resolutor actual no implementa de forma segura su alcance.
  La compatibilidad con JSON Schema 2020-12 todavía no está completada ni
  verificada. Se ha probado la representación de referencias internas de
  esquemas de respuesta en Swagger UI, pero conviene comprobar cada documento;
  la validación tampoco sustituye la comprobación funcional de cada API.
- Los recursos de la interfaz son locales, pero Swagger UI puede cargar imágenes
  HTTPS indicadas por el documento y, al ejecutar una operación, enviar
  solicitudes a la API seleccionada. Estas solicitudes no usan la confirmación
  de referencias y dependen de conectividad, CORS y las políticas del entorno.
  Revisa el documento, el servidor y los datos antes de usar **Try it out** o
  introducir credenciales; no uses secretos con especificaciones no confiables.
- La autorización no se guarda de forma persistente y se reinicia al cambiar de
  documento. Mientras se mantiene abierto el mismo documento, puede permanecer
  en memoria, incluso con el panel oculto. Con servidores simulados se han
  probado Bearer, una clave API en cabecera y OAuth2 `clientCredentials` y
  `authorizationCode` con PKCE. La integración con proveedores reales y el
  retorno desde el navegador aún requieren validación.

### OAuth2 con authorization code y PKCE

1. En **Authorize**, introduce el `client_id` y selecciona los permisos
   necesarios. Usa únicamente un proveedor y una especificación confiables.
2. La extensión muestra la URL de redirección de VS Code y permite copiarla.
   Regístrala exactamente como aparece en el proveedor antes de continuar.
   Esta URL puede cambiar según la ventana o el entorno de VS Code; el proveedor
   debe aceptar el esquema y los parámetros que se muestran.
3. Pulsa **Abrir navegador**, completa la autorización y permite que el
   navegador vuelva a VS Code. Mantén abierta la vista previa original.

La URL de autorización debe usar HTTPS. El retorno se valida para el intento
activo, que caduca cinco minutos después de abrir el navegador y se cancela si
cambia la especificación, se vuelve a abrir la vista previa o se cierra el
panel. La apertura del navegador está limitada a VS Code de escritorio local
en Windows o macOS; no funciona en entornos remotos o web. El intercambio del
código por el token se realiza desde Swagger UI y requiere que el servidor de
tokens permita CORS. El flujo implícito no está
admitido por esta integración. La compatibilidad real depende del proveedor,
la configuración de red y la capacidad del navegador para abrir el enlace de
VS Code; prueba el flujo en tu entorno antes de usarlo con datos reales.

## Desarrollo

```powershell
npm ci
npm run compile
```

Abre el proyecto en VS Code y pulsa `F5` para iniciar **Run Extension** en una
ventana de desarrollo. Abre allí un archivo OpenAPI y usa el comando indicado
arriba. La configuración de depuración inicia tareas de observación para
recompilar los cambios.

Comandos disponibles:

| Comando | Propósito |
| --- | --- |
| `npm run compile` | Comprueba tipos, ejecuta ESLint y compila con esbuild. |
| `npm run watch` | Observa cambios y recompila y comprueba tipos. |
| `npm run check-types` | Comprueba los tipos de la extensión, los scripts y las pruebas TypeScript. |
| `npm run lint` | Ejecuta ESLint sobre TypeScript, JavaScript, pruebas y scripts del proyecto; falla ante errores o advertencias. |
| `npm run test:unit` | Compila y ejecuta las pruebas independientes de VS Code. |
| `npm test` | Compila y ejecuta las pruebas independientes y las de integración en un host de VS Code; puede necesitar descargar VS Code y disponer de un entorno gráfico. |
| `npm run package` | Genera la compilación optimizada; no crea por sí solo un VSIX. |
| `npm run package:vsix` | Crea el VSIX instalable con los metadatos actuales. |
| `npm audit --omit=dev` | Audita las dependencias de producción conocidas por el registro npm. |
| `npm audit` | Audita también las dependencias de desarrollo. |
| `npm outdated` | Consulta las versiones de dependencias disponibles. |

En PowerShell, si la política local impide ejecutar `npm.ps1` o `npx.ps1`, se
pueden invocar `npm.cmd` y `npx.cmd` respectivamente.

### Estructura

- `src/extension.ts`: comando, ciclo de vida del panel, diagnósticos y webview.
- `src/oauth.ts`: autorización OAuth2 y gestión de la redirección a VS Code.
- `src/openapi.mts`: validación OpenAPI y resolución de referencias.
- `src/test/openapi.test.ts`: pruebas de validación y resolución de referencias.
- `test/extension.test.cjs`: pruebas del flujo de la extensión con una API de
  VS Code y una interfaz Swagger simuladas.
- `test/lint.test.mts`: comprueba que ESLint aplique reglas a TypeScript,
  archivos `.mts` y scripts del proyecto.
- `test/release.test.mts`: pruebas del cálculo y el script de versionado.
- `src/test/extension.test.ts`: prueba de integración del ciclo de vida del
  panel en un host real de VS Code.
- `src/test/webview.test.ts`: prueba de Swagger UI real, sus estilos y las
  actualizaciones del documento en el webview.
- `package.json`: requisitos, comando, menú, dependencias y scripts.
- `images/`: capturas para la ficha e icono de la extensión.
- `esbuild.mts`: compilación de la extensión.
- `eslint.config.mjs`: reglas de ESLint y configuración de TypeScript.
- `tsconfig.tools.json`: comprobación estricta de los scripts y pruebas TypeScript.
- `.vscode/`: configuración de depuración y tareas de desarrollo.
- `.github/workflows/ci.yml`: pruebas en Windows y empaquetado automatizados.
- `.github/scripts/release-version.mts`: cálculo de la siguiente versión.
- `.github/scripts/update-changelog.mts`: generación de la entrada de la versión.
- `.husky/pre-push`: comprobaciones locales antes de enviar cambios.
- `AGENTS.md`: instrucciones de contribución para agentes de código.
- `LICENSE`: licencia MIT del proyecto.

Para actualizar la presentación, sustituye las capturas de `images/` por
imágenes de la extensión real sin datos personales. El icono editable está en
`images/icon.svg`; exporta los cambios como `images/icon.png` de 256 × 256
píxeles. El CI comprueba que el icono y las capturas estén en el VSIX.

### Integración continua

`npm ci` instala Husky y configura el hook `pre-push`. Antes de cada push,
este ejecuta `npm run test:unit`, incluidas la compilación, las pruebas
independientes y las pruebas del cálculo de versiones. El push se cancela si
fallan. Los hooks son locales y pueden desactivarse, por lo que no sustituyen
al CI.

El flujo de GitHub Actions instala las dependencias con `npm ci`, ejecuta
`npm test` con VS Code 1.150.0 y con la versión estable, audita las dependencias
de producción y desarrollo, y comprueba el contenido de un VSIX temporal.
Puede iniciarse mediante un push, un pull request o manualmente desde la pestaña
**Actions** una vez que esté en el repositorio.

Después de un push a `master`, si ambas pruebas y la auditoría pasan, el CI
calcula una nueva versión desde la última etiqueta `vX.Y.Z`: `feat:` aumenta
minor; `!` en un encabezado convencional o `BREAKING CHANGE:` en el cuerpo
aumenta major; cualquier otro cambio aumenta patch. Se aplica el incremento más
alto de todos los commits desde la etiqueta. Sin etiquetas se consideran todos
los commits existentes. La primera versión publicada fue `0.1.0`. No se aplica
una regla especial para versiones `0.x`.

Antes de empaquetar, el CI añade una sección con la nueva versión a
`CHANGELOG.md` usando los asuntos de los commits desde la última etiqueta y
conserva las secciones anteriores. Escribe asuntos claros y sin información
sensible: se publicarán tal como fueron escritos, aunque el Markdown se escapa
para mostrarlos como texto. Los commits convencionales ayudan también a calcular
la versión, pero sus asuntos no se traducen ni resumen automáticamente.

El CI genera el VSIX y verifica que contenga el mismo changelog; después crea un
commit que actualiza `CHANGELOG.md`, `package.json` y `package-lock.json`, y
envía el commit y la etiqueta juntos. Antes de enviarlos, conserva durante
30 días en Actions el VSIX exacto y su suma SHA-256 como artefacto
`oas-release-<versión>`. A continuación crea una publicación de GitHub Releases
con ambos archivos y publica ese mismo VSIX en VS Code Marketplace. Las notas
generadas por GitHub Releases son independientes del changelog de la extensión.
La publicación usa Trusted Publishing mediante OIDC, sin guardar tokens de
Marketplace. El job requiere permisos `contents: write` e `id-token: write`,
una política de confianza para `raicerk/oas-local-viewer` y `ci.yml`, y que las
reglas de `master` permitan el push del token de Actions. El commit generado no
inicia otro flujo con el token predeterminado de GitHub.

**Pushes simultáneos:** si `master` cambia mientras se prueban los commits, el
job de publicación falla en lugar de publicar código no probado. No se garantiza
una versión por cada push concurrente: espera a que termine el flujo antes de
enviar el siguiente. Para recuperar un flujo fallido, inicia **CI** manualmente
en `master` con `publish` activado; se volverán a ejecutar las pruebas antes de
publicar los cambios pendientes. Una ejecución manual sin `publish` o un pull
request solo ejecuta las comprobaciones.

Si falla una publicación después de enviar el commit y la etiqueta, no
incrementes otra vez esa versión. Comprueba en Actions, GitHub Releases y
Marketplace qué pasos llegaron a completarse; un error de conexión no garantiza
que la publicación haya fallado. Descarga el artefacto `oas-release-<versión>`
de la ejecución original desde Actions o con
`gh run download <id-ejecución> --name oas-release-<versión> --dir <carpeta>`.
Conserva juntos el VSIX y su archivo `.sha256` y verifica la suma:

```powershell
node .github\scripts\release-artifact.mts verify <ruta-del-vsix>
```

La suma detecta cambios en el archivo, pero no sustituye la comprobación de la
procedencia del artefacto y de la etiqueta. Si falta GitHub Release, créala
para la etiqueta existente con el VSIX y su `.sha256` verificados:
`gh release create vX.Y.Z <archivo.vsix> <archivo.vsix.sha256> --verify-tag
--generate-notes`. Si falta Marketplace, sube ese mismo VSIX mediante el portal
del publicador. No repitas un paso que ya se haya completado.

La recuperación de publicación es manual: no se vuelve a crear automáticamente
una versión ni se supone que una publicación falló por un resultado ambiguo.
Si el artefacto de Actions caducó, usa los archivos de GitHub Releases; si
tampoco existen, reconstruye y vuelve a probar desde la etiqueta, teniendo en
cuenta que no podrás demostrar que el VSIX reconstruido sea idéntico al original.
Para seleccionar una versión concreta localmente en PowerShell:

```powershell
$env:OAS_TEST_VSCODE_VERSION = '1.150.0'
npm test
Remove-Item Env:\OAS_TEST_VSCODE_VERSION
```

Las sustituciones de `glob` y `minimatch` en `overrides` adelantan versiones
mayores a las solicitadas por algunas herramientas de desarrollo para corregir
alertas conocidas; `npm-run-all` conserva su versión compatible de
`minimatch`. Se han ejecutado las pruebas y comprobado el VSIX en Windows, pero
esto no garantiza todos los usos de esas herramientas. Revisa las versiones
originales tras cada actualización, elimina las sustituciones cuando ya no
sean necesarias y vuelve a ejecutar `npm ci`, `npm audit`, las pruebas y el
empaquetado.

ESLint usa las reglas recomendadas de `typescript-eslint` para los archivos
TypeScript, incluidos `.mts`, y reglas comunes para los scripts JavaScript.
`npm run compile`, las pruebas y el CI ejecutan el lint. TSLint no se utiliza
porque está descontinuado.

Los scripts de compilación y versionado y sus pruebas están escritos en
TypeScript y se ejecutan directamente con la eliminación de tipos de Node.js
24.11.1 o posterior. `npm run check-types` los verifica por separado de la
extensión; ejecutar un archivo con Node no sustituye esa comprobación. El
webview, el bundle de la extensión y sus dependencias siguen ejecutando
JavaScript. La prueba independiente del puente de VS Code y las configuraciones
de herramientas permanecen en JavaScript.

### Cobertura de pruebas

Las pruebas independientes cubren apertura sin editor, cambios sin guardar,
errores, selección de documento, cierre y reutilización del panel. Incluyen el
caso en que el webview aún no está listo, mensajes fuera de orden y errores de
entrega. Usan simulaciones de VS Code y Swagger UI.

Las pruebas de integración abren un host real de VS Code y comprueban el ciclo
del panel y el contenido y estilos renderizados por Swagger UI, incluyendo
cambios sin guardar, errores de sintaxis y estructura, recuperación, cambio de
documento y referencias locales anidadas. Las pruebas del validador cubren
JSON, YAML, versiones, restricciones locales y consentimiento HTTPS; las
solicitudes de red de estas pruebas están simuladas.
También se comprueba la actualización y recuperación al editar sin guardar
el destino de una referencia local mediante un enlace, y los cambios en el
editor y en disco mientras está pendiente la validación.
Una prueba de Swagger UI usa solicitudes simuladas para comprobar el envío
conjunto de credenciales Bearer y de clave API, y su aislamiento al cambiar
de documento. Otra comprueba un error y una autorización OAuth2
`clientCredentials`, el uso del token y su aislamiento al cambiar de documento.
Para `authorizationCode` se prueban por separado el puente de VS Code con
retornos simulados y el intercambio PKCE con Swagger UI y un servidor simulado;
no se abre un navegador externo ni se prueba un proveedor real.
También se comprueban el límite de lectura de referencias y el foco del teclado
cuando aparece un error y la tabla de diagnósticos, incluidos múltiples
problemas y advertencias. Se comprueba que la tabla crezca sin recortar contenido
ni crear desplazamiento interno, incluso con textos largos y anchos reducidos,
y que Swagger permanezca debajo de las advertencias. Se ejecuta axe-core con
reglas WCAG 2 A/AA y 2.1 A/AA
en la vista, una operación expandida, el diálogo de autorización y con colores
forzados emulados; esto no sustituye pruebas con lector de pantalla ni alto
contraste en los sistemas objetivo.
La prueba visual usa `playwright-core` con el navegador integrado en VS Code:
no descarga otro navegador. Durante `npm test` se abre un puerto de depuración
local temporal, por lo que el entorno debe permitir conexiones a `127.0.0.1`.
También se han comprobado el renderizado y la autorización simulada con el VSIX
instalado en un perfil aislado. Las pruebas no garantizan compatibilidad
con todas las versiones ni sustituyen una validación de seguridad o de producción.

### Carga fiable

La vista espera a que el webview esté listo y envía el contenido más reciente.
Al abrir otro documento reutiliza el panel y actualiza su título. Las
actualizaciones y los errores de validación llevan una revisión para descartar
mensajes antiguos; si falla la entrega vigente, VS Code muestra un error. La
vista se oculta mientras hay un error para no confundirla con el documento activo.
El script integrado usa un nonce en la política de contenido y la tabla de
problemas se anuncia como alerta para tecnologías de asistencia. Si el foco
está en la vista cuando aparece un error, pasa a la tabla; si está en el editor,
no se desplaza a la vista.

## Licencia

El proyecto se distribuye bajo la licencia MIT incluida en `LICENSE`, con copyright de
2026 de Juan Valentin Mora Ruiz. Las dependencias mantienen sus propias licencias:
la compilación genera sus avisos en `dist/THIRD_PARTY_NOTICES.txt` y el VSIX
incluye también la licencia y los avisos de Swagger UI. La licencia de Redocly
2.99.0 se conserva localmente porque su paquete npm no la incluye; procede de
su [repositorio](https://github.com/Redocly/redocly-cli/blob/aa453fb9002fd415c378cb8d900570191ce743b3/LICENSE.md).

## Pendientes para completar y mejorar

Prioridades pendientes:

3. **Validación y compatibilidad (parcial):** completar y verificar la
   compatibilidad con JSON Schema 2020-12 en OpenAPI 3.1, en particular `$id` y
   las referencias dinámicas, sin permitir accesos fuera de los límites
   autorizados. Ampliar las pruebas de representación y compatibilidad en
   Swagger UI antes de considerarla completa.
4. **Robustez y seguridad (parcial):** completar una revisión de seguridad y de
   accesibilidad en los entornos objetivo, incluido lector de pantalla y alto
   contraste en Windows y macOS; verificar el retorno OAuth2 desde el navegador
   y proveedores reales, además de escenarios adicionales de permisos y fallos.
5. **Distribución y mantenimiento continuo:** consulta la versión disponible en
   [Marketplace](https://marketplace.visualstudio.com/items?itemName=raicerk.oas-local-preview)
   y las [publicaciones de GitHub](https://github.com/raicerk/oas-local-viewer/releases).
   Para cada cambio, comprueba el [CI](https://github.com/raicerk/oas-local-viewer/actions)
   y la publicación y revisa periódicamente las dependencias y sus alertas.

Para contribuir, instala las dependencias, crea una rama, implementa un cambio
acotado con pruebas pertinentes y ejecuta `npm run compile` y `npm test`. Abre
una solicitud de cambios describiendo el comportamiento y cómo lo verificaste.

Estas prioridades recogen mejoras y validaciones para futuras versiones. Antes de
publicar, revisa las limitaciones conocidas, el VSIX y el resultado del CI.

### Publicación en Marketplace

Antes de cada nueva publicación:

1. Confirma que controlas el publicador `raicerk` configurado en `package.json`
   y que su política Trusted Publishing permite el repositorio y `ci.yml`.
2. Revisa las limitaciones y validaciones pendientes y comprueba el VSIX.
3. Sube los cambios al repositorio y comprueba el CI allí. Un push a `master`
   intentará publicar automáticamente después de las pruebas.

Consulta la [documentación oficial](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
para configurar Trusted Publishing. No compartas tokens ni credenciales en el
repositorio ni en conversaciones.

### Comprobación manual del VSIX

Genera e instala el VSIX siguiendo las instrucciones de instalación y recarga
VS Code. Abre un archivo como el ejemplo de arriba y verifica:

1. El comando abre Swagger UI y muestra el título y el endpoint de la API.
2. Un cambio sin guardar aparece en la vista previa.
3. Un YAML o JSON inválido muestra el error y, al corregirlo, el aviso desaparece.
4. Al abrir la vista para otro archivo se reutiliza el panel y sus cambios se
   reflejan; los cambios del archivo anterior ya no deben actualizarlo.
5. Después de cerrar el panel, ejecutar nuevamente el comando abre otro.

Esta comprobación debe hacerse con la extensión instalada desde el VSIX, no
solo con la ventana de desarrollo. Revisa también que no exista otra instalación
de la misma extensión que pueda interferir.

Para completar la validación del punto 4, registra la versión de VS Code y del
sistema operativo y comprueba también:

- En Windows con NVDA y un tema de alto contraste, y en macOS con VoiceOver y
  la opción de aumentar contraste, recorre la vista con teclado. Comprueba los
  nombres de controles, la apertura y cierre de una operación y del diálogo
  **Authorize**, el foco visible y el anuncio y recuperación de un error.
- Con un proveedor de pruebas que admita la URL mostrada por VS Code, comprueba
  el flujo PKCE completo, la cancelación, el rechazo del proveedor y que el token
  no se conserve al cambiar de documento o cerrar el panel. No uses secretos
  de producción en estas pruebas.
