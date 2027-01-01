import { supabase } from '../services/supabaseClient.js'
import { icon } from './icon.js'

const TEXT = {
  hy: { go: 'Թարգմանել', wait: 'Թարգմանում է…', done: 'Ստուգեք թարգմանությունը և պահպանեք։', empty: 'Նախ գրեք անվանումը։', fail: 'Թարգմանել չհաջողվեց։' },
  ru: { go: 'Перевести', wait: 'Перевожу…', done: 'Проверьте перевод и сохраните.', empty: 'Сначала впишите название.', fail: 'Не удалось перевести.' },
  en: { go: 'Translate', wait: 'Translating…', done: 'Check the translation, then save.', empty: 'Enter a name first.', fail: 'Translation failed.' }
}

// Adds a "Translate" button to a form with multilingual fields. It fills only
// empty fields and saves nothing: the owner checks the text and presses Save.
export function addTranslateButton(form, restaurantId, lang) {
  const t = TEXT[lang] ?? TEXT.en
  const [name, description] = [...form.querySelectorAll('fieldset.i18n')].map((set) =>
    Object.fromEntries([...set.querySelectorAll('label.lang')].map((label) => [
      label.querySelector('span').textContent.toLowerCase(),
      label.querySelector('input, textarea')
    ])))
  if (!name) return

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'ghost'
  const caption = document.createElement('span')
  caption.textContent = t.go
  button.append(icon('globe'), caption)

  const status = document.createElement('p')
  status.className = 'muted'
  status.setAttribute('role', 'status')

  const read = (fields = {}) =>
    Object.fromEntries(Object.entries(fields).map(([code, control]) => [code, control.value.trim()]))

  button.addEventListener('click', async () => {
    const source = { name: read(name), description: read(description) }
    if (!Object.values(source.name).some(Boolean)) {
      status.textContent = t.empty
      return
    }

    // lock the whole form: saving during a translation would store half a dish
    const locked = [...form.querySelectorAll('button')]
    locked.forEach((entry) => { entry.disabled = true })
    caption.textContent = t.wait
    status.textContent = ''

    const { data, error } = await supabase.functions.invoke('translate', {
      body: { restaurantId, ...source }
    })

    locked.forEach((entry) => { entry.disabled = false })
    caption.textContent = t.go

    if (error) {
      console.error('Translation failed:', error)
      status.textContent = t.fail
      return
    }

    for (const [fields, values] of [[name, data.name], [description, data.description]]) {
      for (const [code, control] of Object.entries(fields ?? {})) {
        if (!control.value.trim() && values?.[code]) control.value = values[code]
      }
    }
    status.textContent = t.done
  })

  form.querySelector('.row').before(button, status)
}