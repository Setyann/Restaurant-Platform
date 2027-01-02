import './style.css'
import { getMenu } from './services/menuService.js'
import { validateMenu } from './utils/validateMenu.js'
import { hasFeature } from './utils/plans.js'
import { addToCart, changeQty, cartCount, cartTotal } from './utils/cart.js'
import { orderText as getOrderText, errorKey } from './utils/orderText.js'
import { isFinalStatus } from './utils/orderStatus.js'
import { renderStatusBar } from './views/guest/statusBar.js'
import { el } from './ui/dom.js'
import { parseTableToken } from './utils/tableToken.js'
import { newRequestId, isUuid } from './utils/requestId.js'
import { placeOrder, getGuestOrder, guestCancelOrder } from './services/orderService.js'
import { renderFooter } from './views/guest/footerView.js'
import { localizedText } from './utils/localizedText.js'
import { renderMenuView } from './views/guest/menuView.js'
import { renderNotice } from './views/guest/noticeView.js'
import { renderCartBar, renderOrderSheet } from './views/guest/orderSheet.js'
import { askCancelReason } from './views/common/cancelDialog.js'
import { renderReviewForm } from './views/guest/reviewForm.js'
import { submitReviews } from './services/orderService.js'

const restaurantSlug = new URLSearchParams(
  window.location.search
).get('restaurant') || 'demo'

const menuData = await getMenu(restaurantSlug)
const app = document.querySelector('#app')

if (menuData.status !== 'ok') {
  app.replaceChildren(renderNotice(menuData.status))
  throw new Error(`Menu not loaded: ${menuData.status}`)
}

let { restaurant, menu } = menuData

const validationErrors = validateMenu({ restaurant, menu })

if (validationErrors.length > 0) {
  console.error('Menu validation failed:', validationErrors)
  app.replaceChildren(renderNotice('invalid'))
  throw new Error('Menu validation failed.')
}

// Free plan: view only. Standard plan: ordering, but only from a table QR link
// (?t=<token>). The database re-checks the plan, the token and the limits.
const orderingEnabled = hasFeature(menuData.plan, 'ordering')
const tableToken = parseTableToken(window.location.search)
const canOrder = orderingEnabled && tableToken !== ''
const STATUS_POLL_MS = 5000
const TRACK_KEY = `restaurant-order:${restaurant.slug}`
const TRACK_MAX_AGE_MS = 12 * 60 * 60 * 1000

document.body.classList.toggle('has-ordering', canOrder)

// Every order placed from this phone is kept for 12 hours or until dismissed.
function loadOrders() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRACK_KEY) ?? 'null')
    const list = Array.isArray(saved) ? saved : [saved] // older versions saved one order
    return list
      .filter((o) => o && isUuid(o.id) && typeof o.secret === 'string' &&
        Date.now() - o.savedAt < TRACK_MAX_AGE_MS)
      .map((o) => ({ ...o, canCancel: false, cancelReason: o.cancelReason ?? '', error: '' }))
  } catch {
    // storage unavailable: tracking just won't survive a reload
    return []
  }
}

function saveOrders() {
  try {
    if (orderState.orders.length) localStorage.setItem(TRACK_KEY, JSON.stringify(orderState.orders))
    else localStorage.removeItem(TRACK_KEY)
  } catch {
    // ignore
  }
}

let cart = []
const orderState = {
  open: false,
  sending: false,
  error: '',
  result: null,
  note: '',
  fulfillment: 'dine_in',
  requestId: null,
  reviewFor: null,
  reviewNode: null,
  orders: orderingEnabled ? loadOrders() : []
}

const defaultLanguage = restaurant.primaryLanguage
const supportedLanguages = restaurant.supportedLanguages

function getInitialLanguage() {
  try {
    const savedLanguage = localStorage.getItem(
      `restaurant-menu-language-${restaurant.slug}`
    )

    if (supportedLanguages.includes(savedLanguage)) {
      return savedLanguage
    }
  } catch {
    // Storage may be unavailable; use the default language.
  }

  return defaultLanguage
}

let currentLanguage = getInitialLanguage()

function formatPrice(price, currency) {
  return new Intl.NumberFormat(currentLanguage, {
    style: 'currency',
    currency,
    maximumFractionDigits: 0
  }).format(price)
}

function orderText(key) {
  return getOrderText(currentLanguage, key)
}

function localize(value) {
  return localizedText(value, currentLanguage, defaultLanguage)
}

function setLanguage(code) {
  if (!supportedLanguages.includes(code)) return

  currentLanguage = code

  try {
    localStorage.setItem(`restaurant-menu-language-${restaurant.slug}`, code)
  } catch {
    // Switching still works without storage.
  }

  renderMenu()
}

function addItemToCart(item, variant) {
  cart = addToCart(cart, {
    itemId: item.id,
    variantId: variant?.id ?? null,
    name: item.name,
    variantName: variant?.name ?? null,
    price: variant ? variant.price : item.price,
    currency: variant ? variant.currency : item.currency
  })

  orderState.error = ''
  orderState.requestId = null
  renderOrderUI()
}

