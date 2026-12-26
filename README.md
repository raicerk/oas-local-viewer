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

1. Abre en el editor un archivo `.yaml` o `.yml` con una especificación OpenAPI.
2. Pulsa el icono de vista previa en el título del editor o ejecuta desde la
   paleta de comandos (`Ctrl+Shift+P` / `Cmd+Shift+P`) **Previsualizar OpenAPI
   (Swagger UI)**.
3. La vista se abre al lado del editor y recibe los cambios al escribir. Si el
   YAML tiene un error de sintaxis, se muestra un aviso en el panel; corrígelo
   para continuar.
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

- El botón del editor se muestra para `.yaml` y `.yml`. El comando usa el editor
  de texto activo y analiza su contenido como YAML; no verifica que sea una
  especificación OpenAPI válida. Los errores semánticos de OpenAPI no se
  presentan como diagnósticos del editor.
- La vista previa se alimenta del documento actual; no hay una implementación
  específica para resolver referencias `$ref` a archivos locales. No se debe
  asumir que las especificaciones divididas en varios archivos funcionarán.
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

- `src/extension.ts`: comando, ciclo de vida del panel, análisis YAML y webview.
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
errores YAML, selección de documento, cierre y reutilización del panel. Incluyen
el caso en que el webview aún no está listo, mensajes fuera de orden y errores
de entrega. Usan simulaciones de VS Code y Swagger UI.

Las pruebas de integración abren un host real de VS Code y comprueban el ciclo
del panel y el contenido y estilos renderizados por Swagger UI, incluyendo
cambios sin guardar, errores de sintaxis, recuperación y cambio de documento.
La prueba visual usa `playwright-core` con el navegador integrado en VS Code:
no descarga otro navegador. Durante `npm test` se abre un puerto de depuración
local temporal, por lo que el entorno debe permitir conexiones a `127.0.0.1`.
También se han comprobado el ciclo del panel y el renderizado de Swagger UI con
el VSIX instalado en un perfil aislado. Las pruebas no garantizan compatibilidad
con todas las versiones ni sustituyen una validación de seguridad o de producción.

### Carga fiable

La vista espera a que el webview esté listo y envía el contenido más reciente.
Al abrir otro documento reutiliza el panel y actualiza su título. Las
actualizaciones y los errores de sintaxis llevan una revisión para descartar
mensajes antiguos; si falla la entrega vigente, VS Code muestra un error.

## Pendientes para completar y mejorar

Prioridades sugeridas, no funcionalidades ya implementadas:

3. **Validación y compatibilidad:** diagnosticar OpenAPI inválido, definir y
   probar las versiones compatibles y decidir si se admite JSON explícitamente.
   Diseñar y probar la resolución segura de referencias locales y externas.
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
3. Un YAML inválido muestra el error y, al corregirlo, el aviso desaparece.
4. Al abrir la vista para otro archivo se reutiliza el panel y sus cambios se
   reflejan; los cambios del archivo anterior ya no deben actualizarlo.
5. Después de cerrar el panel, ejecutar nuevamente el comando abre otro.

Esta comprobación debe hacerse con la extensión instalada desde el VSIX, no
solo con la ventana de desarrollo. Revisa también que no exista otra instalación
de la misma extensión que pueda interferir.
