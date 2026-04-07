# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |

## Reporting a Vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

Instead, please email **openreview-security@users.noreply.github.com** with:

- A description of the vulnerability
- Steps to reproduce the issue
- The potential impact
- Any suggested fix (optional)

## What Counts as a Security Issue

- Credential or API key leaks through logs, errors, or output
- Command injection or code injection vulnerabilities
- Unauthorized access to local files, databases, or system resources
- Vulnerabilities in the GitHub App webhook handling
- Dependency vulnerabilities with a known exploit

## Response Timeline

- **Acknowledgment**: Within 48 hours of report
- **Assessment**: Severity classification within 1 week
- **Fix**: Critical vulnerabilities addressed within 30 days
- **Disclosure**: Coordinated disclosure after a fix is available

## Important: LLM Provider Data Transmission

OpenReview sends code diffs and repository context to third-party LLM provider APIs for analysis. **You are responsible for:**

- Keeping your API keys secure (store them in environment variables, never commit them)
- Understanding your chosen provider's data retention and privacy policies
- Not reviewing files containing secrets, credentials, or personally identifiable information unless using a fully local model (Ollama, LM Studio, llama.cpp)

OpenReview does not store or transmit your API keys to anyone other than the configured provider.