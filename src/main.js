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

function loadTracking() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRACK_KEY) ?? 'null')
    if (
      saved &&
      isUuid(saved.id) &&
      typeof saved.secret === 'string' &&
      Date.now() - saved.savedAt < TRACK_MAX_AGE_MS
    ) {
      return {
        id: saved.id,
        number: saved.number,
        table: saved.table,
        status: saved.status,
        secret: saved.secret,
        canCancel: false,
        cancelReason: ''
      }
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
  fulfillment: 'dine_in',
  requestId: null,
  trackError: '',
  reviewOpen: false,
  reviewSent: false,
  tracking: orderingEnabled ? loadTracking() : null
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

function statusBannerNode() {
  return renderStatusBar({
    tracking: orderState.tracking,
    orderText,
    error: orderState.trackError,
    reviewSent: orderState.reviewSent,
    onDismiss: () => {
      orderState.tracking = null
      saveTracking()
      renderOrderUI()
      orderState.reviewSent = false
    },
    onCancel: cancelTracked,
    onReview: openReview
  })
}

// Temporary: a plain confirmation. The reason field comes in the next step.
async function cancelTracked() {
  const tracking = orderState.tracking
  if (!tracking?.canCancel) return

  const reason = await askCancelReason(currentLanguage)
  if (!reason) return

  orderState.trackError = ''

  try {
    await guestCancelOrder(tracking.id, tracking.secret, reason)
  } catch (error) {
    console.error('Guest cancel failed:', error)
    orderState.trackError = orderText(errorKey(error.code))
  }

  await refreshTracking({ force: true })
}

function openReview() {
  orderState.reviewOpen = true
  renderOrderUI()
}

function closeReview() {
  orderState.reviewOpen = false
  renderOrderUI()
}

async function sendReview(payload) {
  const tracking = orderState.tracking
  if (!tracking) return

  try {
    await submitReviews(tracking.id, tracking.secret, payload)
    orderState.reviewOpen = false
    orderState.reviewSent = true
  } catch (error) {
    console.error('Review failed:', error)
    orderState.trackError = orderText(errorKey(error.code))
    orderState.reviewOpen = false
  }

  renderOrderUI()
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

  if (orderState.reviewOpen) {
    nodes.push(renderReviewForm({
      orderText,
      onClose: closeReview,
      onSubmit: sendReview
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
      orderState.tracking = {
        id: result.order_id,
        number: result.order_number,
        table: result.table_label,
        status: 'new',
        secret: result.guest_secret,
        canCancel: true,
        cancelReason: ''
      }
      saveTracking()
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

async function refreshTracking({ force = false } = {}) {
  const tracking = orderState.tracking
  if (!tracking || isFinalStatus(tracking.status)) return

  try {
    const data = await getGuestOrder(tracking.id, tracking.secret)

    const before = JSON.stringify([tracking.status, tracking.canCancel, tracking.cancelReason])
    tracking.status = data.status
    tracking.canCancel = Boolean(data.can_cancel)
    tracking.cancelReason = data.cancel_reason ?? ''
    const after = JSON.stringify([tracking.status, tracking.canCancel, tracking.cancelReason])

    // Re-render only when something changed: a re-render every 5 seconds
    // would reset the comment field and any button the guest is pressing.
    if (force || before !== after) {
      if (before !== after) orderState.trackError = ''
      saveTracking()
      renderOrderUI()
    }
  } catch (error) {
    if (error.code === 'not_found') {
      // Order is gone or the secret does not match: stop tracking it.
      orderState.tracking = null
      orderState.trackError = ''
      saveTracking()
      renderOrderUI()
      return
    }
    console.error('Status refresh failed:', error)
  }
}

if (orderingEnabled) {
  refreshTracking()
  setInterval(() => {
    if (!document.hidden) refreshTracking()
  }, STATUS_POLL_MS)
}

const MENU_POLL_MS = 10000
let menuVersion = menuData.menu.version

setInterval(async () => {
  if (document.hidden) return
  try {
    const fresh = await getMenu(restaurant.slug)
    if (fresh?.status === 'ok' && fresh.menu.version !== menuVersion) {
      menuVersion = fresh.menu.version
      Object.assign(menuData, fresh);
      ({ restaurant, menu } = menuData)
      refreshMenuOnly()
    }
  } catch (error) {
    console.error('Menu refresh failed:', error)
  }
}, MENU_POLL_MS)

renderMenu()