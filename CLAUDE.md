# CLAUDE.md — Satisfactory Designer

Factory planner for the game Satisfactory. Rust + Tauri 2 + React.

<!-- rust-base:start -->
<!-- Synced from rust-base. Do not edit this block here; change it in rust-base. -->
## Shared CI and recipes (rust-base)

CI, release and installer builds come from
<https://github.com/Myrras/rust-base>. `.github/workflows/` holds thin
callers (`ci.yml`, `ci-windows.yml`, `pr-checks.yml`, `build.yml`,
`integration.yml`) of its
reusable workflows, pinned `@v2`. The callers and the shared config files
(`.gitattributes`, `.editorconfig`, `rust-toolchain.toml`, `.prettierrc.json`,
`.prettierignore`, `eslint.config.js`, `tsconfig*.json`,
`.github/dependabot.yml`) are synced from rust-base: **change them there**,
not here. Behaviour is documented in the rust-base README.

App-specific CI settings (runner, Windows test scope, extra recipe, release
title prefix, integration packages and env) live in `.github/rust-base.json`.
That file is owned by this repo.

Dependabot runs monthly with minor/patch grouped (Cargo and npm); PRs carry
`release:patch`. Majors of app-specific dependencies come as separate PRs. Shared-stack majors
(React, Tauri, Vite, ESLint, ...) are ignored here: rust-base decides them.

- **Required checks on `main`:** `ci / ci-ok`, `pr-checks / Changelog entry`,
  `pr-checks / Release label`. Don't require `ci / frontend`, `ci / rust`,
  `ci / windows` or any `ci-windows` check. The labels `release:patch`, `release:minor`, `release:major`,
  `no-release` and `windows` must exist.
- **Release labels:** every PR carries exactly one of `release:patch`,
  `release:minor` or `release:major`, enforced by `pr-checks.yml`. Use
  `no-release` for CI, config or docs-only PRs. Merging to `main` releases:
  the version is the latest `v*` tag bumped by the highest label across the PRs
  merged since. Never bump the version or create a tag by hand; `just version`
  is for emergencies only.
- **Changelog gate:** every PR adds an entry under `## [Unreleased]` in
  `CHANGELOG.md` (user-facing changes only, _Keep a Changelog_). `pr-checks.yml`
  fails unless the PR touches `CHANGELOG.md` and that section holds at least one
  `- ` entry. The heading must stay exactly `## [Unreleased]`. `no-release` PRs
  need no entry.
- **`packageManager`:** don't add one to `package.json`. The shared workflows
  set pnpm 10; a second version fails setup.
- **Shared recipes** (`dev`, `dev-signed`, `build`, `build-signed`,
  `install-signed`, `check`, `test-core`, `format`, `version`, `version-check`,
  `rust`, `frontend`, `ci`, `sweep`) come from `ci/common.just` in rust-base.
  The justfile imports it with `import? '~/.rust-base/ci/common.just'`; link
  your clone with `ln -s /path/to/rust-base ~/.rust-base`. Don't redefine those
  names (just rejects duplicates) and never add `set allow-duplicate-recipes`:
  change the shared recipe in rust-base instead. Recipes that CI calls
  (`test-integration`) must not depend on shared recipes: in CI the optional
  import resolves to nothing.

### When to add the `windows` label

Windows CI runs on pushes to `main`, where it gates the release, and on PRs
that carry the `windows` label: `ci-windows.yml` runs it when the label is
added and on every new commit while it is there. On a PR it is not a required
check, so wait for `ci-windows / windows` before merging. Add `windows` to a PR
when it:

- touches `cfg(windows)`, `cfg(unix)` or `target_os` code, or platform-specific modules
- changes file paths, path separators, drive letters or case sensitivity; process spawning, PTY or shell quoting; environment variables; WSL
- changes the Windows settings in `tauri.conf.json` (bundle, NSIS) or installer scripts
- adds or upgrades a dependency with platform-specific code (`tauri`, `windows-rs`, `portable-pty`, …) or bumps the Rust toolchain
- fixes a Windows bug

Skip it for frontend-only, docs-only and purely cross-platform logic changes. If unsure, add it: `main` runs Windows after the merge anyway, and a failure there blocks the release.
<!-- rust-base:end -->

## README and its pictures

After **every** user-visible change, check the README text **and** its screenshots and
GIFs in `docs/media/`, and update what is outdated or missing in the same PR.

- `just readme-media <name...>` makes them again (no name: all, takes a few minutes).
  It needs Google Chrome and ffmpeg, and opens no windows. The names are the file names;
  what each shows is in `scripts/readme-media/scenes.mjs`. Add a scene for a new feature
  if a picture helps.
- Look at every image you made, also at frames of the GIFs, before you commit it. Commit
  only the ones your change affects.
- Only made-up factories: no real saves, names or paths.

## Layout

- `crates/designer-core/`: game data and domain logic, no Tauri dependency.
- `crates/designer-solver/`: exact steady-state material flow; knows nothing of
  the game or the plan.
- `crates/designer-share/`: encrypted line between two apps (iroh); knows nothing
  of what goes over it.
- `crates/game-data/`: makes game data from the game's docs file, as a tool and in
  the app, where the file is untrusted: errors, no panics.
- `src-tauri/`: thin IPC adapter; `IpcError = { kind, message }`, camelCase wire.
- `src/`: presentation only. Typed IPC in `ipc/`, Zustand stores in `state/`,
  design tokens in `styles/tokens.css`.
- `game/`: committed game data and Coffee Stain's icons. `game_data.json` comes
  from `just game-data <docs file>` (`crates/game-data/`): never edit it by hand.
- `schema/`: JSON Schema of saved plans.
- Never commit data, texts or artwork of other planners, or the game's docs file.
  Icons come from the official wiki, see `game/NOTICE.md`.
- Amounts are exact fractions (`BigRational`, strings over IPC), never floats.
