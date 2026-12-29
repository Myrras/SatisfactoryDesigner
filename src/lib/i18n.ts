/** Interface texts. Names of parts, machines and recipes are their own key. */

import { useSettingsStore } from "../state/settingsStore";
import { DUTCH } from "./dutch";
import type { Language } from "./language";

export const ENGLISH = {
  "about.art":
    "Satisfactory and all of its models, names and artwork in this app are owned by Coffee Stain Studios.",
  "about.title": "About",
  "about.unofficial":
    "An unofficial fan tool. It is not affiliated with, or endorsed by, Coffee Stain Studios.",
  addInput: "Add input",
  addMachine: "Add machine",
  addOutput: "Add output",
  allBuilt: "Everything is built.",
  anyPart: "Any part",
  apply: "Apply",
  applyTo: "Apply to",
  assumedIn:
    "The numbers assume that this comes from somewhere else. Connect a supply, or leave the port open if that is fine.",
  assumedOut:
    "The numbers assume that this is taken away. Connect what uses it, or leave the port open if that is fine.",
  autosave: "Autosave",
  "autosave.minutes": "Minutes between autosaves",
  back: "Back",
  backups: "Backups",
  "backups.keep": "Backups to keep",
  backupsFailed: "Could not list the backups",
  blockedInHelp:
    "With “{mode}” this container gives nothing until something is connected to its input. Connect it, or choose another fill level in its menu.",
  blockedOutHelp:
    "With “{mode}” this container takes nothing in until something is connected to its output. Connect it, or choose another fill level in its menu.",
  Blueprint: "Blueprint",
  "blueprint.about": "An outpost whose contents can be built several times.",
  "blueprint.help":
    "An outpost is built once, a blueprint as often as needed or as its limit allows.",
  buildCosts: "Build costs",
  buildHelp: "Click what you have built. Click it again to undo that.",
  buildKeys: "Press Enter to check this off as built, and again to undo that.",
  buildMode: "Build mode",
  built: "Built",
  calculating: "Calculating…",
  calculationFailed:
    "The calculation failed, so there are no numbers. It runs again after the next change.",
  calculationStopped:
    "You stopped the calculation, so there are no numbers. It runs again after the next change.",
  cancel: "Cancel",
  capacity: "Capacity",
  clipboardRead: "Could not read the clipboard. Use the keyboard instead.",
  clipboardWrite: "Could not write the clipboard. Use the keyboard instead.",
  clock: "Clock speed",
  "clock.lower": "Lower the clock speed",
  "clock.percent": "Clock speed %",
  "clock.raise": "Raise the clock speed",
  "clock.stepHelp":
    "Go to the clock speed that needs one machine more or less.",
  close: "Close",
  conflictHelp:
    "You entered {entered}, but the values entered on other machines lead to another number. Change this value, or one of those.",
  copied: "Copied",
  "cost.elevator": "Cost of Space Elevator phases (×)",
  "cost.power": "Power use (×)",
  "cost.recipes": "Cost of recipes (×)",
  count: "Count",
  damaged: "Your saved factory could not be read.",
  "defaults.title": "Machine defaults",
  deleteConnection: "Delete connection",
  dismiss: "Dismiss",
  done: "Done",
  dragDistance: "Move before a drag starts",
  draw: "Draw",
  "draw.clear": "Clear your drawings on this canvas",
  "draw.help": "Draw on the canvas. Press Escape to stop.",
  "draw.undo": "Undo your last drawing",
  "draw.unseen":
    "Your friend’s app is an older version, which does not show drawings. Everything else works.",
  "edit.copy": "Copy",
  "edit.cut": "Cut",
  "edit.delete": "Delete",
  "edit.open": "Open",
  "edit.paste": "Paste",
  "edit.redo": "Redo",
  "edit.selectAll": "Select all",
  "edit.undo": "Undo",
  Empty: "Empty",
  emptyCanvas:
    "Double-click the floor to place a machine. Drag from its ports to connect it.",
  "error.invalidPlan":
    "This is not a factory of Satisfactory Designer, or it is broken.",
  "error.invalidSfmd": "This is not a .sfmd factory, or the file is broken.",
  "error.newerVersion":
    "It was made by another, probably newer, version of the app.",
  export: "Export",
  exportFailed: "Could not export",
  factory: "Factory",
  friend: "Friend",
  friendAt: "Your friend is in",
  friendInside: "Friend is inside",
  friendThere: "Your friend is there, or in another outpost from there",
  Full: "Full",
  gameData: "Game data",
  "gameData.broken":
    "The game data from your own game could not be read, so the app uses its built-in data. Load them again in the settings.",
  "gameData.builtIn": "In use: the data built into the app.",
  "gameData.docs":
    "This is not the file en-US.json of the game, or this version of the app cannot read it. Nothing has changed.",
  "gameData.failed": "The game data could not be changed.",
  "gameData.help":
    "After an update of the game you can load its new recipes yourself. Choose the file en-US.json, in the folder CommunityResources, Docs of the game.",
  "gameData.load": "Load from your game…",
  "gameData.own": "In use: the data from your own game, loaded on {date}.",
  "gameData.reset": "Back to built-in data",
  "gameData.sharing": "You can change this once you stop sharing.",
  general: "General",
  "grid.machines": "Machines snap to a grid",
  "grid.waypoints": "Waypoints snap to a grid",
  "grid.x": "Horizontal",
  "grid.y": "Vertical",
  goToFriend: "Go to your friend",
  groupIntoOutpost: "Group into outpost",
  heldHelp:
    "The machines connected to it hold it back. Choose the “{solver}” solver in the settings to see which part it is about.",
  heldInHelp:
    "Not enough {part} comes in. Supply more of it, or lower the limit.",
  heldOutHelp:
    "What it is connected to takes no more {part}. Use more of it, or lower the limit.",
  "import.backup": "Import backup",
  "import.connection": "Connection left out",
  "import.done": "Imported",
  "import.failed": "Could not import",
  "import.file": "Import file",
  "import.machines": "machines",
  "import.notCarriedOver": "Not carried over",
  "import.outposts": "outposts",
  "import.unknownContainer": "Unknown kind with contents, now an outpost",
  "import.unknownKey": "Unknown setting, left out",
  "import.unknownNode": "Unknown machine, kept by name",
  Impure: "Impure",
  initialLimit: "Initial limit",
  input: "Input",
  inputs: "Inputs",
  interfaceSize: "Interface size",
  iconSize: "Icon size",
  "iconSize.help":
    "On machines and lines, icons grow as far as there is room. Larger factories have more.",
  factorySize: "Factory size",
  "factorySize.help": "The machines, outposts and splitters on the canvas.",
  waypointSize: "Waypoint size",
  "waypointSize.help": "The labels and the points on the lines.",
  "size.reset": "Reset to 100%",
  invalidLimit: "Not a valid limit",
  invalidLimitHelp:
    "“{entered}” does not count as a limit. Enter a number such as 6, 1.2 or 6/5.",
  join: "Join",
  keptAs: "It is kept as",
  language: "Language",
  layout: "Layout",
  leave: "Leave",
  leftOut: "Machines without a number, left out",
  limit: "Limit",
  "limit.machines": "Most machines",
  "limit.perMinute": "Most per minute",
  lines: "Lines",
  "lines.2d": "2D",
  "lines.curves": "Curves",
  "lines.direct": "Direct",
  "lines.shape": "Shape of connections",
  linesToBuild: "Lines to build",
  machine: "Machine",
  machines: "Machines",
  machinesToBuild: "Machines to build",
  "mark.mismatch": "Mark numbers that differ from what was entered in orange",
  "mark.negative": "Mark impossible numbers in red",
  markBuilt: "Mark as built",
  markNotBuilt: "Mark as not built",
  menu: "Menu",
  negativeHelp:
    "The entered values only fit if this runs backwards, so it shows a number below zero. Change one of the values entered around it.",
  noBackups: "No backups yet",
  noNumbers: "There are no numbers to add up.",
  noProblems: "There are no problems.",
  noRecipes: "No recipes match.",
  Normal: "Normal",
  noSteadyState: "No stable state was found",
  noSteadyStateHelp:
    "The calculation found no numbers that fit all machines connected here. If parts are led back, use a priority splitter or merger there. A limit on one of the machines can help too.",
  notBuilt: "Not built",
  notConnected: "Not connected",
  nothingToBuild: "There is nothing to build yet.",
  "number.decimal": "Decimal",
  "number.decimals": "Decimals",
  "number.down": "Down",
  "number.fraction": "Fraction",
  "number.line": "Connection",
  "number.line.hover": "Connection, on hover",
  "number.machine": "Number on a machine",
  "number.machine.hover": "Number on a machine, on hover",
  "number.nearest": "Nearest",
  "number.port": "Port",
  "number.port.hover": "Port, on hover",
  "number.power.hover": "Power, on hover",
  "number.rounding": "Rounding",
  "number.style": "Format",
  "number.summary": "Summary panel",
  "number.summary.hover": "Summary panel, on hover",
  "number.title": "Numbers",
  "number.up": "Up",
  openFailed: "Could not open your factory",
  optimiser: "Optimiser",
  "optimiser.about":
    "Choose what you want to make. You get the best factory for it, ready to place on the canvas.",
  "optimiser.addPart": "Add a part",
  "optimiser.addProduct": "Add a product",
  "optimiser.all": "All",
  "optimiser.alternates": "Alternate recipes",
  "optimiser.as": "Place it as",
  "optimiser.available": "Resources per minute",
  "optimiser.available.help":
    "What you leave empty is not used. Water is there without limit, unless you enter one.",
  "optimiser.avoid": "Avoid",
  "optimiser.avoid.help":
    "These are not used or made at all. Avoid Crude Oil, for example, to go without everything that needs it.",
  "optimiser.byAvailable": "From available resources",
  "optimiser.byRates": "Amounts per minute",
  "optimiser.clock": "Highest clock speed %",
  "optimiser.decimals": "Most decimals",
  "optimiser.elsewhere": "Made elsewhere",
  "optimiser.elsewhere.help":
    "Parts you bring in from another factory, and how many per minute there are at most.",
  "optimiser.error": "It did not work",
  "optimiser.error.damagedSave": "This save is damaged, or not complete.",
  "optimiser.error.noRecipes":
    "No recipes were found in this save. The game may have changed how it saves them; tick your recipes in the list instead.",
  "optimiser.error.notASave":
    "This is not a save of Satisfactory 1.0 or later.",
  "optimiser.fewestMachines": "Fewest machines",
  "optimiser.fewestResources": "Fewest resources",
  "optimiser.import": "Import from your save",
  "optimiser.import.help":
    "Your save is a .sav file. Only the unlocked recipes are read from it, and it is not changed.",
  "optimiser.impossible":
    "{part} cannot be made with these choices. It takes this:",
  "optimiser.impossible.always": "{part} cannot be made with these choices.",
  "optimiser.importing": "Reading your save",
  "optimiser.leastPower": "Least power",
  "optimiser.left": "Also makes",
  "optimiser.left.fluid":
    "No AWESOME Sink takes this. Use it somewhere, or the factory stops when it is full.",
  "optimiser.left.solid": "Use it somewhere, or put it in an AWESOME Sink.",
  "optimiser.limits": "Limits",
  "optimiser.makes": "Makes",
  "optimiser.need.alternate":
    "The alternate recipe “{name}”, which is not unlocked",
  "optimiser.need.avoided": "{name}, which you avoid",
  "optimiser.need.resource":
    "{name}, which is not among the available resources",
  "optimiser.need.supply":
    "{name}, which no machine makes. Add it under “Made elsewhere” if you have it.",
  "optimiser.need.tier": "The recipe “{name}”, which is of a higher tier",
  "optimiser.needs": "Needs",
  "optimiser.noLimit": "No limit",
  "optimiser.notCounted":
    "Rare resources count for more, and water for nothing. The machines and power to extract resources are not included.",
  "optimiser.nothing":
    "Rounded down nothing is left. The least that fits these decimals is {least} per minute.",
  "optimiser.onlyUnlocked": "Only unlocked",
  "optimiser.over": "More than there is",
  "optimiser.place": "Place on the canvas",
  "optimiser.rates": "How many of each per minute, such as 60 or 7.5.",
  "optimiser.recipes": "Recipes",
  "optimiser.round": "Round off the products",
  "optimiser.round.down": "Down (fewer)",
  "optimiser.round.help":
    "Goes to the nearest amounts that end within these decimals for all products at once: 2.25 can stay, 0.333… cannot. The proportions stay the same.",
  "optimiser.round.off": "No",
  "optimiser.round.up": "Up (more)",
  "optimiser.run": "Design the factory",
  "optimiser.running": "Looking for the best factory…",
  "optimiser.share": "parts",
  "optimiser.shares":
    "The proportions between them: 2 and 1 makes twice as many of the first.",
  "optimiser.short":
    "There is enough for {percent}% of this. These have a limit: {parts}.",
  "optimiser.tickAll": "All",
  "optimiser.tickNone": "None",
  "optimiser.tier": "Highest tier",
  "optimiser.unlimited":
    "Nothing limits how much can be made. Enter an amount for one of the resources.",
  "optimiser.unlocked": "Unlocked",
  "optimiser.what": "What to make",
  "optimiser.with": "What to use",
  otherMachines: "Other machines",
  Outpost: "Outpost",
  "outpost.about":
    "A part of the factory with a canvas of its own, connected through its inputs and outputs.",
  outpostTotal: "Outpost total",
  output: "Output",
  outputs: "Outputs",
  part: "Part",
  "Partially Full": "Partially full",
  parts: "Parts",
  "parts.consumed": "Consumed",
  "parts.delivered": "Delivered",
  "parts.delivered.hover": "Goes to machines outside this scope",
  "parts.extracted": "Extracted",
  "parts.left": "Left over",
  "parts.left.hover": "Made, but nothing uses it",
  "parts.missing": "Missing",
  "parts.missing.hover": "Needed, but nothing supplies it",
  "parts.produced": "Produced",
  "parts.sunk": "Sunk",
  "parts.sunk.hover": "Goes into an AWESOME Sink",
  "parts.supplied": "Supplied",
  "parts.supplied.hover": "Comes from machines outside this scope",
  path: "Path",
  picture: "Export picture",
  "picture.notDrawn": "The fonts and icons of the picture did not load.",
  perMinute: "Parts per minute",
  "perMinute.short": "/min",
  portUnused: "Nothing is connected to this port, inside or outside.",
  power: "Power",
  "power.boost": "Boost",
  "power.boosted.average": "Made on average, with boost",
  "power.boosted.lowest": "Lowest made, with boost",
  "power.drawn.average": "Power used on average",
  "power.drawn.highest": "Highest power used",
  "power.left.average": "Left over on average",
  "power.left.lowest": "Lowest made minus highest used",
  "power.supplied.average": "Power made on average",
  "power.supplied.lowest": "Lowest power made",
  "power.totalDrawn.average": "Used on average",
  "power.totalDrawn.highest": "Highest used",
  "power.unboosted.average": "Made on average, without boost",
  "power.unboosted.lowest": "Lowest made, without boost",
  "problem.blocked": "Container lets nothing through",
  "problem.blueprint": "Waits for a blueprint",
  "problem.conflict": "Entered values do not match",
  "problem.held": "Limit not reached",
  "problem.negative": "Runs backwards",
  "problem.unconnected": "No machine connected",
  "problem.unentered": "Value missing",
  "problem.unknownRecipe": "Unknown recipe",
  "problem.unknownSetting": "Unknown machine setting",
  "problem.unlimited": "No limit",
  "problem.wrongPart": "Connection does not fit",
  problems: "Problems",
  problemsInside: "Problems inside",
  problemsInsideHelp:
    "Double-click to open it, or use the list of problems at the top right.",
  Pure: "Pure",
  putsOut: "Outputs",
  "recipe.alternate": "alternate",
  rename: "Rename",
  save: "Save",
  saveFailed: "Could not save",
  saves: "Saves",
  scope: "Scope",
  "scope.everything": "Everything",
  "scope.outpost": "This outpost",
  "scope.outpostBelow": "This outpost and those inside",
  "scope.selected": "Selected",
  "scope.selectedBelow": "Selected and inside those",
  searchParts: "Search parts",
  searchPlaceholder: "Search recipe, machine or part",
  searchRecipes: "Search recipes",
  settings: "Settings",
  settingsFailed: "Could not save the settings",
  share: "Share with a friend",
  "share.badCode":
    "That is not an invite code. Copy the whole code and try again.",
  "share.code": "Invite code",
  "share.codeHelp":
    "Send this code to your friend. Whoever has it can join and change your factory until you stop.",
  "share.connected": "Connected: you both see each change at once",
  "share.denied": "This code no longer works. Ask your friend for a new one.",
  "share.failed":
    "Sharing stopped because something went wrong. Make a new code to go on.",
  "share.friendLeft": "Your friend left. The code still works.",
  "share.full":
    "Someone else has already joined this factory. There is room for one.",
  "share.gameData":
    "The two apps have different game data, so the numbers would not be the same. Use the same version of the app, and the same game data in the settings.",
  "share.guestHelp":
    "This is your friend’s factory. Your own is saved, and comes back when you leave.",
  "share.joinHelp":
    "Paste the code of your friend. Your own factory is saved first, and comes back when you leave.",
  "share.joining": "Connecting…",
  "share.joinTitle": "Join a friend",
  "share.keep": "Keep a copy of the shared factory",
  "share.loading": "Game data are being loaded. Try again when that is done.",
  "share.local":
    "The public relays cannot be reached, so your friend can only join from the same network.",
  "share.lost":
    "The connection was lost, and your friend’s app could not be found again. Your own factory is back.",
  "share.network":
    "The network cannot be used. Check your internet connection and firewall.",
  "share.notSaved":
    "Your own factory could not be saved, so sharing did not start.",
  "share.off": "off",
  "share.privacy":
    "The two apps connect straight to each other where they can, so you can see each other’s IP address.",
  "share.reconnecting":
    "Connection lost, trying again. You can go on: your changes come together later.",
  "share.start": "Make an invite code",
  "share.startHelp":
    "Build this factory together, for as long as your app is open.",
  "share.starting": "Making a code…",
  "share.startTitle": "Share this factory",
  "share.stop": "Stop sharing",
  "share.stopped": "Your friend stopped sharing. Your own factory is back.",
  "share.tooLarge": "This factory is too large to share.",
  "share.unreachable":
    "Your friend’s app cannot be reached. Check that it is still sharing, and that you are both online.",
  "share.unsuitable":
    "There is something in this factory that cannot be shared, such as a very long name.",
  "share.version":
    "One of the two apps is older. Update both to the same version.",
  "share.waiting": "Waiting for your friend…",
  "share.youLeft": "You left. Your own factory is back.",
  showBackups: "Show backups",
  showOnCanvas: "Show on the canvas",
  sinkPoints: "Sink points",
  "sinkPoints.given": "Sink points of the outputs",
  "sinkPoints.hover": "Sink points, on hover",
  "sinkPoints.perMinute": "Points per minute",
  "sinkPoints.taken": "Sink points of the inputs",
  "sinkPoints.total": "Total points",
  solver: "Solver",
  "solver.basic": "Basic",
  "solver.full": "Full",
  "solver.manual": "Manual",
  "solver.none": "None",
  Somersloop: "Somersloop",
  specialNodes: "Special nodes",
  stop: "Stop",
  "storage.empty":
    "There is always room for more. It only gives what comes in.",
  "storage.fillLevel": "Fill level",
  "storage.fills": "What the containers fill up with",
  "storage.from": "From storage",
  "storage.full": "It never runs out. It only takes in what goes out.",
  "storage.gives": "What the containers give",
  "storage.into": "Into storage",
  "storage.kept": "per minute kept in storage",
  "storage.partial": "It never runs out and there is always room for more.",
  "storage.passThrough": "Pass through",
  "storage.passThroughHelp": "Everything that comes in goes out again.",
  summary: "Summary",
  takesIn: "Takes in",
  theme: "Theme",
  "theme.dark": "Dark",
  "theme.light": "Light",
  "theme.system": "System",
  thisFactory: "This factory",
  tidy: "Tidy up layout",
  "tidy.onMap":
    "Tidy up layout: turn off the world map first, because this moves everything off its place on it.",
  tier: "Tier",
  title: "Title",
  toBlueprint: "Turn into blueprint",
  toBuild: "To build",
  toOutpost: "Turn into outpost",
  unconnectedHelp:
    "Without a machine there is nothing to calculate. Connect this to one, or delete it.",
  "unentered.help":
    "The values you entered do not settle this one. Enter the value of “{name}”, or of a machine connected to it.",
  "unentered.help.alone": "Nothing settles this value. Enter it.",
  "unentered.help.connected":
    "The values you entered do not settle this one. Enter the value of a machine connected to it.",
  unknown: "unknown",
  unknownRecipeHelp:
    "The game data has no recipe with this name, so the numbers leave it out. Replace it with a recipe that exists.",
  unknownSettingHelp:
    "The game data does not know its variant, capacity or number of Somersloops, so the numbers leave it out. Choose another one in its menu.",
  "unlimited.help":
    "Nothing limits how much goes through, so it cannot be calculated. Enter a limit on “{name}”, or on a machine connected to it.",
  "unlimited.help.alone":
    "Nothing limits how much goes through, so it cannot be calculated. Enter a limit.",
  "unlimited.help.connected":
    "Nothing limits how much goes through, so it cannot be calculated. Enter a limit on a machine connected to it.",
  "update.available": "Version {newer} is out. You have {current}.",
  "update.check": "Check for updates",
  "update.failed": "Could not check for updates",
  "update.newest": "There is no newer version. You have {current}.",
  "update.onStart": "Check for updates on start",
  "update.open": "Open the download page",
  "update.openFailed": "Could not open the download page",
  variant: "Variant",
  waitsHelp:
    "This depends on the blueprint “{name}”, and its contents have no numbers yet. Open that blueprint and solve the problem there.",
  "waypoint.add": "Add waypoint",
  "waypoint.lineUp": "Line up with the connection",
  wholeMachines: "Whole machines",
  "wholeMachines.help":
    "Uses a whole number of machines, and lowers the clock speed to match.",
  worldMap: "World map",
  "worldMap.top": "World map: only on the top level, not inside an outpost.",
  wrongPartHelp:
    "This connection carries {part}, but “{name}” has {own} at that port, so the numbers leave it out. Right-click the connection to delete it, and connect the right parts.",
  wrongPortHelp:
    "This connection carries {part}, but “{name}” has no such port, so the numbers leave it out. Right-click the connection to delete it.",
};

/** The names the game uses now; the keys are what saved factories have. */
const NAMES: Record<string, string> = {
  Screw: "Screws",
  "Cast Screw": "Cast Screws",
  "Steel Screw": "Steel Screws",
  "Leached Iron ingot": "Leached Iron Ingot",
};

const TEXTS: Record<Language, Record<string, string>> = {
  en: ENGLISH,
  nl: DUTCH,
};

/** A key of ours, or a name from the game data. */
export type Key = keyof typeof ENGLISH | (string & {});

const translate = (language: Language, key: Key): string =>
  TEXTS[language][key] ?? NAMES[key] ?? key;

/** For messages made outside a component. */
export const t = (key: Key) =>
  translate(useSettingsStore.getState().language, key);

export function useT() {
  const language = useSettingsStore((s) => s.language);
  return (key: Key) => translate(language, key);
}
