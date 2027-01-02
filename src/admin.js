import './admin.css'
import { supabase } from './services/supabaseClient.js'
import {
  LANGUAGES, buildI18n, newSourceId, parsePrice, normalizeCurrency
} from './utils/i18n.js'
import { icon } from './ui/icon.js'
import { stockPanel } from './ui/stockPanel.js'
import { loadOrders, ordersView } from './views/admin/ordersView.js'
import { ADMIN_TEXT, ADMIN_LANGS } from './utils/adminText.js'
import { addTranslateButton } from './ui/aiTranslate.js'
import { PLANS, normalizePlan, hasFeature } from './utils/plans.js'

const slug = new URLSearchParams(window.location.search).get('restaurant') || 'demo'
const $ = (selector) => document.querySelector(selector)

// ---------- language ----------

const LANG_KEY = 'admin-language'
const LOCALES = { hy: 'hy-AM', ru: 'ru-RU', en: 'en-GB' }
let lang = 'ru'
try {
  const saved = localStorage.getItem(LANG_KEY)
  if (ADMIN_LANGS.includes(saved)) lang = saved
} catch { /* storage unavailable */ }

const t = (key) => ADMIN_TEXT[lang][key] ?? ADMIN_TEXT.en[key] ?? key
// Sign-in and 2FA screens are always in English.
const en = (key) => ADMIN_TEXT.en[key] ?? key

let restaurant = null
let user = null
let ordersStatus = 'all'
let currentTab = 'menu'
let mfaFactorId = null
let mfaMode = 'verify'
let menuId = null
let hasChanges = false
let lastSavedKey = null
let data = { categories: [], subcategories: [], items: [], variants: [] }

// ---------- tiny DOM helper: everything is built with textContent ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)

  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === null || value === undefined) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = String(value)
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : value)
  }

  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }

  return node
}

// replaceChildren/append stringify arrays, so lists must be flattened first
function fill(box, ...children) {
  box.replaceChildren(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false))
}

// Button content: an icon followed by a text label.
function withIcon(name, text) {
  return [icon(name), el('span', { text })]
}

const label = (value) => value?.[lang] || value?.ru || value?.en || value?.hy || '—'
const bySort = (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)

// ---------- messages ----------

// Order matters: 'user_not_found' must be checked before 'not_found'.
const ERROR_KEYS = {
  name_required: 'errName',
  too_long: 'errTooLong',
  bad_price: 'errPrice',
  bad_currency: 'errCurrency',
  bad_number: 'errNumber',
  forbidden: 'errForbidden',
  not_allowed: 'errNotAllowed',
  user_not_found: 'errNoAccount',
  already_member: 'errAlreadyMember',
  not_found: 'errNotFound',
  invalid_info: 'errInvalidInfo'
}

const UNKNOWN_ERROR = {
  hy: 'Գործողությունը չհաջողվեց։ Փորձեք նորից։',
  ru: 'Действие не удалось. Попробуйте ещё раз.',
  en: 'The action failed. Please try again.'
}

const LIMIT_TEXT = {
  item_limit: {
    hy: 'Free սակագնում առավելագույնը 15 ուտեստ է։ Lite-ում սահմանափակում չկա։',
    ru: 'На Free можно не больше 15 блюд. В Lite без ограничений.',
    en: 'Free allows up to 15 dishes. Lite has no limit.'
  },
  plan_feature: {
    hy: 'Այս հնարավորությունը հասանելի է Lite սակագնից։',
    ru: 'Эта функция доступна с тарифа Lite.',
    en: 'This feature starts with the Lite plan.'
  }
}

function explain(error) {
  const limit = Object.keys(LIMIT_TEXT).find((key) => String(error?.message).includes(key))
  if (limit) return LIMIT_TEXT[limit][lang]

  const text = String(error?.message ?? '')
  const known = Object.keys(ERROR_KEYS).find((key) => text.includes(key))
  if (known) return t(ERROR_KEYS[known])
  if (error?.code === '42501' || /row-level security|permission denied/i.test(text)) return t('errForbidden')
  if (error?.code === '23505') return t('errExists')
  if (error?.code === '23503') return t('errRelated')
  if (error?.code === '23514') return t('errValidation')
  return UNKNOWN_ERROR[lang]
}

let noticeTimer = null

function notify(message, isError = false) {
  const box = $('#notice')
  box.replaceChildren(icon(isError ? 'circle-xmark' : 'circle-check'), el('span', { text: message }))
  box.className = isError ? 'notice error' : 'notice'
  box.hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { box.hidden = true }, 5000)
}

