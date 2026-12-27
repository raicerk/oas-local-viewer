# OAS Local Preview

Extensión de Visual Studio Code para visualizar una especificación OpenAPI local
con Swagger UI mientras se edita. Lee el contenido del editor, incluido el que
todavía no se ha guardado, y muestra la vista previa en un panel lateral. Los
archivos de Swagger UI se incluyen en la extensión: no se necesita un servidor
local ni descargar la interfaz desde una CDN.

> Estado: prototipo, versión 0.0.1. Dispone de pruebas automatizadas, pero aún
> requiere mejoras y validación antes de considerarla lista para producción.

## Requisitos

- VS Code compatible con el requisito declarado por la extensión: `^1.150.0`.
  Se ejecutaron las pruebas en Windows con 1.150.0 y 1.151.1.
- Para compilar o contribuir: Node.js 24.11.1 o posterior y npm. Se verificó la
  compilación con Node.js 24.11.1 y npm 11.6.2.

## Instalación local

Si ya tienes un archivo VSIX compatible, en VS Code abre la vista **Extensiones**,
selecciona el menú `...`, elige **Instalar desde VSIX...** y selecciona el archivo.
También puedes usar:

```powershell
code --install-extension .\oas-local-preview-0.0.1.vsix
```

Para generar el VSIX desde el código fuente:

```powershell
npm ci
npm run package:vsix
code --install-extension .\oas-local-preview-0.0.1.vsix
```

`vsce package` ejecuta la preparación de publicación definida en el proyecto,
incluyendo la comprobación de tipos, el lint y la compilación de producción.
El nombre del VSIX cambia si cambia la versión en `package.json`; generar otro
con el mismo nombre puede sobrescribir el anterior. El script usa
los metadatos del repositorio configurado en `package.json`. La licencia MIT
se incluye en el paquete.

## Uso

1. Abre en el editor un archivo `.yaml`, `.yml` o `.json` con una
   especificación OpenAPI 3.0.x o 3.1.x.
2. Pulsa el icono de vista previa en el título del editor o ejecuta desde la
   paleta de comandos (`Ctrl+Shift+P` / `Cmd+Shift+P`) **Previsualizar OpenAPI
   (Swagger UI)**.
3. La vista se abre al lado del editor y recibe los cambios al escribir. Los
   errores de sintaxis o validación aparecen en el panel y en **Problemas**;
   corrígelos para recuperar la vista previa.
4. Para visualizar otro documento, selecciónalo en el editor y ejecuta de nuevo
   el comando. Existe un único panel de vista previa.

Ejemplo mínimo que puedes guardar como `api.yaml`:

```yaml
openapi: 3.0.3
info:
  title: API de ejemplo
  version: 1.0.0
paths:
  /saludo:
    get:
      summary: Obtener un saludo
      responses:
        '200':
          description: Respuesta correcta
```

### Alcance y precauciones

- El botón del editor se muestra para `.yaml`, `.yml` y `.json`. El contenido
  se valida con las reglas de especificación de Redocly antes de enviarlo a
  Swagger UI; los archivos `.json` deben contener JSON estricto. Se admite
  OpenAPI 3.0.x y 3.1.x con las limitaciones indicadas más abajo.
- Las referencias locales pueden apuntar a archivos dentro de cualquiera de
  las carpetas del espacio de trabajo; si no hay ninguna carpeta abierta, se
  limitan a la carpeta del documento. Los enlaces simbólicos no pueden salir
  de esos límites. También se usa el contenido sin guardar de archivos
  referenciados que estén abiertos y se vuelven a validar sus cambios.
