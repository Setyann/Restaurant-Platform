import { el } from '../../ui/dom.js'
import { icon } from '../../ui/icon.js'

// Reasons a guest can pick. The text in the guest's language is what the
// database stores as cancel_reason, so staff see it in the order history.
export const GUEST_REASONS = [
  { key: 'plans', hy: 'Փոխվել են պլանները', ru: 'Изменились планы', en: 'Plans changed' },
  { key: 'slow', hy: 'Շատ երկար է սպասել', ru: 'Слишком долго ждать', en: 'Taking too long' },
  { key: 'mistake', hy: 'Սխալ եմ պատվիրել', ru: 'Заказал(а) по ошибке', en: 'Ordered by mistake' },
  { key: 'other', hy: 'Այլ', ru: 'Другое', en: 'Other' }
]

// Reasons staff pick when they cancel an order.
export const STAFF_REASONS = [
  { key: 'stock', hy: 'Սպառվել է', ru: 'Нет в наличии', en: 'Out of stock' },
  { key: 'mistake', hy: 'Սխալ', ru: 'Ошибка в заказе', en: 'Order error' },
  { key: 'technical', hy: 'Տեխնիկական խնդիր', ru: 'Техническая проблема', en: 'Technical issue' },
  { key: 'other', hy: 'Այլ', ru: 'Другое', en: 'Other' }
]

// hy strings should be checked by a native speaker before launch.
const TEXT = {
  title: { hy: 'Չեղարկե՞լ պատվերը', ru: 'Отменить заказ?', en: 'Cancel this order?' },
  prompt: { hy: 'Նշեք պատճառը', ru: 'Укажите причину', en: 'Please tell us why' },
  otherPlaceholder: { hy: 'Գրեք պատճառը', ru: 'Опишите причину', en: 'Describe the reason' },
  confirm: { hy: 'Չեղարկել', ru: 'Отменить', en: 'Cancel order' },
  keep: { hy: 'Չեղարկել չլինել', ru: 'Не отменять', en: 'Keep order' }
}

function text(key, language) {
  return TEXT[key][language] ?? TEXT[key].en
}

// Resolves with the reason text, or null if the guest keeps the order.
// The confirm button stays disabled until a valid reason is chosen.
export function askCancelReason(language, reasons = GUEST_REASONS) {
  return new Promise((resolve) => {
    let chosen = null
    let otherText = ''
    let root = null

    function reasonText() {
      if (!chosen) return null
      if (chosen === 'other') return otherText.trim().slice(0, 300) || null
      const reason = reasons.find((entry) => entry.key === chosen)
      return reason[language] ?? reason.en
    }

    function refresh() {
      choiceButtons.forEach((button) => {
        const selected = button.dataset.key === chosen
        button.classList.toggle('selected', selected)
        button.setAttribute('aria-pressed', String(selected))
      })
      textarea.hidden = chosen !== 'other'
      confirmButton.disabled = reasonText() === null
    }

    function finish(value) {
      document.removeEventListener('keydown', onKey)
      root.remove()
      resolve(value)
    }

    function onKey(event) {
      if (event.key === 'Escape') finish(null)
    }

    const choiceButtons = reasons.map((reason) => el('button', {
      type: 'button',
      class: 'cancel-choice',
      'data-key': reason.key,
      'aria-pressed': 'false',
      onclick: () => {
        chosen = reason.key
        refresh()
      }
    }, [
      el('span', { text: reason[language] ?? reason.en }),
      icon('check', { cls: 'cancel-choice-check' })
    ]))

    const textarea = el('textarea', {
      class: 'cancel-other',
      maxlength: '300',
      rows: '2',
      placeholder: text('otherPlaceholder', language),
      'aria-label': text('otherPlaceholder', language),
      oninput: (event) => {
        otherText = event.target.value
        refresh()
      }
    })

    const confirmButton = el('button', {
      type: 'button',
      class: 'btn btn-solid',
      onclick: () => finish(reasonText())
    }, [icon('ban'), el('span', { text: text('confirm', language) })])

    const dialog = el('section', {
      class: 'sheet cancel-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'cancel-title'
    }, [
      el('header', { class: 'sheet-header' }, [
        el('h2', { id: 'cancel-title', text: text('title', language) }),
        el('button', {
          type: 'button',
          class: 'icon-btn',
          'aria-label': text('keep', language),
          onclick: () => finish(null)
        }, icon('xmark'))
      ]),
      el('p', { class: 'sheet-hint', text: text('prompt', language) }),
      el('div', { class: 'cancel-choices' }, choiceButtons),
      textarea,
      el('div', { class: 'cancel-actions' }, [
        el('button', {
          type: 'button',
          class: 'btn btn-outline',
          onclick: () => finish(null)
        }, text('keep', language)),
        confirmButton
      ])
    ])

    root = el('div', { class: 'cancel-root' }, [
      el('div', { class: 'overlay', onclick: () => finish(null) }),
      dialog
    ])

    textarea.hidden = true
    confirmButton.disabled = true
    document.addEventListener('keydown', onKey)
    document.body.append(root)
  })
}