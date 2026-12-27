import { supabase } from './supabaseClient.js'
import { toOrderItems, normalizeNote } from '../utils/cart.js'
import { parseOrderError } from '../utils/orderErrors.js'

// Creates the order. The database returns guest_secret once; the caller must keep it.
export async function placeOrder({ slug, token, note, fulfillment, cart, requestId }) {
  const { data, error } = await supabase.rpc('place_order', {
    p_slug: slug,
    p_table_token: token,
    p_fulfillment: fulfillment === 'takeaway' ? 'takeaway' : 'dine_in',
    p_note: normalizeNote(note),
    p_items: toOrderItems(cart),
    p_request_id: requestId
  })

  if (error) throw toAppError(error)
  return data
}

// Reads the order. The secret proves the caller created it; a wrong secret
// and a missing order give the same error.
export async function getGuestOrder(orderId, secret) {
  const { data, error } = await supabase.rpc('get_guest_order', {
    p_order: orderId,
    p_secret: secret
  })

  if (error) throw toAppError(error)
  return data
}

export async function guestCancelOrder(orderId, secret, reason) {
  const { error } = await supabase.rpc('guest_cancel_order', {
    p_order: orderId,
    p_secret: secret,
    p_reason: reason ?? null
  })

  if (error) throw toAppError(error)
}

// Guest reviews. Allowed once the order is served or cancelled.
// Either rating may be omitted; the menu review is optional.
export async function submitReviews(orderId, secret, { restaurant, menu }) {
  const { error } = await supabase.rpc('submit_reviews', {
    p_order: orderId,
    p_secret: secret,
    p_restaurant_rating: restaurant?.rating ?? null,
    p_restaurant_text: restaurant?.text ?? null,
    p_menu_rating: menu?.rating ?? null,
    p_menu_text: menu?.text ?? null
  })

  if (error) throw toAppError(error)
}

function toAppError(error) {
  const failure = new Error(error.message)
  failure.code = parseOrderError(error)
  return failure
}