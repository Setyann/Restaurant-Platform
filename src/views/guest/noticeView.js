import { el } from '../../ui/dom.js'

// Armenian strings should be checked by a native speaker before launch.
const TEXTS = {
  not_found: {
    hy: { title: 'Ռեստորանը չի գտնվել', body: 'Այս ռեստորանը գոյություն չունի կամ նրա մենյուն անհասանելի է։' },
    ru: { title: 'Ресторан не найден', body: 'Такого заведения нет или его меню недоступно.' },
    en: { title: 'Restaurant not found', body: 'This restaurant does not exist or its menu is unavailable.' }
  },
  error: {
    hy: { title: 'Մենյուն ժամանակավորապես անհասանելի է', body: 'Թարմացրեք էջը մի քանի րոպեից։' },
    ru: { title: 'Меню временно недоступно', body: 'Обновите страницу через несколько минут.' },
    en: { title: 'Menu is temporarily unavailable', body: 'Please refresh the page in a few minutes.' }
  },
  invalid: {
    hy: { title: 'Մենյուի տվյալների սխալ', body: 'Ստուգեք մենյուի տվյալները վերահսկիչ վահանակում։' },
    ru: { title: 'Ошибка данных меню', body: 'Проверьте данные меню в панели владельца.' },
    en: { title: 'Menu data error', body: 'Check the menu data in the owner panel.' }
  }
}

function pickLanguage() {
  const code = (navigator.language || '').slice(0, 2)
  return ['hy', 'ru', 'en'].includes(code) ? code : 'en'
}

// Shown instead of the menu. Used for not-found, load errors and invalid data.
export function renderNotice(kind) {
  const language = pickLanguage()
  const text = (TEXTS[kind] ?? TEXTS.error)[language]

  return el('main', { class: 'app' }, [
    el('section', { class: 'menu-empty' }, [
      el('h1', { text: text.title }),
      el('p', { text: text.body })
    ])
  ])
}