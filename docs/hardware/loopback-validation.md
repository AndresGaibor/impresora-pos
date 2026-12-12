# Validación POS sobre TCP local (P07/P18 El Cáliz)

## Qué se valida
- Agente HTTP real y cliente web oficial en Bun, almacenamiento SQLite temporal.
- Emparejamiento de un origen HTTPS sintético; HTTP y TCP limitados a 127.0.0.1 y puertos dinámicos.
- Diagnóstico **no fiscal** ESC/POS, perfiles de 58/80 mm, bytes comparados con el renderer, acentos, QR y corte.
- Tres envíos concurrentes de igual jobId producen un único envío por perfil. Reimpresión con ID nuevo y referencia; estado UNKNOWN no reenvía. Origen ajeno y token revocado no generan trabajo.
- La ruta /v1/print conserva templateId y actions declarados, no interpreta comandos crudos.
- Windows: la credencial se crea vacía exclusivamente, se protege con DACL de la identidad actual y solo entonces se escribe. En Unix se mantiene 0600. Si no puede acreditarse la ACL se aborta. La prueba comprueba ACL, no bits POSIX, en Windows. Timeout de conexión determinista por socket sin progreso; envío y rechazo reales siguen en loopback.

## Ejecutar
```sh
bun test apps/agent/test/loopback-print.test.ts
bun run check:release
```

No es prueba de navegador ni LNA, de instalación NSIS, impresión física, USB, papel, cutter o spooler Windows. Windows CI debe pasar antes de publicar artefactos. No es una integración completa con El Cáliz, no contiene RUC propios ni emisión SRI, no crea ventas ni comprobantes fiscales. La plantilla fiscal y su mapeo requieren homologación independiente.

## Confirmación de venta no fiscal

La plantilla explícita `pos-confirmacion-no-fiscal-v1` recibe ReceiptPrintData; adapta referencia, líneas e importe USD al renderer. Lleva aviso fijo "NO ES FACTURA NI RIDE". No emite documentos SRI ni sustituye RIDE. La prueba TCP con cliente oficial acredita referencia, detalle, total y deduplicación para 58 y 80 mm. No activa el cajón ni corte cuando las acciones declaran false. Hardware real pendiente.
