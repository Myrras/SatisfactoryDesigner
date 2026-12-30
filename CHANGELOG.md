# Changelog

All notable **functional** (user-facing) changes to this project are documented
here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Internal refactors, tooling, and chores are intentionally omitted. Every pull
request adds its entry under `## [Unreleased]`.

## [Unreleased]

## [0.3.0] - 2026-12-30

### Added

- Optimiser: with **All other resources are unlimited** you enter only what you have,
  such as 480 Crude Oil. You get the most that makes, and how much of everything else
  it takes.
- Optimiser: if something cannot be made, the app tells which changes make it possible,
  and how much of each part that takes per minute. One click does it.
- Optimiser: it designs by itself, a second after your last change. You can turn that
  off.
- Optimiser: make power. Enter how many MW you want, or see how much your resources give,
  from any fuel or the one you choose. The generators are counted and placed too.
- Optimiser: for each resource you see how many miners or extractors it takes, and which
  belt or pipe. You choose the miner and the purity of the nodes.
- Optimiser: save what you filled in under a name, and open it again later.

### Changed

- The optimiser has a button of its own at the top right. It is no longer in the menu.
- Optimiser: from available resources you now choose the share of each product in
  percent. It starts with the same share for each.
- Optimiser: what you enter is on the left, and the designs are beside it on the right.
  They are compared in one table, where the lowest number of each line stands out. The
  options you need less are under **More options**.
- Optimiser: look up products and parts by typing.
- Optimiser: the machines inside a design are tidied up when you place it.
- Optimiser: what nothing limits now says which resources to enter.

### Fixed

- Optimiser: what you avoid is no longer in the list of resources per minute.

## [0.2.5] - 2026-12-29

### Added

- World map: show the map of the game behind the top level of your factory, and drag
  your outposts to where they are in the game. Turn it on with the button with the map,
  or in the menu. While it is on, **Tidy up layout** is off there, so that everything
  stays on its place.
- A second button switches to a realistic map, rendered by
  [FICSIT Atlas](https://ficsit-atlas.com).

### Fixed

- The menu scrolls when the window is too low for all of it.

## [0.2.4] - 2026-12-29

### Changed

- Build mode shows what to build. Each machine says how many to place, the clock
  speed to set and what each of them puts out per minute. Each line says which mark
  of belt or pipe it needs, and how many beside each other if one is not enough.
  Also when you are zoomed out.
- Build mode shows for each group of connected lines what they carry together, and the
  belt or pipe for that. So you know what to place between the machines that make a part
  and the ones that use it.

## [0.2.3] - 2026-12-29

### Added

- See where your friend is while you share: the outpost your friend is inside of is
  marked with their pointer, also from further up, and so is the way there in the
  path at the top left. **Go to your friend** in the share panel takes you there.
- Draw on the canvas, with undo and clear. While you share, your friend sees it as
  you draw, on the same outpost. Drawings are not saved with the factory. Both need
  this version; with an older one the app tells you.

### Changed

- You and your friend each have a colour that is the same on both screens: blue for
  who shares, purple for who joins.

## [0.2.2] - 2026-12-29

### Added

- Sliders for the size of factories and of waypoints, next to the one for icons,
  under Settings, General. Icons on the canvas can grow along with the factories.

### Changed

- Factories, and the labels and points on lines, are 20% larger. Where factories
  stand close together, the canvas moves them apart so that they do not overlap;
  your factory itself does not change.
- Zoomed out, a factory shows large icons of what goes in and what it makes, with
  the number of machines clearly below its own icon. This starts sooner, and the
  name stays above them for as long as you can read it.

## [0.2.1] - 2026-12-29

### Added

- Save a picture of your factory, or of the outpost you have open, as a PNG to
  share, with **Export picture** in the menu.

## [0.2.0] - 2026-12-29

### Added

- Optimiser: choose what you want to make and get the best factory for it, as an outpost
  or blueprint on the canvas. Compare the designs with the fewest resources, the fewest
  machines and the least power. Enter amounts per minute, or the resources you have to
  make as much as possible.
- The optimiser reads the alternate recipes you unlocked from your save of the game. You
  can also tick them yourself, or allow them all.
- The optimiser can avoid parts, use parts from another factory, keep to a tier and a
  clock speed, and round the products off to amounts with few decimals.

## [0.1.3] - 2026-12-29

### Added

- Load the game data from your own game, under Settings, Game data. After an update
  of the game you can use its new recipes without waiting for a new version of the
  app. Factories keep machines whose recipe is gone, and you can always go back to
  the built-in data. In the open factory, an imported machine that the app did not
  know gets its connections at the right ports.

### Changed

- A connection that no longer fits its recipe, because an update of the game changed
  the parts, is marked as a problem and left out of the numbers. Before, it counted
  as if nothing had changed.
- Sharing a factory needs the same game data on both sides, power and sink points
  included.

## [0.1.2] - 2026-12-29

### Added

- Tidy up the layout of a factory or outpost with one click: the machines go in
  columns, so that their lines cross as little as possible. One undo brings the old
  layout back.

## [0.1.1] - 2026-12-29

### Added

- Make the icons of parts and machines larger or smaller, with a slider under
  Settings, General.

### Fixed

- The icons of parts and machines show on Windows.

## [0.1.0] - 2026-12-29

### Added

- Build a factory on a canvas: place machines from a searchable recipe list,
  connect them, and move, copy, paste and delete them, with undo and redo.
- Exact numbers for every machine, connection and port while you build, with a
  full, a basic and a manual way to calculate.
- Settings per machine: limit, variant, purity or belt, clock speed, somersloops,
  auto round and title, with defaults for new machines. Cost multipliers per
  factory.
- Outposts and blueprints: group part of a factory on a canvas of its own, nested
  as deep as you like, and connect it through its inputs and outputs.
- Connections as curves, direct lines or 2D, with waypoints and a grid to snap to.
  Drag a port along its side, or press Alt with the up or down key on it, to
  change the order.
- Click a port, or press Enter on it, to see how much goes through it.
- Power, sink points, build costs and part totals: per machine on hover, and in a
  summary panel for the factory, an outpost or your selection. Storages show how
  much they fill up or empty per minute.
- A machine with a missing or wrong number says what is wrong and what to do about
  it. A list shows all problems of the factory and takes you to each.
- Build mode: check off what is built in the game. A panel shows how far you are
  and what is left, and takes you there.
- Share a factory: send a friend an invite code and build on it together. You see
  each other's changes and pointer at once, and undo only takes back your own
  changes.
- Your factory is saved on Save, automatically and on closing, with backups.
- Export a factory as documented JSON. Import those files and `.sfmd` files;
  what could not be carried over is listed.
- The app tells you when there is a newer version, with a link to it. You can turn
  that off, or check from the menu.
- The game data and icons come with the app, so it works right after installing.
- Settings for theme, language (English or Dutch), interface size, drag
  sensitivity, autosave, backups and number formats.
