/** How long a notice stays, in milliseconds. */
const duration = 10_000

export interface Notice {
  show: (text: string) => void
  hide: () => void
}

/**
 * Shows short messages in an element that is hidden otherwise. Each disappears by itself, but not
 * while the mouse or the focus is on it, so that a button next to the text can be reached.
 */
export function setUpNotice(element: HTMLElement, onHide?: () => void): Notice {
  const text = element.querySelector('p')!
  let timer: ReturnType<typeof setTimeout> | undefined

  function hide(): void {
    clearTimeout(timer)
    element.classList.remove('shown')
    text.textContent = ''
    onHide?.()
  }

  function wait(): void {
    clearTimeout(timer)
    timer = setTimeout(() => (element.matches(':hover, :focus-within') ? wait() : hide()), duration)
  }

  return {
    show(message) {
      element.classList.add('shown')
      text.textContent = message
      wait()
    },
    hide,
  }
}
