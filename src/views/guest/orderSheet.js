import { el } from '../../ui/dom.js'
import { icon } from '../../ui/icon.js'

// Cart bar shown above the page when the cart is not empty and the sheet is closed.
export function renderCartBar({ count, total, currency, formatPrice, orderText, onOpen }) {
  return el('div', { class: 'cart-bar' }, [
    el('button', {
      type: 'button',
      class: 'cart-bar-button',
      onclick: onOpen
    }, [
      el('span', { class: 'cart-bar-label' }, [
        icon('cart-shopping'),
        el('span', { text: `${orderText('viewOrder')} · ${count}` })
      ]),
      el('span', { class: 'cart-bar-total', text: formatPrice(total, currency) })
    ])
  ])
}

// Dine-in (knob left, label on the left) or takeaway (knob right, label on the right).
// It updates itself, so the sheet is not re-rendered and the slide stays smooth.
function fulfillmentSwitch({ value, orderText, onChange }) {
  let takeaway = value === 'takeaway'
  const left = el('span', { class: 'fulfillment-label left', text: orderText('fulfillDineIn') })
  const right = el('span', { class: 'fulfillment-label right', text: orderText('fulfillTakeaway') })
  const button = el('button', { type: 'button', class: 'switch', role: 'switch' },
    el('span', { class: 'switch-knob' }))

  const paint = () => {
    button.setAttribute('aria-checked', String(takeaway))
    button.setAttribute('aria-label', orderText('fulfillTakeaway'))
    left.classList.toggle('off', takeaway)
    right.classList.toggle('off', !takeaway)
  }

  button.addEventListener('click', () => {
    takeaway = !takeaway
    paint()
    onChange(takeaway ? 'takeaway' : 'dine_in')
  })

  paint()
  return el('div', { class: 'fulfillment' }, [left, button, right])
}

// The order sheet has two states: the cart being edited, or the confirmation
// after a successful send. Every value is inserted as text.
export function renderOrderSheet({
  result,
  cart,
  note,
  fulfillment,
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
  onFulfillment,
  onSubmit
}) {
  const overlay = el('div', { class: 'overlay', onclick: onClose })

  if (result) {
    return [
      overlay,
      el('section', {
        class: 'sheet order-confirmation',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'order-sent-title'
      }, [
        el('header', { class: 'sheet-header' }, [
          el('h2', { id: 'order-sent-title', text: orderText('orderSent') }),
          el('button', {
            type: 'button',
            class: 'icon-btn',
            'aria-label': orderText('close'),
            onclick: onClose
          }, icon('xmark'))
        ]),
        el('div', { class: 'order-confirmation-mark' }, icon('circle-check')),
        el('p', { class: 'order-number', text: `${orderText('orderNumber')}${result.number}` }),
        el('p', {
          class: 'sheet-hint',
          text: `${orderText('table')} ${result.table} · ${formatPrice(result.total, result.currency)}`
        }),
        el('p', { class: 'sheet-hint', text: orderText('staffWillBring') }),
        el('button', {
          type: 'button',
          class: 'btn btn-solid btn-block',
          onclick: onClose
        }, [icon('check'), el('span', { text: orderText('done') })])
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
        el('button', {
          type: 'button',
          class: 'qty-btn',
          'aria-label': '−',
          onclick: () => onQty(line.key, -1)
        }, icon('minus')),
        el('span', { class: 'qty-value', text: String(line.qty) }),
        el('button', {
          type: 'button',
          class: 'qty-btn',
          'aria-label': '+',
          onclick: () => onQty(line.key, 1)
        }, icon('plus'))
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
      class: 'sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'order-title'
    }, [
      el('header', { class: 'sheet-header' }, [
        el('h2', { id: 'order-title', text: orderText('yourOrder') }),
        el('button', {
          type: 'button',
          class: 'icon-btn',
          'aria-label': orderText('close'),
          onclick: onClose
        }, icon('xmark'))
      ]),
      el('ul', { class: 'order-lines' }, lines),
      fulfillmentSwitch({ value: fulfillment, orderText, onChange: onFulfillment }),
      el('label', { class: 'order-field' }, [
        el('span', { text: orderText('comment') }),
        textarea
      ]),
      error
        ? el('p', { class: 'order-error', role: 'alert' }, [
            icon('circle-xmark'),
            el('span', { text: error })
          ])
        : null,
      el('div', { class: 'order-total' }, [
        el('span', { text: orderText('total') }),
        el('strong', { text: formatPrice(total, currency) })
      ]),
      el('button', {
        type: 'button',
        class: 'btn btn-solid btn-block',
        id: 'order-submit',
        disabled: sending ? 'disabled' : null,
        onclick: onSubmit
      }, [
        icon(sending ? 'spinner' : 'paper-plane', { spin: sending }),
        el('span', { text: orderText(sending ? 'sending' : 'send') })
      ])
    ])
  ]
}