// Which Chat-preview entity type a global-search source stands for, so a record chosen in the
// Home input opens as an in-place card instead of navigating away. Unknown sources navigate.
const ENTITY_BY_SOURCE = {
  contacts: "contact", employees: "hr_employee", inventory: "inventory_item", fleet_vehicles: "vehicle",
  projects: "project", tasks: "task", calendar_events: "calendar_event", ledger_accounts: "ledger_account",
  files: "file", purchase_orders: "purchase_order", purchase_invoices: "purchase_invoice", purchase_cases: "purchase_case", notes: "note",
};

// A search row has key "record:<source>:<id>[:n]". -> { entityType, recordId } | null
export function recordRefOf(item) {
  if (item?.kind !== "record") return null;
  const [, source, id] = String(item.key ?? "").split(":");
  const entityType = ENTITY_BY_SOURCE[source];
  return entityType && id ? { entityType, recordId: id } : null;
}
