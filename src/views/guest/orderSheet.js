import { el } from '../../ui/dom.js'

// Cart bar shown above the page when the cart is not empty and the sheet is closed.
export function renderCartBar({ count, total, currency, formatPrice, orderText, onOpen }) {
  return el('div', { class: 'cart-bar' }, [
    el('button', { type: 'button', class: 'cart-bar-button', onclick: onOpen }, [
      el('span', { text: `${orderText('viewOrder')} · ${count}` }),
      el('span', { text: formatPrice(total, currency) })
    ])
  ])
}

// The order sheet has two states: the cart being edited, or the confirmation
// after a successful send. Every value is inserted as text.
export function renderOrderSheet({
  result,
  cart,
  note,
  error,
  sending,
  total,
  currency,
  formatPrice,
  orderText,
  getLocalizedText,
  onClose,
  onQty,
  onNote,
  onSubmit
}) {
  const overlay = el('div', { class: 'order-overlay', onclick: onClose })

  if (result) {
    const resultCurrency = result.currency

    return [
      overlay,
      el('section', { class: 'order-sheet', role: 'dialog', 'aria-modal': 'true' }, [
        el('h2', { text: orderText('orderSent') }),
        el('p', { class: 'order-number', text: `${orderText('orderNumber')}${result.number}` }),
        el('p', {
          text: `${orderText('table')} ${result.table} · ${formatPrice(result.total, resultCurrency)}`
        }),
        el('p', { text: orderText('staffWillBring') }),
        el('button', { type: 'button', class: 'order-submit', onclick: onClose, text: orderText('done') })
      ])
    ]
  }

  const lines = cart.map((line) =>
    el('li', { class: 'order-line' }, [
      el('div', {
        class: 'order-line-name',
        text: getLocalizedText(line.name) + (line.variantName ? ` · ${getLocalizedText(line.variantName)}` : '')
      }),
      el('div', { class: 'order-line-controls' }, [
        el('button', { type: 'button', 'aria-label': '−', text: '−', onclick: () => onQty(line.key, -1) }),
        el('span', { text: String(line.qty) }),
        el('button', { type: 'button', 'aria-label': '+', text: '+', onclick: () => onQty(line.key, 1) })
      ]),
      el('span', {
        class: 'order-line-price',
        text: formatPrice(line.price * line.qty, line.currency)
      })
    ])
  )

  // The textarea value is set as a property: attributes do not fill textarea content.
  const textarea = el('textarea', {
    id: 'order-note',
    maxlength: '300',
    rows: '2',
    oninput: (event) => onNote(event.target.value)
  })
  textarea.value = note

  return [
    overlay,
    el('section', {
      class: 'order-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': orderText('yourOrder')
    }, [
      el('header', { class: 'order-sheet-header' }, [
        el('h2', { text: orderText('yourOrder') }),
        el('button', {
          type: 'button',
          class: 'order-close',
          'aria-label': orderText('close'),
          text: '×',
          onclick: onClose
        })
      ]),
      el('ul', { class: 'order-lines' }, lines),
      el('label', { class: 'order-field' }, [
        el('span', { text: orderText('comment') }),
        textarea
      ]),
      el('p', { class: 'order-error', role: 'alert', text: error }),
      el('div', { class: 'order-total' }, [
        el('span', { text: orderText('total') }),
        el('strong', { text: formatPrice(total, currency) })
      ]),
      el('button', {
        type: 'button',
        class: 'order-submit',
        id: 'order-submit',
        disabled: sending ? 'disabled' : null,
        text: orderText(sending ? 'sending' : 'send'),
        onclick: onSubmit
      })
    ])
  ]
}