//! The docs file: the game's classes with their properties, all of them text.

use std::collections::HashMap;

use num_rational::BigRational as Q;
use serde::Deserialize;
use serde_json::{Map, Value};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
struct Group {
    #[serde(rename = "NativeClass")]
    native: String,
    #[serde(rename = "Classes")]
    classes: Vec<Class>,
}

#[derive(Deserialize)]
pub struct Class(Map<String, Value>);

impl Class {
    pub fn text(&self, key: &str) -> Result<&str> {
        let value = self.0.get(key).and_then(Value::as_str);
        value.ok_or_else(|| format!("{}: no {key}", self.id()))
    }

    pub fn id(&self) -> &str {
        self.0
            .get("ClassName")
            .map_or("?", |v| v.as_str().unwrap_or("?"))
    }

    pub fn name(&self) -> Result<&str> {
        self.text("mDisplayName")
    }

    pub fn number(&self, key: &str) -> Result<Q> {
        let text = self.text(key)?;
        decimal(text).ok_or_else(|| format!("{}: {key} is \"{text}\"", self.id()))
    }

    /// For what is divided by.
    pub fn positive(&self, key: &str) -> Result<Q> {
        let number = self.number(key)?;
        if number > Q::default() {
            return Ok(number);
        }
        Err(format!("{}: {key} is {number}", self.id()))
    }

    pub fn int(&self, key: &str) -> Result<i64> {
        let number = self.number(key)?.to_string();
        let whole = number.parse();
        whole.map_err(|_| format!("{}: {key} is {number}", self.id()))
    }

    pub fn is(&self, key: &str) -> Result<bool> {
        Ok(self.text(key)? == "True")
    }

    /// A list of objects, such as the unlocks of a schematic.
    pub fn list(&self, key: &str) -> Vec<&Map<String, Value>> {
        let list = self.0.get(key).and_then(Value::as_array);
        list.into_iter()
            .flatten()
            .flat_map(Value::as_object)
            .collect()
    }

    /// The classes a schematic unlocks, by the keys of its unlocks.
    pub fn unlocks<'a>(&'a self, keys: &'a [&str]) -> impl Iterator<Item = &'a str> {
        let unlocks = self.list("mUnlocks").into_iter();
        let texts = unlocks.flat_map(|u| keys.iter().filter_map(|key| u.get(*key)));
        texts.filter_map(Value::as_str).flat_map(classes)
    }

    /// `((ItemClass="….Desc_Wire_C'",Amount=2),…)`
    pub fn amounts(&self, key: &str) -> Result<Vec<(&str, Q)>> {
        let mut found = Vec::new();
        for entry in self.text(key)?.split("ItemClass=").skip(1) {
            let class = classes(entry).next();
            // The game writes no amount if it is 0.
            let rest = entry.split_once("Amount=").map_or("0", |(_, rest)| rest);
            let end = rest.find(|c: char| !c.is_ascii_digit());
            let amount = decimal(&rest[..end.unwrap_or(rest.len())]);
            let pair = class.zip(amount);
            found.push(pair.ok_or_else(|| format!("{}: {key} has {entry}", self.id()))?);
        }
        Ok(found)
    }
}

/// The class names in a list of paths, each `/Game/…/Desc_Wire.Desc_Wire_C`.
pub fn classes(text: &str) -> impl Iterator<Item = &str> {
    text.split(['"', '\''])
        .filter(|path| path.starts_with('/') && path.ends_with("_C"))
        .filter_map(|path| Some(path.rsplit_once('.')?.1))
}

/// `-1.321929` exactly. No number in the file has over 32 characters; one of a
/// million digits would keep the app busy for hours.
pub fn decimal(text: &str) -> Option<Q> {
    if text.len() > 64 {
        return None;
    }
    let (whole, decimals) = text.split_once('.').unwrap_or((text, ""));
    format!("{whole}{decimals}/1{}", "0".repeat(decimals.len()))
        .parse()
        .ok()
}

pub struct Docs(HashMap<String, Vec<Class>>);

