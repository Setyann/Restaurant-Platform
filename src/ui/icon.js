import { el } from './dom.js'

// Font Awesome 6 Free (solid). Names come only from this list, never from user input.
const NAMES = new Set([
  'plus', 'minus', 'xmark', 'cart-shopping', 'check', 'star', 'clock', 'utensils',
  'bell-concierge', 'circle-check', 'circle-xmark', 'ban', 'pen', 'copy', 'trash', 'rotate',
  'user', 'shield-halved', 'table', 'receipt', 'chart-line', 'gear', 'right-from-bracket',
  'spinner', 'location-dot', 'phone', 'envelope', 'globe', 'circle-info', 'bell', 'bell-slash',
  'paper-plane', 'chevron-right', 'arrow-right', 'arrow-right-long', 'heart', 'bolt',
  'mobile-screen', 'qrcode', 'shield-halved', 'utensils', 'bell-concierge', 'star'
])

export function icon(name, { label = '', spin = false, cls = '' } = {}) {
  if (!NAMES.has(name)) throw new Error(`Unknown icon: ${name}`)

  return el('i', {
    class: ['fa-solid', `fa-${name}`, spin ? 'fa-spin' : '', cls].filter(Boolean).join(' '),
    'aria-hidden': label ? null : 'true',
    'aria-label': label || null,
    role: label ? 'img' : null
  })
}