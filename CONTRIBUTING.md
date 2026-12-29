# Contributing

Satisfactory Designer is made with Rust, Tauri 2 and React. What the app does is in
the [README](README.md).

Report a bug in the [issues](https://github.com/Myrras/SatisfactoryDesigner/issues), and
bring questions and ideas to the
[discussions](https://github.com/Myrras/SatisfactoryDesigner/discussions).

## Development

Needs Rust, Node 22 with pnpm 10, `just` and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/). The shared recipes
come from a clone of [rust-base](https://github.com/Myrras/rust-base):
`ln -s /path/to/rust-base ~/.rust-base`.

```sh
pnpm install
just dev                # run the app with hot reload
just ci                 # format, clippy, tests, lint and frontend build
just format             # format Rust and the frontend
just test-integration   # speed tests of the solver, in release mode
just build              # release .app and .dmg (macOS)
```

On macOS, `just dev-signed` and `just install-signed` build the app with your own
signing identity. Create the gitignored `src-tauri/tauri.dev-signed.conf.json`
(list identities with `security find-identity -v -p codesigning`):

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "bundle": { "macOS": { "signingIdentity": "Apple Development: you@example.com (TEAMID)" } }
}
```

`just` lists all recipes.

After a change that users can see, check the README and its pictures and films, and
update them in the same pull request: `just readme-media [name...]` makes them again.
It needs Google Chrome and ffmpeg.

## Layout

- `crates/designer-core/`: game data, plans, import, summary.
- `crates/designer-solver/`: exact material flow in a factory.
- `crates/designer-share/`: encrypted connection for sharing a factory.
- `crates/game-data/`: makes the game data, for `game/` and from the game of a user.
- `src-tauri/`: Tauri shell, a thin IPC adapter.
- `src/`: React frontend.
- `game/`: game data and icons.
- `schema/`: JSON Schema of the export format.
- `docs/media/`: pictures and films of the README, with made-up factories.
- `scripts/readme-media/`: makes those pictures and films.

## File format

A factory is exported as JSON (`.json`), described by the JSON Schema (draft
2020-12) in
[schema/satisfactory-designer.v1.schema.json](schema/satisfactory-designer.v1.schema.json).
`format` and `version` say what the file is; `x` and `y` are the top left corner
of a node in canvas pixels; `part` names are those of the game data. The schema
is generated from the Rust types: `UPDATE_SCHEMA=1 cargo test -p designer-core schema`.

```json
{
  "format": "satisfactory-designer",
  "version": 1,
  "nodes": [
    { "id": "ore", "parent": null, "x": 0, "y": 0, "limit": "120",
      "kind": { "type": "recipe", "recipe": "Iron Ore" } },
    { "id": "ingot", "parent": null, "x": 240, "y": 0, "limit": "",
      "kind": { "type": "recipe", "recipe": "Iron Ingot" } }
  ],
  "connections": [
    { "id": "c", "from": { "node": "ore", "port": 0 },
      "to": { "node": "ingot", "port": 0 }, "part": "Iron Ore" }
  ]
}
```

Import also reads `.sfdesign` and `.sfmd` files, and reports what it could not
carry over.

## Sharing

Two apps connect with [iroh](https://www.iroh.computer/), end-to-end encrypted, and
directly where they can. The public servers of n0, the makers of iroh, help them
find each other and pass the encrypted data on otherwise.

## Game data and icons

`game/game_data.json` is made from the docs file that comes with the game. After a
game update, make it again and look at the difference:

```sh
just game-data "<Satisfactory>/CommunityResources/Docs/en-US.json"
git diff --word-diff game/game_data.json
```

What the docs file does not say, such as the purity of nodes, the phases of the
Space Elevator and names that saved factories rely on, is in
`crates/game-data/src/facts.rs`. Never commit the docs file itself.

`game/icons/` holds the pictures of the items and buildings of the game, one per
name, 128 by 128 pixels, and the two maps, `World_Map.webp` and
`World_Map_Realistic.webp`. They come from the
[official wiki](https://satisfactory.wiki.gg). For who owns and made them, see
[game/NOTICE.md](game/NOTICE.md).