// Opens the saved block and gives it a green frame for a few seconds.
function highlight(key) {
  const node = document.querySelector(`details[data-key="${CSS.escape(key)}"]`)
  if (!node) return
  node.open = true
  node.classList.add('just-saved')
  setTimeout(() => node.classList.remove('just-saved'), 4000)
}

async function act(task, successKey) {
  try {
    await task()
    if (successKey) notify(t(successKey))
  } catch (error) {
    console.error(error)
    notify(explain(error), true)
  }
}

const BUSY_TEXT = {
  save: { hy: 'Պահպանվում է…', ru: 'Сохраняю…', en: 'Saving…' },
  remove: { hy: 'Ջնջվում է…', ru: 'Удаляю…', en: 'Deleting…' }
}

// Runs one action per form: the pressed button shows a spinner and every button
// of the form is locked, so a second click cannot create or delete twice.
async function busy(form, button, kind, task) {
  if (form.dataset.busy) return
  form.dataset.busy = 'true'

  const buttons = [...form.querySelectorAll('button')]
  const content = [...button.childNodes]
  buttons.forEach((entry) => { entry.disabled = true })
  button.replaceChildren(icon('spinner', { spin: true }), el('span', { text: BUSY_TEXT[kind][lang] }))

  try {
    await task()
  } finally {
    delete form.dataset.busy
    button.replaceChildren(...content)
    buttons.forEach((entry) => { entry.disabled = false })
  }
}

// ---------- database helpers (RLS hides rows => 0 rows, not an error, so we check) ----------

async function insertRow(table, prefix, payload) {
  const { data: rows, error } = await supabase
    .from(table)
    .insert({ menu_id: menuId, source_id: newSourceId(prefix), ...payload })
    .select('id')
  if (error) throw error
  if (!rows?.length) throw new Error('forbidden')
}

async function updateRow(table, id, payload) {
  const { data: rows, error } = await supabase.from(table).update(payload).eq('id', id).select('id')
  if (error) throw error
  if (!rows?.length) throw new Error('forbidden')
}

async function deleteRow(table, id) {
  const { data: rows, error } = await supabase.from(table).delete().eq('id', id).select('id')
  if (error) throw error
  if (!rows?.length) throw new Error('forbidden')
}

// ---------- generic form ----------

function i18nField(title, value, multiline) {
  const inputs = LANGUAGES.map((language) => ({
    language,
    control: multiline
      ? el('textarea', { rows: 2, maxlength: 1500 }, value?.[language] ?? '')
      : el('input', { type: 'text', maxlength: 300, value: value?.[language] ?? '' })
  }))

  return {
    node: el('fieldset', { class: 'i18n' }, el('legend', {}, title),
      inputs.map(({ language, control }) =>
        el('label', { class: 'lang' }, el('span', {}, language.toUpperCase()), control))),
    read: () => Object.fromEntries(inputs.map(({ language, control }) => [language, control.value]))
  }
}

function buildForm(spec, { onSave, onDelete, saveLabel = t('save'), deleteText }) {
  const readers = []
  const form = el('form', { class: 'entity-form' })

  for (const field of spec) {
    if (field.kind === 'i18n' || field.kind === 'i18n-long') {
      const long = field.kind === 'i18n-long'
      const part = i18nField(field.label, field.value, long)
      form.append(part.node)
      readers.push([field.key, () => buildI18n(part.read(), {
        required: field.required, maxLength: long ? 1500 : 300
      })])
    } else if (field.kind === 'select') {
      const control = el('select', {}, field.options.map((option) =>
        el('option', { value: option.value, selected: String(option.value) === String(field.value ?? '') }, option.label)))
      form.append(el('label', { class: 'field' }, el('span', {}, field.label), control))
      readers.push([field.key, () => control.value || null])
    } else {
      const control = el('input', {
        type: 'text', maxlength: field.maxLength ?? 20, value: field.value ?? '',
        placeholder: field.placeholder
      })
      form.append(el('label', { class: 'field' }, el('span', {}, field.label), control))

      if (field.kind === 'price') readers.push([field.key, () => parsePrice(control.value)])
      else if (field.kind === 'currency') readers.push([field.key, () => normalizeCurrency(control.value)])
      else if (field.kind === 'text') readers.push([field.key, () => control.value.trim()])
      else readers.push([field.key, () => {
        const number = Number.parseInt(control.value || '0', 10)
        if (!Number.isFinite(number) || number < 0 || number > 100000) throw new Error('bad_number')
        return number
      }])
    }
  }

  const buttons = el('div', { class: 'row' },
    el('button', { type: 'submit', class: 'primary' }, withIcon('circle-check', saveLabel)))

  if (onDelete) {
    buttons.append(el('button', {
      type: 'button',
      class: 'danger',
      onclick: (event) => {
        const button = event.currentTarget
        if (window.confirm(deleteText)) busy(form, button, 'remove', () => act(onDelete, 'deleted'))
      }
    }, withIcon('trash', t('delete'))))
  }

  form.append(buttons)
  if (restaurant?.plan === 'standard' && spec.some((f) => f.kind === 'i18n')) {
    addTranslateButton(form, restaurant.id, lang)
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    busy(form, buttons.querySelector('[type="submit"]'), 'save', () => act(async () => {
      const payload = {}
      for (const [key, read] of readers) payload[key] = read()
      await onSave(payload)
    }, 'saved'))
  })

  return form
}

