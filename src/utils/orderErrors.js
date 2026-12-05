const KNOWN_CODES = [
  'restaurant_not_found',
  'plan_not_allowed',
  'item_unavailable',
  'invalid_table_token',
  'invalid_items',
  'invalid_request',
  'menu_not_published',
  'table_busy',
  'rate_limited',
  'restaurant_busy',
  'cancel_not_allowed',
  'not_found',
  'reason_required',
]

// Postgres exceptions arrive as error.message containing our code.
export function parseOrderError(error) {
  const message = String(error?.message ?? '')
  return KNOWN_CODES.find((code) => message.includes(code)) ?? 'unknown'
}