function renderMenu() {
  const main = renderMenuView({
    restaurant,
    menu,
    language: currentLanguage,
    supportedLanguages,
    canOrder,
    formatPrice,
    orderText,
    onLanguage: setLanguage,
    onAdd: addItemToCart
  })

  main.append(
    el('div', { id: 'order-root' }),
    renderFooter({ info: menuData.info, language: currentLanguage, getLocalizedText: localize })
  )

  app.replaceChildren(main)
  renderOrderUI()
}

// All own orders, newest first, in one scrollable block at the top.
function statusStack() {
  const { orders } = orderState
  if (orders.length === 0) return null

  const cards = orders.map((order) => renderStatusBar({
    tracking: order,
    orderText,
    error: order.error,
    reviewSent: order.reviewSent,
    onDismiss: () => removeOrder(order),
    onCancel: () => cancelTracked(order),
    onReview: () => openReview(order)
  }))

  const track = el('div', { class: 'order-track' }, cards)
  if (orders.length === 1) return el('div', { class: 'order-stack' }, [track])

  const dots = orders.map((order, index) => el('button', {
    type: 'button',
    class: 'order-dot',
    'aria-label': `${orderText('orderNumber')}${order.number}`,
    onclick: () => track.scrollTo({ left: index * track.clientWidth, behavior: 'smooth' })
  }))

  const mark = (active) => dots.forEach((dot, index) => dot.classList.toggle('active', index === active))
  mark(Math.max(0, orders.findIndex((order) => order.id === orderState.slideId)))

  track.addEventListener('scroll', () => {
    const index = Math.round(track.scrollLeft / track.clientWidth)
    if (!orders[index]) return
    orderState.slideId = orders[index].id
    mark(index)
  }, { passive: true })

  return el('div', { class: 'order-stack' }, [track, el('div', { class: 'order-dots' }, dots)])
}

// Keeps the menu from hiding under the status block.
function fitStack(root) {
  const stack = root.querySelector('.order-stack')
  document.body.style.paddingTop = stack ? `${stack.offsetHeight}px` : ''

  const track = stack?.querySelector('.order-track')
  const index = orderState.orders.findIndex((order) => order.id === orderState.slideId)
  if (track && index > 0) track.scrollLeft = index * track.clientWidth
}

function removeOrder(order) {
  orderState.orders = orderState.orders.filter((entry) => entry !== order)
  saveOrders()
  renderOrderUI()
}

async function cancelTracked(order) {
  if (!order.canCancel) return

  const reason = await askCancelReason(currentLanguage)
  if (!reason) return

  order.error = ''

  try {
    await guestCancelOrder(order.id, order.secret, reason)
  } catch (error) {
    console.error('Guest cancel failed:', error)
    order.error = orderText(errorKey(error.code))
  }

  await refreshOrder(order)
  renderOrderUI()
}

function openReview(order) {
  orderState.reviewFor = order
  orderState.reviewNode = null
  renderOrderUI()
}

function closeReview() {
  orderState.reviewFor = null
  orderState.reviewNode = null
  renderOrderUI()
}

async function sendReview(payload) {
  const order = orderState.reviewFor
  if (!order) return

  try {
    await submitReviews(order.id, order.secret, payload)
    order.reviewSent = true
    saveOrders()
  } catch (error) {
    console.error('Review failed:', error)
    order.error = orderText(errorKey(error.code))
  }

  closeReview()
}

function openOrder() {
  orderState.open = true
  renderOrderUI()
}

function closeOrder() {
  orderState.open = false
  orderState.result = null
  renderOrderUI()
}

function changeLine(key, delta) {
  cart = changeQty(cart, key, delta)
  orderState.requestId = null // a different order is a different submission
  if (cart.length === 0) orderState.open = false
  renderOrderUI()
}

function renderOrderUI() {
  const root = document.querySelector('#order-root')
  if (!root || !orderingEnabled) return

  if (!canOrder) {
    root.replaceChildren(...[
      statusStack(),
      el('p', { class: 'order-notice', text: orderText('scanToOrder') })
    ].filter(Boolean))
    fitStack(root)
    return
  }

  const count = cartCount(cart)
  const currency = cart[0]?.currency
  const total = cartTotal(cart)

  const nodes = [statusStack()]

  if (count > 0 && !orderState.open) {
    nodes.push(renderCartBar({ count, total, currency, formatPrice, orderText, onOpen: openOrder }))
  }

  if (orderState.open) {
    nodes.push(...renderOrderSheet({
      result: orderState.result,
      cart,
      note: orderState.note,
      fulfillment: orderState.fulfillment,
      error: orderState.error,
      sending: orderState.sending,
      total,
      currency,
      formatPrice,
      orderText,
      getLocalizedText: localize,
      onClose: closeOrder,
      onQty: changeLine,
      onNote: (value) => { orderState.note = value },
      onFulfillment: (value) => {
        orderState.fulfillment = value
        orderState.requestId = null // a different order is a different submission
      },
      onSubmit: submitOrder
    }))
  }

  if (orderState.reviewFor) {
    // the same node is reused, so a status update does not wipe a typed review
    orderState.reviewNode ??= renderReviewForm({
      orderText,
      onClose: closeReview,
      onSubmit: sendReview
    })
    nodes.push(orderState.reviewNode)
  }

  root.replaceChildren(...nodes.filter(Boolean))
  fitStack(root)
}

