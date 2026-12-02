# Contributing to FW OCTO Editor

Thanks for contributing. Because this project reads and writes live game saves,
data integrity and secret handling take priority over convenience.

## Before you start

- Search existing issues and read `AGENTS.md` plus `DEVELOPER_GUIDE.md`.
- Use [SECURITY.md](SECURITY.md) for vulnerabilities instead of a public issue.
- Do not commit save files, database keys, decrypted data, personal paths,
  generated backups, or proprietary game assets.
- Discuss format assumptions with evidence from round-trip tests or controlled
  samples. Do not add guessed write behavior.

## Set up

The application lives in `webapp/` and requires Node.js 22 or newer.

```bash
cd webapp
npm install
npm start
```

See `INSTALL_GUIDE.md` for native tool setup and environment variables. Keep the
app bound to loopback and keep the game closed during save mutations.

## Make a change

1. Fork the repository and create a focused branch from `main`.
2. Keep frontend code as browser-native ES modules and backend changes within
   the existing route/service boundaries.
3. Route every write through the centralized mutation service. Preserve staged
   writes, automatic backups, integrity checks, hash verification, and rollback.
4. Validate inputs and never log, return, or persist a plaintext database key.
5. Add tests for new behavior and update the relevant documentation.
6. Record each user-visible change under `## [Unreleased]` in `CHANGELOG.md`.
   That section becomes the release notes. See [Releases](#releases).

## Validate

Run from `webapp/`:

```bash
npm test
npm run lint
npm run test:browser
```

CI (`.github/workflows/ci.yml`) runs `npm run test:ci` on every pull request.
It also runs `npm test` on Windows and actionlint on the workflows. Gitleaks
scans the new commits for secrets. Tests that need sqlite3mc or uesave skip in
CI, so run them locally when you change the native-tool paths.

State which checks ran and any Windows/native-tool limitations in the pull
request. Never run integration tests against a save you cannot afford to
restore.

## Pull requests

Describe the user-visible change, affected save structures, safety invariants,
test evidence, and rollback considerations. Keep generated or vendored data out
of a change unless regeneration is the purpose of the pull request and its
source and license are documented.

## Releases

Every push to `main` that changes what ships publishes a release
(`.github/workflows/release.yml`). A push that changes only Markdown (except
`ACKNOWLEDGEMENTS.md`), `docs/`, `reference/`, `webapp/test/` or `.github/`
(except `release.yml`) does not release. Its changes ship with the next release.
The release workflow:

1. The workflow sets the next patch version from the latest `v*` tag.
2. `scripts/release-changelog.mjs` moves the `## [Unreleased]` section of
   `CHANGELOG.md` under a dated heading for that version.
3. The workflow commits `CHANGELOG.md` to `main` and tags that commit.
4. The release body is that version's section, followed by
   `releases/nexus-description.md`.

An empty `## [Unreleased]` section gives a list of the commit subjects since
the previous tag. Write the entry yourself for better notes. Do not add a
version heading by hand.

By participating, you agree to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).
