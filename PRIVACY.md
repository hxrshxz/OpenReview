# Privacy and Data Disclosure

OpenReview is a code review tool that uses LLM providers to analyze your code.
This document explains what data is sent, where it goes, and what stays local.

## What Data Is Sent to LLM Providers

When you run a review, the following data is sent to your configured LLM provider:

- **Git diffs** of changed files (staged, worktree, or committed changes)
- **File paths** of the changed files
- **Repository context** — extracts from README, package.json, and tsconfig.json to help the model understand the project

No other files or data are sent unless they appear in the diff.

## Where Data Goes

Data is sent to the API endpoint of your configured LLM provider. Each provider has its own data handling policies:

- [OpenAI Privacy Policy](https://openai.com/policies/privacy-policy)
- [Anthropic Privacy Policy](https://www.anthropic.com/privacy)
- [Google AI Privacy](https://ai.google.dev/terms)
- [AWS Bedrock Data Privacy](https://docs.aws.amazon.com/bedrock/latest/userguide/data-protection.html)

Consult your specific provider's documentation for details on data retention, training usage, and regional processing.

## Local-Only Option

For fully offline, private code review with zero external data transmission, use one of:

- **[Ollama](https://ollama.ai/)** — local model runner
- **[LM Studio](https://lmstudio.ai/)** — desktop application for local models
- **[llama.cpp](https://github.com/ggerganov/llama.cpp)** — direct llama.cpp server

When using a local provider, no data leaves your machine.

## What Is Stored Locally

OpenReview maintains a SQLite database in the `data/` directory containing:

- Review history (past review results)
- Gotchas (learned false positive suppression rules)
- Feedback data (your accept/reject signals on review comments)

This data is stored only on your local machine and is **never sent externally**.

## No Telemetry

OpenReview does not collect any usage data, analytics, or telemetry. There are no tracking calls, no crash reporting, and no phone-home behavior.

## Recommendation

Do not review files containing secrets, credentials, API keys, or personally identifiable information (PII) unless you are using a local model provider. While OpenReview excludes common sensitive file patterns by default, it is your responsibility to ensure sensitive data is not included in the diffs you review.