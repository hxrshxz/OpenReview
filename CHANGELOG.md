# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-04-08

### Added
- Local CLI review of staged, worktree, and committed changes
- GitHub App integration with webhook-driven PR reviews
- Multi-provider LLM support (OpenRouter, Anthropic, OpenAI, Gemini, Ollama, LM Studio, llama.cpp, Bedrock, Vertex, Copilot, OpenAI-compatible)
- Consensus engine for multi-pass review
- Gotcha system for learned false positive suppression
- Quality filtering with confidence gating and anti-pattern blocklist
- File-type pre-filtering (35 default exclusions for lock files, images, fonts, etc.)
- Styled terminal output with severity colors, spinner, and summary box
- JSON and agent output formats
- Configurable via .openreview.yml per-repository
- --severity and --fail-on flags for CI integration
- Docker deployment support
- Admin dashboard and health endpoints
- Security scanning (secrets detection, dependency analysis)