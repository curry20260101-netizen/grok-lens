# Contributing to Grok Lens

Contributions, bug reports, new eval suites, and xAI Responses API compatibility improvements are welcome.

## Local Development

Grok Lens has zero runtime npm dependencies and requires Node.js 20 or newer.

```bash
git clone https://github.com/curry20260101-netizen/grok-lens.git
cd grok-lens
npm test
npm run bench:demo
npm start
```

## Guidelines

- Keep the core runtime zero-dependency and ESM-only (`src/**/*.mjs`).
- Add regression tests in `test/` for every parser, grader, MCP tool, or API routing fix.
- Run `npm test` and `npm run bench:demo` before opening a pull request.
- Never commit real `XAI_API_KEY` values or private `.grok-lens/traces.jsonl` logs.
