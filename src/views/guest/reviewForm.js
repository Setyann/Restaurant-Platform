import { el } from '../../ui/dom.js'

// Two separate reviews: the restaurant (goes to the restaurant) and the menu
// (published on our site). The restaurant review is required, the menu review is optional.
// Resolves with { restaurant: {rating, text}, menu: {rating, text} | null } or null on close.
export function renderReviewForm({ orderText, onSubmit, onClose }) {
  const state = {
    restaurant: { rating: null, text: '' },
    menu: { rating: null, text: '' }
  }

  const sendButton = el('button', {
    type: 'button',
    class: 'order-submit',
    disabled: 'disabled',
    text: orderText('reviewSend'),
    onclick: () => onSubmit({
      restaurant: state.restaurant,
      menu: state.menu.rating ? state.menu : null
    })
  })

  function refreshSend() {
    sendButton.disabled = !state.restaurant.rating
  }

  function ratingRow(target) {
    return el('div', { class: 'review-stars' }, [1, 2, 3, 4, 5].map((value) => {
      const button = el('button', {
        type: 'button',
        class: 'review-star',
        'aria-label': `${value}`,
        text: '★',
        onclick: () => {
          target.rating = value
          refresh()
        }
      })
      button.dataset.value = String(value)
      return button
    }))
  }

  function commentField(target) {
    const textarea = el('textarea', {
      class: 'review-text',
      maxlength: '1000',
      rows: '2',
      placeholder: orderText('reviewTextLabel'),
      oninput: (event) => { target.text = event.target.value }
    })
    textarea.value = target.text
    return textarea
  }

  const restaurantBlock = el('section', { class: 'review-block' }, [
    el('h3', { text: orderText('reviewRestaurant') }),
    el('p', { class: 'muted', text: orderText('reviewRatingLabel') }),
    ratingRow(state.restaurant),
    commentField(state.restaurant)
  ])

  const menuBlock = el('section', { class: 'review-block' }, [
    el('h3', { text: orderText('reviewMenu') }),
    el('p', { class: 'muted', text: orderText('reviewMenuNote') }),
    ratingRow(state.menu),
    commentField(state.menu)
  ])

  const root = el('section', {
    class: 'order-sheet review-form',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': orderText('reviewTitle')
  }, [
    el('header', { class: 'order-sheet-header' }, [
      el('h2', { text: orderText('reviewTitle') }),
      el('button', {
        type: 'button',
        class: 'order-close',
        'aria-label': orderText('close'),
        text: '×',
        onclick: onClose
      })
    ]),
    restaurantBlock,
    menuBlock,
    sendButton
  ])

  function refresh() {
    root.querySelectorAll('.review-stars').forEach((row, index) => {
      const target = index === 0 ? state.restaurant : state.menu
      row.querySelectorAll('.review-star').forEach((button) => {
        button.classList.toggle('selected', Number(button.dataset.value) <= (target.rating ?? 0))
      })
    })
    refreshSend()
  }

  refresh()
  return root
}