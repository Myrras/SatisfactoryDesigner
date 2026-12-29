//! When something becomes available. The docs give the tier of a milestone; that
//! of everything else follows from what unlocks it and what it is made from.

use std::collections::{HashMap, HashSet};

use crate::docs::{classes, Class, Docs, Result};
use crate::facts::CALENDAR;

const SCANS: &str = "mResourcePairsToAddToScanner";

/// Tier and milestone, such as 3-1 for Coal Power. Tier 0 has the HUB upgrades.
pub type Tier = (i64, i64);

/// By class name: schematics, buildings (`Build_…`), items, and recipes. That of a
/// recipe is when it is unlocked; see `recipe` for when it can be used.
#[derive(Default)]
pub struct Tiers {
    known: HashMap<String, Tier>,
    changed: bool,
}

/// The building that the item of a building recipe stands for.
pub fn building(descriptor: &str) -> String {
    descriptor.replacen("Desc_", "Build_", 1)
}

/// All of them, as late as the last; `None` while one is unknown.
fn last(needed: impl IntoIterator<Item = Option<Tier>>) -> Option<Tier> {
    needed
        .into_iter()
        .try_fold((0, 0), |last, tier| Some(last.max(tier?)))
}

impl Tiers {
    pub fn of(docs: &Docs) -> Result<Self> {
        let mut tiers = Self::default();
        let schematics = docs.all("FGSchematic")?;
        let recipes = docs.all("FGRecipe")?;
        let resources = docs.all("FGResourceDescriptor")?;

        for schematic in schematics {
            let step = match schematic.text("mType")? {
                "EST_Milestone" => schematic.int("mMenuPriority")?,
                // The first HUB upgrade has priority 0.
                "EST_Tutorial" => schematic.int("mMenuPriority")? + 1,
                _ if schematic.id() == "Schematic_StartingRecipes_C" => 0,
                // Gifts of the FICSMAS calendar, whatever the tier.
                "EST_Custom" if !schematic.text("mRelevantEvents")?.is_empty() => 0,
                _ => continue,
            };
            tiers.way(schematic.id(), Some((schematic.int("mTechTier")?, step)));
        }
        // What nothing makes grows, walks or lies around. Hard drives, for one, are
        // no item of the docs but are asked for.
        let mut made: HashSet<&str> = resources.iter().map(Class::id).collect();
        let mut asked: Vec<&str> = docs.items().map(Class::id).collect();
        for recipe in recipes {
            made.extend(recipe.amounts("mProduct")?.iter().map(|(class, _)| *class));
        }
        made.extend(["Desc_NuclearWaste_C", "Desc_PlutoniumWaste_C"]);
        for schematic in schematics {
            asked.extend(schematic.amounts("mCost")?.iter().map(|(class, _)| *class));
        }
        let found = asked.into_iter().filter(|class| !made.contains(class));
        for class in found.chain(CALENDAR) {
            tiers.way(class, Some((0, 0)));
        }

        tiers.changed = true;
        while std::mem::take(&mut tiers.changed) {
            for schematic in schematics {
                let old = schematic.name()?.starts_with("Discontinued");
                if !old && ["EST_MAM", "EST_Alternate"].contains(&schematic.text("mType")?) {
                    tiers.way(schematic.id(), tiers.research(schematic)?);
                }
                let own = tiers.get(schematic.id());
                for class in schematic.unlocks(&["mSchematics", "mRecipes"]) {
                    tiers.way(class, own);
                }
                // Ore that is found can be mined by hand.
                for ore in schematic.unlocks(&[SCANS]) {
                    let found = resources.iter().find(|r| r.id() == ore);
                    if found.is_some_and(|r| r.text("mForm") == Ok("RF_SOLID")) {
                        tiers.way(ore, own);
                    }
                }
            }
            for resource in resources {
                if resource.text("mForm")? != "RF_SOLID" {
                    for extractor in docs.extractors(resource)? {
                        tiers.way(resource.id(), tiers.get(extractor.id()));
                    }
                }
            }
            let reactor = docs.one("FGBuildableGeneratorNuclear")?;
            for fuel in reactor.list("mFuel") {
                let text = |key| fuel.get(key).and_then(|v| v.as_str()).unwrap_or_default();
                let burnt = [tiers.get(reactor.id()), tiers.get(text("mFuelClass"))];
                tiers.way(text("mByproduct"), last(burnt));
            }
            for recipe in recipes {
                let made_in = recipe.text("mProducedIn")?;
                // The build gun, or by hand.
                let usable = if ["BuildGun", "BP_Work"].iter().any(|m| made_in.contains(m)) {
                    tiers.recipe(recipe, None)?
                } else {
                    let machines = classes(made_in).map(|m| tiers.recipe(recipe, Some(m)));
                    let machines = machines.collect::<Result<Vec<_>>>()?;
                    machines.into_iter().flatten().min()
                };
                for (product, _) in recipe.amounts("mProduct")? {
                    tiers.way(product, usable);
                    tiers.way(&building(product), usable);
                }
            }
        }
        Ok(tiers)
    }

    pub fn get(&self, class: &str) -> Option<Tier> {
        self.known.get(class).copied()
    }

    /// Another way to get something; the earliest counts.
    fn way(&mut self, class: &str, tier: Option<Tier>) {
        let Some(tier) = tier else { return };
        if self.get(class).is_none_or(|known| tier < known) {
            self.known.insert(class.to_owned(), tier);
            self.changed = true;
        }
    }

    /// When a recipe can be used: unlocked, with something to make it from and the
    /// machine to make it in, or by hand.
    pub fn recipe(&self, recipe: &Class, machine: Option<&str>) -> Result<Option<Tier>> {
        let needs = recipe.amounts("mIngredients")?;
        let needs = needs.iter().map(|(class, _)| *class);
        let all = needs.chain(machine).chain([recipe.id()]);
        Ok(last(all.map(|class| self.get(class))))
    }

    /// When research, or the analysis of a hard drive, can be done in the MAM.
    fn research(&self, schematic: &Class) -> Result<Option<Tier>> {
        let cost = schematic.amounts("mCost")?;
        let mut needs = vec![self.get("Build_Mam_C")];
        // The first pieces of an ore are found without the scan they are asked for.
        let scans: Vec<&str> = schematic.unlocks(&[SCANS]).collect();
        let cost = cost.iter().filter(|(class, _)| !scans.contains(class));
        needs.extend(cost.map(|(class, _)| self.get(class)));
        for before in schematic.list("mSchematicDependencies") {
            let text = |key| before.get(key).and_then(|v| v.as_str()).unwrap_or_default();
            let tiers = classes(text("mSchematics")).map(|class| self.get(class));
            needs.push(match text("mRequireAllSchematicsToBePurchased") {
                "False" => tiers.flatten().min(),
                _ => last(tiers),
            });
        }
        Ok(last(needs))
    }
}
