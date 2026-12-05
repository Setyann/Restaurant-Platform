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
import { placeOrder, getOrderStatus } from './services/orderService.js'
import { renderFooter } from './views/guest/footerView.js'
import { localizedText } from './utils/localizedText.js'
import { renderMenuView } from './views/guest/menuView.js'
import { renderNotice } from './views/guest/noticeView.js'
import { renderCartBar, renderOrderSheet } from './views/guest/orderSheet.js'

const restaurantSlug = new URLSearchParams(
  window.location.search
).get('restaurant') || 'demo'

const menuData = await getMenu(restaurantSlug)
const app = document.querySelector('#app')

if (menuData.status !== 'ok') {
  app.replaceChildren(renderNotice(menuData.status))
  throw new Error(`Menu not loaded: ${menuData.status}`)
}

const { restaurant, menu } = menuData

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

function loadTracking() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRACK_KEY) ?? 'null')
    if (saved && isUuid(saved.id) && Date.now() - saved.savedAt < TRACK_MAX_AGE_MS) {
      return { id: saved.id, number: saved.number, table: saved.table, status: saved.status }
    }
  } catch {
    // storage unavailable: tracking just won't survive a reload
  }
  return null
}

function saveTracking() {
  try {
    if (orderState.tracking) {
      localStorage.setItem(TRACK_KEY, JSON.stringify({ ...orderState.tracking, savedAt: Date.now() }))
    } else {
      localStorage.removeItem(TRACK_KEY)
    }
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
  requestId: null,
  tracking: orderingEnabled ? loadTracking() : null
}

const defaultLanguage = restaurant.primaryLanguage
const supportedLanguages = restaurant.supportedLanguages
const accentColor = restaurant.branding.accentColor

document.documentElement.style.setProperty('--color-accent', accentColor)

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

function statusBannerNode() {
  return renderStatusBar({
    tracking: orderState.tracking,
    orderText,
    onDismiss: () => {
      orderState.tracking = null
      saveTracking()
      renderOrderUI()
    }
  })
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

  document.body.classList.toggle('has-tracking', Boolean(orderState.tracking))

  if (!canOrder) {
    root.replaceChildren(...[
      statusBannerNode(),
      el('p', { class: 'order-notice', text: orderText('scanToOrder') })
    ].filter(Boolean))
    return
  }

  const count = cartCount(cart)
  const currency = cart[0]?.currency
  const total = cartTotal(cart)

  const nodes = [statusBannerNode()]

  if (count > 0 && !orderState.open) {
    nodes.push(renderCartBar({ count, total, currency, formatPrice, orderText, onOpen: openOrder }))
  }

  if (orderState.open) {
    nodes.push(...renderOrderSheet({
      result: orderState.result,
      cart,
      note: orderState.note,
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
      onSubmit: submitOrder
    }))
  }

  root.replaceChildren(...nodes.filter(Boolean))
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
      cart,
      requestId: orderState.requestId
    })

    orderState.result = {
      number: result.order_number,
      total: result.total,
      currency: result.currency,
      table: result.table_label
    }
    orderState.tracking = {
      id: result.order_id,
      number: result.order_number,
      table: result.table_label,
      status: 'new'
    }
    saveTracking()
    cart = []
    orderState.note = ''
    orderState.requestId = null
  } catch (error) {
    console.error('Order failed:', error)
    orderState.error = orderText(errorKey(error.code))
  } finally {
    orderState.sending = false
    renderOrderUI()
  }
}

async function refreshTracking() {
  const tracking = orderState.tracking
  if (!tracking || isFinalStatus(tracking.status)) return

  try {
    const data = await getOrderStatus(tracking.id)

    if (!data) {
      orderState.tracking = null
    } else if (data.status !== tracking.status) {
      tracking.status = data.status
    } else {
      return
    }

    saveTracking()
    renderOrderUI()
  } catch (error) {
    console.error('Status refresh failed:', error) // keep the last known status
  }
}

if (orderingEnabled) {
  refreshTracking()
  setInterval(() => {
    if (!document.hidden) refreshTracking()
  }, STATUS_POLL_MS)
}

renderMenu()