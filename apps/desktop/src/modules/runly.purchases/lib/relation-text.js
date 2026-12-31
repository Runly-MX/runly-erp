// What happened to the inventory of an invoice after relating it with an order
// ({ linked, skipped } from POST /purchases/relations).
export function cascadeText(cascade) {
  const { linked = 0, skipped = 0 } = cascade ?? {}
  return [
    linked && (linked === 1 ? '1 inventario tomó la orden.' : `${linked} inventarios tomaron la orden.`),
    skipped && (skipped === 1 ? '1 conservó otra orden.' : `${skipped} conservaron otra orden.`),
  ].filter(Boolean).join(' ') || undefined
}