impl Docs {
    /// The file is UTF-16 with a byte order mark.
    pub fn parse(bytes: &[u8]) -> Result<Self> {
        let units = bytes.as_chunks().0.iter().copied();
        let units: Vec<u16> = match bytes {
            [0xFF, 0xFE, ..] => units.map(u16::from_le_bytes).collect(),
            [0xFE, 0xFF, ..] => units.map(u16::from_be_bytes).collect(),
            _ => return Err("not UTF-16 with a byte order mark".to_owned()),
        };
        let text = String::from_utf16(&units[1..]).map_err(|e| e.to_string())?;
        let groups: Vec<Group> = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        // "/Script/CoreUObject.Class'/Script/FactoryGame.FGRecipe'"
        let name = |g: &Group| {
            let end = g.native.rsplit('.').next().unwrap_or_default();
            end.trim_end_matches('\'').to_owned()
        };
        Ok(Self(
            groups.into_iter().map(|g| (name(&g), g.classes)).collect(),
        ))
    }

    /// The classes of one native class; an error if the game has it no longer.
    pub fn all(&self, native: &str) -> Result<&[Class]> {
        let found = self.0.get(native).map(Vec::as_slice);
        found.ok_or_else(|| format!("no classes of {native}"))
    }

    pub fn one(&self, native: &str) -> Result<&Class> {
        match self.all(native)? {
            [one] => Ok(one),
            more => Err(format!("{} classes of {native}", more.len())),
        }
    }

    /// Everything that can lie in an inventory or flow through a pipe.
    pub fn items(&self) -> impl Iterator<Item = &Class> {
        let all = self.0.values().flatten();
        all.filter(|c| c.0.contains_key("mForm"))
    }

    /// The machines that can get a resource out of the ground.
    pub fn extractors(&self, resource: &Class) -> Result<Vec<&Class>> {
        let mut found = Vec::new();
        for native in [
            "FGBuildableResourceExtractor",
            "FGBuildableWaterPump",
            "FGBuildableFrackingExtractor",
        ] {
            for extractor in self.all(native)? {
                let form = resource.text("mForm")?;
                let forms = extractor.text("mAllowedResourceForms")?;
                let only = extractor.is("mOnlyAllowCertainResources")?;
                let mut allowed = classes(extractor.text("mAllowedResources")?);
                if forms.contains(form) && (!only || allowed.any(|c| c == resource.id())) {
                    found.push(extractor);
                }
            }
        }
        Ok(found)
    }

    pub fn any(&self, id: &str) -> Result<&Class> {
        let found = self.0.values().flatten().find(|c| c.id() == id);
        found.ok_or_else(|| format!("no class {id}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOCS: &str = r#"[{
        "NativeClass": "/Script/CoreUObject.Class'/Script/FactoryGame.FGRecipe'",
        "Classes": [{
            "ClassName": "Recipe_Test_C",
            "mTime": "2.500000",
            "mFlag": "True",
            "mIn": "((ItemClass=\"/Script/Engine.X'/Game/A/Desc_A.Desc_A_C'\",Amount=3000),(ItemClass=\"/Script/Engine.X'/Game/B/Desc_B.Desc_B_C'\"))",
            "mUnlocks": [{ "mRecipes": "(\"/Script/Engine.X'/Game/Recipe_A.Recipe_A_C'\",\"/Game/Recipe_B.Recipe_B_C\")" }]
        }]
    }]"#;

    #[test]
    fn reads_the_classes_of_a_utf16_file() {
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(DOCS.encode_utf16().flat_map(u16::to_le_bytes));
        let docs = Docs::parse(&bytes).unwrap();
        let recipe = docs.one("FGRecipe").unwrap();
        assert_eq!(recipe.number("mTime").unwrap().to_string(), "5/2");
        assert!(recipe.int("mTime").is_err());
        assert!(recipe.is("mFlag").unwrap());
        let amounts = recipe.amounts("mIn").unwrap();
        let amounts: Vec<_> = amounts.iter().map(|(c, n)| format!("{n} {c}")).collect();
        assert_eq!(amounts, ["3000 Desc_A_C", "0 Desc_B_C"]);
        let unlocks: Vec<_> = recipe.unlocks(&["mRecipes"]).collect();
        assert_eq!(unlocks, ["Recipe_A_C", "Recipe_B_C"]);
        assert!(docs.all("FGSchematic").is_err());
        assert!(Docs::parse(DOCS.as_bytes()).is_err());
    }
}
