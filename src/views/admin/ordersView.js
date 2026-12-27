import { el } from '../../ui/dom.js'

// Owner's order history: the last 90 days, newest first. Each order opens into
// its items and the full status timeline. Everything is inserted as text.
const DAYS = 90
const STATUSES = ['all', 'new', 'preparing', 'ready', 'served', 'cancelled']
const STATUS_KEY = {
    new: 'stNew', preparing: 'stPreparing', ready: 'stReady', served: 'stServed', cancelled: 'stCancelled'
}
const ACTOR_KEY = { guest: 'actorGuest', staff: 'actorStaff', system: 'actorSystem' }

// Russian filter buttons are plural; a single order needs the singular form.
const RU_SINGLE = {
    new: 'Новый', preparing: 'Готовится', ready: 'Готов', served: 'Подан', cancelled: 'Отменён'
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

export function ordersView({ orders, status, onStatus, t, lang, locale }) {
    const pickName = (value) => value?.[lang] || value?.ru || value?.en || value?.hy || '—'

    const statusName = (value) =>
        (lang === 'ru' && RU_SINGLE[value]) || (STATUS_KEY[value] ? t(STATUS_KEY[value]) : value)

    const actorName = (value) => t(ACTOR_KEY[value] ?? 'unknown')

    const money = (amount, currency) => {
        try {
            return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)
        } catch {
            return `${amount} ${currency}`
        }
    }

    const when = (iso) => new Date(iso).toLocaleString(locale, {
        day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    })

    const itemsList = (items, currency) => {
        if (items.length === 0) return el('p', { class: 'muted', text: t('noItems') })

        return el('ul', { class: 'order-items' }, items.map((line) => {
            const variant = line.variant_name ? ` · ${pickName(line.variant_name)}` : ''
            return el('li', {}, [
                el('span', { text: `${line.quantity}× ${pickName(line.name)}${variant}` }),
                el('span', { class: 'muted', text: money(line.unit_price * line.quantity, currency) })
            ])
        }))
    }

    const timeline = (events) => {
        if (events.length === 0) return el('p', { class: 'muted', text: t('historyEmpty') })

        return el('ol', { class: 'timeline' }, events.map((event) => {
            const change = event.from_status
                ? `${statusName(event.from_status)} → ${statusName(event.to_status)}`
                : `${t('created')}: ${statusName(event.to_status)}`

            return el('li', {}, [
                el('span', { class: 'muted', text: when(event.created_at) }),
                el('span', { text: change }),
                el('span', { class: 'muted', text: actorName(event.actor) }),
                event.reason ? el('span', { class: 'reason', text: `${t('reason')}: ${event.reason}` }) : null
            ])
        }))
    }

    const orderCard = (order) => {
        const summary = el('summary', { class: 'order-summary' }, [
            el('strong', { text: `#${order.order_number}` }),
            el('span', { text: `${t('table')} ${order.table_label}` }),
            el('span', { class: 'muted', text: t(order.fulfillment === 'takeaway' ? 'takeaway' : 'dineIn') }),
            el('span', { class: `status status-${order.status}`, text: statusName(order.status) }),
            el('span', { class: 'muted', text: when(order.created_at) }),
            el('span', { class: 'amount', text: money(order.total, order.currency) })
        ])

        const cancelInfo = order.status === 'cancelled' && order.cancel_reason
            ? el('p', {
                class: 'reason',
                text: `${t('cancelledBy')} (${actorName(order.cancelled_by)}): ${order.cancel_reason}`
            })
            : null

        return el('details', { class: 'order' }, [
            summary,
            el('div', { class: 'order-body' }, [
                itemsList(order.order_items ?? [], order.currency),
                order.note ? el('p', { class: 'note', text: `${t('comment')}: ${order.note}` }) : null,
                cancelInfo,
                el('h4', { text: t('statusHistory') }),
                timeline(order.events)
            ])
        ])
    }

    const filters = el('nav', { class: 'filters' },
        STATUSES.map((value) => el('button', {
            type: 'button',
            class: value === status ? 'active' : '',
            text: t(value === 'all' ? 'filterAll' : STATUS_KEY[value]),
            onclick: () => onStatus(value)
        })))

    const list = orders.length
        ? orders.map(orderCard)
        : [el('p', { class: 'empty', text: t('noOrdersFilter') })]

    return el('div', {}, [
        el('p', { class: 'muted', text: t('ordersHint') }),
        filters,
        el('div', { class: 'order-list' }, list)
    ])
}