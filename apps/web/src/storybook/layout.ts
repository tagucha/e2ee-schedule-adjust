const tolerance = 1

const horizontalRegion = (element: HTMLElement, style: CSSStyleDeclaration) =>
  !element.matches("dialog, body, html") && ["auto", "scroll"].includes(style.overflowX)

const outside = (rect: DOMRect, left: number, right: number) =>
  rect.left < left - tolerance || rect.right > right + tolerance

/** Checks the viewport and every visible box, stopping at intentional horizontal scroll regions. */
export function assertNoOverflow(root: HTMLElement) {
  const document = root.ownerDocument
  const viewport = document.documentElement
  const problems: string[] = []
  if (viewport.scrollWidth > viewport.clientWidth + tolerance) {
    problems.push(`document: ${viewport.scrollWidth}px exceeds ${viewport.clientWidth}px`)
  }

  function inspect(element: Element, parent?: DOMRect, insideScroll = false) {
    if (!(element instanceof HTMLElement || element instanceof SVGElement)) return
    const style = getComputedStyle(element)
    if (style.display === "none") return
    const overlay = element.matches("dialog[open], :popover-open, .\\:popover-open")
    if (style.visibility === "hidden" && !overlay) return
    const rect = element.getBoundingClientRect()
    const hasBox = element.getClientRects().length > 0
    const visuallyHidden = style.position === "absolute" && rect.width <= 1 && rect.height <= 1 && style.clipPath !== "none"

    if (overlay) {
      parent = undefined
      insideScroll = false
      if (outside(rect, 0, viewport.clientWidth) || rect.top < -tolerance || rect.bottom > viewport.clientHeight + tolerance) {
        problems.push(`${element.localName} exceeds the viewport`)
      }
      if (window.innerWidth <= 640 && element.matches(".dlg, .security-panel")
        && Math.abs(rect.bottom - viewport.clientHeight) > tolerance) {
        problems.push(`${element.localName} is not aligned with the bottom of the viewport`)
      }
    }
    const scroll = element instanceof HTMLElement && horizontalRegion(element, style)
    if (hasBox && !insideScroll && !visuallyHidden) {
      const classes = [...element.classList].join(".")
      const label = element.localName + (classes ? "." + classes : "")
      if (parent && outside(rect, parent.left, parent.right)) {
        problems.push(`${label} [${rect.left}, ${rect.right}] exceeds parent [${parent.left}, ${parent.right}]`)
      }
      // A native single-line text field scrolls its value independently of its border box.
      const nativeTextField = element instanceof HTMLInputElement && ["text", "url"].includes(element.type)
      if (!scroll && !nativeTextField && element.clientWidth > 0 && element.scrollWidth > element.clientWidth + tolerance) {
        problems.push(`${label}: ${element.scrollWidth}px exceeds its ${element.clientWidth}px box`)
      }
    }
    const container = hasBox && !["inline", "contents"].includes(style.display) ? rect : parent
    if (element instanceof HTMLElement) {
      for (const child of element.children) inspect(child, container, insideScroll || scroll)
    }
  }

  inspect(root, viewport.getBoundingClientRect())
  if (problems.length) throw new Error(`Horizontal overflow at ${viewport.clientWidth}px:\n${problems.join("\n")}`)
}
