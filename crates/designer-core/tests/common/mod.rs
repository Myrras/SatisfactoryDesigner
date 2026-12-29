//! Short ways to write a plan.

use designer_core::plan::Plan;
use serde_json::{json, Map, Value};

/// The kind is a recipe, a special type, or for an outpost `[inputs, outputs]`.
/// `rest` holds other fields of the node.
pub fn node(id: &str, kind: Value, rest: Value) -> Value {
    let kind = match kind {
        Value::Array(ports) => {
            let blueprint = rest.get("blueprint").is_some();
            json!({"type": "outpost", "title": "", "blueprint": blueprint, "inputs": ports[0], "outputs": ports[1]})
        }
        Value::String(name) if name.starts_with(char::is_uppercase) => {
            json!({"type": "recipe", "recipe": name})
        }
        Value::String(name) => json!({ "type": name }),
        kind => kind,
    };
    let mut node = json!({"id": id, "parent": null, "x": 0, "y": 0, "limit": "", "kind": kind});
    let fields = node.as_object_mut().unwrap();
    fields.extend(rest.as_object().cloned().unwrap_or_default());
    fields.remove("blueprint");
    node
}

/// Links are such as `rod:0 rotor:1`; `@` is the inner face of an outpost.
pub fn plan(nodes: Vec<Value>, links: &[&str]) -> Plan {
    let connections: Vec<Value> = links
        .iter()
        .map(|link| {
            let end = |text: &str| {
                let (id, port) = text.split_once(':').unwrap();
                let mut end = Map::new();
                end.insert("node".into(), id.trim_start_matches('@').into());
                end.insert("port".into(), port.parse::<u32>().unwrap().into());
                if id.starts_with('@') {
                    end.insert("inside".into(), true.into());
                }
                Value::Object(end)
            };
            let (from, to) = link.split_once(' ').unwrap();
            json!({"id": link, "from": end(from), "to": end(to), "part": ""})
        })
        .collect();
    let plan = json!({"version": 1, "nodes": nodes, "connections": connections});
    Plan::parse(plan.to_string().as_bytes()).unwrap()
}
