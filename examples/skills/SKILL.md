---
name: "Reproducir un bug antes de corregirlo"
description: "Convertir un reporte de fallo en una reproducción mínima y determinista antes de tocar código."
slug: "reproduce-bug-before-fix"
tags: ["debugging", "tests", "calidad"]
language: "es"
---
## When to fire
Un usuario reporta un fallo, un test falla de forma intermitente o el comportamiento observado no coincide con el esperado.

## Steps
1. Escribe el comportamiento esperado y el observado en una frase cada uno.
2. Ejecuta el camino afectado con los datos mínimos del reporte (sin datos reales de usuarios) y guarda la salida exacta.
3. Reduce el caso hasta una entrada pequeña que siga fallando; si el fallo es intermitente, repítelo hasta acotar la condición de carrera o la dependencia externa.
4. Registra la reproducción como test o script temporal y confirma que falla antes de cambiar el código de producción.
5. Solo entonces aplica el arreglo y verifica que la reproducción pasa y que los tests vecinos siguen en verde.

## Checks
- Existe una reproducción mínima que falla sin el arreglo.
- La reproducción pasa después del arreglo.
- Los tests del módulo afectado siguen en verde.
- La reproducción no contiene datos personales, tokens ni credenciales reales.

## Why it works
Sin una reproducción determinista no se sabe si el arreglo ataca la causa o solo un síntoma, y no queda una barrera contra regresiones.

## Anti-patterns
- Parchear la línea donde aparece el error sin ejecutar el flujo completo.
- Convertir un caso intermitente en test que se ignora para que la suite quede verde.
- Reproducir con datos de producción copiados a mano.

## References
- CONTRIBUTING.md
- docs/quickstart.md
