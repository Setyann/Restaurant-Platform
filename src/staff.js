import './staff.css'
import './staff-dialog.css'
import * as service from './services/staffService.js'
import { hasFeature } from './utils/plans.js'
import { nextStatus, canCancel } from './utils/orderStatus.js'
import { el, clear } from './ui/dom.js'
import { icon } from './ui/icon.js'
import { stockPanel } from './ui/stockPanel.js'
import { askCancelReason, STAFF_REASONS } from './views/common/cancelDialog.js'
import { STAFF_TEXT, STAFF_LANGS } from './utils/staffText.js'

const LANG_KEY = 'staff-language'

const t = (key) => STAFF_TEXT[lang][key] ?? STAFF_TEXT.en[key] ?? key
const en = (key) => STAFF_TEXT.en[key] ?? key

const slug = new URLSearchParams(window.location.search).get('restaurant') || 'demo'
const POLL_MS = 5000
const STAFF_ROLES = ['owner', 'staff']

// Button label and icon for the action that moves an order to the next column.
// Button label and icon for the action that moves an order to the next column.
function nextAction(status) {
  const map = {
    new: { key: 'actAccept', icon: 'circle-check' },
    preparing: { key: 'actReady', icon: 'bell-concierge' },
    ready: { key: 'actServed', icon: 'utensils' }
  }
  const entry = map[status]
  return entry ? { label: t(entry.key), icon: entry.icon } : null
}

const $ = (selector) => document.querySelector(selector)
const loginView = $('#login-view')
const boardView = $('#board-view')
const loginStatus = $('#login-status')
const boardStatus = $('#board-status')
const soundButton = $('#sound-button')

let lang = 'en'
let restaurant = null
let timer = null
let loading = false
let firstLoad = true
let soundOn = false
let audioContext = null
const seenNewIds = new Set()

try {
  const saved = localStorage.getItem(LANG_KEY)
  if (STAFF_LANGS.includes(saved)) lang = saved
} catch { /* storage unavailable */ }

function pickName(value) {
  if (!value || typeof value !== 'object') return ''
  return value[lang] || value.ru || value.en || value.hy || ''
}

function formatMoney(amount, currency) {
  try {
    return new Intl.NumberFormat(lang === 'hy' ? 'hy-AM' : lang === 'ru' ? 'ru-RU' : 'en', {
      style: 'currency', currency, maximumFractionDigits: 0
    }).format(amount)
  } catch {
    return `${amount} ${currency}`
  }
}

function formatTime(value) {
  const locale = lang === 'hy' ? 'hy-AM' : lang === 'ru' ? 'ru-RU' : 'en-GB'
  return new Date(value).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

// A soft two-note chime: each tone fades in and out, so there is no harsh click.
function beep() {
  if (!soundOn || !audioContext) return
  try {
    const now = audioContext.currentTime
    const notes = [
      { freq: 659.25, start: 0, length: 0.32 },   // E5
      { freq: 880.0, start: 0.16, length: 0.42 }  // A5
    ]

    for (const note of notes) {
      const oscillator = audioContext.createOscillator()
      const gain = audioContext.createGain()
      const t0 = now + note.start

      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(note.freq, t0)

      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.length)

      oscillator.connect(gain)
      gain.connect(audioContext.destination)
      oscillator.start(t0)
      oscillator.stop(t0 + note.length + 0.05)
    }
  } catch {
    // Sound is optional.
  }
}

function setSoundLabel() {
  soundButton.replaceChildren(
    icon(soundOn ? 'bell' : 'bell-slash'),
    el('span', { text: soundOn ? t('soundOn') : t('soundOff') })
  )
  soundButton.setAttribute('aria-pressed', String(soundOn))
}

function stopPolling() {
  clearInterval(timer)
  timer = null
}

function startPolling() {
  stopPolling()
  timer = setInterval(() => { if (!document.hidden) refresh() }, POLL_MS)
}

function showLogin(message = '') {
  stopPolling()
  boardView.hidden = true
  loginView.hidden = false
  loginStatus.textContent = message
}

function showBoard(locked) {
  loginView.hidden = true
  boardView.hidden = false
  $('#locked-message').hidden = !locked
  $('#columns').hidden = locked
  $('#board-title').textContent = `${t('title')} · ${restaurant.slug}`
}

async function checkAccess(user) {
  try {
    const found = await service.findRestaurant(slug)
    if (!found) return showLogin(en('notFound'))

    const role = await service.getMembershipRole(found.id, user.id)
    if (!STAFF_ROLES.includes(role)) {
      return showLogin(en('noAccess'))
    }

    restaurant = found
    const allowed = hasFeature(found.plan, 'staffWindow')
    showBoard(!allowed)

    if (allowed) {
      if (!document.querySelector('.stock-panel')) {
        $('#columns').before(stockPanel(found.id, () => lang))
      }
      await refresh()
      startPolling()
    }
  } catch (error) {
    console.error('Access check failed:', error)
    showLogin(en('checkFailed'))
  }
}

