# Contributing to OpenReview

Thank you for your interest in contributing to OpenReview! This guide will help you get started.

## Prerequisites

- [Node.js](https://nodejs.org/) 20 or later
- npm (included with Node.js)
- Git

## Getting Started

```bash
git clone https://github.com/hxrshxz/OpenReview.git
cd OpenReview
npm install
npm run build
npm test
```

## Development Workflow

1. Create a branch from `master` for your work:
   ```bash
   git checkout -b feat/your-feature master
   ```
2. Make your changes.
3. Write or update tests to cover your changes.
4. Ensure all tests pass before submitting:
   ```bash
   npm test
   ```

## Code Style

- **TypeScript strict mode** — the project uses strict compiler options; do not weaken them.
- **ESM imports** — use `.js` extensions in import paths (TypeScript ESM convention).
- **Zod** — use Zod for runtime validation of configs, API responses, and user input.
- Follow existing patterns in the codebase. When in doubt, match the style of nearby code.

## Adding a New LLM Provider

1. Create a new file in `src/review/` (e.g., `src/review/my-provider.ts`).
2. Implement the `ReviewProvider` interface exported by the project.
3. Register the provider in the switch statement in `src/review/provider-factory.ts`.
4. Add any required environment variable configuration (API keys, base URLs) to the config schema.
5. Update the README provider list if applicable.
6. Add tests for the new provider.

## Pull Request Process

- Use a descriptive title that summarizes the change.
- Reference related issues (e.g., `Closes #42`).
- Ensure CI passes before requesting review.
- Keep PRs focused — one logical change per PR.

## Commit Messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add Mistral provider support
fix: handle empty diff gracefully
refactor: extract severity filter into utility
docs: update provider configuration guide
test: add consensus engine edge case coverage
```

## DCO Sign-Off

All commits must include a Developer Certificate of Origin sign-off line. Use the `-s` flag when committing:

```bash
git commit -s -m "feat: add new feature"
```

This adds a `Signed-off-by: Your Name <your@email.com>` trailer to the commit, certifying that you have the right to submit the contribution under the project's license.

## Questions?

Open an issue on [GitHub Issues](https://github.com/hxrshxz/OpenReview/issues). We're happy to help.
