# Guía para agentes de código

## Proyecto y alcance

- OAS Local Preview es una extensión de escritorio de VS Code que muestra
  archivos OpenAPI YAML y JSON en Swagger UI, con validación y actualización
  de cambios sin guardar. La interfaz y la documentación están en español.
- Consulta el README antes de cambiar funcionalidades: documenta requisitos,
  seguridad, limitaciones, pruebas y publicación.
- OpenAPI 3.1 y JSON Schema 2020-12 tienen limitaciones conocidas. No anuncies
  compatibilidad completa sin implementarla y verificarla.

## Reglas de trabajo

- Mantén los cambios acotados, coherentes con el comportamiento existente y
  acompañados de documentación cuando corresponda.
- No reviertas cambios ajenos ni incluyas credenciales, datos personales o
  capturas con información sensible.
- Investiga cada prueba fallida y corrige su causa. No la elimines, desactives
  ni debilites solo para que pase; modifica expectativas únicamente cuando el
  comportamiento esperado haya cambiado justificadamente.
- Añade pruebas enfocadas en el comportamiento nuevo o corregido, incluidos los
  casos límite relevantes. Ejecuta las comprobaciones pertinentes y comunica
  explícitamente cualquier validación que no se haya podido realizar.
- Mantén la accesibilidad: HTML semántico, foco y teclado, contraste y anuncios
  apropiados. Las pruebas automáticas no reemplazan las pruebas manuales.
- Los diagnósticos deben crecer sin desplazamiento interno ni recortes; los
  textos largos deben ajustarse. Las advertencias permiten mostrar Swagger
  debajo; los errores ocultan la vista para evitar contenido obsoleto.
- Conserva los límites de acceso a referencias, la aprobación explícita para
  URL remotas, la política de contenido del webview y el tratamiento seguro
  del texto y de las credenciales. No relajes estas protecciones sin un diseño
  y pruebas que justifiquen el cambio.
- No publiques, hagas push ni crees versiones sin autorización del usuario.
  Un push a `master` puede activar una publicación automática.
- Los asuntos de commits se publican en el changelog generado por CI; deben ser
  descriptivos y no contener información sensible.

## Código y verificación

- `src/extension.ts`: ciclo de vida, diagnósticos y webview de Swagger.
- `src/openapi.mts`: validación y resolución de referencias.
- `src/oauth.ts`: autorización y retorno OAuth2.
- `src/test/`: integración en VS Code, incluyendo Swagger real, Playwright y
  axe-core; `test/`: pruebas independientes del host y del versionado.
- `npm run compile`: tipos, ESLint y compilación; `npm run test:unit`: pruebas
  independientes; `npm test`: pruebas independientes y de integración.
- Los scripts y pruebas `.mts` fuera de `src/` se comprueban con
  `tsconfig.tools.json` y se ejecutan con Node.js 24.11.1 o posterior.
- ESLint comprueba TypeScript, incluidos `.mts`, JavaScript, pruebas y scripts;
  no se usa TSLint, que está descontinuado.
- El CI ejecuta `npm test` en Windows con VS Code estable y 1.150.0, audita
  dependencias y verifica el contenido de un VSIX. Para seleccionar una versión
  localmente, usa `OAS_TEST_VSCODE_VERSION`; las pruebas de integración necesitan
  entorno gráfico y conexión local al puerto de depuración de VS Code.
- El empaquetado es `npm run package:vsix`; usa una ruta de salida distinta
  para no sobrescribir un VSIX existente. El hook Husky `pre-push` ejecuta las
  pruebas independientes, pero no sustituye al CI.
- Antes de afirmar que una versión está publicada, comprueba los resultados de
  Actions, GitHub Releases y Marketplace. El README describe los pendientes de
  accesibilidad, OAuth real y compatibilidad que las pruebas no cubren.
