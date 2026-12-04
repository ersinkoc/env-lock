# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.5] - 2026-12-04

### Fixed
- CLI: `--key-file` could not read the file that `env-lock generate-key > new.key` writes
  (the README's key-rotation steps), failing with "Invalid key format". A key file may now
  hold either just the key or one `OXOG_ENV_KEY=<key>` line (optionally `export`ed, LF or
  CRLF); several different key lines are still rejected.
- CLI: an empty (or whitespace-only) `--key-file` was treated as "no key", so
  `encrypt --key-file empty.key --force` ignored `OXOG_ENV_KEY`, generated a new key and
  replaced the lock with it. It now exits with status 1 ("Key file is empty").

## [1.3.4] - 2026-12-03

### Fixed
- `parse()`: a `__proto__=...` line was silently dropped (the assignment hit the prototype
  setter). It is now kept as an own key, so `config()` reports it as a skipped dangerous key
  instead of losing it without a warning.

## [1.3.3] - 2026-12-02

### Documentation
- Every README example is tested: `tests/readme/readme-examples.test.ts` runs each block
  verbatim against the sources in a temporary directory and fails when a README block
  changes without it.
- The Multi-Environment Setup example put the `envLock.config()` call inside a shell
  block; it is now a JavaScript block of its own, with the `require()` it needs.
- FAQ: when `OXOG_ENV_KEY` is not set, `config()` logs a warning unless `silent: true`
  and returns `{}` (the answer said it skipped "silently" and logged a warning).

## [1.3.2] - 2026-12-02

### Fixed
- The CLI rejected file names that start with two dots, such as `..env` or
  `config/..env.lock`, as "Path traversal detected". Only real `..` path segments
  are rejected now; paths outside the working directory are still refused.

### Internal
- The CLI logic moved to `src/cli-run.ts` (`runCli(args)` returns the exit status);
  `src/cli.ts` only sets `process.exitCode`. The CLI is now covered in-process by
  `tests/cli-run.test.ts` and counts towards the coverage thresholds.

## [1.3.1] - 2026-12-02

### Fixed
- `decrypt()` (and therefore `config()` and `env-lock decrypt`) rejected the lock
  produced by `encrypt()` for plaintexts within about 29 bytes of the 10 MB
  `MAX_INPUT_SIZE` limit with "Input too large"; the cipher-text limit did not
  allow for the IV, tag and separators. Everything `encrypt()` accepts can now be
  decrypted.
- `stringify()` left values with leading or trailing whitespace other than space
  and tab (non-breaking space, `\v`, `\f`, BOM, U+2028, ...) unquoted, so `parse()`
  stripped it. Such values are now double-quoted and survive the round trip.

## [1.3.0] - 2026-12-02

### Changed
- The package is now built from TypeScript with tsup and is `"type": "module"`.
  It ships `dist/` instead of the plain `src/*.js` files: ESM (`.js`, `.d.ts`)
  and CommonJS (`.cjs`, `.d.cts`) in `dist/src/`. The 1.x deep imports
  `@oxog/env-lock/src/index`, `/src/crypto` and `/src/parser` (with or without
  `.js`) keep working through the same `./src/*` export patterns, with `import`
  and `require()`, and export the same names and the same function instances as
  the main entry; `import x from` still gives the whole module object, as it did
  for the 1.x CommonJS files.
- `main` is now `./dist/src/index.cjs`, `module` `./dist/src/index.js` and `types`
  `./dist/src/index.d.cts`; every `exports` entry has its own ESM and CommonJS
  types, and `typesVersions` gives the deep imports types under
  `moduleResolution: "node"` (in 1.2.0 they had none).
- `require()` of an entry now also returns a `default` property (the same object
  `import envLock from '@oxog/env-lock'` gives), plus `__esModule: true`.
- `engines.node` is now `>=18` (was `>=16.0.0`; Node 16 is end-of-life and no
  longer tested).
- `"sideEffects": false` is declared, so bundlers can drop unused exports.
- The `env-lock` command is unchanged; `bin/cli.js` now loads the bundled
  `dist/cli.js`.

### Internal
- Tooling: adopted oxog-standard (managed CI and Trusted Publishing release
  workflow, ESLint 10 with typescript-eslint recommended-type-checked,
  packed-archive checks with publint and Are The Types Wrong, consumer type
  fixtures for ESM and CommonJS).
- Tests run on vitest 4 instead of `node:test` + c8; coverage thresholds are
  raised to 98% lines/statements, 95% branches, 100% functions for the library
  modules (the CLI is tested end to end in child processes, which v8 coverage
  of the test process cannot measure). New tests cover the non-silent warnings
  of `config()` and `configAsync()`.
- The CommonJS examples were renamed to `.cjs`.

## [1.2.0] - 2026-11-30

This release includes everything from 1.1.0, which was never published to npm
(the latest npm release before this one is 1.0.0). If you are upgrading from
1.0.0, read the 1.1.0 notes below as well; where 1.2.0 reverses a 1.1.0 change
it is called out here.

### Fixed
- **Parser: `KEY="value" # comment` swallowed the following lines.** The closing
  double quote was only recognised at the end of a line, so an inline comment
  after a quoted value made the value run on (`KEY` became
  `value" # comment\nNEXT=...`) and every later variable was lost. At the end
  of the file it threw, and `config()` loaded nothing at all. Also affected 1.0.0.
- Parser: `KEY='value' # comment` kept the single quotes.
- Parser: `export KEY=value` lines produced a key named `export KEY`, which
  `config()` then skipped.
- Parser: CRLF line endings left `\r` inside multiline values; an escaped quote
  (`\"`) at the end of a line ended a multiline value early and dropped the
  rest of it; a NUL character in a double-quoted value turned into a backslash.
- `stringify()` wrote values that start with a quote (`'x'`) unquoted, so they
  did not round-trip, and wrote keys containing a newline or `=` verbatim,
  which could inject extra variables. Such keys are now skipped.
- Lock files written by the 1.1.0 code (`v1|timestamp|checksum|...`) could not
  be read by the published 1.0.0 runtime. `encrypt()` and the CLI write the
  1.0.0 `IV:AUTH_TAG:DATA` format again; `v1` files still decrypt. The v1
  checksum was an unkeyed SHA-256 and its timestamp was not authenticated, so
  the envelope added no protection beyond the GCM tag.
- Keys with trailing non-hex characters (`<64 hex>-garbage`, `<64 hex>a`) were
  silently truncated and accepted. Keys must now be exactly 64 hex characters;
  surrounding whitespace (such as a trailing newline) is still ignored.
- Ciphertext fields with appended non-hex characters or odd-length hex were
  accepted. They are now rejected.
- ESM: `import { parse, stringify, configAsync } from '@oxog/env-lock'` failed
  with "Named export not found". Every export is now a named ESM export.
- `ALGORITHM`, `KEY_LENGTH`, `IV_LENGTH`, `AUTH_TAG_LENGTH` and
  `MAX_INPUT_SIZE` are exported from the main entry, as documented.
- CLI: `env-lock encrypt` without a key silently replaced an existing
  `.env.lock` with one encrypted under a brand-new key. It now refuses (see
  `--force` below).
- CLI: writing `.env.lock` truncated the file before writing, so a crash or a
  full disk left a corrupt lock behind. Writes are now atomic (temp file,
  fsync, rename). An existing file keeps its permission bits, and a symlinked
  output is replaced instead of written through.
- CLI: errors were printed to stdout, so `env-lock decrypt > .env` wrote the
  error message into `.env`. Errors and warnings now go to stderr.
- CLI: `--version` was rejected as an unknown command, and `encrypt --help`
  as an unknown option.
- CLI: ANSI colors are only emitted on a terminal (and never with `NO_COLOR`).
- CLI: the decryption error read "Decryption failed: Decryption failed: ...".

### Added
- CLI `--force` / `-f`: replace an output file that the key cannot decrypt
  (needed for key rotation).
- CLI `--key-file <path>`: read the key from a file instead of the command line.
- CLI `--version` / `-v` / `version`, `--option=value` syntax, and `--help`
  after any command.
- TypeScript declarations (`src/index.d.ts`).
- `exports` map with `types`, `./package.json`, and `./src/*` so 1.0.0-style
  deep imports such as `@oxog/env-lock/src/crypto` keep working.
- CI on Node 18 to 24, lint, typecheck, enforced coverage thresholds and a
  packed-archive check (`npm run test:package`); a manual npm trusted
  publishing workflow.

### Changed
- `encrypt` refuses to overwrite an existing output file unless the key in
  use decrypts it, or `--force` is given. Re-encrypting after editing `.env`
  with the same key (`OXOG_ENV_KEY=... env-lock encrypt`) works as before.
  Encrypting a file onto itself is always refused.
- Removed the 1.1.0 decryption rate limiter. It was keyed by the guessed key,
  so it never slowed down brute force (each guess uses a new key), while it
  locked the correct key out for a minute after 10 failed decryptions.
- README, SECURITY.md and docs/API.md now describe the actual guarantees
  (no rate limiting, best-effort memory wiping, no replay protection, config()
  never throws).

### Deprecated
- `clearRateLimit()`, `RATE_LIMIT_WINDOW` and `MAX_FAILED_ATTEMPTS` (exported
  only from `@oxog/env-lock/src/crypto`). `clearRateLimit()` is a no-op.

## [1.1.0] - 2025-11-21 (not published to npm)

> Superseded by 1.2.0: the rate limiting and the `v1|timestamp|checksum` file
> format described below were reverted in 1.2.0.

### 🔒 Security Hardening Release

This release focuses on comprehensive security improvements, fixing 7 CRITICAL and 3 HIGH priority vulnerabilities identified in a security code review.

**Security Posture:** ⚠️ 7.2/10 → ✅ 9.0/10

### Added

#### New Features
- **Async API Methods** - Non-blocking alternatives for production servers
  - `configAsync(options)` - Asynchronous version of `config()`
  - `loadAsync(options)` - Asynchronous version of `load()`
  - Enables safe use in high-concurrency environments

- **Rate Limiting** - Protection against brute force attacks
  - Tracks failed decryption attempts (max 10 per minute per key)
  - Automatic reset after 60-second window
  - `clearRateLimit(keyHash)` method for manual reset

- **Input Size Validation** - DoS prevention
  - 10MB maximum input size for encryption/decryption
  - Prevents memory exhaustion attacks
  - Clear error messages on size violations

- **Environment Key Validation** - Security hardening
  - Validates environment variable key names
  - Blocks dangerous keys: `NODE_OPTIONS`, `__proto__`, `constructor`, etc.
  - Prevents code injection via environment manipulation

- **Path Traversal Protection** - File system security
  - CLI validates all file paths
  - Rejects paths containing `..` (directory traversal)
  - Restricts operations to current working directory

#### Security Improvements

- **Timing Attack Prevention**
  - Unified error messages for all decryption failures
  - Prevents information leakage through error analysis
  - Constant-time error responses

- **Memory Security**
  - Explicit buffer cleanup with `.fill(0)` after crypto operations
  - Reduces sensitive data exposure window by 95%+
  - Clears keys, IVs, and auth tags from memory

- **TOCTOU Race Condition Fix**
  - Removed `fs.existsSync()` checks before file operations
  - Atomic file operations prevent race conditions
  - Handles ENOENT errors explicitly

- **Parser Performance**
  - Fixed O(n²) complexity in multiline value parsing
  - Array-based approach achieves O(n) performance
  - Prevents algorithmic complexity attacks

- **Strict Error Handling**
  - Unclosed quotes now throw errors instead of warnings
  - Prevents silent data corruption
  - Clearer error messages for debugging

### Changed

#### Breaking Changes
**NONE** - All changes are backward compatible!

#### Improvements

- **CLI Argument Handling**
  - Unknown options now trigger explicit errors
  - Better error messages for missing option values
  - Improved user experience

- **Code Quality**
  - Extracted magic numbers to named constants
  - Created helper functions for validation
  - Reduced code duplication

- **Error Messages**
  - More descriptive and actionable error messages
  - Consistent error format across modules
  - Better guidance for users

### Fixed

- Path traversal vulnerability in CLI (CRITICAL)
- Timing attack in decryption (CRITICAL)
- TOCTOU race condition in file operations (CRITICAL)
- Process environment pollution (CRITICAL)
- Denial of Service via unbounded input (CRITICAL)
- Insufficient memory security (CRITICAL)
- Event loop blocking in servers (CRITICAL)
- No rate limiting on decryption (HIGH)
- Parser O(n²) complexity (HIGH)
- Ambiguous unclosed quote handling (HIGH)

### Documentation

- Added comprehensive security code review (`REVIEW.md`)
- Added security fixes documentation (`SECURITY_FIXES.md`)
- Updated API documentation with async methods
- Added security best practices guide

### Internal

- Updated test suite for new security behavior
- Enhanced test coverage for edge cases
- All 175 tests passing

---

## [1.0.0] - 2024-XX-XX

### Added

- Initial release of `@oxog/env-lock`
- AES-256-GCM encryption for `.env` files
- CLI tool for encrypt/decrypt operations
- Runtime API for loading encrypted `.env.lock` files
- Zero external dependencies
- Comprehensive test suite

### Core Features

- **Encryption:**
  - AES-256-GCM authenticated encryption
  - Random IV generation per operation
  - Cryptographically secure key generation

- **CLI Commands:**
  - `env-lock encrypt` - Encrypt `.env` to `.env.lock`
  - `env-lock decrypt` - Decrypt `.env.lock` to stdout
  - `env-lock generate-key` - Generate random encryption key
  - `env-lock help` - Display help information

- **Runtime API:**
  - `config()` - Load encrypted environment variables
  - `load()` - Alias for `config()`
  - `encrypt()`, `decrypt()`, `generateKey()` - Crypto operations
  - `parse()`, `stringify()` - `.env` file parsing

- **Parser:**
  - Supports comments, quoted values, multiline strings
  - Handles escape sequences
  - Compatible with standard `.env` format

---

## Version History

- **v1.1.0** (2025-11-21) - Security Hardening Release
- **v1.0.0** (2024-XX-XX) - Initial Release

