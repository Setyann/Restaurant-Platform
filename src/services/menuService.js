import { supabase } from './supabaseClient.js'
import { hasFeature } from '../utils/plans.js'

const EMPTY_MENU = { version: 0, categories: [], subcategories: [], items: [] }

// Loads the published menu from Supabase only. No local fallback: a failure
// is reported to the page, which shows a notice instead of stale data.
// Returns: { status: 'ok', plan, info, restaurant, menu }
//        | { status: 'not_found' }
//        | { status: 'error' }
export async function getMenu(slug) {
  if (!slug) return { status: 'not_found' }

  try {
    const { data: row, error: restaurantError } = await supabase
      .from('restaurants')
      .select('id, slug, name, description, primary_language, supported_languages, accent_color, plan, info')
      .eq('slug', slug)
      .maybeSingle()

    if (restaurantError) throw restaurantError
    if (!row) return { status: 'not_found' }

    const { data: publishedMenu, error: menuError } = await supabase
      .from('menus')
      .select('id, version')
      .eq('restaurant_id', row.id)
      .eq('status', 'published')
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (menuError) throw menuError

    // A restaurant without a published menu is valid: it shows the empty-menu notice.
    const menu = publishedMenu ? await loadMenuContent(publishedMenu) : EMPTY_MENU

    // statuses stay in the database, so moving back up restores them
    if (!hasFeature(row.plan, 'stockStatus')) {
      for (const item of menu.items) item.stockStatus = 'available'
    }

    return {
      status: 'ok',
      plan: row.plan ?? 'free',
      info: row.info ?? {},
      restaurant: {
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description ?? {},
        primaryLanguage: row.primary_language,
        supportedLanguages: hasFeature(row.plan, 'allLanguages') ? row.supported_languages : [row.primary_language],
        branding: { accentColor: row.accent_color }
      },
      menu
    }
  } catch (error) {
    console.error('Menu loading failed:', error)
    return { status: 'error' }
  }
}

async function loadMenuContent(publishedMenu) {
  const menuId = publishedMenu.id

  const [categoriesResult, subcategoriesResult, itemsResult, variantsResult] = await Promise.all([
    supabase
      .from('categories')
      .select('id, source_id, name, sort_order')
      .eq('menu_id', menuId)
      .order('sort_order'),

    supabase
      .from('subcategories')
      .select('id, source_id, category_id, name, sort_order')
      .eq('menu_id', menuId)
      .order('sort_order'),

    supabase
      .from('menu_items')
      .select('id, source_id, category_id, subcategory_id, name, description, price, currency, image, is_available, stock_status, sort_order')
      .eq('menu_id', menuId)
      .order('sort_order'),

    supabase
      .from('item_variants')
      .select('id, source_id, item_id, name, price, currency, sort_order')
      .eq('menu_id', menuId)
      .order('sort_order')
  ])

  for (const result of [categoriesResult, subcategoriesResult, itemsResult, variantsResult]) {
    if (result.error) throw result.error
  }

  const categoryRows = categoriesResult.data
  const subcategoryRows = subcategoriesResult.data
  const itemRows = itemsResult.data
  const variantRows = variantsResult.data

  const categories = categoryRows.map((category) => ({
    id: category.source_id,
    name: category.name,
    sortOrder: category.sort_order
  }))

  const subcategories = subcategoryRows.map((subcategory) => ({
    id: subcategory.source_id,
    parentCategoryId: categoryRows.find((category) => category.id === subcategory.category_id)?.source_id,
    name: subcategory.name,
    sortOrder: subcategory.sort_order
  }))

  const items = itemRows.map((item) => ({
    id: item.source_id,
    categoryId: categoryRows.find((category) => category.id === item.category_id)?.source_id,
    subcategoryId: subcategoryRows.find((subcategory) => subcategory.id === item.subcategory_id)?.source_id ?? null,
    name: item.name,
    description: item.description,
    ...(item.price !== null ? { price: Number(item.price) } : {}),
    currency: item.currency,
    image: item.image,
    isAvailable: item.is_available,
    stockStatus: item.stock_status,
    sortOrder: item.sort_order,
    variants: variantRows
      .filter((variant) => variant.item_id === item.id)
      .map((variant) => ({
        id: variant.source_id,
        name: variant.name,
        price: Number(variant.price),
        currency: variant.currency,
        sortOrder: variant.sort_order
      }))
  }))

  return { version: publishedMenu.version ?? 1, categories, subcategories, items }
}