# Cambios

## 0.3.1

- fix: mejora la validación y recuperación de publicaciones
- fix: se corrigen vista de referencias mientras carga la vista para evitar que quede colgada la vista de swagger
- fix: edición de ruta real y actualización de vista corregidos

## 0.3.0

- feat: ajustes para changelog automatico

## 0.2.0

- Los scripts de compilación y versionado y sus pruebas usan TypeScript.
- ESLint comprueba también archivos `.mts`, pruebas y scripts del proyecto.
- Se amplió la comprobación de tipos y las pruebas del script de versionado.
- Se actualizó la documentación de instalación y publicación.

## 0.1.0

- Vista previa de OpenAPI en Swagger UI junto al editor, con actualización de
  cambios sin guardar para archivos YAML y JSON.
- Validación de OpenAPI 3.0.x y 3.1.x y diagnósticos en la vista y en VS Code.
  La compatibilidad con OpenAPI 3.1 tiene las limitaciones descritas en el README.
- Tabla de errores y advertencias con archivo, línea, código y mensaje, sin
  desplazamiento interno; la vista previa se recupera al corregir los errores.
- Referencias locales dentro de los límites permitidos y referencias HTTPS con
  aprobación por URL en espacios de trabajo confiables.
- Uso de operaciones y autorización desde Swagger UI; los flujos OAuth2
  documentados requieren las comprobaciones y condiciones indicadas en el README.
- Licencia MIT, pruebas automatizadas y límites de tamaño para documentos y
  referencias.