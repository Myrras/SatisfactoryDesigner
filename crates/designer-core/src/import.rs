//! Files of the user's choice: our own JSON, or a `.sfmd`. What of the latter
//! has no place here is reported, never just lost.

use std::collections::{BTreeMap, HashMap};

use num_rational::BigRational as Q;
use num_traits::Signed;
use serde::Serialize;
use serde_json::{Map, Value};

use crate::amount::parse_typed;
use crate::plan::{
    Format, Multipliers, NodeKind, Plan, PlanConnection, PlanError, PlanNode, Point, PortRef,
    StorageMode,
};
use crate::GameData;

/// `X` and `Y` in a `.sfmd` are the middle of a node; its ports are this far
/// above that.
const PORTS_ABOVE_MIDDLE: f64 = 18.0;
// The sizes of `MachineNode.module.css`, to put our ports where those were.
const BORDER: f64 = 2.0;
const ICON: f64 = 44.0;
const PORT: f64 = 24.0;
const PORTS_HEIGHT: f64 = 42.0;
const TITLE_WIDTH: f64 = 92.0;
/// Further out is a broken file, not a factory.
const FARTHEST: f64 = 1e9;
/// Longer is no number somebody typed, and slow to calculate with.
const LONGEST_LIMIT: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Code {
    /// Came in as a recipe of that name.
    UnknownNode,
    /// Unknown, but with contents: came in as an outpost.
    UnknownContainer,
    UnknownKey,
    NotCarriedOver,
    Connection,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Remark {
    pub code: Code,
    pub detail: String,
    pub count: usize,
}

#[derive(Debug, Serialize)]
pub struct Imported {
    pub plan: Plan,
    pub remarks: Vec<Remark>,
}

/// Which of the two it is shows from the content. `data` is only asked for a
/// `.sfmd`: ours loads without the game data.
pub fn import<'a, E: From<PlanError>>(
    bytes: &[u8],
    data: impl FnOnce() -> Result<&'a GameData, E>,
) -> Result<Imported, E> {
    let value: Value =
        serde_json::from_slice(bytes).map_err(|e| PlanError::Invalid(e.to_string()))?;
    match value.as_object() {
        Some(file) if file.contains_key("Data") && !file.contains_key("version") => {
            let sfmd = Sfmd {
                data: data()?,
                remarks: BTreeMap::new(),
                connections: Vec::new(),
            };
            Ok(sfmd.read(file)?)
        }
        _ => Ok(Imported {
            plan: Plan::from_value(value)?,
            remarks: Vec::new(),
        }),
    }
}

fn broken(what: impl Into<String>) -> PlanError {
    PlanError::Sfmd(what.into())
}

/// The value of `key`, an error if it is there but not what `read` takes.
fn field<'a, T>(
    node: &'a Map<String, Value>,
    key: &str,
    read: impl Fn(&'a Value) -> Option<T>,
) -> Result<Option<T>, PlanError> {
    let wrong = || broken(format!("\"{key}\" has the wrong type"));
    node.get(key)
        .map(|value| read(value).ok_or_else(wrong))
        .transpose()
}

fn list(value: &Value) -> Result<&[Value], PlanError> {
    let list = value.as_array().map(Vec::as_slice);
    list.ok_or_else(|| broken("a list of connections is no list"))
}

struct Node<'a> {
    raw: &'a Map<String, Value>,
    name: &'a str,
    parent: Option<usize>,
    kind: NodeKind,
    /// The parts of the ports of a recipe, by port; empty for anything else.
    inputs: Vec<String>,
    outputs: Vec<String>,
    /// A recipe the game data does not have: its ports are those in use.
    unknown: bool,
}

/// `index`, or `[index, part or port?, waypoints?]`.
struct Source<'a> {
    node: usize,
    port: Option<u64>,
    part: Option<&'a str>,
    waypoints: Vec<Point>,
}

