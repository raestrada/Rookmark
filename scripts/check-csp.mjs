import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const htmlPath = new URL('../index.html', import.meta.url)
const html = readFileSync(htmlPath, 'utf8')

const cspMeta = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?>/i)
if (!cspMeta) {
  console.error('index.html is missing the Content-Security-Policy meta tag.')
  process.exit(1)
}

const csp = cspMeta[1]
const scriptSrc = csp
  .split(';')
  .map((directive) => directive.trim())
  .find((directive) => directive.startsWith('script-src '))

if (!scriptSrc) {
  console.error('CSP is missing a script-src directive.')
  process.exit(1)
}
if (scriptSrc.includes("'unsafe-inline'") || scriptSrc.includes("'unsafe-eval'")) {
  console.error('CSP script-src must not allow unsafe-inline or unsafe-eval.')
  process.exit(1)
}
if (!csp.includes("object-src 'none'") || !csp.includes("base-uri 'self'")) {
  console.error("CSP must include object-src 'none' and base-uri 'self'.")
  process.exit(1)
}

const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
let inlineCount = 0
for (const [, attrs, body] of scriptTags) {
  if (/\bsrc\s*=/i.test(attrs)) continue
  if (!body.trim()) continue
  inlineCount += 1
  const digest = createHash('sha256').update(body, 'utf8').digest('base64')
  const token = `'sha256-${digest}'`
  if (!scriptSrc.includes(token)) {
    console.error(`CSP is missing the hash for an inline script: ${token}`)
    process.exit(1)
  }
}

if (inlineCount === 0) {
  console.error('Expected at least one inline script hash (JSON-LD structured data).')
  process.exit(1)
}

console.log(`CSP check passed (${inlineCount} inline script hash verified).`)
