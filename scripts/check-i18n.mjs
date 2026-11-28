import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@formatjs/icu-messageformat-parser'

const root = path.resolve(import.meta.dirname, '..')
const messagesDir = path.join(root, 'src/i18n/messages')
const files = fs.readdirSync(messagesDir).filter((file) => file.endsWith('.json'))
const catalogs = Object.fromEntries(
  files.map((file) => [file.replace('.json', ''), JSON.parse(fs.readFileSync(path.join(messagesDir, file), 'utf8'))])
)
const english = catalogs.en
if (!english) throw new Error('en.json is required')
const englishKeys = Object.keys(english)
const failures = []

for (const [locale, catalog] of Object.entries(catalogs)) {
  const keys = Object.keys(catalog)
  const missing = englishKeys.filter((key) => !(key in catalog))
  const extra = keys.filter((key) => !(key in english))
  if (missing.length) failures.push(`${locale}: missing ${missing.join(', ')}`)
  if (extra.length) failures.push(`${locale}: extra ${extra.join(', ')}`)
  for (const [id, message] of Object.entries(catalog)) {
    try {
      parse(String(message))
    } catch (error) {
      failures.push(`${locale}/${id}: invalid ICU (${error.message})`)
    }
  }
  console.log(`${locale.padEnd(8)} ${keys.length} messages`)
}

if (failures.length) {
  console.error('\nTranslation validation failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}
console.log(`\n${files.length} locales validated against ${englishKeys.length} source messages.`)