function section(key, title, ...body) {
  return el('details', { class: 'entity', 'data-key': key },
    el('summary', {}, title), el('div', { class: 'body' }, body))
}

// ---------- menu editor ----------

async function loadRows(id) {
  const query = (table, columns) => supabase.from(table).select(columns).eq('menu_id', id)
  const results = await Promise.all([
    query('categories', 'id, source_id, name, sort_order'),
    query('subcategories', 'id, source_id, category_id, name, sort_order'),
    query('menu_items', 'id, source_id, category_id, subcategory_id, name, description, price, currency, is_available, stock_status, sort_order'),
    query('item_variants', 'id, source_id, item_id, name, price, currency, sort_order')
  ])

  for (const result of results) if (result.error) throw result.error

  const [categories, subcategories, items, variants] = results.map((result) => result.data)
  return { categories, subcategories, items, variants }
}

// The content of a menu without database ids, so a draft and the published
// menu can be compared. Parents are referenced by source_id.
function menuSignature({ categories, subcategories, items, variants }) {
  const refs = (rows) => new Map(rows.map((row) => [row.id, row.source_id ?? JSON.stringify(row.name)]))
  const category = refs(categories)
  const subcategory = refs(subcategories)
  const item = refs(items)

  const lines = [
    ...categories.map((r) => ['c', r.source_id, r.name, r.sort_order]),
    ...subcategories.map((r) => ['s', r.source_id, category.get(r.category_id), r.name, r.sort_order]),
    ...items.map((r) => ['i', r.source_id, category.get(r.category_id), subcategory.get(r.subcategory_id),
      r.name, r.description, r.price, r.currency, r.stock_status, r.sort_order]),
    ...variants.map((r) => ['v', r.source_id, item.get(r.item_id), r.name, r.price, r.currency, r.sort_order])
  ]

  return lines.map((line) => JSON.stringify(line)).sort().join('\n')
}

