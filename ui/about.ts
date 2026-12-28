import { describeVersion, version } from './version'

/** Sets up the box that the logo and the version in the top bar open. The dialog itself closes with Escape and gives the focus back. */
export function setUpAbout(button: HTMLButtonElement, dialog: HTMLDialogElement): void {
  const status = dialog.querySelector<HTMLElement>('[role="status"]')!
  button.querySelector('span')!.textContent = version
  dialog.querySelector('.version')!.textContent = describeVersion()

  button.addEventListener('click', () => {
    status.textContent = ''
    dialog.showModal()
  })
  dialog.querySelector('.copy-version')!.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(describeVersion())
      status.textContent = 'Copied'
    } catch {
      status.textContent = 'The browser did not allow the page to copy the version'
    }
  })
}
