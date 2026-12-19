import { el } from '../../ui/dom.js'

// Owner's order history: the last 90 days, newest first. Each order opens into
// its items and the full status timeline. Everything is inserted as text.
const DAYS = 90
const STATUSES = ['all', 'new', 'preparing', 'ready', 'served', 'cancelled']
const STATUS_LABEL = {
    new: 'New', preparing: 'Preparing', ready: 'Ready', served: 'Served', cancelled: 'Cancelled'
}
const ACTOR = { guest: 'guest', staff: 'staff', system: 'system' }

function pickName(value) {
    return value?.ru || value?.en || value?.hy || '—'
}

function money(amount, currency) {
    try {
        return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)
    } catch {
        return `${amount} ${currency}`
    }
}

function when(iso) {
    return new Date(iso).toLocaleString('en-GB', {
        day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    })
}

// Loads orders of the last 90 days with their items and status history.
export async function loadOrders(supabase, restaurantId, status = 'all') {
    const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000).toISOString()

    let query = supabase
        .from('orders')
        .select('id, order_number, table_label, fulfillment, status, total, currency, note, cancel_reason, cancelled_by, created_at, order_items(name, variant_name, quantity, unit_price)')
        .eq('restaurant_id', restaurantId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(200)

    if (status !== 'all') query = query.eq('status', status)

    const { data: orders, error } = await query
    if (error) throw error
    if (orders.length === 0) return []

    const { data: events, error: eventsError } = await supabase
        .from('order_events')
        .select('order_id, from_status, to_status, actor, reason, created_at')
        .in('order_id', orders.map((order) => order.id))
        .order('created_at', { ascending: true })
    if (eventsError) throw eventsError

    const byOrder = new Map()
    for (const event of events) {
        if (!byOrder.has(event.order_id)) byOrder.set(event.order_id, [])
        byOrder.get(event.order_id).push(event)
    }

    return orders.map((order) => ({ ...order, events: byOrder.get(order.id) ?? [] }))
}

function itemsList(items, currency) {
    if (items.length === 0) return el('p', { class: 'muted', text: 'No items.' })

    return el('ul', { class: 'order-items' }, items.map((line) => {
        const variant = line.variant_name ? ` · ${pickName(line.variant_name)}` : ''
        return el('li', {}, [
            el('span', { text: `${line.quantity}× ${pickName(line.name)}${variant}` }),
            el('span', { class: 'muted', text: money(line.unit_price * line.quantity, currency) })
        ])
    }))
}

function timeline(events) {
    if (events.length === 0) {
        return el('p', {
            class: 'muted',
            text: 'No status history: this order was placed before history tracking was added.'
        })
    }

    return el('ol', { class: 'timeline' }, events.map((event) => {
        const change = event.from_status
            ? `${STATUS_LABEL[event.from_status] ?? event.from_status} → ${STATUS_LABEL[event.to_status] ?? event.to_status}`
            : `Created: ${STATUS_LABEL[event.to_status] ?? event.to_status}`

        return el('li', {}, [
            el('span', { class: 'muted', text: when(event.created_at) }),
            el('span', { text: change }),
            el('span', { class: 'muted', text: `by ${ACTOR[event.actor] ?? event.actor}` }),
            event.reason ? el('span', { class: 'reason', text: `Reason: ${event.reason}` }) : null
        ])
    }))
}

function orderCard(order) {
    const cancelled = order.status === 'cancelled'

    const summary = el('summary', { class: 'order-summary' }, [
        el('strong', { text: `#${order.order_number}` }),
        el('span', { text: `Table ${order.table_label}` }),
        el('span', { class: 'muted', text: order.fulfillment === 'takeaway' ? 'Takeaway' : 'Dine-in' }),
        el('span', { class: `status status-${order.status}`, text: STATUS_LABEL[order.status] ?? order.status }),
        el('span', { class: 'muted', text: when(order.created_at) }),
        el('span', { class: 'amount', text: money(order.total, order.currency) })
    ])

    const cancelInfo = cancelled && order.cancel_reason
        ? el('p', {
            class: 'reason',
            text: `Cancelled by ${ACTOR[order.cancelled_by] ?? 'unknown'}: ${order.cancel_reason}`
        })
        : null

    return el('details', { class: 'order' }, [
        summary,
        el('div', { class: 'order-body' }, [
            itemsList(order.order_items ?? [], order.currency),
            order.note ? el('p', { class: 'note', text: `Comment: ${order.note}` }) : null,
            cancelInfo,
            el('h4', { text: 'Status history' }),
            timeline(order.events)
        ])
    ])
}

export function ordersView({ orders, status, onStatus }) {
    const filters = el('nav', { class: 'filters', 'aria-label': 'Filter by status' },
        STATUSES.map((value) => el('button', {
            type: 'button',
            class: value === status ? 'active' : '',
            text: value === 'all' ? 'All' : STATUS_LABEL[value],
            onclick: () => onStatus(value)
        })))

    const list = orders.length
        ? orders.map(orderCard)
        : [el('p', { class: 'empty', text: 'No orders for this filter in the last 90 days.' })]

    return el('div', {}, [
        el('p', {
            class: 'muted',
            text: 'Orders from the last 90 days, newest first. Open an order to see its items and every status change.'
        }),
        filters,
        el('div', { class: 'order-list' }, list)
    ])
}   