- Las referencias externas solo se cargan en espacios de trabajo confiables.
  Las remotas deben usar HTTPS sin credenciales en la URL y requieren
  confirmación explícita para cada URL completa, incluidas las redirecciones y
  las referencias descubiertas en archivos remotos. La aprobación de una URL
  no autoriza otras del mismo dominio. Cada archivo referenciado está limitado
  a 5 MiB; la lectura local también está limitada si el archivo crece durante
  la operación. La aprobación y la caché remota duran hasta cerrar el panel o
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
| `npm run check-types` | Comprueba los tipos TypeScript. |
| `npm run lint` | Ejecuta ESLint sobre `src`. |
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
- `src/test/extension.test.ts`: prueba de integración del ciclo de vida del
  panel en un host real de VS Code.
- `src/test/webview.test.ts`: prueba de Swagger UI real, sus estilos y las
  actualizaciones del documento en el webview.
- `package.json`: requisitos, comando, menú, dependencias y scripts.
- `esbuild.js`: compilación de la extensión.
- `.vscode/`: configuración de depuración y tareas de desarrollo.
- `.github/workflows/ci.yml`: pruebas en Windows y empaquetado automatizados.
- `LICENSE`: licencia MIT del proyecto.

### Integración continua

El flujo de GitHub Actions instala las dependencias con `npm ci`, ejecuta
`npm test` con VS Code 1.150.0 y con la versión estable, audita las dependencias
de producción y desarrollo, y comprueba el contenido de un VSIX temporal.
Puede iniciarse mediante un push, un pull request o manualmente desde la pestaña
**Actions** una vez que esté en el repositorio. El VSIX temporal no se publica
como artefacto descargable.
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
Una prueba de Swagger UI usa solicitudes simuladas para comprobar el envío
conjunto de credenciales Bearer y de clave API, y su aislamiento al cambiar
de documento. Otra comprueba un error y una autorización OAuth2
`clientCredentials`, el uso del token y su aislamiento al cambiar de documento.
Para `authorizationCode` se prueban por separado el puente de VS Code con
retornos simulados y el intercambio PKCE con Swagger UI y un servidor simulado;
no se abre un navegador externo ni se prueba un proveedor real.
También se comprueban el límite de lectura de referencias y el foco del teclado
cuando aparece un error. Se ejecuta axe-core con reglas WCAG 2 A/AA y 2.1 A/AA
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
El script integrado usa un nonce en la política de contenido y el aviso de
error se anuncia como alerta para tecnologías de asistencia. Si el foco está en
la vista cuando aparece un error, pasa al aviso; si está en el editor, no se
desplaza a la vista.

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
5. **Distribución y mantenimiento (parcial):** comprobar el flujo de CI en el
   repositorio con los cambios actuales y validar la publicación en Marketplace.
   La auditoría
   del 26 de diciembre de 2026 no informó vulnerabilidades después de las
   sustituciones descritas en **Integración continua**; vuelve a auditar antes
   de publicar.

Para contribuir, instala las dependencias, crea una rama, implementa un cambio
acotado con pruebas pertinentes y ejecuta `npm run compile` y `npm test`. Abre
una solicitud de cambios describiendo el comportamiento y cómo lo verificaste.

Completar los pendientes es una base para una versión candidata, no una garantía
automática de producción. Antes de liberarla, valida el VSIX en los entornos
objetivo, revisa seguridad y dependencias, automatiza las pruebas y acuerda
criterios de aceptación y soporte con el equipo responsable.

### Preparación para Marketplace

La extensión aún no se ha publicado. Antes de hacerlo:

1. Crea o confirma que controlas el publicador `raicerk` configurado en
   `package.json`; modifica ese identificador si vas a usar otro.
2. Sube los cambios al repositorio y comprueba el CI allí.
3. Resuelve los pendientes de compatibilidad y validación, revisa la versión y
   vuelve a generar y comprobar el VSIX.
4. Publica el VSIX desde el portal de administración de Marketplace o configura
   publicación de confianza con GitHub Actions según la
   [documentación oficial](https://code.visualstudio.com/api/working-with-extensions/publishing-extension).
   No compartas tokens ni credenciales en el repositorio ni en conversaciones.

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
