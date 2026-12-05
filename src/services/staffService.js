import { supabase } from './supabaseClient.js'
import { ACTIVE_STATUSES } from '../utils/orderStatus.js'

export async function getSession() {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data?.session?.user ?? null
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  return data.user
}

export async function signOut() {
  await supabase.auth.signOut()
}

export async function findRestaurant(slug) {
  const { data, error } = await supabase
    .from('restaurants')
    .select('id, slug, plan')
    .eq('slug', slug)
    .maybeSingle()
  if (error) throw error
  return data
}

// Returns 'owner', 'staff' or null.
export async function getMembershipRole(restaurantId, userId) {
  const { data, error } = await supabase
    .from('restaurant_members')
    .select('role')
    .eq('restaurant_id', restaurantId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return data?.role ?? null
}

export async function listActiveOrders(restaurantId) {
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, table_label, fulfillment, note, status, currency, total, created_at, order_items(name, variant_name, quantity)')
    .eq('restaurant_id', restaurantId)
    .in('status', ACTIVE_STATUSES)
    .order('created_at', { ascending: true })
    .limit(100)
  if (error) throw error
  return data
}

// The database requires a reason for 'cancelled' and checks the transition itself.
export async function setOrderStatus(orderId, status, reason = null) {
  const { error } = await supabase.rpc('set_order_status', {
    p_order: orderId,
    p_to: status,
    p_reason: reason
  })
  if (error) throw error
}