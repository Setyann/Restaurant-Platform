// Build DOM nodes without innerHTML. Text always goes through textContent,
// so user or database values can never run as markup.
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value)
    } else if (key === 'href') {
      // only http(s), mailto:, tel: and relative links
      if (/^(https?:|mailto:|tel:|\/|#)/.test(String(value))) node.setAttribute('href', String(value))
    } else {
      node.setAttribute(key, String(value))
    }
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

export function clear(node) {
  node.replaceChildren()
}