//! The factory graph as it is stored in files. Mirrors `src/plan/types.ts`:
//! change them only in lockstep.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const VERSION: u64 = 1;
const FORMAT: &str = "satisfactory-designer";

/// The first key of a file, so that it says what it is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
pub enum Format {
    #[default]
    #[serde(rename = "satisfactory-designer")]
    SatisfactoryDesigner,
}

/// A factory: its machines and the connections between them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Plan {
    /// What kind of file this is. May be left out.
    #[serde(default)]
    pub format: Format,
    /// The version of this format.
    #[cfg_attr(test, schemars(extend("const" = 1)))]
    pub version: u32,
    /// Machines, special nodes and outposts, of all canvases.
    pub nodes: Vec<PlanNode>,
    /// The lines between their ports.
    pub connections: Vec<PlanConnection>,
    /// The game settings that change amounts, left out when all are 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub multipliers: Option<Multipliers>,
}

/// Game settings of this factory. Each is a number as typed, `None` for 1.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Multipliers {
    /// Times the inputs of every recipe that does not ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<String>,
    /// Times the power that is used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub power: Option<String>,
    /// Times what the Space Elevator takes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_elevator: Option<String>,
}

/// A machine, special node or outpost.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanNode {
    /// Unique among the nodes.
    pub id: String,
    /// The outpost it sits in, `None` at the top level.
    pub parent: Option<String>,
    /// Left edge on its canvas, in canvas pixels.
    pub x: f64,
    /// Top edge on its canvas, in canvas pixels; down is positive.
    pub y: f64,
    /// The limit as typed, such as "1 1/5"; empty for none.
    pub limit: String,
    /// What the node is.
    pub kind: NodeKind,
    /// The port numbers from top to bottom, `None` for the normal order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_order: Option<Vec<u32>>,
    /// The same for the output ports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_order: Option<Vec<u32>>,
    /// The limit and the shown value are parts per minute instead of a number
    /// of machines. `None` for the default of the machine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ppm: Option<bool>,
    /// Which variant of a multi-machine, `None` for its default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    /// Which capacity of a multi-machine, `None` for its default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capacity: Option<String>,
    /// Percent, as typed. `None` for 100.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock: Option<String>,
    /// Somersloops per machine, `None` for 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shards: Option<u32>,
    /// A name the user gave it. An outpost has its own in `kind`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The machines, or copies of a blueprint, are rounded up and run at a lower
    /// clock speed; `clock` then has no effect. `None` for the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_round: Option<bool>,
    /// Checked off as built in the game. Has no meaning on an outpost: that is
    /// built once everything in it is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub built: bool,
}

/// What a node is, told apart by `type`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum NodeKind {
    /// Machines that make one recipe.
    Recipe {
        /// The name of the recipe in the game data.
        recipe: String,
    },
    /// One input, one output, any part.
    Splurger,
    /// Two inputs and two outputs, the first of each goes first.
    PrioritySplurger,
    /// One input, two outputs, the first goes first.
    PrioritySplitter,
    /// Two inputs, one output, the first goes first.
    PriorityMerger,
    /// A storage container.
    Storage {
        /// How full it is taken to be.
        mode: StorageMode,
    },
    /// An AWESOME Sink.
    Sink,
    /// A Dimensional Depot Uploader.
    Depot,
    /// A part of the factory on a canvas of its own.
    Outpost {
        /// Its name, may be empty.
        title: String,
        /// Its contents can be built several times.
        blueprint: bool,
        /// How many input ports.
        inputs: u32,
        /// How many output ports.
        outputs: u32,
    },
}

impl PlanNode {
    /// At the origin, with nothing set on it.
    pub(crate) fn new(id: String, parent: Option<String>, kind: NodeKind) -> Self {
        Self {
            id,
            parent,
            x: 0.0,
            y: 0.0,
            limit: String::new(),
            kind,
            input_order: None,
            output_order: None,
            ppm: None,
            machine: None,
            capacity: None,
            clock: None,
            shards: None,
            title: None,
            auto_round: None,
            built: false,
        }
    }
}

