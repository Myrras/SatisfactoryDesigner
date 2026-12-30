# Satisfactory Designer

Plan your factories for the game Satisfactory before you build them. Place machines,
connect them, and the app works out how many of each you need and how much goes
through every belt. For macOS and Windows.

![A factory for modular frames, with the number of machines and parts per minute everywhere](docs/media/overview.png)

**Disclaimer:** this is an unofficial fan tool. It is not affiliated with, or endorsed
by, Coffee Stain Studios. Satisfactory and all of its models, names and artwork,
including the icons and the map in this repository, are owned by Coffee Stain Studios.
FICSIT Atlas rendered the realistic map. The app was inspired by David Price's
Satisfactory Modeler. It is not affiliated with either of them.

**Contents:**
[Install](#install) ·
[Place and connect](#place-and-connect-machines) ·
[Limits](#limits-and-numbers) ·
[Machine settings](#machine-settings) ·
[Ports](#ports) ·
[Outposts and blueprints](#outposts-and-blueprints) ·
[World map](#world-map) ·
[Optimiser](#optimiser) ·
[Layout](#keep-it-tidy) ·
[Summary](#summary) ·
[Build mode](#build-mode) ·
[Problems](#when-something-is-wrong) ·
[Share](#build-together-with-a-friend) ·
[Updates](#updates) ·
[Game data](#game-data) ·
[Copy and undo](#copy-paste-and-undo) ·
[Save, import and export](#save-import-and-export) ·
[Settings](#settings)

## Install

Download the installer from the
[latest release](https://github.com/Myrras/SatisfactoryDesigner/releases/latest).
The app is not signed by a registered developer, so your system warns you the
first time.

**macOS** (Apple Silicon)

1. Open the `.dmg` and drag Satisfactory Designer to Applications.
2. Open the app. Gatekeeper blocks it.
3. Go to System Settings, Privacy & Security, and click **Open Anyway**.

If macOS says the app is damaged, remove the download mark and open it again:

```sh
xattr -dr com.apple.quarantine "/Applications/Satisfactory Designer.app"
```

**Windows**

1. Run the `-setup.exe` installer.
2. On "Windows protected your PC" (SmartScreen), click **More info**, then
   **Run anyway**.

## Place and connect machines

![Placing machines, connecting them and entering a limit](docs/media/place.gif)

- Double-click the floor. A list opens with every recipe in the game, alternates
  included. Search by recipe, machine or part.
- Drag from a port to an empty spot to add the next machine. The list then only has
  what fits.
- Drag from port to port to connect two machines.
- On the left of the list are splurgers (splitter and merger in one), priority
  splitters and mergers, storage containers, the AWESOME Sink, the Dimensional Depot,
  outposts and blueprints.
- Drag the floor to look around and scroll to zoom.

## Limits and numbers

![Changing a limit changes the numbers of the whole factory](docs/media/limit.gif)

Type a limit on one machine, such as `6`, `1.2` or `6/5`. All other numbers follow at
once: how many machines you need, and how many parts per minute go through each
connection.

- A **red** number beside a port is what you still have to bring in from somewhere
  else. A **green** number is what is left over.
- A limit is the most a machine may do. If there are more limits, the tightest one
  counts.
- Hover over a machine for its power, sink points and build costs.
- A storage container shows how much it fills up (`+`) or empties (`-`) per minute.

## Machine settings

Right-click a machine to change it. Select more machines first to change them all in
one go.

| Any machine | A miner |
| --- | --- |
| ![Title, limit, clock speed, whole machines and somersloops](docs/media/settings-machine.png) | ![Miner variant, purity and limit per minute](docs/media/settings-miner.png) |

- **Title:** your own name for it.
- **Limit:** as a number of machines, or in parts per minute.
- **Clock speed:** type it, or use − and + to go to the clock speed that needs one
  machine more or less.
- **Whole machines:** uses a whole number of machines and lowers the clock speed to
  match.
- **Somersloops:** click how many go in each machine.
- **Variant and capacity:** the type of miner and the purity of the node, for example.
- **Fill level** of a container: partially full, full, empty or pass through.

## Ports

Click a port to see exactly how much goes through it.

![The number of screws that go into a machine](docs/media/port.png)

Do lines cross? Drag a port up or down along its side to change the order.

![Dragging an input below the other one so that the lines no longer cross](docs/media/reorder-ports.gif)

## Outposts and blueprints

Group a part of your factory to keep a large plan easy to read. You can put outposts
inside outposts, as deep as you like.

![Selecting machines, grouping them into an outpost, and looking inside](docs/media/outpost.gif)

- Drag with the right mouse button to select machines, right-click one of them and
  choose **Group into outpost**. The connections stay.
- Double-click an outpost to open it. Press Escape or click the path at the top left
  to go back.
- Inside, the bars at the left and right are its inputs and outputs. Click **+** to
  add one. Right-click a port to remove it.

A **blueprint** is an outpost that you build more than once. Design it once, and the
app tells you how many copies you need. Right-click an outpost to turn it into a
blueprint, or back.

![A blueprint of a smelter block that is needed four times](docs/media/blueprint.png)

## World map

Put your outposts where they are in the game. Click the button with the map, or choose
**World map** in the menu, to show the map of the game behind your factory.

![Turning on the world map and dragging outposts to their place on it](docs/media/world-map.gif)

- Scroll to zoom out until you see the whole map, and drag each outpost to its place.
  It stays there, whatever you zoom to or set as the size of your factories.
- The button with the mountains, beside it, switches between the map of the game and a
  realistic one, which [FICSIT Atlas](https://ficsit-atlas.com) rendered. Everything stays
  on its place.
- The map is only on the top level, not inside outposts and blueprints. The app
  remembers whether it is on, and which one.
- While it is on, **Tidy up layout** is off on the top level, because that would move
  everything off its place.
- **Export picture** leaves the map out.
- Do you share your factory? Then your outposts are on the same places on the map of
  your friend, who turns it on or off separately.

![Outposts on the realistic map](docs/media/world-map-realistic.png)

## Optimiser

Choose what you want to make, and the app designs the best factory for it. Open it with
the magic wand at the top right.

![Steel parts to make on the left, and three designs for them compared on the right](docs/media/optimiser.png)

1. Add your products: type a part of the name. Enter how many of each you want per
   minute, or [start from what you have](#start-from-what-you-have).
2. Click **Import from your save** and choose the `.sav` file of your game, so that only
   the alternate recipes you unlocked are used. Or tick them in the list, or choose
   **All**. On Windows the saves are in `%LOCALAPPDATA%\FactoryGame\Saved\SaveGames`.
3. Wait a second, and you get three designs side by side: with the fewest resources, the
   fewest machines and the least power. The lowest number of each line stands out. Turn
   **Design by itself after a change** off to start it yourself with **Design the
   factory**.
4. Click **Place on the canvas** above the one you like. It becomes an outpost or a
   blueprint that you can change like any other, tidied up inside.

Give what you filled in a name at the top to **save** it, and open it again later, also
in another factory.

Under **More options** you can also:

- **Avoid** parts. Without Crude Oil, for example, nothing that needs oil is used.
- List parts that are **made elsewhere**, with how many there are.
- Set the highest **tier** and **clock speed**. The save only tells which alternate
  recipes you have, so set the tier if you are not at the end of the game.
- **Round off** the products to amounts that end within the decimals you choose, up or
  down. 2.25 can stay, but 0.333… goes to 0.33 or 0.34, exactly.

### Start from what you have

Choose **From available resources** and enter how much there is per minute. You get as
much as possible.

![480 Crude Oil with all other resources unlimited, and what the rocket fuel takes](docs/media/optimiser-resources.png)

- Turn on **All other resources are unlimited** to enter only what counts. With 480
  Crude Oil you see how much rocket fuel that makes, and how much sulfur, coal and
  nitrogen it takes. What you enter is then all there is: a Converter does not make
  more of it. Enter 0 for what you do not have.
- With more products, each gets a **share** in percent of the number of items: 50 and 50,
  or 33 1/3 for each of three. Change them as you like. If they do not add up to 100,
  only the proportions count. **Round off the products** makes nice amounts of them.
- If it can be made without what you entered, there is no limit. The app then says from
  which resources, so that you can enter an amount for one of those.

### Miners, extractors and belts

Under each resource you see how many miners or extractors it takes, the clock speed of
the last one if it does not have to run at full speed, and the belt or pipe that carries
all of it. For example 480 sulfur per minute: 2 × Miner Mk.3 on normal nodes, and a Mk.4
belt. Choose the miner and the purity of the nodes at **Needs per minute**. The app
remembers them.

This is only a count: they are not placed, and their power is not in the numbers.

### Make power

Add **Power from any fuel**, or from one fuel such as **Power from Rocket Fuel**. Enter
how many MW you want, or how much you have of a resource to see how much power that gives.

![480 Crude Oil as rocket fuel, with the power and the generators it gives](docs/media/optimiser-power.png)

You see how many generators it takes, and what they burn. **Power left over** is what
remains after the machines in the design, which make the fuel. A design can make more
power than you asked for, by burning what would otherwise be left over. It then says so.
The generators are placed too. Nuclear waste is listed with what is left over.

### If it cannot be made

The app tells what to change, and how much per minute that takes. All of it is needed.
There may be other ways, but this one is tried out first. Click **Change this and
design** to do it.

![What to add to make rocket fuel from 480 Crude Oil](docs/media/optimiser-advice.png)

A recipe that it asks you to unlock is then ticked in your list.

### Good to know

- Rare resources count for more: each counts by how much of it there is on the map.
  Water counts for nothing.
- The number of machines, the power and the build costs are without miners and
  extractors. Somersloops are not used.
- A saved setup is kept with the settings of the app, not in your factory. The alternate
  recipes you unlocked are not part of it.
- What is made besides your products is used again where possible. What is left over is
  listed, and gets an output of its own.
- For large factories it is a very good design, but there may be one with a machine less.
- Nothing in your save is changed, and only the unlocked recipes are read.

## Keep it tidy

Click the button with the three boxes, or choose **Tidy up layout** in the menu, to line
up all machines on the canvas you are looking at, so that lines cross as little as
possible. It replaces the waypoints you made there, and you can undo it.

![A messy factory that is lined up with one click](docs/media/tidy.gif)

Double-click the number on a line to add a waypoint, and drag it to lead the line
around something. Double-right-click a waypoint to remove it. On a line without
waypoints, that removes the line.

![Adding two waypoints to a line and dragging them](docs/media/waypoints.gif)

Choose the shape of the lines in the settings:

| Curves | Direct | 2D |
| --- | --- | --- |
| ![Curved lines](docs/media/lines-curves.png) | ![Straight lines](docs/media/lines-direct.png) | ![Lines with square corners](docs/media/lines-2d.png) |

Machines and waypoints can also snap to a grid. You choose its size, and can line up
what is already there.

## Summary

Click **Σ** for the totals of the whole factory, of one outpost or of what you have
selected.

![The summary panel with parts and power](docs/media/summary.png)

- **Parts:** what is extracted, produced, used, missing and left over. Search, sort,
  or click a part to mark the machines that make or use it.
- **Power:** used, made and left over.
- **Sink points** per minute.
- **Machines** and **build costs:** what you need to build it all.

## Build mode

Click the hammer when you start building in the game. The factory then shows what to
build:

- **Machines:** how many to place, the clock speed to set, and what each of them puts
  out per minute. 2.25 Constructors become 3 at 75%. Hover over a machine to see
  what each takes in, and the build costs.
- **Lines:** the lowest mark of belt or pipe that carries it. `2× Mk.6` means two belts
  beside each other.
- **Groups:** a dark tag with `Σ` shows what connected lines of one part carry together,
  and the belt for that: your manifold or load balancer. Three factories that make 30
  concrete each, for two that use 45, get a tag with 90 and Mk.2. Their own lines stay
  Mk.1.
- A `≈` is in front of a rounded number. Hover for the exact one.
- An orange count with `≠ 2` beside it means that you entered 2, but the rest of the
  factory leads to another number. Hover for the reason.

Click each machine and line that is done. The panel shows how far you are and what is
left. Click something in that list to go to it.

![Build mode shows how many machines to place, at what clock speed and on which belts, and checks off what is built](docs/media/build-mode.gif)

## When something is wrong

A machine with a missing or wrong number gets a mark. Hover over the mark to read
what is wrong and what you can do about it. The button with the exclamation mark
lists all problems. Click one to go to it.

![The list of problems, and the message of one machine](docs/media/problems.png)

## Build together with a friend

![Two windows: one makes an invite code, the other joins and adds a machine](docs/media/share.gif)

1. Click the share button and then **Make an invite code**.
2. Send the code to your friend.
3. Your friend pastes it under **Join a friend**.

You see each other's changes and mouse pointer right away. Undo only takes back your
own changes.

- **Find each other:** the outpost your friend is inside of is marked with their
  pointer. The share panel says where that is, and **Go to your friend** takes you
  there.
- **Draw:** click the pencil and draw on the canvas to show what you mean. Your friend
  sees it right away. The buttons beside it undo or clear your own drawings, and
  Escape stops. Drawings are not saved, and also work when you don't share.

![Finding a friend inside an outpost, who then draws a circle around a machine](docs/media/find-and-draw.gif)

Good to know:

- You share with one friend at a time, for as long as your app is open. Both of you
  need the same version of the app and the same [game data](#game-data).
- Your app saves the shared factory. Your friend's own factory is kept safe and comes
  back after leaving. Your friend can keep a copy of the shared one.
- If the connection drops, you can both go on. The app keeps trying for five minutes
  and then puts your changes together. If you both changed the same thing, one of the
  two stays.

### Privacy

- **You and your friend can see each other's IP address**, because the two apps
  connect straight to each other where they can. Nobody else can read what you share.
- While you share or join, the app also uses public servers of a company called n0.
  They help the two apps find each other, and pass on the encrypted data if there is
  no direct connection. They see your IP address, but not your factory.
- Anyone with the code can join and change your factory until you stop sharing. Only
  send it to your friend. You get a new code each time.
- If you don't share or join, none of this happens. The only other thing the app does
  online is [checking for updates](#updates).

macOS may ask for access to devices on your local network. That is only needed for a
friend on the same network. You can change it in System Settings, Privacy & Security,
Local Network. Some networks block the public servers. Then you can only share with
someone on the same network, and the app tells you so.

## Updates

When it starts, the app looks if there is a newer version and tells you so, with a button
to the download page. It never installs anything by itself. **Check for updates** in the
menu does the same.

For this the app asks GitHub for the number of the latest version. GitHub then sees your
IP address, as with any website, but nothing about you or your factory is sent. You can
turn it off in the settings, under **General**.

## Game data

The recipes and machines of the game come with the app. Is there an update of the game,
but no new version of the app yet? Load them from your own game: go to **Settings**,
**Game data**, and click **Load from your game…**. Choose this file in the folder where
the game is installed:

```text
CommunityResources\Docs\en-US.json
```

In Steam you find that folder by right-clicking the game: **Manage**, **Browse local
files**. The app only reads the file, and nothing is sent anywhere.

- The settings show which data are in use. They stay in use, also after an update of the
  app, until you click **Back to built-in data**.
- If the app cannot read the file, it says so and nothing changes. A large update of the
  game can still need a new version of the app.
- A machine whose recipe no longer exists stays in your factory, marked as a problem.
- A connection that no longer fits, because a recipe takes or makes other parts now, is
  marked as a problem and left out of the numbers. Delete it and connect the right parts.
- If you imported a factory with machines that the app did not know, open it before you
  load the game data. Its connections then move to the right ports.
- Something new without a picture gets a cube with a question mark.
- To share a factory, you and your friend need the same game data.

## Copy, paste and undo

![Selecting three machines, copying and pasting them, and undoing it](docs/media/copy-undo.gif)

| | macOS | Windows |
| --- | --- | --- |
| Undo / redo | ⌘Z / ⇧⌘Z | Ctrl+Z / Ctrl+Shift+Z |
| Cut / copy / paste | ⌘X / ⌘C / ⌘V | Ctrl+X / Ctrl+C / Ctrl+V |
| Select all | ⌘A | Ctrl+A |
| Save | ⌘S | Ctrl+S |
| Delete what is selected | Delete or Backspace | Delete or Backspace |

Machines are pasted where your mouse is, with their settings and connections. The
same actions are in the menu at the top right.

## Save, import and export

Your factory is saved every few minutes, when you close the app and when you choose
**Save**. Older versions are kept as backups. Go back to one with **Import backup**.

With **Export** you save your factory as a file, to keep or to give to someone.
**Export picture** saves all of the factory, or of the outpost you have open, as a PNG to share.
**Import file** opens such a file. It also opens `.sfmd` files. The app then lists what
it could not take over. An import takes the place of the factory you have open, and you
can undo it.

![An imported file, with a list of what could not be taken over](docs/media/import.png)

## Settings

![The top of the settings screen, with the sizes and the game data](docs/media/settings.png)

- **General:** language, theme, interface size, the size of factories, waypoints and icons,
  how far the mouse moves before a drag starts, the solver, and whether to check for
  updates.
  The **solver** is how the numbers are worked out. Leave it on **Full**. **Basic** is a
  simpler way, **Manual** only works out what follows from the numbers you enter, and
  **None** turns the numbers off.
- **Game data:** which recipes and machines the app uses, see [Game data](#game-data).
- **Layout:** the shape of the lines, and the grids.
- **Machine defaults:** what new machines start with, such as the type of miner. One
  click changes the machines you already have. This is also where you set the cost
  multipliers of your game for recipes, power and the Space Elevator.
- **Saves:** how often to save, and how many backups to keep.
- **Numbers:** fractions or decimals, how many decimals and how to round, for each
  place that shows numbers.

Factories, waypoints and icons each have their own size:

| Normal | Larger factories |
| --- | --- |
| ![Everything at 100%](docs/media/size-normal.png) | ![Factories at 150%](docs/media/size-factories.png) |
| **Larger waypoints** | **Larger icons** |
| ![Waypoints at 150%](docs/media/size-waypoints.png) | ![Icons at 150%](docs/media/size-icons.png) |

The app is in **English and Dutch**, and has a **light and a dark** theme. At first it
follows your system. Names from the game stay in English.

| Light | Dark, in Dutch |
| --- | --- |
| ![The light theme](docs/media/light.png) | ![The dark theme with the menu in Dutch](docs/media/dutch.png) |

## More

- Found a bug? [Open an issue](https://github.com/Myrras/SatisfactoryDesigner/issues/new/choose).
- A question or an idea? Go to the
  [discussions](https://github.com/Myrras/SatisfactoryDesigner/discussions).
- What changed in each version: [CHANGELOG.md](CHANGELOG.md).
- Help build the app, or read about its file format: [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The [MIT license](LICENSE) covers the code of this app. It does not cover the game's
models, names and artwork, which are owned by Coffee Stain Studios, or the realistic map
by FICSIT Atlas. See [game/NOTICE.md](game/NOTICE.md).

---

Inspired by [Satisfactory Modeler](https://store.steampowered.com/app/3187030/Satisfactory_Modeler/).

Map rendered by [FICSIT Atlas](https://ficsit-atlas.com): the realistic world map.
