# Satisfactory Designer: development tasks. Run `just` to see them.
# More recipes: dev, build, check, test-core, format, version, ci, ...
import 'ci/common.just'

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

# Test the CI scripts and check the format of the recipes.
test-ci:
    for t in ci/scripts/*.test.sh; do bash "$t"; done
    shellcheck ci/scripts/*.sh
    just --unstable --fmt --check
    just --unstable --fmt --check -f ci/common.just
