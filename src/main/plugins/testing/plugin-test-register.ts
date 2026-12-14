/** `node --import loom-test-register.mjs`: installs the plugin test hooks shipped beside it. */
import { register } from 'node:module'

register('./loom-test-hooks.mjs', import.meta.url)
