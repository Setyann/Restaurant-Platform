import { el } from '../../ui/dom.js'
import { icon } from '../../ui/icon.js'

// Two reviews: the restaurant (required, goes to the restaurant) and the menu
// (optional, published on our site after moderation).
// Resolves via onSubmit with { restaurant: {rating, text}, menu: {rating, text} | null }.
export function renderReviewForm({ orderText, onSubmit, onClose }) {
  const state = {
    restaurant: { rating: null, text: '' },
    menu: { rating: null, text: '' }
  }

  const sendButton = el('button', {
    type: 'button',
    class: 'btn btn-solid btn-block',
    disabled: 'disabled',
    onclick: () => onSubmit({
      restaurant: state.restaurant,
      menu: state.menu.rating ? state.menu : null
    })
  }, [icon('paper-plane'), el('span', { text: orderText('reviewSend') })])

  const hint = el('p', { class: 'sheet-hint', text: orderText('reviewRestaurantRequired') })

  function starRow(target, label) {
    const stars = [1, 2, 3, 4, 5].map((value) => el('button', {
      type: 'button',
      class: 'review-star',
      'data-value': String(value),
      'aria-label': `${label}: ${value}`,
      onclick: () => {
        target.rating = value
        refresh()
      }
    }, icon('star')))

    return el('div', { class: 'review-stars', role: 'group', 'aria-label': label }, stars)
  }

  function commentField(target) {
    const textarea = el('textarea', {
      class: 'review-text',
      maxlength: '1000',
      rows: '2',
      placeholder: orderText('reviewTextLabel'),
      'aria-label': orderText('reviewTextLabel'),
      oninput: (event) => { target.text = event.target.value }
    })
    textarea.value = target.text
    return textarea
  }

  const restaurantBlock = el('section', { class: 'review-block' }, [
    el('h3', { text: orderText('reviewRestaurant') }),
    starRow(state.restaurant, orderText('reviewRestaurant')),
    commentField(state.restaurant)
  ])

  const menuBlock = el('section', { class: 'review-block' }, [
    el('h3', { text: orderText('reviewMenu') }),
    el('p', { class: 'sheet-hint', text: orderText('reviewMenuNote') }),
    starRow(state.menu, orderText('reviewMenu')),
    commentField(state.menu)
  ])

  const root = el('section', {
    class: 'sheet review-form',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'review-title'
  }, [
    el('header', { class: 'sheet-header' }, [
      el('h2', { id: 'review-title', text: orderText('reviewTitle') }),
      el('button', {
        type: 'button',
        class: 'icon-btn',
        'aria-label': orderText('close'),
        onclick: onClose
      }, icon('xmark'))
    ]),
    hint,
    restaurantBlock,
    menuBlock,
    sendButton
  ])

  function refresh() {
    root.querySelectorAll('.review-stars').forEach((row, index) => {
      const target = index === 0 ? state.restaurant : state.menu
      row.querySelectorAll('.review-star').forEach((button) => {
        const on = Number(button.dataset.value) <= (target.rating ?? 0)
        button.classList.toggle('selected', on)
      })
    })
    sendButton.disabled = !state.restaurant.rating
  }

  refresh()
  return root
}