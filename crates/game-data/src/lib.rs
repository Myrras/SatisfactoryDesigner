//! Makes the game data out of the file that comes with the game:
//! `CommunityResources/Docs/en-US.json`. Users pick that file themselves, so
//! anything can be in it: an error, never a panic.

mod docs;
mod facts;
mod own;
mod tiers;

use std::collections::{HashMap, HashSet};

use designer_core::{
    Amount, Capacity, Cost, GameData, Machine, MachineRef, MultiMachine, Part, Recipe, RecipePart,
};
use num_rational::BigRational as Q;
use serde::Serialize;

use docs::{classes, Class, Docs, Result};
use facts::MINER;
pub use own::{load, replace, reset, InUse, LoadError, Source};
use tiers::{building, Tier, Tiers};

/// The game data in that file, and as the text to keep.
pub fn from_docs(bytes: &[u8]) -> Result<(GameData, String)> {
    let json = write(&convert(&Docs::parse(bytes)?)?)?;
    // As strict as the app is when it reads the text back.
    let data = GameData::from_json(&json).map_err(|e| e.to_string())?;
    Ok((data, json))
}

/// One line for each entry, so that a diff shows what an update of the game changed.
fn write(data: &GameData) -> Result<String> {
    let sections = [
        lines("machines", &data.machines)?,
        lines("multiMachines", &data.multi_machines)?,
        lines("parts", &data.parts)?,
        lines("recipes", &data.recipes)?,
    ];
    Ok(format!("{{\n{}\n}}\n", sections.join(",\n")))
}

fn lines<T: Serialize>(name: &str, entries: &[T]) -> Result<String> {
    let lines = entries.iter().map(serde_json::to_string);
    let lines: Vec<String> = lines
        .collect::<std::result::Result<_, _>>()
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "  \"{name}\": [\n    {}\n  ]",
        lines.join(",\n    ")
    ))
}

fn whole(n: impl Into<i64>) -> Q {
    Q::from_integer(n.into().into())
}

fn fact(text: &str) -> Amount {
    Amount(text.parse().expect("a fraction in facts.rs"))
}

fn named(names: &[(&str, &str)], class: &str) -> Option<String> {
    let found = names.iter().find(|(c, _)| *c == class);
    found.map(|(_, name)| (*name).to_owned())
}

struct Converter<'a> {
    docs: &'a Docs,
    tiers: Tiers,
    /// Items by class.
    items: HashMap<&'a str, &'a Class>,
    machines: Vec<(Tier, Machine)>,
    recipes: Vec<(Tier, Recipe)>,
}

fn convert(docs: &Docs) -> Result<GameData> {
    let mut all = Converter {
        docs,
        tiers: Tiers::of(docs)?,
        items: docs.items().map(|item| (item.id(), item)).collect(),
        machines: Vec::new(),
        recipes: Vec::new(),
    };
    all.manufacturers()?;
    all.extractors()?;
    all.generators()?;
    all.others()?;
    all.finish()
}

impl<'a> Converter<'a> {
    /// The name plans know a class by.
    fn name(&self, class: &Class) -> Result<String> {
        if let Some(name) = named(&facts::NAMES, class.id()) {
            return Ok(name);
        }
        let name = class.name()?;
        Ok(name.strip_prefix("Alternate: ").unwrap_or(name).to_owned())
    }