impl NodeKind {
    /// How many inputs and outputs, `None` for a recipe: that is in the game data.
    pub(crate) fn ports(&self) -> Option<(u32, u32)> {
        match *self {
            Self::Recipe { .. } => None,
            Self::Splurger | Self::Storage { .. } => Some((1, 1)),
            Self::PrioritySplurger => Some((2, 2)),
            Self::PrioritySplitter => Some((1, 2)),
            Self::PriorityMerger => Some((2, 1)),
            Self::Sink | Self::Depot => Some((1, 0)),
            Self::Outpost {
                inputs, outputs, ..
            } => Some((inputs, outputs)),
        }
    }
}

/// What a storage container does with what goes through it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum StorageMode {
    PartiallyFull,
    Full,
    Empty,
    InputEqualsOutput,
}

/// A line from an output to an input on the same canvas.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct PlanConnection {
    /// Unique among the connections.
    pub id: String,
    /// Where the parts come from.
    pub from: PortRef,
    /// Where they go.
    pub to: PortRef,
    /// The name of the part; empty while only special nodes are linked.
    pub part: String,
    /// From source to target, on the canvas of the connection.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waypoints: Vec<Point>,
    /// Checked off as built in the game.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub built: bool,
}

/// A place on a canvas.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Point {
    /// Canvas pixels to the right.
    pub x: f64,
    /// Canvas pixels down.
    pub y: f64,
}

/// One port of one node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct PortRef {
    /// The id of the node.
    pub node: String,
    /// Counted from 0, separately for inputs and outputs.
    pub port: u32,
    /// The inner face of an outpost's port, so on the canvas of that outpost.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub inside: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum PlanError {
    #[error("Unknown file version {0}. It was probably made by a newer Satisfactory Designer.")]
    UnknownVersion(String),
    #[error("Not a valid Satisfactory Designer file: {0}")]
    Invalid(String),
    #[error("Not a Satisfactory Designer file: its format is {0}.")]
    UnknownFormat(String),
    #[error("Not a valid .sfmd file: {0}")]
    Sfmd(String),
}

impl PlanError {
    /// For the interface, which has a text for each.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::UnknownVersion(_) => "newerVersion",
            Self::Invalid(_) | Self::UnknownFormat(_) => "invalidPlan",
            Self::Sfmd(_) => "invalidSfmd",
        }
    }
}

impl Plan {
    pub fn parse(json: &[u8]) -> Result<Self, PlanError> {
        let value = serde_json::from_slice(json).map_err(|e| PlanError::Invalid(e.to_string()))?;
        Self::from_value(value)
    }

    pub(crate) fn from_value(value: Value) -> Result<Self, PlanError> {
        let invalid = |e: serde_json::Error| PlanError::Invalid(e.to_string());
        if let Some(format) = value.get("format") {
            if format != FORMAT {
                return Err(PlanError::UnknownFormat(format.to_string()));
            }
        }
        // The version goes first: a newer shape should not read as "broken".
        match value.get("version") {
            Some(v) if v.as_u64() == Some(VERSION) => {}
            Some(v) => return Err(PlanError::UnknownVersion(v.to_string())),
            None => return Err(PlanError::Invalid("no version".into())),
        }
        let plan: Self = serde_json::from_value(value).map_err(invalid)?;
        plan.validate()?;
        Ok(plan)
    }

    pub fn to_json(&self) -> Vec<u8> {
        serde_json::to_vec(self).expect("a plan always serialises")
    }

