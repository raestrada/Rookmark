import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function gitPythonFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z', '--', '*.py'], { cwd: root, encoding: 'utf8' })
      .split('\0')
      .filter(Boolean)
  } catch {
    const found = []
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.py')) found.push(path.relative(root, full))
      }
    }
    walk(root)
    return found
  }
}

const files = gitPythonFiles().filter((file) => fs.existsSync(path.join(root, file)))
if (!files.length) {
  console.log('No Python files found; skipping Bandit.')
  process.exit(0)
}

const candidates = [
  ...(process.env.BANDIT_BIN ? [{ command: process.env.BANDIT_BIN, prefix: [] }] : []),
  { command: 'bandit', prefix: [] },
  { command: 'python3', prefix: ['-m', 'bandit'] },
  { command: 'python', prefix: ['-m', 'bandit'] },
  { command: 'uvx', prefix: ['--from', 'bandit', 'bandit'] },
  { command: 'pipx', prefix: ['run', '--spec', 'bandit', 'bandit'] }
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
  console.error('Bandit is required for Python security scans.')
  console.error('Install it with: pipx install bandit (or pip install --user bandit, or uv tool install bandit)')
  process.exit(1)
}

const result = spawnSync(runner.command, [...runner.prefix, '-f', 'txt', ...files], {
  cwd: root,
  stdio: 'inherit'
})

if (result.error) {
  console.error(result.error.message)
  process.exit(1)
}
process.exit(result.status ?? 1)
