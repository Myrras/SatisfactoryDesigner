//! The recipe list as the UI shows it.

use std::collections::HashSet;

use num_rational::BigRational;
use num_traits::{One, Signed};
use serde::Serialize;

use crate::{Amount, GameData, Recipe, RecipePart};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeView {
    pub name: String,
    pub machine: String,
    /// Machine whose icon represents `machine`.
    pub machine_icon: String,
    pub alternate: bool,
    pub inputs: Vec<PartRate>,
    pub outputs: Vec<PartRate>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ignore_input_multiplier: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub space_elevator_multiplier: bool,
}

/// What can be set on the machines a recipe or special node runs on.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineView {
    pub name: String,
    /// A multi-machine, which has defaults of its own.
    pub multi: bool,
    pub show_ppm: bool,
    pub auto_round: bool,
    pub default_max: Option<Amount>,
    /// At least the default, which runs if nothing else is chosen.
    pub variants: Vec<VariantView>,
    pub capacities: Vec<CapacityView>,
}

#[derive(Debug, Serialize)]
pub struct VariantView {
    pub name: String,
    pub default: bool,
    pub ratio: Amount,
    /// Its clock speed can be set.
    pub overclock: bool,
    /// Most somersloops it takes.
    pub shards: u32,
    /// What each somersloop adds to the output.
    pub boost: Amount,
}

#[derive(Debug, Serialize)]
pub struct CapacityView {
    pub name: String,
    pub default: bool,
    pub ratio: Amount,
    /// `0xRRGGBB`.
    pub color: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PartRate {
    pub part: String,
    /// Always positive; the side (input or output) carries the sign.
    pub per_minute: Amount,
}

impl Recipe {
    /// The inputs and outputs of one machine without variants or changes.
    pub(crate) fn rates(&self) -> (Vec<PartRate>, Vec<PartRate>) {
        let rate = |p: &RecipePart| PartRate {
            part: p.part.clone(),
            per_minute: Amount(
                p.amount.0.abs() * BigRational::from_integer(60.into()) / &self.batch_time.0,
            ),
        };
        let (inputs, outputs): (Vec<_>, Vec<_>) =
            self.parts.iter().partition(|p| p.amount.0.is_negative());
        (
            inputs.into_iter().map(rate).collect(),
            outputs.into_iter().map(rate).collect(),
        )
    }
}

impl GameData {
    pub fn recipe_list(&self) -> Vec<RecipeView> {
        self.recipes
            .iter()
            .map(|recipe| {
                let (inputs, outputs) = recipe.rates();
                RecipeView {
                    name: recipe.name.clone(),
                    machine: recipe.machine.clone(),
                    machine_icon: self.icon_machine(&recipe.machine).to_owned(),
                    alternate: recipe.alternate,
                    inputs,
                    outputs,
                    ignore_input_multiplier: recipe.ignore_input_multiplier,
                    space_elevator_multiplier: recipe.space_elevator_multiplier,
                }
            })
            .collect()
    }

    /// The multi-machines, then the machines that are in none.
    pub fn machine_list(&self) -> Vec<MachineView> {
        let one = || Amount(BigRational::one());
        let variant = |name: &str, default, ratio: Option<&Amount>| {
            let machine = self.machines.iter().find(|m| m.name == name);
            let boost = machine.and_then(|m| m.production_shard_multiplier.as_ref());
            VariantView {
                name: name.to_owned(),
                default,
                ratio: ratio.cloned().unwrap_or_else(one),
                overclock: machine.is_some_and(|m| m.overclock_power_exponent.is_some()),
                shards: boost
                    .and(machine.and_then(|m| m.max_production_shards))
                    .unwrap_or(0),
                boost: boost.cloned().unwrap_or_else(one),
            }
        };
        let multi = self.multi_machines.iter().map(|group| {
            let members = group.machines.iter();
            let mut variants: Vec<_> = members
                .map(|m| variant(&m.name, m.default, m.parts_ratio.as_ref()))
                .collect();
            if variants.is_empty() {
                variants.push(variant(&group.name, true, None));
            }
            let capacities = group.capacities.iter().map(|c| CapacityView {
                name: c.name.clone(),
                default: c.default,
                ratio: c.parts_ratio.clone().unwrap_or_else(one),
                color: c.color,
            });
            MachineView {
                name: group.name.clone(),
                multi: true,
                show_ppm: group.show_ppm,
                auto_round: group.auto_round,
                default_max: group.default_max.clone(),
                variants,
                capacities: capacities.collect(),
            }
        });
        let taken: HashSet<&str> = self
            .multi_machines
            .iter()
            .flat_map(|group| {
                let members = group.machines.iter().map(|m| m.name.as_str());
                members.chain([group.name.as_str()])
            })
            .collect();
        let single = self.machines.iter().filter(|m| !taken.contains(&*m.name));
        let single = single.map(|machine| MachineView {
            name: machine.name.clone(),
            multi: false,
            show_ppm: false,
            auto_round: false,
            default_max: None,
            variants: vec![variant(&machine.name, true, None)],
            capacities: Vec::new(),
        });
        multi.chain(single).collect()
    }

    /// A multi-machine such as "Miner" has no icon of its own: use its default member.
    fn icon_machine<'a>(&'a self, machine: &'a str) -> &'a str {
        self.multi_machines
            .iter()
            .find(|group| group.name == machine)
            .and_then(|group| group.machines.iter().find(|m| m.default))
            .map_or(machine, |member| &member.name)
    }
}
