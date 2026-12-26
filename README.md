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
- Para compilar o contribuir: Node.js y npm. Se verificó la compilación con
  Node.js 24.11.1 y npm 11.6.2.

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
npx vsce package --allow-missing-repository --skip-license
code --install-extension .\oas-local-preview-0.0.1.vsix
```

`vsce package` ejecuta la preparación de publicación definida en el proyecto,
incluyendo la comprobación de tipos, el lint y la compilación de producción.
El nombre del VSIX cambia si cambia la versión en `package.json`.
Los indicadores permiten empaquetar sin repositorio declarado ni archivo de
licencia; **no conceden una licencia**. Antes de redistribuir o publicar,
define una licencia y completa los metadatos correspondientes.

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
- **Limitación de OpenAPI 3.1:** se acepta `$id` en el documento principal
  cuando este no contiene referencias; no se consulta la URL del identificador.
  Los documentos referenciados con `$id`, los documentos que combinan `$id`
  con referencias y cualquier `$dynamicRef` o `$recursiveRef` se rechazan con
  un diagnóstico: el resolutor actual no implementa de forma segura su alcance.
  La compatibilidad con JSON Schema 2020-12 todavía no está completada ni
  verificada. La validación tampoco sustituye la comprobación funcional de
  cada API.
- Los recursos de la interfaz son locales, pero las operaciones de Swagger UI
  pueden realizar solicitudes de red, por ejemplo al probar endpoints o acceder
  a referencias externas. Estas solicitudes dependen de la conectividad, CORS y
  las políticas del entorno. Revisa el destino y evita exponer credenciales o
  datos sensibles al probar una API.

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
| `npx vsce package --allow-missing-repository --skip-license` | Crea el VSIX instalable con los metadatos actuales. |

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
La prueba visual usa `playwright-core` con el navegador integrado en VS Code:
no descarga otro navegador. Durante `npm test` se abre un puerto de depuración
local temporal, por lo que el entorno debe permitir conexiones a `127.0.0.1`.
También se han comprobado el ciclo del panel y el renderizado de Swagger UI con
el VSIX instalado en un perfil aislado. Las pruebas no garantizan compatibilidad
con todas las versiones ni sustituyen una validación de seguridad o de producción.

### Carga fiable

La vista espera a que el webview esté listo y envía el contenido más reciente.
Al abrir otro documento reutiliza el panel y actualiza su título. Las
actualizaciones y los errores de validación llevan una revisión para descartar
mensajes antiguos; si falla la entrega vigente, VS Code muestra un error. La
vista se oculta mientras hay un error para no confundirla con el documento activo.

## Pendientes para completar y mejorar

Prioridades pendientes:

3. **Validación y compatibilidad (parcial):** completar y verificar la
   compatibilidad con JSON Schema 2020-12 en OpenAPI 3.1, en particular `$id` y
   las referencias dinámicas, sin permitir accesos fuera de los límites
   autorizados. Ampliar las pruebas de compatibilidad antes de considerarla
   completa.
4. **Robustez y seguridad:** revisar permisos y política de contenido del
   webview, manejo de fallos de mensajes y archivos, documentos grandes,
   accesibilidad y comportamiento al probar APIs o usar autenticación.
5. **Distribución y mantenimiento:** verificar la compatibilidad real con las
   versiones de VS Code y Node declaradas, añadir automatización de compilación
   y pruebas, definir una licencia y completar metadatos de publicación.

Para contribuir, instala las dependencias, crea una rama, implementa un cambio
acotado con pruebas pertinentes y ejecuta `npm run compile` y `npm test`. Abre
una solicitud de cambios describiendo el comportamiento y cómo lo verificaste.
Antes de redistribuir o publicar, acuerda y añade una licencia: actualmente no
hay una licencia del proyecto en el repositorio.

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
