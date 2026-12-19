import { el } from '../../ui/dom.js'
import { icon } from '../../ui/icon.js'
import { STATUS_STEPS, statusStep, isFinalStatus } from '../../utils/orderStatus.js'

// Icon for each status step, shown next to the label in the progress bar.
const STEP_ICON = {
  new: 'clock',
  preparing: 'utensils',
  ready: 'bell-concierge',
  served: 'circle-check'
}

// The status bar above the menu. Every value goes through textContent.
export function renderStatusBar({
  tracking, orderText, error, reviewSent,
  onDismiss, onCancel, onReview
}) {
  if (!tracking) return null

  const finished = isFinalStatus(tracking.status)
  const cancelled = tracking.status === 'cancelled'
  const step = statusStep(tracking.status)
  const canReview = (tracking.status === 'served' || cancelled) && !reviewSent

  const steps = cancelled
    ? null
    : el('ol', { class: 'order-steps' }, STATUS_STEPS.map((status, index) =>
        el('li', { class: index <= step ? 'done' : '' }, [
          icon(STEP_ICON[status]),
          el('span', { text: orderText(`status_${status}`) })
        ])
      ))

  const reason = cancelled && tracking.cancelReason
    ? el('p', { class: 'order-status-reason' }, [
        `${orderText('cancelReasonLabel')} `,
        el('span', { text: tracking.cancelReason })
      ])
    : null

  const cancelButton = tracking.canCancel && !finished
    ? el('button', {
        type: 'button',
        class: 'btn btn-outline',
        onclick: onCancel
      }, [icon('ban'), el('span', { text: orderText('cancelOrder') })])
    : null

  const reviewButton = canReview
    ? el('button', {
        type: 'button',
        class: 'btn btn-solid',
        onclick: onReview
      }, [icon('star'), el('span', { text: orderText('reviewOpen') })])
    : null

  const thanks = reviewSent
    ? el('p', { class: 'order-status-note' }, [
        icon('circle-check'),
        el('span', { text: orderText('reviewSent') })
      ])
    : null

  const actions = (cancelButton || reviewButton)
    ? el('div', { class: 'order-status-actions' }, [cancelButton, reviewButton])
    : null

  const error_ = error
    ? el('p', { class: 'order-error', role: 'alert', text: error })
    : null

  return el('aside', {
    class: 'order-status',
    role: 'status',
    'data-status': tracking.status
  }, [
    el('div', { class: 'order-status-head' }, [
      el('div', { class: 'order-status-title' }, [
        el('strong', {
          text: `${orderText('orderNumber')}${tracking.number} · ${orderText('table')} ${tracking.table}`
        }),
        el('span', { class: 'order-status-label' }, [
          icon(cancelled ? 'ban' : (STEP_ICON[tracking.status] ?? 'clock')),
          el('span', { text: orderText(`status_${tracking.status}`) })
        ])
      ]),
      finished
        ? el('button', {
            type: 'button',
            class: 'icon-btn',
            'aria-label': orderText('dismiss'),
            onclick: onDismiss
          }, icon('xmark'))
        : null
    ]),
    steps,
    reason,
    thanks,
    actions,
    error_
  ])
}