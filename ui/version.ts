import { version } from '../package.json'

/** That of the app, the language and the standard libs, which belong together. */
export { version }

/** The version and what it was built from, for reports of problems. */
export const describeVersion = () => `Version ${version} (${import.meta.env.VITE_COMMIT})`
