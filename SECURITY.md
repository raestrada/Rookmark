# Security policy

## Supported versions

Only the latest commit on `main` and the deployed version at <https://raestrada.github.io/Rookmark/> are supported.

## Reporting a vulnerability

Please do **not** open a public issue for a security problem.

Use GitHub's private vulnerability reporting:

1. Open the repository's **Security** tab.
2. Select **Report a vulnerability**.
3. Include the affected version or commit, reproduction steps, impact and any suggested fix.

You can expect an initial response within a few days. Please allow reasonable time for a fix before public disclosure.

## Scope

Rookmark runs entirely in the browser. There is no application server, account system or remote database. Areas of interest include:

- Cross-site scripting through imported PGN, XLSX, CSV or AI-generated HTML.
- Leakage of the locally stored OpenRouter API key.
- Unexpected network requests or data exfiltration.
- Supply-chain issues in bundled dependencies or the Stockfish WASM build.
- Service worker or PWA cache poisoning.

Out of scope:

- Vulnerabilities in third-party services such as Lichess or OpenRouter.
- Reports that require a compromised browser, extension or operating system.
- Denial of service through intentionally huge local files.
- Findings that only affect an outdated commit or a modified fork.

## Handling secrets

Rookmark never ships with API keys. The AI Coach key is entered by the user and stored in the browser's `localStorage`. Commits, issues and pull requests must never contain real keys, tokens or personal data.