// Owners work on the draft. If there is no draft yet, a copy of the published
// menu is made, so the owner starts from the current menu, not from zero.
async function loadMenu() {
  const { data: draftId, error: draftError } = await supabase.rpc('copy_menu_to_draft', {
    p_restaurant: restaurant.id
  })
  if (draftError) throw draftError

  menuId = draftId ?? null

  if (!menuId) {
    data = { categories: [], subcategories: [], items: [], variants: [] }
    return
  }

  const { data: live, error } = await supabase
    .from('menus').select('id, version')
    .eq('restaurant_id', restaurant.id).eq('status', 'published')
    .order('version', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error

  restaurant.published_version = live?.version ?? null

  const [draft, published] = await Promise.all([loadRows(menuId), live ? loadRows(live.id) : null])
  data = draft
  hasChanges = !published || menuSignature(draft) !== menuSignature(published)
}

async function refreshMenu() {
  await loadMenu()
  renderMenu()
}

function itemFields(item, subcategoryId, subs) {
  return [
    { key: 'name', kind: 'i18n', label: t('labelName'), value: item?.name, required: true },
    { key: 'description', kind: 'i18n-long', label: t('labelDescription'), value: item?.description },
    { key: 'price', kind: 'price', label: t('labelPriceVariants'), value: item?.price },
    { key: 'currency', kind: 'currency', label: t('labelCurrency'), value: item?.currency ?? 'AMD' },
    ...(subs ? [{
      key: 'subcategory_id', kind: 'select', label: t('labelSubcategory'), value: item?.subcategory_id ?? subcategoryId ?? '',
      options: [{ value: '', label: t('noSubcategory') }, ...subs.map((s) => ({ value: s.id, label: label(s.name) }))]
    }] : []),
    ...(hasFeature(restaurant.plan, 'stockStatus') ? [{
      key: 'stock_status', kind: 'select', label: t('labelStatus'),
      value: item?.stock_status ?? 'available',
      options: [
        { value: 'available', label: t('stAvailable') },
        { value: 'low', label: t('stLow') },
        { value: 'out', label: t('stOut') }
      ]
    }] : []),
    { key: 'sort_order', kind: 'number', label: t('labelOrder'), value: item?.sort_order ?? 0 }
  ]
}

function variantBlock(item, variant) {
  return el('div', { class: 'variant' }, buildForm([
    { key: 'name', kind: 'i18n', label: t('labelVariantName'), value: variant?.name, required: true },
    { key: 'price', kind: 'price', label: t('labelPrice'), value: variant?.price },
    { key: 'currency', kind: 'currency', label: t('labelCurrency'), value: variant?.currency ?? item.currency ?? 'AMD' },
    { key: 'sort_order', kind: 'number', label: t('labelOrder'), value: variant?.sort_order ?? 0 }
  ], {
    saveLabel: variant ? t('saveVariant') : t('addVariant'),
    onSave: async (payload) => {
      if (payload.price === null) throw new Error('bad_price')
      if (variant) await updateRow('item_variants', variant.id, payload)
      else await insertRow('item_variants', 'v', { item_id: item.id, ...payload })
      await refreshMenu()
    },
    onDelete: variant ? async () => { await deleteRow('item_variants', variant.id); await refreshMenu() } : null,
    deleteText: t('confirmDeleteVariant')
  }))
}

function itemBlock(item, subs) {
  const variants = data.variants.filter((v) => v.item_id === item.id).sort(bySort)
  const price = variants.length ? `${variants.length} ${t('variantsCount')}` : (item.price ?? '—')

  const summary = el('span', {}, `${label(item.name)} · ${price} ${item.currency ?? ''}`,
    item.stock_status === 'available'
      ? null
      : el('span', { class: 'badge' }, t(item.stock_status === 'low' ? 'badgeLow' : 'badgeOut')))

  return el('details', { class: 'entity', 'data-key': `i:${item.id}` },
    el('summary', {}, summary),
    el('div', { class: 'body' },
      buildForm(itemFields(item, null, subs), {
        onSave: async (payload) => {
          lastSavedKey = `i:${item.id}`
          await updateRow('menu_items', item.id, { ...payload, is_available: payload.stock_status !== 'out' })
          await refreshMenu()
        },
        onDelete: async () => { await deleteRow('menu_items', item.id); await refreshMenu() },
        deleteText: t('confirmDeleteDish')
      }),
      el('h4', {}, t('variantsHeader')),
      variants.map((variant) => variantBlock(item, variant)),
      section(`av:${item.id}`, `＋ ${t('addVariant')}`, variantBlock(item, null))
    ))
}

function categoryBlock(category) {
  const subs = data.subcategories.filter((s) => s.category_id === category.id).sort(bySort)
  const items = data.items.filter((i) => i.category_id === category.id).sort(bySort)

  const addItem = (subcategoryId) => section(`ai:${category.id}:${subcategoryId ?? ''}`, `＋ ${t('addDish')}`,
    buildForm(itemFields(null, subcategoryId, null), {
      saveLabel: t('addDish'),
      onSave: async (payload) => {
        await insertRow('menu_items', 'i', {
          category_id: category.id, subcategory_id: subcategoryId,
          ...payload, is_available: payload.stock_status !== 'out'
        })
        await refreshMenu()
      }
    }))

  return section(`c:${category.id}`, label(category.name),
    buildForm([
      { key: 'name', kind: 'i18n', label: t('labelCategoryName'), value: category.name, required: true },
      { key: 'sort_order', kind: 'number', label: t('labelOrder'), value: category.sort_order ?? 0 }
    ], {
      saveLabel: t('saveCategory'),
      onSave: async (payload) => { await updateRow('categories', category.id, payload); await refreshMenu() },
      onDelete: async () => { await deleteRow('categories', category.id); await refreshMenu() },
      deleteText: t('confirmDeleteCategory')
    }),
    el('h4', {}, t('dishesHeader')),
    items.filter((i) => !i.subcategory_id).map((i) => itemBlock(i, subs)),
    addItem(null),
    subs.map((sub) => section(`s:${sub.id}`, `↳ ${label(sub.name)}`,
      buildForm([
        { key: 'name', kind: 'i18n', label: t('labelSubcategoryName'), value: sub.name, required: true },
        { key: 'sort_order', kind: 'number', label: t('labelOrder'), value: sub.sort_order ?? 0 }
      ], {
        saveLabel: t('saveSubcategory'),
        onSave: async (payload) => { await updateRow('subcategories', sub.id, payload); await refreshMenu() },
        onDelete: async () => { await deleteRow('subcategories', sub.id); await refreshMenu() },
        deleteText: t('confirmDeleteSubcategory')
      }),
      items.filter((i) => i.subcategory_id === sub.id).map((i) => itemBlock(i, subs)),
      addItem(sub.id)
    )),
    section(`as:${category.id}`, `＋ ${t('addSubcategory')}`,
      buildForm([
        { key: 'name', kind: 'i18n', label: t('labelSubcategoryName'), required: true },
        { key: 'sort_order', kind: 'number', label: t('labelOrder'), value: subs.length }
      ], {
        saveLabel: t('addSubcategory'),
        onSave: async (payload) => {
          await insertRow('subcategories', 's', { category_id: category.id, ...payload })
          await refreshMenu()
        }
      }))
  )
}

async function publishDraft() {
  if (!menuId) return

  const text = restaurant.published_version != null ? t('publishConfirmReplace') : t('publishConfirmNew')
  if (!window.confirm(text)) return

  await act(async () => {
    const { error } = await supabase.rpc('publish_menu', { p_menu_id: menuId })
    if (error) throw error
    await refreshMenu()
  }, 'menuPublished')
}

function renderMenu() {
  const box = $('#tab-menu')
  const open = new Set(
    [...box.querySelectorAll('details[open][data-key]')].map((node) => node.dataset.key))

  if (!menuId) {
    fill(box, el('p', { class: 'empty' }, t('menuNotOpened')))
    return
  }

  const status = restaurant.published_version == null
    ? t('statusNotPublished')
    : t(hasChanges ? 'statusDiffers' : 'statusPublished')

  fill(
    box,
    el('div', { class: 'publish-bar' },
      el('p', { class: 'muted' }, status),
      el('button', { type: 'button', class: 'primary', onclick: publishDraft },
        withIcon('circle-check', t('publishMenu')))),
    section('add-category', `＋ ${t('addCategory')}`,
      buildForm([
        { key: 'name', kind: 'i18n', label: t('labelCategoryName'), required: true },
        { key: 'sort_order', kind: 'number', label: t('labelOrder'), value: data.categories.length }
      ], {
        saveLabel: t('addCategory'),
        onSave: async (payload) => { await insertRow('categories', 'c', payload); await refreshMenu() }
      })),
    data.categories.sort(bySort).map(categoryBlock)
  )

  if (hasFeature(restaurant.plan, 'stockStatus')) {
    box.prepend(stockPanel(restaurant.id, () => lang))
  }

  box.querySelectorAll('details[data-key]').forEach((node) => {
    if (open.has(node.dataset.key)) node.open = true
  })

  if (lastSavedKey) {
    highlight(lastSavedKey)
    lastSavedKey = null
  }
}

// ---------- restaurant info (shown in the guest footer) ----------

function renderInfo() {
  const info = restaurant.info ?? {}

  const details = section('info-form', t('infoDetails'), buildForm([
    { key: 'about', kind: 'i18n-long', label: t('labelAbout'), value: info.about },
    { key: 'address', kind: 'text', label: t('labelAddress'), value: info.address, maxLength: 200 },
    { key: 'hours', kind: 'text', label: t('labelHours'), value: info.hours, maxLength: 200 },
    { key: 'phone', kind: 'text', label: t('labelPhone'), value: info.phone, maxLength: 25, placeholder: '+374 10 123456' },
    { key: 'email', kind: 'text', label: t('labelContactEmail'), value: info.email, maxLength: 120 },
    { key: 'website', kind: 'text', label: t('labelWebsite'), value: info.website, maxLength: 200, placeholder: 'https://' }
  ], {
    saveLabel: t('saveDetails'),
    onSave: async (payload) => {
      const { error } = await supabase.rpc('update_restaurant_info', {
        p_restaurant: restaurant.id, p_info: payload
      })
      if (error) throw error
      restaurant.info = payload
    }
  }))
  details.open = true

  fill($('#tab-info'), el('p', { class: 'muted' }, t('infoHint')), details)
}

// ---------- tables & QR links ----------

function tableLink(token) {
  const url = new URL('./', window.location.href)
  url.searchParams.set('restaurant', restaurant.slug)
  url.searchParams.set('t', token)
  return url.href
}

async function renderTables() {
  const box = $('#tab-tables')
  const { data: rows, error } = await supabase
    .from('restaurant_tables').select('id, label, token').eq('restaurant_id', restaurant.id).order('label')
  if (error) throw error

  const addForm = el('form', { class: 'inline-form' },
    el('input', { type: 'text', maxlength: 20, placeholder: t('tableNamePlaceholder'), 'aria-label': t('tableNameAria'), required: true }),
    el('button', { type: 'submit', class: 'primary' }, withIcon('plus', t('addTable'))))

  addForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const input = addForm.querySelector('input')
    act(async () => {
      const { data: created, error: insertError } = await supabase
        .from('restaurant_tables').insert({ restaurant_id: restaurant.id, label: input.value.trim() }).select('id')
      if (insertError) throw insertError
      if (!created?.length) throw new Error('forbidden')
      await renderTables()
    }, 'tableAdded')
  })

  fill(
    box,
    addForm,
    el('p', { class: 'muted' }, t('tablesHint')),
    rows.length ? rows.map((row) => {
      const link = el('input', { type: 'text', readonly: true, value: tableLink(row.token), 'aria-label': `${t('linkAria')} ${row.label}` })
      return el('div', { class: 'table-row' },
        el('strong', {}, row.label), link,
        el('button', {
          type: 'button', class: 'ghost',
          onclick: async () => {
            try { await navigator.clipboard.writeText(link.value); notify(t('linkCopied')) }
            catch { link.select(); notify(t('copyManually'), true) }
          }
        }, withIcon('copy', t('copy'))),
        el('button', {
          type: 'button', class: 'ghost',
          onclick: () => {
            if (window.confirm(t('confirmNewCode'))) {
              act(async () => {
                const { error: rotateError } = await supabase.rpc('rotate_table_token', { p_table: row.id })
                if (rotateError) throw rotateError
                await renderTables()
              }, 'codeUpdated')
            }
          }
        }, withIcon('rotate', t('newCode'))),
        el('button', {
          type: 'button', class: 'danger',
          onclick: () => {
            if (window.confirm(`${t('confirmDeleteTable')} ${row.label}?`)) {
              act(async () => { await deleteRow('restaurant_tables', row.id); await renderTables() }, 'tableDeleted')
            }
          }
        }, withIcon('trash', t('delete'))))
    }) : el('p', { class: 'empty' }, t('noTables')))
}

