// Imported first by loomd's entries (esbuild runs it first); the built Electron main and daemon drop
// the same keys from their banner (config/build-plugins/inherited-loom-identity-banner.ts).
import { dropInheritedLoomIdentityEnv } from './inherited-loom-identity-env'

dropInheritedLoomIdentityEnv()