    fn item(&self, class: &str) -> Result<&'a Class> {
        let item = self.items.get(class).copied();
        item.ok_or_else(|| format!("no item {class}"))
    }

    /// The docs count what flows in litres, the game shows m³.
    fn unit(&self, item: &Class) -> Result<Q> {
        Ok(match item.text("mForm")? {
            "RF_SOLID" => whole(1),
            "RF_LIQUID" | "RF_GAS" => whole(1000),
            other => return Err(format!("{}: form {other}", item.id())),
        })
    }

    fn part(&self, class: &str, amount: Q) -> Result<RecipePart> {
        let item = self.item(class)?;
        if amount == whole(0) {
            return Err(format!("0 of {class}"));
        }
        Ok(RecipePart {
            part: self.name(item)?,
            amount: Amount(amount / self.unit(item)?),
        })
    }

    /// A machine without power, with what it costs to build.
    fn machine(&self, class: &Class) -> Result<(Tier, Machine)> {
        let missing = |what| format!("{}: no {what}", class.id());
        let mut cost = Vec::new();
        for recipe in self.docs.all("FGRecipe")? {
            let made = recipe.amounts("mProduct")?;
            if recipe.text("mProducedIn")?.contains("BuildGun")
                && made.iter().any(|(c, _)| building(c) == class.id())
            {
                for (class, amount) in recipe.amounts("mIngredients")? {
                    let RecipePart { part, amount } = self.part(class, amount)?;
                    cost.push(Cost { part, amount });
                }
            }
        }
        if cost.is_empty() {
            return Err(missing("cost"));
        }
        let tier = self.tiers.get(class.id()).ok_or_else(|| missing("tier"))?;
        let overclock = class.is("mCanChangePotential")?;
        let machine = Machine {
            name: self.name(class)?,
            tier: write_tier(tier),
            average_power: None,
            min_power: None,
            base_power: None,
            base_power_boost: None,
            fueled_base_power_boost: None,
            overclock_power_exponent: if overclock {
                Some(Amount(class.number("mPowerConsumptionExponent")?))
            } else {
                None
            },
            max_production_shards: None,
            production_shard_multiplier: None,
            production_shard_power_exponent: None,
            cost,
        };
        Ok((tier, machine))
    }

    /// The same for a machine that uses power, unless its recipes tell how much.
    fn consumer(&self, class: &Class) -> Result<(Tier, Machine)> {
        let (tier, mut machine) = self.machine(class)?;
        let power = class.number("mPowerConsumption")?;
        if power != whole(0) {
            machine.average_power = Some(Amount(-power));
        }
        Ok((tier, machine))
    }

    fn recipe(&mut self, tier: Tier, name: String, machine: &str, time: Q, parts: Vec<RecipePart>) {
        let recipe = Recipe {
            name,
            machine: machine.to_owned(),
            batch_time: Amount(time),
            tier: write_tier(tier),
            parts,
            average_power: None,
            min_power: None,
            alternate: false,
            class: None,
            ficsmas: false,
            ignore_input_multiplier: false,
            space_elevator_multiplier: false,
        };
        self.recipes.push((tier, recipe));
    }

    fn last(&mut self) -> &mut Recipe {
        &mut self.recipes.last_mut().expect("a recipe").1
    }

    fn manufacturers(&mut self) -> Result<()> {
        let mut buildings = HashMap::new();
        for native in [
            "FGBuildableManufacturer",
            "FGBuildableManufacturerVariablePower",
        ] {
            for class in self.docs.all(native)? {
                let (tier, mut machine) = self.consumer(class)?;
                if class.number("mManufacturingSpeed")? != whole(1) {
                    return Err(format!("{}: has a speed", class.id()));
                }
                if class.is("mCanChangeProductionBoost")? {
                    let slots = match class.int("mProductionShardSlotSize")? {
                        0 if class.id() == "Build_SmelterMk1_C" => facts::SMELTER_SOMERSLOOPS,
                        0 => return Err(format!("{}: 0 Somersloops", class.id())),
                        n => u32::try_from(n).map_err(|e| format!("{}: {e}", class.id()))?,
                    };
                    let number = |key| class.number(key).map(Amount).map(Some);
                    machine.max_production_shards = Some(slots);
                    machine.production_shard_multiplier =
                        number("mProductionShardBoostMultiplier")?;
                    machine.production_shard_power_exponent =
                        number("mProductionBoostPowerConsumptionExponent")?;
                }
                buildings.insert(class.id(), (machine.name.clone(), native));
                self.machines.push((tier, machine));
            }
        }
        let mut all_year = HashSet::new();
        for schematic in self.docs.all("FGSchematic")? {
            if schematic.text("mRelevantEvents")?.is_empty() {
                all_year.extend(schematic.unlocks(&["mRecipes"]));
            }
        }
        for class in self.docs.all("FGRecipe")? {
            let made_in =
                classes(class.text("mProducedIn")?).find_map(|m| Some((m, buildings.get(m)?)));
            let Some((id, (machine, native))) = made_in else {
                continue;
            };
            // What nothing unlocks was taken out of the game.
            let Some(tier) = self.tiers.recipe(class, Some(id))? else {
                eprintln!("left out, cannot be unlocked: {}", class.id());
                continue;
            };
            let mut parts = Vec::new();
            for (key, sign) in [("mIngredients", -1), ("mProduct", 1)] {
                for (item, amount) in class.amounts(key)? {
                    parts.push(self.part(item, amount * whole(sign))?);
                }
            }
            let time = class.number("mManufactoringDuration")?;
            self.recipe(tier, self.name(class)?, machine, time, parts);
            let recipe = self.last();
            recipe.alternate = class.name()?.starts_with("Alternate: ");
            recipe.class = recipe.alternate.then(|| class.id().to_owned());
            recipe.ficsmas = !all_year.contains(class.id());
            // Only packaging is no "part" recipe, and the game does not make it dearer.
            recipe.ignore_input_multiplier =
                !class.text("mGameplayTags")?.contains("\"Recipe.Part\"");
            if native.ends_with("VariablePower") {
                let low = class.number("mVariablePowerConsumptionConstant")?;
                let swing = class.number("mVariablePowerConsumptionFactor")?;
                recipe.average_power = Some(Amount(-(&low + &swing / whole(2))));
                // Used power is negative, so its most is the lowest number.
                recipe.min_power = Some(Amount(-(low + swing)));
            }
        }
        Ok(())
    }

    fn extractors(&mut self) -> Result<()> {
        let docs = self.docs;
        let mut machines = HashMap::new();
        for resource in docs.all("FGResourceDescriptor")? {
            for class in docs.extractors(resource)? {
                if !machines.contains_key(class.id()) {
                    let (tier, mut machine) = self.consumer(class)?;
                    if machine.average_power.is_none() {
                        // On a well only the pressurizer takes power and shards.
                        machine.overclock_power_exponent = None;
                    }
                    machines.insert(class.id(), (tier, machine.name.clone()));
                    self.machines.push((tier, machine));
                }
            }
            let mut extractors = docs.extractors(resource)?;
            extractors.sort_by_key(|class| machines[class.id()].0);
            let miner = resource.text("mForm")? == "RF_SOLID";
            // The three miners are variants of one; see `multi_machines`.
            for class in extractors.iter().take(if miner { 1 } else { usize::MAX }) {
                let (tier, machine) = &machines[class.id()];
                let found = self.tiers.get(resource.id());
                let found = found.ok_or_else(|| format!("{}: no tier", resource.id()))?;
                let well = class.id() == "Build_FrackingExtractor_C";
                let well = well.then(|| named(&facts::WELL_RECIPES, resource.id()));
                let name = well.flatten().map_or_else(|| self.name(resource), Ok)?;
                let (machine, time, amount) = if miner {
                    (MINER, whole(60), whole(1))
                } else {
                    let time = class.number("mExtractCycleTime")?;
                    (machine.as_str(), time, class.number("mItemsPerCycle")?)
                };
                let part = self.part(resource.id(), amount)?;
                self.recipe(found.max(*tier), name, machine, time, vec![part]);
            }
        }
        // It powers the extractors around it, and makes nothing itself.
        let class = docs.one("FGBuildableFrackingActivator")?;
        let (tier, machine) = self.consumer(class)?;
        self.recipe(tier, machine.name.clone(), &machine.name, whole(1), vec![]);
        self.machines.push((tier, machine));
        Ok(())
    }

    fn generators(&mut self) -> Result<()> {
        let docs = self.docs;
        let fuelled = docs.all("FGBuildableGeneratorFuel")?.iter();
        for class in fuelled.chain(docs.all("FGBuildableGeneratorNuclear")?) {
            let (tier, mut machine) = self.machine(class)?;
            let power = class.positive("mPowerProduction")?;
            machine.average_power = Some(Amount(power.clone()));
            machine.overclock_power_exponent = Some(fact(facts::GENERATOR_EXPONENT));
            // Litres per MJ, whatever burns.
            let water = class.number("mSupplementalToPowerRatio")?;
            for fuel in class.list("mFuel") {
                let text = |key: &str| fuel.get(key).and_then(|v| v.as_str()).unwrap_or_default();
                let id = text("mFuelClass");
                let item = self.item(id)?;
                // One piece, or one m³.
                let energy = item.number("mEnergyValue")? * self.unit(item)?;
                let mut parts = vec![self.part(id, -self.unit(item)?)?];
                if !text("mSupplementalResourceClass").is_empty() {
                    let amount = -&energy * &water;
                    parts.push(self.part(text("mSupplementalResourceClass"), amount)?);
                }
                if !text("mByproduct").is_empty() {
                    let amount = docs::decimal(text("mByproductAmount"));
                    let amount = amount.ok_or_else(|| format!("{id}: mByproductAmount"))?;
                    parts.push(self.part(text("mByproduct"), amount)?);
                }
                let known = self.tiers.get(id);
                let known = known.ok_or_else(|| format!("{id}: no tier"))?;
                let name = match named(&facts::FUEL_RECIPES, id) {
                    Some(name) => name,
                    None => format!("{} {}", self.name(item)?, machine.name),
                };
                self.recipe(known.max(tier), name, &machine.name, energy / &power, parts);
                self.last().ignore_input_multiplier = true;
            }
            self.machines.push((tier, machine));
        }

        let class = docs.one("FGBuildableGeneratorGeoThermal")?;
        let (tier, mut machine) = self.machine(class)?;
        let average = class.number("mVariablePowerProductionFactor")?;
        machine.average_power = Some(Amount(average));
        machine.min_power = Some(fact(facts::GEOTHERMAL_LOWEST));
        self.recipe(tier, machine.name.clone(), &machine.name, whole(0), vec![]);
        self.last().ignore_input_multiplier = true;
        self.machines.push((tier, machine));

        let class = docs.one("FGBuildablePowerBooster")?;
        let (tier, mut machine) = self.machine(class)?;
        let fuel = docs.one("FGItemDescriptorPowerBoosterFuel")?;
        let boost = class.number("mBaseBoostPercentage")?;
        let fuelled = &boost + fuel.number("mBoostPercentage")?;
        machine.base_power = Some(Amount(class.number("mBasePowerProduction")?));
        machine.base_power_boost = Some(Amount(boost));
        machine.fueled_base_power_boost = Some(Amount(fuelled));
        // Shards do not speed it up.
        machine.overclock_power_exponent = None;
        let parts = vec![self.part(fuel.id(), whole(-1))?];
        let time = fuel.number("mBoostDuration")?;
        let known = self.tiers.get(fuel.id()).unwrap_or(tier).max(tier);
        self.recipe(known, machine.name.clone(), &machine.name, time, parts);
        self.last().ignore_input_multiplier = true;
        self.machines.push((tier, machine));
        Ok(())
    }

    fn others(&mut self) -> Result<()> {
        for id in facts::OTHER_BUILDINGS {
            let machine = self.consumer(self.docs.any(id)?)?;
            self.machines.push(machine);
        }

        let class = self.docs.one("FGBuildableFactorySimpleProducer")?;
        let (tier, machine) = self.machine(class)?;
        let gift = self.part("Desc_Gift_C", whole(1))?;
        let time = class.number("mTimeToProduceItem")?;
        self.recipe(tier, gift.part.clone(), &machine.name, time, vec![gift]);
        self.last().ficsmas = true;
        self.machines.push((tier, machine));

        let class = self.docs.one("FGBuildableSpaceElevator")?;
        let (tier, machine) = self.machine(class)?;
        let ids: HashMap<&str, &str> = self
            .items
            .values()
            .map(|item| Ok((item.name()?, item.id())))
            .collect::<Result<_>>()?;
        for (i, parts) in facts::SPACE_ELEVATOR.iter().enumerate() {
            let mut last = tier;
            let mut taken = Vec::new();
            for (name, amount) in *parts {
                let id = ids.get(name).ok_or_else(|| format!("no part {name}"))?;
                last = last.max(self.tiers.get(id).ok_or_else(|| format!("{id}: no tier"))?);
                taken.push(self.part(id, whole(-amount))?);
            }
            let name = format!("Space Elevator Phase {}", i + 1);
            self.recipe(last, name, &machine.name, whole(60), taken);
            self.last().space_elevator_multiplier = true;
        }
        self.machines.push((tier, machine));
        Ok(())
    }

    /// The machines that come in several kinds or on several kinds of nodes.
    fn multi_machines(&self) -> Result<Vec<MultiMachine>> {
        let multi = |name: &str, show_ppm, capacities| {
            let limit = facts::FIRST_LIMIT.iter().find(|(n, _)| *n == name);
            MultiMachine {
                name: name.to_owned(),
                show_ppm,
                auto_round: false,
                default_max: limit.map(|(_, limit)| fact(limit)),
                machines: Vec::new(),
                capacities,
            }
        };
        let purities = |power: bool| -> Vec<Capacity> {
            let all = facts::PURITIES.iter().map(|&(name, ratio, color)| {
                let ratio = (ratio != "1").then(|| fact(ratio));
                let (parts_ratio, power_ratio) = if power { (None, ratio) } else { (ratio, None) };
                Capacity {
                    name: name.to_owned(),
                    default: color.is_none(),
                    parts_ratio,
                    power_ratio,
                    color,
                }
            });
            all.collect()
        };
        // The slowest is the default.
        let steps = |mut steps: Vec<(Q, String)>| -> Vec<Capacity> {
            steps.sort();
            let colors = facts::STEPS.iter().copied().map(Some);
            let colors = std::iter::once(None).chain(colors.cycle());
            let all = steps
                .into_iter()
                .zip(colors)
                .map(|((rate, name), color)| Capacity {
                    name,
                    default: color.is_none(),
                    parts_ratio: Some(Amount(rate)),
                    power_ratio: None,
                    color,
                });
            all.collect()
        };

        let mut miner = multi(MINER, true, purities(false));
        for class in self.docs.all("FGBuildableResourceExtractor")? {
            if class.text("mAllowedResourceForms")?.contains("RF_SOLID") {
                let items = class.number("mItemsPerCycle")?;
                let rate = items * whole(60) / class.positive("mExtractCycleTime")?;
                miner.machines.push(MachineRef {
                    name: class.name()?.to_owned(),
                    parts_ratio: Some(Amount(rate)),
                    default: false,
                });
            }
        }
        let rate = |m: &MachineRef| m.parts_ratio.as_ref().map(|r| r.0.clone());
        miner.machines.sort_by_key(rate);
        let slowest = miner.machines.first_mut();
        slowest.ok_or("no miners")?.default = true;

        // In cm/s, for items that are 120 cm apart: half as many per minute.
        let mut belts = Vec::new();
        for class in self.docs.all("FGBuildableConveyorBelt")? {
            let mark = class.name()?.trim_start_matches("Conveyor Belt ");
            let rate = class.number("mSpeed")? / whole(2);
            belts.push((rate, format!("{mark} Belt")));
        }
        // Each upgrade says to which part of the time without any it goes back.
        let mut uploads = vec![whole(facts::DEPOT_UPLOADS)];
        for schematic in self.docs.all("FGSchematic")? {
            for unlock in schematic.list("mUnlocks") {
                let key = "mUploadSpeedPercentageDecrease";
                if let Some(part) = unlock.get(key).and_then(|v| v.as_str()) {
                    let part = docs::decimal(part).filter(|p| *p > whole(0));
                    let part = part.ok_or_else(|| format!("{}: {key}", schematic.id()))?;
                    uploads.push(whole(facts::DEPOT_UPLOADS) * whole(100) / part);
                }
            }
        }
        let uploads = uploads.into_iter().map(|rate| {
            let name = format!("{rate}/min");
            (rate, name)
        });

        Ok(vec![
            miner,
            multi("Oil Extractor", true, purities(false)),
            multi("Resource Well Extractor", true, purities(false)),
            multi("Dimensional Depot Uploader", true, steps(uploads.collect())),
            multi("AWESOME Sink", true, steps(belts)),
            multi("Geothermal Generator", false, purities(true)),
            multi("Space Elevator", false, Vec::new()),
        ])
    }

    /// The parts that are used, and all in the order in which the app lists it.
    fn finish(mut self) -> Result<GameData> {
        let multi_machines = self.multi_machines()?;
        for group in &multi_machines {
            let known = self.machines.iter().any(|(_, m)| m.name == group.name);
            if group.machines.is_empty() && !known {
                return Err(format!("no machine \"{}\"", group.name));
            }
        }
        self.machines
            .sort_by(|(a, m), (b, n)| (a, &m.name).cmp(&(b, &n.name)));

        let used = self.recipes.iter().flat_map(|(_, r)| &r.parts);
        let mut used: HashSet<&str> = used.map(|p| p.part.as_str()).collect();
        let costs = self.machines.iter().flat_map(|(_, m)| &m.cost);
        used.extend(costs.map(|c| c.part.as_str()));
        let mut parts = Vec::new();
        for item in self.items.values() {
            let name = self.name(item)?;
            if used.contains(name.as_str()) {
                let tier = self.tiers.get(item.id());
                let tier = tier.ok_or_else(|| format!("{name}: no tier"))?;
                let fluid = item.text("mForm")? != "RF_SOLID";
                let part = Part {
                    name,
                    tier: write_tier(tier),
                    // The docs have points for these too, but no sink takes them.
                    sink_points: if fluid {
                        0
                    } else {
                        item.int("mResourceSinkPoints")?
                    },
                    fluid,
                };
                parts.push((tier, part));
            }
        }
        parts.sort_by(|(a, p), (b, q)| (a, &p.name).cmp(&(b, &q.name)));
        let parts: Vec<Part> = parts.into_iter().map(|(_, part)| part).collect();

        // What is dug up, then all ways to make a part together, then what makes
        // none. FICSMAS comes last.
        let place: HashMap<&str, usize> = parts
            .iter()
            .enumerate()
            .map(|(i, part)| (part.name.as_str(), i))
            .collect();
        self.recipes.sort_by_cached_key(|(tier, r)| {
            let made = r.parts.iter().find(|p| p.amount.0 > whole(0));
            let raw = r.parts.len() == 1 && made.is_some();
            let place = made.map_or(usize::MAX, |p| place[p.part.as_str()]);
            (r.ficsmas, !raw, place, r.alternate, *tier, r.name.clone())
        });

        let recipes: Vec<Recipe> = self.recipes.into_iter().map(|(_, r)| r).collect();
        no_doubles(self.machines.iter().map(|(_, m)| &m.name))?;
        no_doubles(parts.iter().map(|p| &p.name))?;
        no_doubles(recipes.iter().map(|r| &r.name))?;
        Ok(GameData {
            machines: self.machines.into_iter().map(|(_, m)| m).collect(),
            multi_machines,
            parts,
            recipes,
        })
    }
}