// ---------- staff ----------

async function renderStaff() {
  const box = $('#tab-staff')
  const { data: rows, error } = await supabase.rpc('list_staff', { p_restaurant: restaurant.id })
  if (error) throw error

  const addForm = el('form', { class: 'inline-form' },
    el('input', { type: 'email', placeholder: t('staffEmailPlaceholder'), 'aria-label': t('staffEmailAria'), required: true }),
    el('button', { type: 'submit', class: 'primary' }, withIcon('plus', t('add'))))

  addForm.addEventListener('submit', (event) => {
    event.preventDefault()
    act(async () => {
      const { error: addError } = await supabase.rpc('add_staff', {
        p_restaurant: restaurant.id, p_email: addForm.querySelector('input').value
      })
      if (addError) throw addError
      await renderStaff()
    }, 'staffAdded')
  })

  fill(
    box,
    el('p', { class: 'muted' }, t('staffHint')),
    addForm,
    rows.map((row) => el('div', { class: 'list-row' },
      el('span', {}, row.email),
      el('span', { class: 'badge' }, t(row.role === 'owner' ? 'roleOwner' : 'roleStaff')),
      row.role === 'staff'
        ? el('button', {
          type: 'button', class: 'danger',
          onclick: () => {
            if (window.confirm(`${t('confirmRemove')} ${row.email}?`)) {
              act(async () => {
                const { error: removeError } = await supabase.rpc('remove_staff', {
                  p_restaurant: restaurant.id, p_user: row.user_id
                })
                if (removeError) throw removeError
                await renderStaff()
              }, 'accessRemoved')
            }
          }
        }, withIcon('trash', t('remove')))
        : el('span', {})))
  )
}

