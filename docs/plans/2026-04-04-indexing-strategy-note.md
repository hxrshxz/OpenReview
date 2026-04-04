# Indexing Strategy Note

## Purpose

This note records the recommended future indexing direction for OpenReview. It is intentionally decision-oriented and does not expand the current review feature wave with indexing implementation work.

## Definitions

**Vectorless / page indexing**

Store and retrieve review context through lexical and structural signals rather than embeddings. In practice this means indexing review-relevant units such as files, symbols, paths, headings, comments, ownership metadata, and nearby diffs, then retrieving by exact terms, token overlap, path matches, symbol references, and repository structure.

**Embedding-based RAG**

Convert code and related artifacts into vector embeddings, store them in a vector index, and retrieve semantically similar chunks at query time. This expands recall beyond exact wording, but adds model, chunking, storage, and evaluation complexity.

## Code Review Tradeoffs

For code review, precision and traceability matter more than broad semantic recall.

Vectorless retrieval fits this well because:
- diffs, filenames, symbols, stack terms, config keys, and repeated identifiers are already strong retrieval anchors
- results are easier to explain because matches come from visible lexical or structural links
- indexing and refresh are cheaper and simpler, especially for self-hosted and smaller deployments
- behavior is easier to bound, test, and debug in a review workflow

Embedding-based retrieval is still useful later, but has clear downsides for this use case:
- chunking code for embeddings can blur exact review boundaries and weaken citation quality
- semantic matches may increase noisy context when the task depends on precise files or symbols
- operational cost is higher due to model choice, vector storage, reindexing, and evaluation needs
- quality is harder to reason about without a mature relevance benchmark for review tasks

## Recommendation

OpenReview should prioritize vectorless lexical and structural retrieval first.

The initial indexing layer should focus on high-signal review context such as file paths, changed hunks, symbols, imports, references, config surfaces, and bounded surrounding documents. This keeps retrieval aligned with how reviewers actually reason about pull requests.

Embeddings should be treated as a later secondary expansion layer, not the primary retrieval mechanism. Their role should be to widen recall only after the lexical/structural pass has already identified a strong local context.

## Phased Roadmap

**Phase 1: Diff-local retrieval**

Index changed files, hunks, symbols, imports, and nearby references to support precise review augmentation around a PR.

**Phase 2: Repository structural retrieval**

Extend retrieval to ownership-like metadata, related configs, tests, docs, and symbol cross-references that help explain impact outside the immediate diff.

**Phase 3: Evaluation and quality gates**

Add relevance checks for review tasks such as bug explanation, config impact, security-sensitive changes, and false-positive control before broadening retrieval scope.

**Phase 4: Optional embedding expansion**

Introduce embeddings only as a secondary recall layer behind feature flags, using them to propose additional candidates that are reranked or filtered by lexical/structural evidence.

## Non-Goal for Current Wave

This note does not authorize indexing implementation in the current feature wave. It exists to guide later work once the review interaction and feedback foundations are complete.
