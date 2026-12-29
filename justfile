# Satisfactory Designer: development tasks. Run `just` to see them.
# Shared recipes (dev, build, check, test-core, format, version, ci, ...; see
# `just --list`) come from the rust-base clone: `ln -s /path/to/rust-base ~/.rust-base`.
import? '~/.rust-base/ci/common.just'

# One target/ for the main checkout and every git worktree, so that a new worktree
# does not rebuild all dependencies. ./target outside a git checkout.
# shortcut: cargo locks target/, so builds in two worktrees wait for each other;
# drop this once that costs more than a cold build.
export CARGO_TARGET_DIR := `dirname "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo "$PWD/.git")"` / "target"

# Show available recipes.
default:
    @just --list

# Make game/game_data.json from the game's docs, <game>/CommunityResources/Docs/en-US.json.
game-data docs:
    cargo run --quiet -p game-data -- {{ quote(docs) }} > game/game_data.json.new
    mv game/game_data.json.new game/game_data.json
    git diff --stat -- game/game_data.json

# Run the opt-in speed tests (#[ignore]d; only meaningful in release). Run by the nightly workflow.
test-integration:
    cargo test --release -p designer-solver -- --ignored

# Make the pictures and films of the README again, all or by name. Needs Google Chrome and ffmpeg.
readme-media *names:
    node scripts/readme-media/make.mjs {{ names }}
