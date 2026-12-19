import { el } from '../../ui/dom.js'
import { localizedText } from '../../utils/localizedText.js'
import { icon } from '../../ui/icon.js'

const DESCRIPTION = {
  hy: 'Թվային մենյու',
  ru: 'Цифровое меню заведения',
  en: 'Digital restaurant menu'
}

const EMPTY = {
  hy: { title: 'Մենյուն դեռ դատարկ է', body: 'Ուտեստները կհայտնվեն այստեղ ավելի ուշ։' },
  ru: { title: 'Меню пока пустое', body: 'Блюда появятся здесь после добавления данных.' },
  en: { title: 'The menu is empty', body: 'Dishes will appear here once added.' }
}

function bySort(a, b) {
  return a.sortOrder - b.sortOrder
}

// Guest menu. Every name and price is inserted as text, never as markup.
export function renderMenuView({
  restaurant,
  menu,
  language,
  supportedLanguages,
  canOrder,
  formatPrice,
  orderText,
  onLanguage,
  onAdd
}) {
  const loc = (value) => localizedText(value, language, restaurant.primaryLanguage)

  function addButton(item, variant) {
    if (!canOrder) return null

    return el('button', {
      class: 'add-button',
      type: 'button',
      'aria-label': orderText('add'),
      text: '+',
      onclick: () => onAdd(item, variant ?? null)
    })
  }

  function renderItem(item) {
    if (!item.isAvailable) return null

    const variants = Array.isArray(item.variants) ? item.variants : []

    const priceBlock = variants.length > 0
      ? el('ul', { class: 'menu-item-variants' }, variants.map((variant) =>
          el('li', { class: 'menu-item-variant' }, [
            el('span', { class: 'menu-item-variant-name', text: loc(variant.name) }),
            el('span', { class: 'menu-item-buy' }, [
              el('span', {
                class: 'menu-item-price',
                text: formatPrice(variant.price, variant.currency)
              }),
              addButton(item, variant)
            ])
          ])
        ))
      : el('div', { class: 'menu-item-buy' }, [
          el('span', { class: 'menu-item-price', text: formatPrice(item.price, item.currency) }),
          addButton(item)
        ])

    return el('article', { class: 'menu-item' }, [
      el('div', { class: 'menu-item-content' }, [
        el('h3', { text: loc(item.name) }),
        el('p', { text: loc(item.description) }),
        priceBlock
      ])
    ])
  }

  function renderCategory(category) {
    const available = menu.items
      .filter((item) => item.categoryId === category.id && item.isAvailable)
      .sort(bySort)

    if (available.length === 0) return null

    const subcategories = (menu.subcategories ?? [])
      .filter((subcategory) => subcategory.parentCategoryId === category.id)
      .sort(bySort)

    // Items without a subcategory stay visible for older menu data.
    const loose = available.filter((item) => !item.subcategoryId)

    const looseSection = loose.length > 0
      ? el('div', { class: 'menu-items' }, loose.map(renderItem))
      : null

    const subcategorySections = subcategories.map((subcategory) => {
      const items = available.filter((item) => item.subcategoryId === subcategory.id)
      if (items.length === 0) return null

      return el('section', { class: 'menu-subcategory' }, [
        el('h3', { class: 'menu-subcategory-title', text: loc(subcategory.name) }),
        el('div', { class: 'menu-items' }, items.map(renderItem))
      ])
    })

    return el('section', { class: 'menu-category' }, [
      el('h2', { text: loc(category.name) }),
      looseSection,
      ...subcategorySections
    ])
  }

  function addButton(item, variant) {
    if (!canOrder) return null

    return el('button', {
      class: 'add-button',
      type: 'button',
      'aria-label': orderText('add'),
      onclick: () => onAdd(item, variant ?? null)
    }, icon('plus'))
  }

  const sections = [...menu.categories]
    .sort(bySort)
    .map(renderCategory)
    .filter(Boolean)

  const empty = EMPTY[language] ?? EMPTY.en

  const emptyNode = el('section', { class: 'menu-empty' }, [
    el('h2', { text: empty.title }),
    el('p', { text: empty.body })
  ])

  return el('main', { class: 'app' }, [
    el('header', { class: 'restaurant-header' }, [
      el('span', { class: 'restaurant-label', text: 'RESTAURANT PLATFORM' }),
      el('h1', { text: loc(restaurant.name) }),
      el('p', { text: loc(restaurant.description) || (DESCRIPTION[language] ?? DESCRIPTION.en) })
    ]),

    el('nav', { class: 'language-switcher', 'aria-label': 'Язык меню' },
      supportedLanguages.map((code) => el('button', {
        class: `language-button ${code === language ? 'active' : ''}`,
        type: 'button',
        'aria-pressed': String(code === language),
        text: code.toUpperCase(),
        onclick: () => onLanguage(code)
      }))
    ),

    el('div', { class: 'menu-content' }, sections.length > 0 ? sections : [emptyNode])
  ])
}