// ---------- change log ----------

async function renderLog() {
  const box = $('#tab-log')
  const { data: rows, error } = await supabase
    .from('menu_audit').select('id, user_id, table_name, action, created_at, old_row, new_row')
    .eq('restaurant_id', restaurant.id).order('created_at', { ascending: false }).limit(50)
  if (error) throw error

  const ACTIONS = { INSERT: 'actAdded', UPDATE: 'actChanged', DELETE: 'actDeleted' }
  const TABLES = {
    categories: 'logCategory', subcategories: 'logSubcategory', menu_items: 'logDish',
    item_variants: 'logVariant', restaurant_tables: 'logTable', restaurant_members: 'logStaff'
  }

  fill(
    box,
    el('p', { class: 'muted' }, t('logHint')),
    rows.length ? rows.map((row) => {
      const record = row.new_row ?? row.old_row ?? {}
      const title = label(record.name) !== '—' ? label(record.name) : (record.label ?? '')
      const who = row.user_id === user.id ? t('you') : (row.user_id ? row.user_id.slice(0, 8) : t('platform'))

      return el('div', { class: 'log-row' },
        el('span', { class: 'muted' }, [icon('clock'), el('span', { text: new Date(row.created_at).toLocaleString(LOCALES[lang]) })]),
        el('span', {}, `${t(TABLES[row.table_name] ?? row.table_name)}: ${t(ACTIONS[row.action] ?? row.action)}`),
        el('strong', {}, title),
        el('span', { class: 'muted' }, [icon('user'), el('span', { text: who })]))
    }) : el('p', { class: 'empty' }, t('noChanges')))
}