fn write_tier((tier, step): Tier) -> String {
    format!("{tier}-{step}")
}

/// Plans know everything by its name.
fn no_doubles<'a>(mut names: impl Iterator<Item = &'a String>) -> Result<()> {
    let mut seen = HashSet::new();
    match names.find(|name| !seen.insert(*name)) {
        Some(twice) => Err(format!("\"{twice}\" is there twice: add it to NAMES")),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The save of a game names its unlocked recipes by class.
    #[test]
    fn gives_an_alternate_its_class() {
        let list = |class: &str| format!("((ItemClass=\"/Game/X.{class}\",Amount=1))");
        let recipe = |id: &str, name: &str, made_in: &str, product: &str| {
            serde_json::json!({
                "ClassName": id,
                "mDisplayName": name,
                "mProducedIn": format!("(\"/Game/X.{made_in}\")"),
                "mIngredients": list("Desc_Ore_C"),
                "mProduct": list(product),
                "mManufactoringDuration": "6",
                "mGameplayTags": "",
            })
        };
        let item = |id: &str, name: &str| {
            serde_json::json!({
                "ClassName": id,
                "mDisplayName": name,
                "mForm": "RF_SOLID",
            })
        };
        let unlocked = "(\"/Game/X.Recipe_Machine_C\",\"/Game/X.Recipe_Ingot_C\",\
                        \"/Game/X.Recipe_Alternate_Ingot_C\")";
        let groups = serde_json::json!({
            "FGResourceDescriptor": [],
            "FGItemDescriptor": [item("Desc_Ore_C", "Ore"), item("Desc_Ingot_C", "Ingot")],
            "FGBuildableGeneratorNuclear": [{ "ClassName": "Build_Reactor_C" }],
            "FGBuildableManufacturerVariablePower": [],
            "FGBuildableManufacturer": [{
                "ClassName": "Build_Machine_C",
                "mDisplayName": "Machine",
                "mManufacturingSpeed": "1",
                "mCanChangeProductionBoost": "False",
                "mCanChangePotential": "False",
                "mPowerConsumption": "4",
            }],
            "FGSchematic": [{
                "ClassName": "Schematic_StartingRecipes_C",
                "mDisplayName": "Start",
                "mType": "EST_Custom",
                "mTechTier": "0",
                "mCost": "",
                "mRelevantEvents": "",
                "mUnlocks": [{ "mRecipes": unlocked }],
            }],
            "FGRecipe": [
                recipe("Recipe_Machine_C", "Machine", "BP_BuildGun_C", "Desc_Machine_C"),
                recipe("Recipe_Ingot_C", "Ingot", "Build_Machine_C", "Desc_Ingot_C"),
                recipe("Recipe_Alternate_Ingot_C", "Alternate: Pure Ingot", "Build_Machine_C",
                    "Desc_Ingot_C"),
            ],
        });
        let groups: Vec<_> = (groups.as_object().unwrap().iter())
            .map(|(native, classes)| {
                serde_json::json!({ "NativeClass": format!("X.{native}'"), "Classes": classes })
            })
            .collect();
        let text = serde_json::to_string(&groups).unwrap();
        let units = std::iter::once(0xFEFF).chain(text.encode_utf16());
        let bytes: Vec<u8> = units.flat_map(u16::to_le_bytes).collect();

        let docs = Docs::parse(&bytes).unwrap();
        let mut all = Converter {
            docs: &docs,
            tiers: Tiers::of(&docs).unwrap(),
            items: docs.items().map(|item| (item.id(), item)).collect(),
            machines: Vec::new(),
            recipes: Vec::new(),
        };
        all.manufacturers().unwrap();
        let named = all
            .recipes
            .iter()
            .map(|(_, r)| (&*r.name, r.class.as_deref()));
        assert_eq!(
            named.collect::<Vec<_>>(),
            [
                ("Ingot", None),
                ("Pure Ingot", Some("Recipe_Alternate_Ingot_C"))
            ]
        );
    }

    #[test]
    fn refuses_a_name_that_is_there_twice() {
        let names = ["Smelter", "Foundry", "Smelter"].map(str::to_owned);
        assert!(no_doubles(names[..2].iter()).is_ok());
        let error = no_doubles(names.iter()).unwrap_err();
        assert!(error.starts_with("\"Smelter\" is there twice"));
    }
}
