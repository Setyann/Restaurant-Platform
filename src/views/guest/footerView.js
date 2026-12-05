import { el } from '../../ui/dom.js'
import { safeHttpsUrl, telHref, mailtoHref, visibleInfo } from '../../utils/footer.js'
import { footerText } from '../../utils/footerText.js'

// Guest footer: restaurant info and the platform line.
// Only filled-in fields are shown; links are re-checked before they become href.
export function renderFooter({ info, language, getLocalizedText }) {
  const data = visibleInfo(info)
  const t = (key) => footerText(language, key)
  const about = data.about ? getLocalizedText(data.about) : ''

  const facts = []
  if (data.address) facts.push({ key: 'address', text: data.address })
  if (data.hours) facts.push({ key: 'hours', text: data.hours })
  if (data.phone) facts.push({ key: 'phone', text: data.phone, href: telHref(data.phone) })
  if (data.email) facts.push({ key: 'email', text: data.email, href: mailtoHref(data.email) })
  if (data.website) {
    const href = safeHttpsUrl(data.website)
    if (href) facts.push({ key: 'website', text: data.website, href, external: true })
  }

  const factNodes = facts.map((fact) => el('div', {}, [
    el('dt', { text: t(fact.key) }),
    el('dd', {}, [
      fact.href
        ? el('a', {
            href: fact.href,
            text: fact.text,
            ...(fact.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})
          })
        : fact.text
    ])
  ]))

  const hasInfo = Boolean(about) || facts.length > 0

  return el('footer', { class: 'app-footer' }, [
    hasInfo
      ? el('div', { class: 'footer-block' }, [
          about ? el('h2', { class: 'footer-title', text: t('about') }) : null,
          about ? el('p', { class: 'footer-about', text: about }) : null,
          factNodes.length ? el('dl', { class: 'footer-facts' }, factNodes) : null
        ])
      : null,
    el('div', { class: 'footer-bottom' }, [el('span', { text: t('platform') })])
  ])
}