// ---------- security ----------

function renderSecurity() {
  const plan = PLANS[normalizePlan(restaurant.plan)].label

  fill(
    $('#tab-security'),
    el('p', {}, [icon('gear'), el('span', { text: `${t('planLabel')}: ${plan} ${t('planNote')}` })]),
    el('p', {}, [icon('shield-halved'), el('span', { text: t(restaurant.require_mfa ? 'mfaOn' : 'mfaOff') })]),
    el('ul', { class: 'tips' }, ['tip1', 'tip2', 'tip3', 'tip4'].map((key) => el('li', {}, t(key)))))
}

async function renderOrdersTab() {
  const box = $('#tab-orders')
  const orders = await loadOrders(supabase, restaurant.id, ordersStatus)

  fill(box, ordersView({
    orders,
    status: ordersStatus,
    t,
    lang,
    locale: LOCALES[lang],
    onStatus: (value) => {
      ordersStatus = value
      openTab('orders')
    }
  }))
}

// ---------- tabs ----------

const TABS = {
  menu: { icon: 'utensils', text: 'tabMenu' },
  orders: { icon: 'receipt', text: 'tabOrders' },
  info: { icon: 'circle-info', text: 'tabInfo' },
  tables: { icon: 'table', text: 'tabTables' },
  staff: { icon: 'user', text: 'tabStaff' },
  log: { icon: 'chart-line', text: 'tabLog' },
  security: { icon: 'shield-halved', text: 'tabSecurity' }
}

const loaders = {
  menu: async () => { await loadMenu(); renderMenu() },
  info: async () => renderInfo(),
  tables: renderTables,
  staff: renderStaff,
  log: renderLog,
  security: async () => renderSecurity(),
  orders: renderOrdersTab
}

async function openTab(name) {
  currentTab = name
  document.querySelectorAll('.tabs button').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === name)
  })
  document.querySelectorAll('.tab').forEach((tab) => { tab.hidden = tab.id !== `tab-${name}` })

  try {
    await loaders[name]()
  } catch (error) {
    console.error(error)
    notify(explain(error), true)
  }
}

function decorateTabs() {
  document.querySelectorAll('.tabs button').forEach((button) => {
    const tab = TABS[button.dataset.tab]
    button.replaceChildren(icon(tab.icon), el('span', { text: t(tab.text) }))
  })
}

// ---------- static texts and language switch ----------

function setPanelHeader() {
  if (!restaurant || !user) return
  $('#panel-title').textContent = `${t('panelTitle')} · ${restaurant.slug}`
  $('#panel-meta').textContent = `${user.email} · ${PLANS[normalizePlan(restaurant.plan)].label}`
}

// Texts that come from admin.html or stay on screen between renders.
function applyStatic() {
  document.documentElement.lang = lang
  document.title = t('panelTitle')

  $('#logout').textContent = t('signOut')

  document.querySelectorAll('.lang-switch button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.lang === lang))
  })

  decorateTabs()
  setPanelHeader()
}

