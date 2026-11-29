# Security Policy

## Local-First Architecture

Rookmark runs 100% in the browser:
- Tournament spreadsheets, PGN files, Stockfish analyses, and `.sqlite` backups are stored locally in IndexedDB.
- OpenRouter API keys are stored only in `localStorage` on the user's device and are never persisted in `.sqlite` exports.
- External network requests are only made when explicitly triggered by the user (e.g., fetching a public Lichess game, refreshing a FIDE profile, or querying OpenRouter with their own API key).

## Reporting a Vulnerability

If you discover a security issue (such as XSS in PGN/HTML rendering or unsafe external URL handling), please open a private security advisory on GitHub or contact the maintainer directly before public disclosure.
