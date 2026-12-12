import type { TemplateDefinition } from '../schema';

// This is an operational receipt, never a fiscal invoice or RIDE.
export const posConfirmacionNoFiscal: TemplateDefinition = {
  id: 'pos-confirmacion-no-fiscal-v1',
  name: 'Confirmación de venta no fiscal',
  source: 'builtin',
  paperWidth: 80,
  blocks: [
    { type: 'text', content: 'CONFIRMACION DE VENTA', bold: true },
    { type: 'text', content: 'NO ES FACTURA NI RIDE', bold: true },
    { type: 'divider' },
    { type: 'field', path: 'documentNumber' },
    { type: 'items-table', columns: [
      { header: 'Detalle', path: 'items[].name' },
      { header: 'Importe', path: 'items[].total' },
    ], showWhenPresent: 'items' },
    { type: 'totals' },
    { type: 'divider' },
    { type: 'cut' },
  ],
};
