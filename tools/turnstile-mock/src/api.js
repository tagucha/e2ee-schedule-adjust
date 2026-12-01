const widgets = new Map()
let nextId = 0

window.turnstile = {
  render(container, options) {
    const parent = typeof container === "string" ? document.querySelector(container) : container
    const id = String(nextId++)
    const button = document.createElement("button")
    button.type = "button"
    button.textContent = "Verify (mock)"
    button.onclick = () => {
      button.disabled = true
      options.callback(`mock.${options.action}.${crypto.randomUUID()}`)
    }
    parent.append(button)
    widgets.set(id, button)
    return id
  },
  reset(id) {
    const button = widgets.get(id)
    if (button) button.disabled = false
  },
  remove(id) {
    widgets.get(id)?.remove()
    widgets.delete(id)
  },
}
