// Loom's own look at a change for statements that alter or delete stored data, so a release script
// that forgets to list them can't hide them from the owner. It may over-report; it never clears one.
const MIGRATION_FILE = /(^|\/)(migrations?|migrate)\/|\.sql$/i
const STORED_DATA =
  /\b(?:(?:drop|truncate|alter|create)\s+(?:table|database|schema|index|column|type|view)\b|truncate\s+\w|delete\s+from\b|update\s+[\w."`[\]]+\s+set\b)|\.(?:deleteMany|updateMany|dropTable|dropColumn|dropCollection|dropDatabase|dropIndex|renameColumn|renameTable|flushall|flushdb)\s*\(|\b(?:prisma|drizzle-kit|knex|sequelize|alembic|rails|rake)\b.{0,40}\b(?:migrate|push|upgrade)\b/i
const FOUND_MAX = 20
const LINE_MAX = 200

/** `file: line` of each added line in a unified diff that touches stored data, and migration files. */
export function findStoredDataChanges(diff: string): string[] {
  const found: string[] = []
  let file = ''
  let header = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      header = true
      continue
    }
    if (header && line.startsWith('+++ ')) {
      file = line.slice(4).replace(/^b\//, '').trim()
      if (file !== '/dev/null' && MIGRATION_FILE.test(file)) {
        found.push(file)
      }
      continue
    }
    if (line.startsWith('@@')) {
      header = false
      continue
    }
    if (!header && line.startsWith('+') && STORED_DATA.test(line)) {
      found.push(`${file}: ${line.slice(1).trim().slice(0, LINE_MAX)}`)
    }
  }
  return found.length > FOUND_MAX
    ? [...found.slice(0, FOUND_MAX), `… +${found.length - FOUND_MAX}`]
    : found
}