fn source(value: &Value) -> Result<Source<'_>, PlanError> {
    let wrong = || broken(format!("not a connection: {}", short(&value.to_string())));
    let (first, rest) = match value {
        Value::Array(items) => items.split_first().ok_or_else(wrong)?,
        number => (number, &[][..]),
    };
    let mut source = Source {
        node: first
            .as_u64()
            .ok_or_else(wrong)?
            .try_into()
            .map_err(|_| wrong())?,
        port: None,
        part: None,
        waypoints: Vec::new(),
    };
    for (i, item) in rest.iter().enumerate() {
        match item {
            Value::Number(n) if i == 0 => source.port = Some(n.as_u64().ok_or_else(wrong)?),
            Value::String(part) if i == 0 => source.part = Some(part),
            Value::Array(points) if i + 1 == rest.len() => {
                for point in points {
                    let [x, y] = point.as_array().map(Vec::as_slice).ok_or_else(wrong)? else {
                        return Err(wrong());
                    };
                    source.waypoints.push(Point {
                        x: coordinate(x.as_f64().ok_or_else(wrong)?)?,
                        y: coordinate(y.as_f64().ok_or_else(wrong)?)?,
                    });
                }
            }
            _ => return Err(wrong()),
        }
    }
    Ok(source)
}

fn coordinate(value: f64) -> Result<f64, PlanError> {
    if value.abs() <= FARTHEST {
        Ok(value)
    } else {
        Err(broken(format!("a position is out of range: {value}")))
    }
}

/// Names and titles from the file, cut off for messages.
fn short(text: &str) -> String {
    match text.char_indices().nth(80) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

struct Sfmd<'a> {
    data: &'a GameData,
    remarks: BTreeMap<(Code, String), usize>,
    connections: Vec<PlanConnection>,
}

impl<'a> Sfmd<'a> {
    fn remark(&mut self, code: Code, detail: &str) {
        *self.remarks.entry((code, short(detail))).or_default() += 1;
    }

    fn read(mut self, file: &'a Map<String, Value>) -> Result<Imported, PlanError> {
        let mut multipliers = Multipliers::default();
        for (key, value) in file {
            match key.as_str() {
                "Data" => {}
                "Version" if value == "1.0" => {}
                "Version" => self.remark(Code::NotCarriedOver, &format!("Version: {value}")),
                "SpaceElevatorMultiplier" | "InputMultiplier" | "PowerMultiplier" => {
                    let text = value
                        .as_str()
                        .ok_or_else(|| broken(format!("\"{key}\" has the wrong type")))?;
                    let number = Some(text)
                        .filter(|t| t.len() <= LONGEST_LIMIT)
                        .and_then(parse_typed);
                    match number {
                        None => self.remark(Code::NotCarriedOver, &format!("{key}: {text}")),
                        Some(number) if Some(&number) == parse_typed("1").as_ref() => {}
                        Some(_) => {
                            let slot = match key.as_str() {
                                "InputMultiplier" => &mut multipliers.input,
                                "PowerMultiplier" => &mut multipliers.power,
                                _ => &mut multipliers.space_elevator,
                            };
                            *slot = Some(text.to_owned());
                        }
                    }
                }
                // What is on screen and how: the user's own settings stay.
                "Zoom" | "PanX" | "PanY" | "Outpost" | "UseBuildingGrid" | "BuildingGridX"
                | "BuildingGridY" | "UseConnectionGrid" | "ConnectionGridX" | "ConnectionGridY"
                | "Path" | "Solver" | "Language" => {}
                _ => self.remark(Code::UnknownKey, key),
            }
        }

        let data = file["Data"]
            .as_array()
            .ok_or_else(|| broken("\"Data\" is no list"))?;
        let mut nodes = self.nodes(data)?;
        for i in 0..nodes.len() {
            self.wire(&mut nodes, i)?;
        }

        let mut plan_nodes = Vec::with_capacity(nodes.len());
        for (i, node) in nodes.iter().enumerate() {
            plan_nodes.push(self.node(i, node)?);
        }
        spread_parts(&plan_nodes, &mut self.connections);
        let plan = Plan {
            format: Format::default(),
            version: 1,
            nodes: plan_nodes,
            connections: self.connections,
            multipliers: (multipliers != Multipliers::default()).then_some(multipliers),
        };
        // What is left to check here, such as outposts inside each other.
        plan.validate().map_err(|error| match error {
            PlanError::Invalid(what) => broken(what),
            other => other,
        })?;
        let remarks = self.remarks.into_iter();
        Ok(Imported {
            plan,
            remarks: remarks
                .map(|((code, detail), count)| Remark {
                    code,
                    detail,
                    count,
                })
                .collect(),
        })
    }

