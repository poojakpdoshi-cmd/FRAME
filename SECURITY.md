# Security policy

## Reporting
Report vulnerabilities privately through GitHub's "Report a vulnerability" (Security tab) on this repository.
Please do not open public issues for security problems. We aim to acknowledge within 7 days.

## Design guarantees (tested)
- **Workspace containment:** project, media and output paths are resolved inside allowed roots (`E_SECURITY`);
  identifiers are validated.
- **No implicit network:** editing, analysis and rendering run locally. Downloads happen only in `frame setup` /
  `models install` with explicit confirmation, over HTTPS, from listed sources.
- **Verified downloads:** pinned SHA-256 per file or archive. Mismatches are deleted, never installed.
  Archives are extracted into a private staging folder and moved into place only after verification.
  ggml whisper models are marked *unpinned*: FRAME records the hash it received.
- **No global changes:** engines and models install under FRAME home; PATH and system Python are left alone.
- **Concurrency:** per-project and per-production locks; a lock left by a crashed process is reclaimed only
  when its owner is dead.
- **Usage logging:** opt-in, and records sizes and timings only, never content.
- **No paid API calls:** FRAME never calls a model provider.

## Supported versions
Only the latest release candidate on the default branch receives fixes.
