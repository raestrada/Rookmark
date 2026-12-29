import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const candidates = [
  ...(process.env.SEMGREP_BIN ? [{ command: process.env.SEMGREP_BIN, prefix: [] }] : []),
  { command: 'semgrep', prefix: [] },
  { command: 'python3', prefix: ['-m', 'semgrep'] },
  { command: 'python', prefix: ['-m', 'semgrep'] },
  { command: 'uvx', prefix: ['--from', 'semgrep', 'semgrep'] },
  { command: 'pipx', prefix: ['run', '--spec', 'semgrep', 'semgrep'] }
]

function findRunner() {
  for (const candidate of candidates) {
    const probe = spawnSync(candidate.command, [...candidate.prefix, '--version'], {
      cwd: root,
      stdio: 'ignore'
    })
    if (probe.status === 0) return candidate
  }
  return null
}

const runner = findRunner()
if (!runner) {
  console.error('Semgrep is required for security scans.')
  console.error('Install it with: pipx install semgrep (or pip install --user semgrep, or uv tool install semgrep)')
  process.exit(1)
}

const scanArgs = [
  'scan',
  '--config',
  'p/default',
  '--config',
  'p/secrets',
  '--config',
  'p/typescript',
  '--config',
  'p/react',
  '--config',
  'p/owasp-top-ten',
  '--disable-version-check',
  '--metrics=off',
  '--error',
  '--exclude',
  'node_modules',
  '--exclude',
  'dist',
  '--exclude',
  '.git',
  '--exclude',
  'public',
  '--exclude',
  'paper',
  '--exclude',
  'package-lock.json',
  '.'
]

const result = spawnSync(runner.command, [...runner.prefix, ...scanArgs], {
  cwd: root,
  stdio: 'inherit'
})

if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}
process.exit(result.status ?? 1)
