# Security Policy

## Local Data and Credentials

- `XAI_API_KEY` is read strictly from environment variables or a gitignored `.env` file and is never written to `.grok-lens/traces.jsonl`.
- The local Trace & Eval Studio binds to `127.0.0.1` by default so recorded prompts and responses are never exposed on public network interfaces unless you explicitly pass `--host`.

## Reporting a Vulnerability

Please open a private security advisory on GitHub or report details directly to the maintainer before public disclosure.
