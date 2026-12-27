// The preview also runs from a minimal, offline Next.js installation.
import { existsSync } from "node:fs"
const plugins = existsSync("node_modules/@tailwindcss/postcss")
  ? { "@tailwindcss/postcss": {} }
  : { "./scripts/offline-css.cjs": {} }
export default { plugins }
