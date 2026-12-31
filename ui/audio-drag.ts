import { findFileControl, giveFile } from './file-control'

/**
 * Lets an audio file that was pressed somewhere on the page be dropped on a control that takes one, by its id. Its name goes along
 * with the pointer. Escape, or letting go anywhere else, changes nothing.
 */
export function dragAudio({ id, name }: { id: string; name: string }, start: PointerEvent): void {
  const end = new AbortController()
  const { signal } = end
  const label = document.createElement('div')
  label.className = 'held-file'
  label.ariaHidden = 'true'
  label.textContent = name
  document.body.append(label)
  let target: HTMLElement | null = null

  function follow({ clientX, clientY }: PointerEvent): void {
    label.style.translate = `${clientX}px ${clientY}px`
    const next = findFileControl(document.elementFromPoint(clientX, clientY))
    if (next === target) return
    target?.classList.remove('dropping')
    next?.classList.add('dropping')
    target = next
  }

  function finish(): void {
    end.abort()
    label.remove()
    target?.classList.remove('dropping')
  }

  window.addEventListener('pointermove', (event) => event.pointerId === start.pointerId && follow(event), { signal })
  window.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerId !== start.pointerId) return
      follow(event)
      finish()
      if (target) giveFile(target, id)
      // Back where it was pressed, that is no click. One would follow before anything else happens.
      const stop = (click: MouseEvent) => click.stopPropagation()
      window.addEventListener('click', stop, { capture: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }))
    },
    { signal },
  )
  window.addEventListener('pointercancel', (event) => event.pointerId === start.pointerId && finish(), { signal })
  window.addEventListener('blur', finish, { signal })
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return
      // Otherwise it would close something as well.
      event.stopPropagation()
      finish()
    },
    { capture: true, signal },
  )
  follow(start)
}