async function submitOrder() {
  if (orderState.sending || cart.length === 0) return

  orderState.requestId ??= newRequestId()
  orderState.sending = true
  orderState.error = ''
  renderOrderUI()

  try {
    const result = await placeOrder({
      slug: restaurant.slug,
      token: tableToken,
      note: orderState.note,
      fulfillment: orderState.fulfillment,
      cart,
      requestId: orderState.requestId
    })

    orderState.result = {
      number: result.order_number,
      total: result.total,
      currency: result.currency,
      table: result.table_label
    }
    if (result.guest_secret) {
      orderState.slideId = null
      orderState.orders.unshift({
        id: result.order_id,
        number: result.order_number,
        table: result.table_label,
        status: 'new',
        secret: result.guest_secret,
        savedAt: Date.now(),
        canCancel: true,
        cancelReason: '',
        error: ''
      })
      saveOrders()
    }
    cart = []
    orderState.note = ''
    orderState.fulfillment = 'dine_in'
    orderState.requestId = null
  } catch (error) {
    console.error('Order failed:', error)
    orderState.error = orderText(errorKey(error.code))
  } finally {
    orderState.sending = false
    renderOrderUI()
  }
}

// Re-renders only the menu part. The order sheet, cart bar and status banner
// live in #order-root and stay untouched, so an open sheet or typed comment survives.
function refreshMenuOnly() {
  const current = app.querySelector('main')
  if (!current) return renderMenu()

  const fresh = renderMenuView({
    restaurant,
    menu,
    language: currentLanguage,
    supportedLanguages,
    canOrder,
    formatPrice,
    orderText,
    onLanguage: setLanguage,
    onAdd: addItemToCart
  })

  const orderRoot = current.querySelector('#order-root')
  const footer = current.querySelector('footer')
  const menuNode = fresh.querySelector('.menu-content')
  const oldMenu = current.querySelector('.menu-content')
  const oldHeader = current.querySelector('.restaurant-header')
  const newHeader = fresh.querySelector('.restaurant-header')
  const oldLangs = current.querySelector('.language-switcher')
  const newLangs = fresh.querySelector('.language-switcher')

  oldMenu.replaceWith(menuNode)
  oldHeader.replaceWith(newHeader)
  oldLangs.replaceWith(newLangs)

  // Footer is outside the menu; refresh it too, it can change with info edits.
  if (footer) footer.replaceWith(renderFooter({ info: menuData.info, language: currentLanguage, getLocalizedText: localize }))
  if (!orderRoot) renderOrderUI()
}

// Reads one order. Returns true when something visible changed.
async function refreshOrder(order) {
  if (isFinalStatus(order.status)) return false

  try {
    const data = await getGuestOrder(order.id, order.secret)
    const state = () => JSON.stringify([order.status, order.canCancel, order.cancelReason])
    const before = state()
    order.status = data.status
    order.canCancel = Boolean(data.can_cancel)
    order.cancelReason = data.cancel_reason ?? ''
    if (before === state()) return false
    order.error = ''
    return true
  } catch (error) {
    if (error.code === 'not_found') {
      // Order is gone or the secret does not match: stop tracking it.
      orderState.orders = orderState.orders.filter((entry) => entry !== order)
      return true
    }
    console.error('Status refresh failed:', error)
    return false
  }
}

// Re-render only when something changed, so typing is not interrupted.
async function refreshTracking() {
  const changed = await Promise.all(orderState.orders.map(refreshOrder))
  if (changed.some(Boolean)) {
    saveOrders()
    renderOrderUI()
  }
}

if (orderingEnabled) {
  refreshTracking()
  setInterval(() => {
    if (!document.hidden) refreshTracking()
  }, STATUS_POLL_MS)
}

const MENU_POLL_MS = 10000
let menuSnapshot = JSON.stringify(menuData.menu)

setInterval(async () => {
  if (document.hidden) return
  try {
    const fresh = await getMenu(restaurant.slug)
    if (fresh?.status === 'ok' && JSON.stringify(fresh.menu) !== menuSnapshot) {
      menuSnapshot = JSON.stringify(fresh.menu)
      Object.assign(menuData, fresh);
      ({ restaurant, menu } = menuData)
      refreshMenuOnly()
    }
  } catch (error) {
    console.error('Menu refresh failed:', error)
  }
}, MENU_POLL_MS)

renderMenu()