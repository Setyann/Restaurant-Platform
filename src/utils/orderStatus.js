export const ACTIVE_STATUSES = ['new', 'preparing', 'ready']
export const STATUS_STEPS = ['new', 'preparing', 'ready', 'served']

const NEXT = { new: 'preparing', preparing: 'ready', ready: 'served' }

// Next status in the normal flow; null for served, cancelled or unknown.
export function nextStatus(status) {
  return NEXT[status] ?? null
}

// Kept for the existing tests. Staff may cancel any active order.
export function canCancel(status) {
  return ACTIVE_STATUSES.includes(status)
}

// Mirrors allowed_transition() in supabase/schema_v1.sql. Change both together.
const GUEST_CANCELLABLE = ['new', 'preparing']

export function canGuestCancel(status) {
  return GUEST_CANCELLABLE.includes(status)
}

export function isFinalStatus(status) {
  return status === 'served' || status === 'cancelled'
}

// Position in the progress bar; -1 for cancelled or unknown.
export function statusStep(status) {
  return STATUS_STEPS.indexOf(status)
}