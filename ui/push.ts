/** Lets a button be held with the pointer or with Space or Enter. `onChange` gets each press and release. */
export function setUpPush(button: HTMLButtonElement, onChange: (isHeld: boolean) => void): void {
  function hold(isHeld: boolean): void {
    button.classList.toggle('held', isHeld)
    onChange(isHeld)
  }

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    // So that the release arrives wherever the pointer is then.
    button.setPointerCapture(event.pointerId)
    hold(true)
  })
  // Also comes after a release, and when the pointer is taken away.
  button.addEventListener('lostpointercapture', () => hold(false))
  // A long touch would open one, and take the pointer away.
  button.addEventListener('contextmenu', (event) => event.preventDefault())
  button.addEventListener('keydown', (event) => {
    if (!isPushKey(event) || event.altKey || event.ctrlKey || event.metaKey) return
    // Otherwise there is a click too.
    event.preventDefault()
    if (!event.repeat) hold(true)
  })
  button.addEventListener('keyup', (event) => {
    if (!isPushKey(event)) return
    event.preventDefault()
    hold(false)
  })
  // The key may be released elsewhere.
  button.addEventListener('blur', () => hold(false))
  // One without a pointer or a key, as from a screen reader, has no length.
  button.addEventListener('click', ({ detail }) => {
    if (detail !== 0) return
    hold(true)
    hold(false)
  })
}

function isPushKey({ key }: KeyboardEvent): boolean {
  return key === ' ' || key === 'Enter'
}
