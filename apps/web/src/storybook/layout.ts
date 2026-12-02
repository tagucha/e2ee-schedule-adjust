// Collapsed table borders contribute half a CSS pixel to adjacent boxes.
const tolerance = .51
const overlaySelector = "dialog[open], :is(:popover-open, .\\:popover-open)"
const scrollable = (value: string) => value === "auto" || value === "scroll"
const clipped = (value: string) => value === "hidden" || value === "clip"
const label = (element: Element) => [element.localName, ...element.classList].join(".")
const px = (value: string, basis = 0) => value.endsWith("%") ? parseFloat(value) * basis / 100 : parseFloat(value)

function textRects(node: Node) {
  const range = node.ownerDocument!.createRange()
  range.selectNodeContents(node)
  return Array.from(range.getClientRects())
}

function visible(element: Element, style: CSSStyleDeclaration) {
  return style.display !== "none" && style.visibility === "visible" && style.opacity !== "0" && !element.matches(".sr-only")
}

function renderedChildren(element: Element) {
  if (element.matches("details:not([open])")) {
    const summary = Array.from(element.children).find(child => child.matches("summary"))
    return summary ? [summary] : []
  }
  return Array.from(element.childNodes)
}

function box(left: number, top: number, right: number, bottom: number) {
  return new DOMRect(left, top, right - left, bottom - top)
}

function paddingBox(rect: DOMRect, style: CSSStyleDeclaration) {
  return box(rect.left + (px(style.borderLeftWidth) || 0), rect.top + (px(style.borderTopWidth) || 0),
    rect.right - (px(style.borderRightWidth) || 0), rect.bottom - (px(style.borderBottomWidth) || 0))
}

function outside(rect: DOMRect, bounds: DOMRect, vertical: boolean) {
  return rect.left < bounds.left - tolerance || rect.right > bounds.right + tolerance
    || vertical && (rect.top < bounds.top - tolerance || rect.bottom > bounds.bottom + tolerance)
}

export function assertNoOverflow(root: HTMLElement) {
  const viewport = root.ownerDocument.documentElement
  const viewportBox = new DOMRect(0, 0, viewport.clientWidth, viewport.clientHeight)
  const problems: string[] = []
  if (viewport.scrollWidth > viewport.clientWidth) {
    problems.push(`document: ${viewport.scrollWidth}px exceeds ${viewport.clientWidth}px`)
  }

  function inspect(element: Element, parent: DOMRect, vertical: boolean) {
    const style = getComputedStyle(element)
    if (!visible(element, style)) return
    const rect = element.getBoundingClientRect()
    const name = label(element)
    const overlay = element.matches(overlaySelector)
    const hasBox = element.getClientRects().length > 0

    if (overlay) {
      if (outside(rect, viewportBox, true)) problems.push(`${name} exceeds the viewport`)
      if (window.innerWidth <= 640 && element.matches("[data-sheet]") && Math.abs(rect.bottom - viewport.clientHeight) > tolerance) {
        problems.push(`${name} is not aligned with the bottom of the viewport`)
      }
    } else if (hasBox && outside(rect, parent, vertical)) {
      problems.push(`${name} exceeds parent: [${rect.left}, ${rect.top}, ${rect.right}, ${rect.bottom}] vs [${parent.left}, ${parent.top}, ${parent.right}, ${parent.bottom}]`)
    }

    if (element.matches('input:is([type="date"], [type="time"], [type="month"]), select')
      && (style.appearance !== "none" || style.minWidth !== "0px" || style.maxWidth !== "100%")) {
      problems.push(`${name} lacks intrinsic-width guards`)
    }
    if (!(element instanceof HTMLElement)) return

    const scrollX = scrollable(style.overflowX)
    const scrollY = scrollable(style.overflowY)
    const fixedHeight = typeof CSSUnitValue !== "undefined" && element.computedStyleMap?.().get("height") instanceof CSSUnitValue
    const checkY = clipped(style.overflowY) || fixedHeight
    const nativeField = element.matches("input, select, textarea")
    if (hasBox && !nativeField && !scrollX && element.clientWidth > 0 && element.scrollWidth > element.clientWidth) {
      problems.push(`${name}: ${element.scrollWidth}px exceeds its ${element.clientWidth}px box`)
    }
    if (hasBox && !nativeField && !scrollY && element.clientHeight > 0 && element.scrollHeight > element.clientHeight + (checkY ? 0 : 1)) {
      problems.push(`${name}: ${element.scrollHeight}px exceeds its ${element.clientHeight}px height`)
    }

    const container = hasBox && !["inline", "contents"].includes(style.display)
    let bounds = container ? paddingBox(rect, style) : parent
    // Allow the scrollable content extent, then check each descendant against its own box.
    if (scrollX || scrollY) {
      const left = bounds.left - (scrollX ? element.scrollLeft : 0)
      const top = bounds.top - (scrollY ? element.scrollTop : 0)
      bounds = box(left, top, scrollX ? left + element.scrollWidth : bounds.right, scrollY ? top + element.scrollHeight : bounds.bottom)
    }
    const constrainY = scrollY || checkY || vertical && !overlay
    for (const pseudo of pseudoParts(element)) {
      if (outside(pseudo.rect, parent, vertical)) problems.push(`${pseudo.name} exceeds parent`)
    }
    for (const child of renderedChildren(element)) {
      if (child instanceof Element) inspect(child, bounds, constrainY)
      else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim() && !nativeField) {
        if (textRects(child).some(text => outside(text, bounds, checkY))) {
          problems.push(`${name} text exceeds parent`)
        }
      }
    }
  }

  inspect(root, viewportBox, false)
  if (problems.length) throw new Error(`Layout overflow at ${viewport.clientWidth}px:\n${problems.join("\n")}`)
}

