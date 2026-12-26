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
`--allow-missing-repository` porque el repositorio aún no tiene una URL
configurada. La licencia MIT se incluye en el paquete.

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
  confirmación explícita por origen, incluidas las redirecciones a otros
  orígenes. Cada archivo referenciado está limitado a 5 MiB. La aprobación y
  la caché remota duran hasta cerrar el panel o volver a ejecutar el comando;
  vuelve a ejecutar el comando para solicitar otra vez el contenido remoto.
- El documento principal también está limitado a 5 MiB en UTF-8. Si supera el
  límite, se muestra un diagnóstico; al reducirlo se reanuda la validación.
- **Limitación de OpenAPI 3.1:** se acepta `$id` en el documento principal
  cuando este no contiene referencias; no se consulta la URL del identificador.
  Los documentos referenciados con `$id`, los documentos que combinan `$id`
  con referencias y cualquier `$dynamicRef` o `$recursiveRef` se rechazan con
  un diagnóstico: el resolutor actual no implementa de forma segura su alcance.
  La compatibilidad con JSON Schema 2020-12 todavía no está completada ni
  verificada. La validación tampoco sustituye la comprobación funcional de
  cada API.
- Los recursos de la interfaz son locales, pero Swagger UI puede cargar imágenes
  HTTPS indicadas por el documento y, al ejecutar una operación, enviar
  solicitudes a la API seleccionada. Estas solicitudes no usan la confirmación
  de referencias y dependen de conectividad, CORS y las políticas del entorno.
  Revisa el documento, el servidor y los datos antes de usar **Try it out** o
  introducir credenciales; no uses secretos con especificaciones no confiables.
- La autorización no se guarda de forma persistente y se reinicia al cambiar de
  documento. Mientras se mantiene abierto el mismo documento, puede permanecer
  en memoria, incluso con el panel oculto. Se ha probado la autenticación Bearer
  con un servidor simulado; los flujos OAuth2 no se han verificado.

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

En PowerShell, si la política local impide ejecutar `npm.ps1` o `npx.ps1`, se
pueden invocar `npm.cmd` y `npx.cmd` respectivamente.

### Estructura

- `src/extension.ts`: comando, ciclo de vida del panel, diagnósticos y webview.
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
de producción y genera un VSIX temporal. Para seleccionar una versión concreta
localmente en PowerShell:

```powershell
$env:OAS_TEST_VSCODE_VERSION = '1.150.0'
npm test
Remove-Item Env:\OAS_TEST_VSCODE_VERSION
```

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
Una prueba de Swagger UI usa solicitudes simuladas para comprobar el envío de
una credencial Bearer y su aislamiento al cambiar de documento.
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
error se anuncia como alerta para tecnologías de asistencia.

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
   autorizados. Ampliar las pruebas de compatibilidad antes de considerarla
   completa.
4. **Robustez y seguridad (parcial):** completar una revisión de seguridad y de
   accesibilidad en los entornos objetivo; probar escenarios adicionales de
   autenticación, permisos y fallos de archivos y red.
5. **Distribución y mantenimiento (parcial):** ejecutar y supervisar el flujo
   de CI en el repositorio real, completar los metadatos de publicación con la
   URL del repositorio y mantener actualizadas las dependencias. La auditoría
   del 26 de diciembre de 2026 informó siete alertas moderadas en dependencias
   de desarrollo y ninguna en producción; vuelve a ejecutarla antes de publicar.

Para contribuir, instala las dependencias, crea una rama, implementa un cambio
acotado con pruebas pertinentes y ejecuta `npm run compile` y `npm test`. Abre
una solicitud de cambios describiendo el comportamiento y cómo lo verificaste.

Completar los pendientes es una base para una versión candidata, no una garantía
automática de producción. Antes de liberarla, valida el VSIX en los entornos
objetivo, revisa seguridad y dependencias, automatiza las pruebas y acuerda
criterios de aceptación y soporte con el equipo responsable.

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
