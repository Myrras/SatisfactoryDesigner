# CLAUDE.md — Satisfactory Designer

Factory planner for the game Satisfactory. Rust + Tauri 2 + React.

## CI and releases

- CI, release and installer builds are in `.github/workflows/`, with their scripts and
  the shared recipes in `ci/`. Changed them? Run `just test-ci` and `actionlint`.
- Every PR carries exactly one of `release:patch`, `release:minor`, `release:major`, or
  `no-release` for CI, config and docs. **Merging to `main` releases:** get explicit
  confirmation from the user first.
- Every other PR adds an entry under `## [Unreleased]` in `CHANGELOG.md`, user-facing
  changes only. The heading must stay exactly that.
- Never bump the version or create a tag by hand; `just version` is for emergencies only.
- The branch protection of `main` requires the checks `ci / ci-ok`,
  `pr-checks / Changelog entry` and `pr-checks / Release label`: keep those job names.
  `build.yml` must keep its name too: the release starts it.
- Don't add `packageManager` to `package.json`: CI sets pnpm 10, and a second version
  fails its setup.
- `main` always runs the Windows checks, and a failure there blocks the release. Add the
  label `windows` to a PR that touches platform-specific code, paths, processes, installer
  settings or the Rust toolchain, and wait for them before merging.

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
