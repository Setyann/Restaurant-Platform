// Plain text in the chosen language, with fallbacks. No HTML escaping here:
// the view inserts it with textContent, which is already safe.
export function localizedText(value, language, fallbackLanguage) {
  if (!value || typeof value !== 'object') return ''

  return value[language] || value[fallbackLanguage] || value.ru || value.en || value.hy || ''
}