    /// What each node is, before anything is connected.
    fn nodes(&mut self, data: &'a [Value]) -> Result<Vec<Node<'a>>, PlanError> {
        let mut read = Vec::with_capacity(data.len());
        let mut contains = vec![false; data.len()];
        for value in data {
            let raw = value
                .as_object()
                .ok_or_else(|| broken("a node is no object"))?;
            let name = field(raw, "Name", Value::as_str)?
                .ok_or_else(|| broken("a node has no \"Name\""))?;
            let parent = field(raw, "Parent", Value::as_u64)?;
            let parent = parent
                .map(|p| {
                    let p = usize::try_from(p).ok().filter(|&p| p < data.len());
                    p.ok_or_else(|| broken("a \"Parent\" is out of range"))
                })
                .transpose()?;
            if let Some(parent) = parent {
                contains[parent] = true;
            }
            read.push((raw, name, parent));
        }

        let mut nodes = Vec::with_capacity(data.len());
        for ((raw, name, parent), contains) in read.into_iter().zip(contains) {
            let sides = |key: &str| {
                let sides = field(raw, key, Value::as_array)?;
                let count = sides.map_or(0, Vec::len);
                u32::try_from(count).map_err(|_| broken("too many ports"))
            };
            let outpost = |title: &str, blueprint| -> Result<NodeKind, PlanError> {
                Ok(NodeKind::Outpost {
                    title: field(raw, "Title", Value::as_str)?
                        .unwrap_or(title)
                        .to_owned(),
                    blueprint,
                    inputs: sides("Inputs")?,
                    outputs: sides("InteriorInputs")?,
                })
            };
            let (mut inputs, mut outputs, mut unknown) = (Vec::new(), Vec::new(), false);
            let kind = match name {
                "Outpost" => outpost("", false)?,
                "Blueprint" => outpost("", true)?,
                "Splurger" => NodeKind::Splurger,
                "Priority Splurger" => NodeKind::PrioritySplurger,
                "Priority Splitter" => NodeKind::PrioritySplitter,
                "Priority Merger" => NodeKind::PriorityMerger,
                "Storage Container" => NodeKind::Storage {
                    mode: match raw.get("Capacity").and_then(Value::as_str) {
                        Some("Full") => StorageMode::Full,
                        Some("Empty") => StorageMode::Empty,
                        _ => StorageMode::PartiallyFull,
                    },
                },
                "AWESOME Sink" => NodeKind::Sink,
                "Dimensional Depot" => NodeKind::Depot,
                _ => {
                    let recipe = self.data.recipes.iter().find(|r| r.name == name);
                    if let Some(recipe) = recipe {
                        let (takes, gives) = recipe.rates();
                        inputs = takes.into_iter().map(|p| p.part).collect();
                        outputs = gives.into_iter().map(|p| p.part).collect();
                        NodeKind::Recipe {
                            recipe: name.to_owned(),
                        }
                    } else if contains || raw.contains_key("InteriorInputs") {
                        self.remark(Code::UnknownContainer, name);
                        outpost(name, false)?
                    } else {
                        self.remark(Code::UnknownNode, name);
                        unknown = true;
                        match raw.get("Inputs") {
                            Some(Value::Object(parts)) => inputs = parts.keys().cloned().collect(),
                            Some(Value::Array(sides)) => inputs = vec![String::new(); sides.len()],
                            _ => {}
                        }
                        NodeKind::Recipe {
                            recipe: name.to_owned(),
                        }
                    }
                }
            };
            if contains && !matches!(kind, NodeKind::Outpost { .. }) {
                return Err(broken("a \"Parent\" is no outpost"));
            }
            nodes.push(Node {
                raw,
                name,
                parent,
                kind,
                inputs,
                outputs,
                unknown,
            });
        }
        Ok(nodes)
    }

    /// The connections into node `i`.
    fn wire(&mut self, nodes: &mut [Node<'a>], i: usize) -> Result<(), PlanError> {
        let raw = nodes[i].raw;
        let recipe = matches!(nodes[i].kind, NodeKind::Recipe { .. });
        let outpost = matches!(nodes[i].kind, NodeKind::Outpost { .. });
        let parent = nodes[i].parent;
        let count = match nodes[i].kind.ports() {
            Some((inputs, _)) => inputs as usize,
            None => nodes[i].inputs.len(),
        };
        let to = |port: usize, inside| PortRef {
            node: i.to_string(),
            port: port as u32,
            inside,
        };

        match raw.get("Inputs") {
            None => {}
            Some(Value::Object(parts)) if recipe => {
                for (part, sources) in parts {
                    let port = nodes[i].inputs.iter().position(|p| p == part);
                    for value in list(sources)? {
                        let from = source(value)?;
                        match port {
                            Some(port) => {
                                let at = (to(port, false), parent);
                                self.connect(nodes, from, at, Some(part))?;
                            }
                            None => {
                                let what = format!("{}: no input {part}", nodes[i].name);
                                self.remark(Code::Connection, &what);
                            }
                        }
                    }
                }
            }
            Some(Value::Array(sides)) if !recipe || nodes[i].unknown => {
                for (port, sources) in sides.iter().enumerate() {
                    for value in list(sources)? {
                        let from = source(value)?;
                        if port < count {
                            self.connect(nodes, from, (to(port, false), parent), None)?;
                        } else {
                            let what = format!("{}: no input {port}", nodes[i].name);
                            self.remark(Code::Connection, &what);
                        }
                    }
                }
            }
            Some(_) => return Err(broken("\"Inputs\" has the wrong type")),
        }

        if outpost {
            let sides = field(raw, "InteriorInputs", Value::as_array)?;
            for (port, sources) in sides.into_iter().flatten().enumerate() {
                for value in list(sources)? {
                    let from = source(value)?;
                    self.connect(nodes, from, (to(port, true), Some(i)), None)?;
                }
            }
        }
        Ok(())
    }

    /// One connection to the port `to` on the canvas `canvas`, which carries
    /// `part` if the target says so.
    fn connect(
        &mut self,
        nodes: &mut [Node<'a>],
        from: Source<'_>,
        (to, canvas): (PortRef, Option<usize>),
        part: Option<&str>,
    ) -> Result<(), PlanError> {
        let Source {
            node,
            port,
            part: named,
            waypoints,
        } = from;
        let Some(source) = nodes.get_mut(node) else {
            return Err(broken(
                "a connection comes from a node that is out of range",
            ));
        };
        // The canvas is the inside of the source: its input, seen from within.
        let inside = canvas == Some(node);
        let found = if !inside && source.parent != canvas {
            Err("is not on the same canvas".to_owned())
        } else if let (Some(a), Some(b), false) = (part, named, source.unknown) {
            if a == b {
                output(source, inside, port, part)
            } else {
                Err(format!("gives {b} to an input for {a}"))
            }
        } else {
            output(source, inside, port, part.or(named))
        };
        match found {
            Ok((port, given)) => {
                let part = part.map(str::to_owned).or(given);
                let part = part.unwrap_or_else(|| named.unwrap_or_default().to_owned());
                self.connections.push(PlanConnection {
                    id: format!("c{}", self.connections.len()),
                    from: PortRef {
                        node: node.to_string(),
                        port,
                        inside,
                    },
                    to,
                    part,
                    waypoints,
                    built: false,
                });
            }
            Err(problem) => {
                let what = format!("{} {problem}", source.name);
                self.remark(Code::Connection, &what);
            }
        }
        Ok(())
    }

    /// The finished node, with what is set on it.
    fn node(&mut self, i: usize, node: &Node<'a>) -> Result<PlanNode, PlanError> {
        let Node {
            raw,
            name,
            parent,
            ref kind,
            ref inputs,
            ref outputs,
            unknown,
        } = *node;
        let data = self.data;
        let outpost = matches!(kind, NodeKind::Outpost { .. });
        let blueprint = matches!(
            kind,
            NodeKind::Outpost {
                blueprint: true,
                ..
            }
        );
        let machines = matches!(
            kind,
            NodeKind::Recipe { .. } | NodeKind::Sink | NodeKind::Depot
        );
        for key in raw.keys() {
            match key.as_str() {
                "Name" | "X" | "Y" | "Inputs" | "Parent" | "Max" | "ShowPpm" | "Machine"
                | "ProductionShards" | "Title" | "ClockSpeed" | "AutoRound" | "Capacity" => {}
                "InteriorInputs" | "PanX" | "PanY" | "Zoom" if outpost => {}
                _ => self.remark(Code::UnknownKey, key),
            }
        }

        // The machine it runs on, as the calculation looks it up.
        let base = match kind {
            NodeKind::Recipe { recipe } => data
                .recipes
                .iter()
                .find(|r| r.name == *recipe)
                .map(|r| r.machine.as_str()),
            NodeKind::Sink => Some("AWESOME Sink"),
            NodeKind::Depot => Some("Dimensional Depot Uploader"),
            _ => None,
        };
        let multi = data.multi_machines.iter().find(|m| Some(&*m.name) == base);

        let mut machine = None;
        if let Some(variant) = field(raw, "Machine", Value::as_str)? {
            let member = multi.and_then(|m| m.machines.iter().find(|m| m.name == variant));
            let storage = matches!(kind, NodeKind::Storage { .. });
            if let Some(member) = member {
                machine = (!member.default).then(|| variant.to_owned());
            } else if storage && data.machines.iter().any(|m| m.name == variant) {
                machine = Some(variant.to_owned());
            } else if base != Some(variant) {
                self.remark(Code::NotCarriedOver, &format!("Machine: {variant}"));
            }
        }

        let mut limit = String::new();
        if let Some(max) = field(raw, "Max", Value::as_str)? {
            let valid =
                max.trim().is_empty() || (max.len() <= LONGEST_LIMIT && parse_typed(max).is_some());
            if (machines || blueprint) && valid {
                limit = max.to_owned();
            } else {
                self.remark(Code::NotCarriedOver, &format!("Max: {max} ({name})"));
            }
        }

        let mut ppm = None;
        if let Some(shown) = field(raw, "ShowPpm", Value::as_bool)? {
            if machines {
                ppm = (shown != multi.is_some_and(|m| m.show_ppm)).then_some(shown);
            } else if outpost || !shown {
                // Anything else that passes parts on shows them per minute.
                self.remark(Code::NotCarriedOver, &format!("ShowPpm: {shown} ({name})"));
            }
        }

        let member = multi.and_then(|m| {
            let wanted = |m: &&crate::MachineRef| match &machine {
                Some(name) => m.name == *name,
                None => m.default,
            };
            m.machines.iter().find(wanted)
        });
        let runs_on = member.map(|m| m.name.as_str()).or(base);
        let runs_on = data.machines.iter().find(|m| Some(&*m.name) == runs_on);
        // As the frontend: what cannot be overclocked has no auto round either.
        let clockable = matches!(kind, NodeKind::Recipe { .. })
            && (unknown || runs_on.is_some_and(|m| m.overclock_power_exponent.is_some()));

        let mut capacity = None;
        if let Some(chosen) = field(raw, "Capacity", Value::as_str)? {
            let known = multi.and_then(|m| m.capacities.iter().find(|c| c.name == chosen));
            if let Some(known) = known {
                capacity = (!known.default).then(|| chosen.to_owned());
            } else if !matches!(kind, NodeKind::Storage { .. })
                || !["Partially Full", "Full", "Empty"].contains(&chosen)
            {
                self.remark(
                    Code::NotCarriedOver,
                    &format!("Capacity: {chosen} ({name})"),
                );
            }
        }

        let mut clock = None;
        if let Some(percent) = field(raw, "ClockSpeed", Value::as_str)? {
            let full = Q::from_integer(100.into());
            let number = Some(percent)
                .filter(|text| text.len() <= LONGEST_LIMIT)
                .and_then(parse_typed)
                .filter(|number| number.is_positive() && *number <= Q::from_integer(250.into()));
            match number {
                Some(number) if number == full => {}
                Some(_) if clockable => clock = Some(percent.to_owned()),
                _ => {
                    let what = format!("ClockSpeed: {percent} ({name})");
                    self.remark(Code::NotCarriedOver, &what);
                }
            }
        }

        let mut auto_round = None;
        if let Some(on) = field(raw, "AutoRound", Value::as_bool)? {
            if clockable || blueprint {
                auto_round = (on != multi.is_some_and(|m| m.auto_round)).then_some(on);
            } else if on {
                self.remark(Code::NotCarriedOver, &format!("AutoRound: {on} ({name})"));
            }
        }

        let mut shards = None;
        if let Some(count @ 1..) = field(raw, "ProductionShards", Value::as_u64)? {
            let max = runs_on
                .filter(|m| m.production_shard_multiplier.is_some())
                .and_then(|m| m.max_production_shards);
            match u32::try_from(count) {
                Ok(count) if unknown || max.is_some_and(|max| count <= max) => shards = Some(count),
                _ => {
                    let what = format!("ProductionShards: {count} ({name})");
                    self.remark(Code::NotCarriedOver, &what);
                }
            }
        }

        let position = |key: &str| {
            let value = field(raw, key, Value::as_f64)?;
            coordinate(value.ok_or_else(|| broken(format!("a node has no \"{key}\"")))?)
        };
        let (ins, outs) = kind
            .ports()
            .map_or((inputs.len(), outputs.len()), |(a, b)| {
                (a as usize, b as usize)
            });
        let side = |count: usize| if count > 0 { PORT } else { 0.0 };
        let mut width = ICON + side(ins) + side(outs);
        if matches!(kind, NodeKind::Outpost { title, .. } if !title.is_empty()) {
            width = width.max(TITLE_WIDTH);
        }
        let height = (ins.max(outs) as f64 * PORT).max(PORTS_HEIGHT);
        Ok(PlanNode {
            id: i.to_string(),
            parent: parent.map(|p| p.to_string()),
            x: position("X")? - width / 2.0 - BORDER,
            y: position("Y")? - PORTS_ABOVE_MIDDLE - height / 2.0 - BORDER,
            limit,
            kind: kind.clone(),
            input_order: None,
            output_order: None,
            ppm,
            machine,
            capacity,
            clock,
            shards,
            // An outpost's title is part of its kind.
            title: field(raw, "Title", Value::as_str)?
                .filter(|t| !outpost && !t.is_empty())
                .map(str::to_owned),
            auto_round,
            built: false,
        })
    }
}

/// The output of `source` a connection comes from, and its part if the source
/// is a recipe. `inside` is the inner face of an outpost's input.
fn output(
    source: &mut Node<'_>,
    inside: bool,
    port: Option<u64>,
    part: Option<&str>,
) -> Result<(u32, Option<String>), String> {
    let missing = |what: &str| Err(format!("has no {what}"));
    if let NodeKind::Recipe { .. } = source.kind {
        if port.is_some() {
            return missing("numbered outputs");
        }
        let outputs = &mut source.outputs;
        let found = match part {
            Some(part) => outputs.iter().position(|p| p == part),
            None => (outputs.len() == 1).then_some(0),
        };
        let found = match found {
            Some(found) => found,
            None if source.unknown => {
                outputs.push(part.unwrap_or_default().to_owned());
                outputs.len() - 1
            }
            None => return missing(&format!("output {}", part.unwrap_or("for this"))),
        };
        return Ok((found as u32, Some(outputs[found].clone())));
    }
    let (inputs, outputs) = source.kind.ports().unwrap_or_default();
    let count = if inside { inputs } else { outputs };
    let port = match port {
        Some(port) => port,
        // Only an outpost's ports always need saying which.
        None if count == 1 && !matches!(source.kind, NodeKind::Outpost { .. }) => 0,
        None => return missing("port without a number"),
    };
    match u32::try_from(port) {
        Ok(port) if port < count => Ok((port, None)),
        _ => missing(&format!("output {port}")),
    }
}

/// Give the connections between special nodes the part of their neighbours, as
/// `spreadParts` in the frontend does.
fn spread_parts(nodes: &[PlanNode], connections: &mut [PlanConnection]) {
    let kinds: HashMap<&str, &NodeKind> = nodes.iter().map(|n| (n.id.as_str(), &n.kind)).collect();
    // What shares one part: a face pair of an outpost, else a whole node.
    let carrier = |end: &PortRef, from: bool| match kinds.get(end.node.as_str()) {
        Some(NodeKind::Recipe { .. }) | None => None,
        Some(NodeKind::Outpost { .. }) => {
            Some((end.node.clone(), Some((from == end.inside, end.port))))
        }
        Some(_) => Some((end.node.clone(), None)),
    };
    let ends: Vec<_> = connections
        .iter()
        .map(|c| [carrier(&c.from, true), carrier(&c.to, false)])
        .collect();
    let mut linked: HashMap<_, Vec<usize>> = HashMap::new();
    for (i, ends) in ends.iter().enumerate() {
        for end in ends.iter().flatten() {
            linked.entry(end).or_default().push(i);
        }
    }
    let mut open: Vec<usize> = (0..connections.len())
        .filter(|&i| !connections[i].part.is_empty())
        .collect();
    while let Some(i) = open.pop() {
        for end in ends[i].iter().flatten() {
            for other in linked.remove(end).into_iter().flatten() {
                if connections[other].part.is_empty() {
                    connections[other].part = connections[i].part.clone();
                    open.push(other);
                }
            }
        }
    }
}
