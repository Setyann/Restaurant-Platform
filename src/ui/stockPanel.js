import './stockPanel.css'
import { supabase } from '../services/supabaseClient.js'

const TEXT = {
  hy: { title: 'Առկայություն', available: 'Կա', low: 'Քիչ', out: 'Չկա', fail: 'Չհաջողվեց։ Փորձեք նորից։', empty: 'Հրապարակված մենյու չկա։' },
  ru: { title: 'Наличие', available: 'Есть', low: 'Мало', out: 'Нет', fail: 'Не получилось. Попробуйте ещё раз.', empty: 'Нет опубликованного меню.' },
  en: { title: 'Availability', available: 'In', low: 'Low', out: 'Out', fail: 'Failed. Please try again.', empty: 'No published menu.' }
}
const STATES = ['available', 'low', 'out']

function node(tag, className, text) {
  const result = document.createElement(tag)
  if (className) result.className = className
  if (text) result.textContent = text
  return result
}

// A folding list of published dishes with three buttons each.
// getLang returns the current interface language.
export function stockPanel(restaurantId, getLang) {
  const t = () => TEXT[getLang()] ?? TEXT.en
  const panel = node('details', 'stock-panel')
  panel.dataset.key = 'stock'
  const title = node('summary', '', t().title)
  const body = node('div', 'stock-list')
  panel.append(title, body)

  async function load() {
    const { data: menu, error: menuError } = await supabase
      .from('menus').select('id').eq('restaurant_id', restaurantId).eq('status', 'published')
      .order('version', { ascending: false }).limit(1).maybeSingle()
    if (menuError) throw menuError
    if (!menu) return body.replaceChildren(node('p', '', t().empty))

    const { data: items, error } = await supabase
      .from('menu_items').select('source_id, name, stock_status').eq('menu_id', menu.id).order('sort_order')
    if (error) throw error

    body.replaceChildren(...items.map(row))
  }

  function row(item) {
    const lang = getLang()
    const line = node('div', 'stock-row')
    const buttons = STATES.map((state) => {
      const button = node('button', `stock-choice ${state}`, t()[state])
      button.type = 'button'
      button.setAttribute('aria-pressed', String(item.stock_status === state))
      button.addEventListener('click', async () => {
        buttons.forEach((entry) => { entry.disabled = true })
        const { error } = await supabase.rpc('set_stock', {
          p_restaurant: restaurantId, p_source_id: item.source_id, p_status: state
        })
        buttons.forEach((entry, index) => {
          entry.disabled = false
          if (!error) entry.setAttribute('aria-pressed', String(STATES[index] === state))
        })
        if (error) {
          console.error('Stock change failed:', error)
          window.alert(t().fail)
        }
      })
      return button
    })

    const name = item.name?.[lang] || item.name?.ru || item.name?.en || item.name?.hy || ''
    const group = node('div', 'stock-buttons')
    group.append(...buttons)
    line.append(node('span', '', name), group)
    return line
  }

  const refresh = () => load().catch((error) => {
    console.error('Stock list failed:', error)
    body.replaceChildren(node('p', '', t().fail))
  })

  panel.addEventListener('toggle', () => { if (panel.open) refresh() })

  // follow the language switch
  new MutationObserver(() => {
    title.textContent = t().title
    if (panel.open) refresh()
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })

  return panel
}