type Part = { rect: DOMRect; element: Element; name: string; positioned?: boolean }

function pseudoParts(element: Element): Part[] {
  return ["::before", "::after"].flatMap(pseudo => {
    const style = getComputedStyle(element, pseudo)
    if (!visible(element, style) || style.position !== "absolute" || ["none", "normal"].includes(style.content)) return []
    let containingBlock: Element | null = element
    while (containingBlock) {
      const parentStyle = getComputedStyle(containingBlock)
      if (parentStyle.position !== "static" || parentStyle.transform !== "none" || parentStyle.containerType !== "normal") break
      containingBlock = containingBlock.parentElement
    }
    containingBlock ??= element.ownerDocument.documentElement
    const bounds = paddingBox(containingBlock.getBoundingClientRect(), getComputedStyle(containingBlock))
    const left = px(style.left, bounds.width)
    const right = px(style.right, bounds.width)
    const top = px(style.top, bounds.height)
    const bottom = px(style.bottom, bounds.height)
    const measured = (axis: "width" | "height", basis: number, start: number, end: number, sides: string[]) => {
      const size = px(style[axis], basis)
      if (!Number.isFinite(size)) return Math.max(0, basis - (start || 0) - (end || 0))
      if (style.boxSizing === "border-box") return size
      return sides.reduce((total, side) => total + (px(style.getPropertyValue("padding-" + side), bounds.width) || 0)
        + (px(style.getPropertyValue("border-" + side + "-width")) || 0), size)
    }
    const width = measured("width", bounds.width, left, right, ["left", "right"])
    const height = measured("height", bounds.height, top, bottom, ["top", "bottom"])
    const host = element.getBoundingClientRect()
    const x = Number.isFinite(left) ? bounds.left + left + (px(style.marginLeft) || 0)
      : Number.isFinite(right) ? bounds.right - right - width - (px(style.marginRight) || 0) : host.left
    const y = Number.isFinite(top) ? bounds.top + top + (px(style.marginTop) || 0)
      : Number.isFinite(bottom) ? bounds.bottom - bottom - height - (px(style.marginBottom) || 0) : host.top
    let rect = new DOMRect(x, y, width, height)
    if (style.transform !== "none") {
      const matrix = new DOMMatrixReadOnly(style.transform)
      const [originX, originY] = style.transformOrigin.split(" ")
      const ox = px(originX, width)
      const oy = px(originY, height)
      const points = [[0, 0], [width, 0], [0, height], [width, height]].map(([dx, dy]) =>
        matrix.transformPoint(new DOMPoint(dx - ox, dy - oy)))
      const xs = points.map(point => x + ox + point.x / point.w)
      const ys = points.map(point => y + oy + point.y / point.w)
      rect = box(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
    }
    return [{ rect, element, name: label(element) + pseudo, positioned: true }]
  })
}

function overlaps(a: DOMRect, b: DOMRect) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance
}

function stickyTableOcclusion(a: Part, b: Part) {
  const table = a.element.closest("[data-grid]")
  if (!table || b.element.closest("[data-grid]") !== table) return false
  const scroller = table.closest("[data-slot=table-scroll]")
  // Data scrolls under its frozen axes. Keep checking adjacent headers and cells.
  return [[a, b], [b, a]].some(([header, other]) => {
    if (!header.element.matches("th") || getComputedStyle(header.element).position !== "sticky") return false
    const cell = other.element.closest("th, td")
    if (!cell || cell === header.element) return false
    return Boolean(scroller?.scrollTop && header.element.matches("thead th") && cell.matches("tbody :is(th, td)"))
      || Boolean(scroller?.scrollLeft && header.element.parentElement === cell.parentElement
        && (header.element.matches("[data-slot=axes-corner]") || header.element.matches("tbody th") && cell.matches("td")))
  })
}

export function assertNoOverlap(root: HTMLElement) {
  function compare(a: Part, b: Part) {
    if (overlaps(a.rect, b.rect) && !stickyTableOcclusion(a, b)) {
      throw new Error(`Layout overlap: ${a.name} intersects ${b.name}`)
    }
  }

  function inspect(element: Element): Part[] {
    const style = getComputedStyle(element)
    if (!visible(element, style)) return []
    if (element instanceof SVGElement) return [{ rect: element.getBoundingClientRect(), element, name: label(element) }]
    const groups: Part[][] = []
    for (const child of renderedChildren(element)) {
      if (child instanceof Element) {
        const parts = inspect(child)
        if (child.matches(overlaySelector)) {
          if (child.matches("[data-slot=security-panel]") && child.parentElement?.matches("[data-slot=security]")) {
            const trigger = child.parentElement.querySelector("button")
            if (trigger && parts[0]) compare({ rect: trigger.getBoundingClientRect(), element: trigger, name: "security trigger" }, parts[0])
          }
        } else groups.push(parts)
      } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
        groups.push(textRects(child).map(rect => ({ rect, element, name: label(element) + " text" })))
      }
    }
    for (const pseudo of pseudoParts(element)) groups.push([pseudo])
    for (const [index, group] of groups.entries()) {
      for (const sibling of groups.slice(index + 1)) {
        for (const a of group) for (const b of sibling) compare(a, b)
      }
    }
    const descendants = groups.flat().filter(part => part.positioned)
    if (style.display === "contents" || !element.getClientRects().length) return groups.flat()
    if (style.display === "inline") {
      return [...Array.from(element.getClientRects(), rect => ({ rect, element, name: label(element) })), ...groups.flat()]
    }
    return [{ rect: element.getBoundingClientRect(), element, name: label(element),
      positioned: ["absolute", "sticky"].includes(style.position) }, ...descendants]
  }

  inspect(root)
}