    /// What the types alone don't guarantee.
    pub fn validate(&self) -> Result<(), PlanError> {
        let invalid = |what: &str| Err(PlanError::Invalid(what.into()));
        if u64::from(self.version) != VERSION {
            return Err(PlanError::UnknownVersion(self.version.to_string()));
        }
        let mut nodes = HashMap::new();
        for node in &self.nodes {
            if nodes.insert(node.id.as_str(), node).is_some() {
                return invalid("two machines share an id");
            }
            if !node.x.is_finite() || !node.y.is_finite() {
                return invalid("a machine has no position");
            }
            let ports = node.kind.ports();
            for (order, count) in [
                (&node.input_order, ports.map(|p| p.0)),
                (&node.output_order, ports.map(|p| p.1)),
            ] {
                let Some(order) = order else { continue };
                let mut sorted = order.clone();
                sorted.sort_unstable();
                let each_once = sorted.iter().enumerate().all(|(i, &p)| i == p as usize);
                if !each_once || count.is_some_and(|n| n as usize != order.len()) {
                    return invalid("a machine has a broken port order");
                }
            }
        }

        let mut contents: HashMap<Option<&str>, Vec<&str>> = HashMap::new();
        for node in &self.nodes {
            let parent = node.parent.as_deref();
            if let Some(id) = parent {
                match nodes.get(id).map(|n| &n.kind) {
                    Some(NodeKind::Outpost { .. }) => {}
                    Some(_) => return invalid("a machine lies in something that is no outpost"),
                    None => return invalid("a machine lies in a missing outpost"),
                }
            }
            contents.entry(parent).or_default().push(&node.id);
        }
        // Whatever the top level does not lead to sits in a cycle.
        let mut open = vec![None];
        let mut reached = 0;
        while let Some(level) = open.pop() {
            for &id in contents.get(&level).into_iter().flatten() {
                reached += 1;
                open.push(Some(id));
            }
        }
        if reached != self.nodes.len() {
            return invalid("an outpost lies inside itself");
        }

        let mut connections = HashSet::new();
        for c in &self.connections {
            if !connections.insert(c.id.as_str()) {
                return invalid("two connections share an id");
            }
            if !c
                .waypoints
                .iter()
                .all(|p| p.x.is_finite() && p.y.is_finite())
            {
                return invalid("a waypoint has no position");
            }
            let mut canvases = [None; 2];
            for (i, end) in [&c.from, &c.to].into_iter().enumerate() {
                let Some(node) = nodes.get(end.node.as_str()) else {
                    return invalid("a connection leads to a missing machine");
                };
                if end.inside && !matches!(node.kind, NodeKind::Outpost { .. }) {
                    return invalid("a connection leads inside something that is no outpost");
                }
                if let Some((inputs, outputs)) = node.kind.ports() {
                    // Parts enter at an input, and leave its inner face again.
                    let is_input = (i == 1) != end.inside;
                    if end.port >= if is_input { inputs } else { outputs } {
                        return invalid("a connection leads to a missing port");
                    }
                }
                canvases[i] = if end.inside {
                    Some(end.node.as_str())
                } else {
                    node.parent.as_deref()
                };
            }
            if canvases[0] != canvases[1] {
                return invalid("a connection leads into or out of an outpost without a port");
            }
        }
        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Every node kind, written the way the frontend writes it.
    pub(crate) const SAMPLE: &str = r#"{"version":1,"nodes":[
        {"id":"a","parent":null,"x":1.5,"y":-2,"limit":"1 1/5","kind":{"type":"recipe","recipe":"Iron Ore"}},
        {"id":"b","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"splurger"}},
        {"id":"c","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"prioritySplurger"}},
        {"id":"d","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"prioritySplitter"}},
        {"id":"e","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"priorityMerger"}},
        {"id":"f","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"storage","mode":"inputEqualsOutput"}},
        {"id":"g","parent":null,"x":0,"y":0,"limit":"2","kind":{"type":"sink"}},
        {"id":"h","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"depot"}},
        {"id":"o","parent":null,"x":0,"y":0,"limit":"3","kind":{"type":"outpost","title":"Iron","blueprint":true,"inputs":2,"outputs":1}},
        {"id":"p","parent":"o","x":0,"y":0,"limit":"","kind":{"type":"outpost","title":"","blueprint":false,"inputs":1,"outputs":0}},
        {"id":"q","parent":"p","x":0,"y":0,"limit":"","kind":{"type":"sink"}}
    ],"connections":[
        {"id":"bo","from":{"node":"b","port":0},"to":{"node":"o","port":1},"part":"Iron Ore"},
        {"id":"op","from":{"node":"o","port":1,"inside":true},"to":{"node":"p","port":0},"part":"Iron Ore"},
        {"id":"pq","from":{"node":"p","port":0,"inside":true},"to":{"node":"q","port":0},"part":"Iron Ore"},
        {"id":"oo","from":{"node":"o","port":0,"inside":true},"to":{"node":"o","port":0,"inside":true},"part":""},
        {"id":"ab","from":{"node":"a","port":0},"to":{"node":"b","port":0},"part":"Iron Ore"}
    ]}"#;

    #[test]
    fn round_trips_every_field_under_the_frontend_names() {
        let plan = Plan::parse(SAMPLE.as_bytes()).unwrap();
        assert_eq!(Plan::parse(&plan.to_json()).unwrap(), plan);

        let mut wanted: Value = serde_json::from_str(SAMPLE).unwrap();
        for node in wanted["nodes"].as_array_mut().unwrap() {
            for axis in ["x", "y"] {
                node[axis] = node[axis].as_f64().unwrap().into();
            }
        }
        let written: Value = serde_json::from_slice(&plan.to_json()).unwrap();
        wanted["format"] = FORMAT.into();
        assert_eq!(written, wanted);
        assert!(plan
            .to_json()
            .starts_with(br#"{"format":"satisfactory-designer","version":1,"#));
        let other = SAMPLE.replacen('{', r#"{"format":"sfmd","#, 1);
        let refused = Plan::parse(other.as_bytes()).unwrap_err();
        assert!(matches!(refused, PlanError::UnknownFormat(_)), "{refused}");
    }

    const SCHEMA: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../schema/satisfactory-designer.v1.schema.json"
    );

    #[test]
    fn the_committed_schema_is_that_of_the_types() {
        let schema = serde_json::to_value(schemars::schema_for!(Plan)).unwrap();
        let text = serde_json::to_string_pretty(&schema).unwrap() + "\n";
        if std::env::var_os("UPDATE_SCHEMA").is_some() {
            std::fs::write(SCHEMA, &text).unwrap();
        }
        let committed = std::fs::read_to_string(SCHEMA).unwrap_or_default();
        assert!(
            committed.replace("\r\n", "\n") == text,
            "the schema is out of date: UPDATE_SCHEMA=1 cargo test -p designer-core schema"
        );
        // Every field says what it is.
        let mut open = vec![&schema];
        while let Some(value) = open.pop() {
            for (name, property) in value["properties"].as_object().into_iter().flatten() {
                let described = property["description"].is_string() || name == "type";
                assert!(described, "{name} has no description");
            }
            match value {
                Value::Object(map) => open.extend(map.values()),
                Value::Array(list) => open.extend(list),
                _ => {}
            }
        }
    }

    #[test]
    fn an_exported_file_fits_the_schema() {
        let path = std::env::temp_dir().join(format!("sfd-{}-export.json", std::process::id()));
        let plan = Plan::parse(SAMPLE.as_bytes()).unwrap();
        crate::storage::write_plan(&path, &plan).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        assert!(text.starts_with("{\n  \"format\": \"satisfactory-designer\",\n  \"version\": 1,"));

        let schema: Value =
            serde_json::from_str(&std::fs::read_to_string(SCHEMA).unwrap()).unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();
        let mut file: Value = serde_json::from_str(&text).unwrap();
        let problems: Vec<_> = validator
            .iter_errors(&file)
            .map(|e| e.to_string())
            .collect();
        assert!(problems.is_empty(), "{problems:?}");
        file["nodes"][0]["extra"] = 1.into();
        assert!(!validator.is_valid(&file));
    }

    #[test]
    fn refuses_unknown_versions_and_broken_files() {
        let parse = |text: &str| Plan::parse(text.as_bytes());
        assert!(matches!(
            parse(r#"{"version":2,"anything":true}"#),
            Err(PlanError::UnknownVersion(v)) if v == "2"
        ));
        for broken in [
            "",
            "{",
            "[]",
            r#"{"nodes":[],"connections":[]}"#,
            r#"{"version":1,"nodes":[]}"#,
            r#"{"version":1,"nodes":[],"connections":[],"extra":1}"#,
            &SAMPLE.replace("splurger", "splitter"),
            &SAMPLE.replace(r#""id":"b""#, r#""id":"a""#),
            &SAMPLE.replace(r#""node":"b""#, r#""node":"gone""#),
        ] {
            assert!(
                matches!(parse(broken), Err(PlanError::Invalid(_))),
                "{broken}"
            );
        }
    }

    #[test]
    fn loads_a_file_without_the_optional_fields() {
        let bare = r#"{"version":1,"nodes":[
            {"id":"a","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"recipe","recipe":"Iron Ore"}},
            {"id":"b","parent":null,"x":0,"y":0,"limit":"","kind":{"type":"sink"}}
        ],"connections":[
            {"id":"ab","from":{"node":"a","port":0},"to":{"node":"b","port":0},"part":"Iron Ore"}
        ]}"#;
        let plan = Plan::parse(bare.as_bytes()).unwrap();
        assert!(!plan.connections[0].from.inside);
        assert!(!plan.nodes[0].built && !plan.connections[0].built);
    }

    #[test]
    fn keeps_what_is_built() {
        let text = SAMPLE
            .replace(r#""id":"a","#, r#""id":"a","built":true,"#)
            .replace(r#""id":"ab","#, r#""id":"ab","built":true,"#);
        let plan = Plan::parse(text.as_bytes()).unwrap();
        let written = String::from_utf8(plan.to_json()).unwrap();
        // Left out where it is not.
        assert_eq!(written.matches(r#""built":true"#).count(), 2, "{written}");
        assert!(!written.contains(r#""built":false"#));
        assert_eq!(Plan::parse(written.as_bytes()).unwrap(), plan);
        let broken = text.replace(r#""built":true"#, r#""built":"yes""#);
        assert!(Plan::parse(broken.as_bytes()).is_err());
    }

    #[test]
    fn refuses_what_does_not_fit_the_outposts() {
        for (from, to, why) in [
            (
                r#""q","parent":"p""#,
                r#""q","parent":"gone""#,
                "missing outpost",
            ),
            (r#""q","parent":"p""#, r#""q","parent":"g""#, "no outpost"),
            (
                r#""o","parent":null"#,
                r#""o","parent":"p""#,
                "inside itself",
            ),
            (
                r#""o","parent":null"#,
                r#""o","parent":"o""#,
                "inside itself",
            ),
            (r#""inputs":2"#, r#""inputs":1"#, "missing port"),
            (r#""outputs":1"#, r#""outputs":0"#, "missing port"),
            (
                r#""node":"q","port":0"#,
                r#""node":"q","port":1"#,
                "missing port",
            ),
            (
                r#""node":"q","port":0"#,
                r#""node":"q","port":0,"inside":true"#,
                "inside something",
            ),
            (
                r#""node":"o","port":1,"inside":true"#,
                r#""node":"o","port":0"#,
                "without a port",
            ),
            (
                r#""node":"q","port":0"#,
                r#""node":"g","port":0"#,
                "without a port",
            ),
        ] {
            let broken = SAMPLE.replace(from, to);
            assert_ne!(broken, SAMPLE, "{from}");
            let error = Plan::parse(broken.as_bytes()).unwrap_err().to_string();
            assert!(error.contains(why), "{to}: {error}");
        }
    }

    #[test]
    fn keeps_waypoints_and_port_orders() {
        let text = SAMPLE
            .replace(
                r#""id":"bo","#,
                r#""id":"bo","waypoints":[{"x":-1.5,"y":2.0},{"x":3.0,"y":4.0}],"#,
            )
            .replace(
                r#""id":"o","#,
                r#""id":"o","inputOrder":[1,0],"outputOrder":[0],"#,
            )
            .replace(r#""id":"a","#, r#""id":"a","outputOrder":[2,0,1],"#);
        let plan = Plan::parse(text.as_bytes()).unwrap();
        let written = String::from_utf8(plan.to_json()).unwrap();
        for kept in [
            r#""waypoints":[{"x":-1.5,"y":2.0},{"x":3.0,"y":4.0}]"#,
            r#""inputOrder":[1,0]"#,
            r#""outputOrder":[2,0,1]"#,
        ] {
            assert!(written.contains(kept), "{written}");
        }
        assert_eq!(Plan::parse(written.as_bytes()).unwrap(), plan);
        // Left out when there is nothing to say.
        let bare = String::from_utf8(Plan::parse(SAMPLE.as_bytes()).unwrap().to_json()).unwrap();
        assert!(!bare.contains("waypoints") && !bare.contains("Order"));
    }

    #[test]
    fn keeps_what_is_set_on_a_machine() {
        let set = r#""ppm":false,"machine":"Miner Mk.3","capacity":"Pure","clock":"250","shards":2,"title":"North","autoRound":false"#;
        let multipliers = r#""multipliers":{"input":"2","power":"1/2","spaceElevator":"1.5"}"#;
        let text = SAMPLE
            .replace(r#""id":"a","#, &format!(r#""id":"a",{set},"#))
            .replace(r#""version":1,"#, &format!(r#""version":1,{multipliers},"#));
        let plan = Plan::parse(text.as_bytes()).unwrap();
        let written = String::from_utf8(plan.to_json()).unwrap();
        assert!(written.contains(set), "{written}");
        assert!(written.contains(multipliers), "{written}");
        assert_eq!(Plan::parse(written.as_bytes()).unwrap(), plan);
    }

    #[test]
    fn refuses_broken_port_orders_and_waypoints() {
        for (id, order) in [
            // A recipe: any length, but each port once.
            ("a", r#""inputOrder":[0,0]"#),
            ("a", r#""outputOrder":[1]"#),
            // Known port counts: the length too.
            ("o", r#""inputOrder":[0]"#),
            ("o", r#""outputOrder":[1,0]"#),
            ("g", r#""inputOrder":[]"#),
        ] {
            let from = format!(r#""id":"{id}","#);
            let broken = SAMPLE.replace(&from, &format!("{from}{order},"));
            let error = Plan::parse(broken.as_bytes()).unwrap_err().to_string();
            assert!(error.contains("port order"), "{id} {order}: {error}");
        }
        let mut plan = Plan::parse(SAMPLE.as_bytes()).unwrap();
        for bad in [f64::NAN, f64::INFINITY] {
            plan.connections[0].waypoints = vec![Point { x: 0.0, y: bad }];
            assert!(plan.validate().is_err());
        }
    }

    #[test]
    fn survives_very_deep_nesting() {
        let mut plan = Plan::parse(SAMPLE.as_bytes()).unwrap();
        plan.connections.clear();
        let outpost = plan.nodes.iter().find(|n| n.id == "o").unwrap().clone();
        plan.nodes = (0..100_000)
            .map(|i: u32| PlanNode {
                id: i.to_string(),
                parent: i.checked_sub(1).map(|above| above.to_string()),
                ..outpost.clone()
            })
            .collect();
        assert_eq!(Plan::parse(&plan.to_json()).unwrap(), plan);
        plan.nodes[0].parent = Some("99999".into());
        assert!(plan.validate().is_err());
    }
}
