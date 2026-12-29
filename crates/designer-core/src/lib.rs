//! Domain core: the game data and what the UI derives from it.

#![forbid(unsafe_code)]

mod amount;
pub mod calc;
mod data;
pub mod import;
pub mod optimise;
pub mod plan;
mod recipes;
pub mod save;
pub mod settings;
pub mod storage;
pub mod summary;

pub use amount::Amount;
pub use data::{
    icon_dir, Capacity, Cost, DataError, GameData, Machine, MachineRef, MultiMachine, Part, Recipe,
    RecipePart,
};
pub use recipes::{CapacityView, MachineView, PartRate, RecipeView, VariantView};
