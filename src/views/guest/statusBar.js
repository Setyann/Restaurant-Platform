import { el } from '../../ui/dom.js'
import { STATUS_STEPS, statusStep, isFinalStatus } from '../../utils/orderStatus.js'

// Order status bar above the menu. Every value goes through textContent.
export function renderStatusBar({ tracking, orderText, error, onDismiss, onCancel }) {
  if (!tracking) return null

  const finished = isFinalStatus(tracking.status)
  const step = statusStep(tracking.status)

  const steps = tracking.status === 'cancelled'
    ? null
    : el('ol', { class: 'order-steps' }, STATUS_STEPS.map((status, index) =>
        el('li', {
          class: index <= step ? 'done' : '',
          text: orderText(`status_${status}`)
        })
      ))

  const reason = tracking.status === 'cancelled' && tracking.cancelReason
    ? el('p', {
        class: 'order-status-reason',
        text: `${orderText('cancelReasonLabel')} ${tracking.cancelReason}`
      })
    : null

  const cancelButton = tracking.canCancel && !finished
    ? el('button', {
        type: 'button',
        class: 'order-cancel-button',
        text: orderText('cancelOrder'),
        onclick: onCancel
      })
    : null

  return el('aside', {
    class: 'order-status',
    role: 'status',
    'data-status': tracking.status
  }, [
    el('div', { class: 'order-status-head' }, [
      el('strong', {
        text: `${orderText('orderNumber')}${tracking.number} · ${orderText('table')} ${tracking.table}`
      }),
      el('span', {
        class: 'order-status-label',
        text: orderText(`status_${tracking.status}`)
      }),
      finished
        ? el('button', {
            type: 'button',
            class: 'order-close',
            'aria-label': orderText('dismiss'),
            text: '×',
            onclick: onDismiss
          })
        : null
    ]),
    steps,
    reason,
    cancelButton,
    error ? el('p', { class: 'order-error', role: 'alert', text: error }) : null
  ])
}