async function refresh() {
  if (loading || !restaurant) return
  loading = true

  try {
    const orders = await service.listActiveOrders(restaurant.id)
    const newIds = orders.filter((order) => order.status === 'new').map((order) => order.id)
    const fresh = new Set(firstLoad ? [] : newIds.filter((id) => !seenNewIds.has(id)))

    if (fresh.size > 0) beep()
    newIds.forEach((id) => seenNewIds.add(id))

    renderBoard(orders, fresh)
    firstLoad = false

    document.title = newIds.length > 0 ? `(${newIds.length}) Orders` : 'Orders'
    boardStatus.textContent = `${t('updated')} ${formatTime(new Date())}`
  } catch (error) {
    console.error('Loading orders failed:', error)
    boardStatus.textContent = t('connectionLost')
  } finally {
    loading = false
  }
}

function renderBoard(orders, fresh) {
  document.querySelectorAll('.column').forEach((column) => {
    const cards = column.querySelector('.cards')
    const list = orders.filter((order) => order.status === column.dataset.status)
    clear(cards)

    if (list.length === 0) {
      cards.append(el('p', { class: 'empty', text: t('noOrders') }))
      return
    }

    list.forEach((order) => cards.append(orderCard(order, fresh.has(order.id))))
  })
}

function orderCard(order, fresh) {
  const action = nextAction(order.status)
  const target = nextStatus(order.status)

  const buttons = el('div', { class: 'card-buttons' }, [
    canCancel(order.status)
      ? el('button', {
          type: 'button',
          class: 'danger',
          onclick: () => cancelOrder(order, buttons)
        }, [icon('ban'), el('span', { text: t('cancel') })])
      : null,
    target && action
      ? el('button', {
          type: 'button',
          class: 'primary',
          onclick: () => runChange(order.id, target, null, buttons)
        }, [icon(action.icon), el('span', { text: action.label })])
      : null
  ])

  const type = order.fulfillment === 'takeaway' ? t('takeaway') : t('dineIn')

  return el('article', { class: fresh ? 'card fresh' : 'card' }, [
    el('div', { class: 'card-head' }, [
      el('strong', { text: `#${order.order_number} · ${t('table')} ${order.table_label}` }),
      el('span', { class: 'muted time' }, [icon('clock'), el('span', { text: formatTime(order.created_at) })])
    ]),
    el('p', { class: 'muted', text: type }),
    el('ul', {}, order.order_items.map((line) => {
      const variant = pickName(line.variant_name)
      return el('li', {
        text: `${line.quantity}× ${pickName(line.name)}${variant ? ` · ${variant}` : ''}`
      })
    })),
    order.note ? el('p', { class: 'note', text: order.note }) : null,
    el('div', { class: 'card-foot' }, [
      el('span', { class: 'muted', text: formatMoney(order.total, order.currency) }),
      buttons
    ])
  ])
}

async function cancelOrder(order, buttons) {
  const reason = await askCancelReason(lang, STAFF_REASONS)
  if (!reason) return
  await runChange(order.id, 'cancelled', reason, buttons)
}

async function runChange(orderId, status, reason, buttons) {
  buttons.querySelectorAll('button').forEach((button) => { button.disabled = true })

  try {
    await service.setOrderStatus(orderId, status, reason)
  } catch (error) {
    console.error('Status change failed:', error)
    boardStatus.textContent = t('statusFailed')
  }

  await refresh()
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const submit = event.currentTarget.querySelector('button[type="submit"]')
  submit.disabled = true
  loginStatus.textContent = 'Signing in…'

  try {
    const user = await service.signIn($('#email').value.trim(), $('#password').value)
    await checkAccess(user)
  } catch (error) {
    console.error('Login failed:', error)
    showLogin(en('signInFailed'))
  } finally {
    submit.disabled = false
  }
})

$('#logout-button').addEventListener('click', async () => {
  await service.signOut()
  showLogin(en('signedOut'))
})

soundButton.addEventListener('click', () => {
  soundOn = !soundOn
  if (soundOn) audioContext ??= new AudioContext() // needs a user gesture
  setSoundLabel()
  if (soundOn) beep()
})

// Language switch: re-render static texts and the board, and remember the choice.
function applyLang(next) {
  if (!STAFF_LANGS.includes(next)) return
  lang = next
  try { localStorage.setItem(LANG_KEY, lang) } catch { /* ignore */ }

  document.documentElement.lang = lang
  document.querySelectorAll('.lang button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.lang === lang))
  })

  $('#login-title') && ($('#login-title').textContent = t('title'))
  setSoundLabel()
  if (restaurant) refresh()
}

document.querySelectorAll('.lang button').forEach((button) => {
  button.addEventListener('click', () => applyLang(button.dataset.lang))
})

applyLang(lang)

setSoundLabel()

const user = await service.getSession()

if (user) {
  await checkAccess(user)
} else {
  showLogin()
}