async function setLanguage(next) {
  if (next === lang) return
  lang = next
  try { localStorage.setItem(LANG_KEY, lang) } catch { /* ignore */ }

  applyStatic()
  if (!$('#panel-view').hidden) await openTab(currentTab)
}

function languageSwitch() {
  return el('div', { class: 'lang-switch', role: 'group', 'aria-label': 'Language' },
    ADMIN_LANGS.map((code) => el('button', {
      type: 'button', 'data-lang': code, onclick: () => setLanguage(code)
    }, code.toUpperCase())))
}

// ---------- screens & authentication ----------

function show(view) {
  for (const id of ['login-view', 'mfa-view', 'panel-view']) $(`#${id}`).hidden = id !== view
}

function showLogin(key = '') {
  show('login-view')
  $('#login-status').textContent = key ? en(key) : ''
}

async function showPanel() {
  show('panel-view')
  setPanelHeader()
  await openTab('menu')
}

async function startMfa(mode) {
  show('mfa-view')
  mfaMode = mode
  $('#mfa-status').textContent = ''
  $('#mfa-code').value = ''
  $('#mfa-enroll').hidden = mode !== 'enroll'
  $('#mfa-text').textContent = en(mode === 'enroll' ? 'mfaEnrollText' : 'mfaVerifyText')

  if (mode === 'verify') return

  const { data: factors } = await supabase.auth.mfa.listFactors()
  for (const factor of factors?.all ?? []) {
    if (factor.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: factor.id })
  }

  const { data: enrolled, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Admin panel' })
  if (error) {
    $('#mfa-status').textContent = en('mfaSetupFailed')
    return
  }

  mfaFactorId = enrolled.id
  $('#mfa-qr').src = enrolled.totp.qr_code
  $('#mfa-secret').textContent = enrolled.totp.secret
}

async function afterAuth(sessionUser) {
  user = sessionUser

  const { data: found, error } = await supabase
    .from('restaurants').select('id, slug, plan, require_mfa, info').eq('slug', slug).maybeSingle()
  if (error || !found) return showLogin('notFound')

  const { data: membership } = await supabase
    .from('restaurant_members').select('role').eq('restaurant_id', found.id).eq('user_id', user.id).maybeSingle()

  if (!membership) {
    await supabase.auth.signOut()
    return showLogin('noAccess')
  }
  if (membership.role !== 'owner') {
    await supabase.auth.signOut()
    return showLogin('ownerOnly')
  }

  restaurant = found

  if (restaurant.require_mfa) {
    const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()

    if (level?.currentLevel !== 'aal2') {
      return startMfa(level?.nextLevel === 'aal2' ? 'verify' : 'enroll')
    }
  }

  await showPanel()
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const submit = event.currentTarget.querySelector('button[type="submit"]')
  submit.disabled = true
  $('#login-status').textContent = en('signingIn')

  try {
    const { data: session, error } = await supabase.auth.signInWithPassword({
      email: $('#email').value.trim(),
      password: $('#password').value
    })
    if (error) throw error
    $('#password').value = ''
    await afterAuth(session.user)
  } catch (error) {
    console.error('Login failed:', error)
    showLogin('signInFailed')
  } finally {
    submit.disabled = false
  }
})

$('#mfa-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const submit = event.currentTarget.querySelector('button[type="submit"]')
  submit.disabled = true

  try {
    let factorId = mfaFactorId
    if (mfaMode === 'verify') {
      const { data: factors, error: listError } = await supabase.auth.mfa.listFactors()
      if (listError) throw listError
      factorId = factors?.totp?.[0]?.id
      // no verified factor to check the code against: set one up instead
      if (!factorId) return await startMfa('enroll')
    }

    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: $('#mfa-code').value.trim() })
    if (error) throw error
    await afterAuth(user)
  } catch (error) {
    console.error('2FA failed:', error)
    $('#mfa-status').textContent = en('mfaWrong')
  } finally {
    submit.disabled = false
  }
})

async function logout() {
  await supabase.auth.signOut()
  user = null
  restaurant = null
  showLogin('signedOut')
}

$('#logout').addEventListener('click', logout)
$('#mfa-logout').addEventListener('click', logout)

document.querySelectorAll('.tabs button').forEach((button) => {
  button.addEventListener('click', () => openTab(button.dataset.tab))
})

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' && !$('#panel-view').hidden) showLogin()
})

$('#logout').before(languageSwitch())
applyStatic()

const { data: sessionData } = await supabase.auth.getSession()

if (sessionData?.session?.user) await afterAuth(sessionData.session.user)
else showLogin()