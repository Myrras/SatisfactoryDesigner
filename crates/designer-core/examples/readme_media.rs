//! Real numbers for the pictures of the README, see `scripts/readme-media/`. Takes a
//! command, with its arguments on stdin as the app sends them, and prints the answer.

use std::{
    error::Error,
    io::{self, Read},
    path::Path,
    sync::atomic::AtomicBool,
};

use designer_core::{
    calc::{calculate, CalcResult},
    import::import,
    optimise::{catalogue, optimise, Request},
    plan::{Plan, PlanError},
    settings::Solver,
    summary::{summarise, Selection},
    GameData,
};
use serde::Deserialize;
use serde_json::{json, to_value};

#[derive(Deserialize)]
struct Calculate {
    plan: Plan,
    mode: Solver,
}

#[derive(Deserialize)]
struct Summarise {
    plan: Plan,
    result: CalcResult,
    selection: Selection,
}

#[derive(Deserialize)]
struct Optimise {
    request: Request,
}

fn main() -> Result<(), Box<dyn Error>> {
    let data =
        GameData::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../game/game_data.json"))?;
    let go_on = AtomicBool::new(false);
    let mut sent = Vec::new();
    io::stdin().read_to_end(&mut sent)?;
    let command = std::env::args().nth(1).unwrap_or_default();
    let answer = match command.as_str() {
        "recipe_list" => json!({
            "iconDir": "/game/icons/",
            "recipes": data.recipe_list(),
            "machines": data.machine_list(),
            "fluids": data.parts.iter().filter(|p| p.fluid).map(|p| &p.name).collect::<Vec<_>>(),
            "gameData": { "source": "builtIn" },
            "fingerprint": data.fingerprint(),
        }),
        "plan_calculate" => {
            let Calculate { plan, mode } = serde_json::from_slice(&sent)?;
            to_value(calculate(&plan, &data, mode, &go_on)?)?
        }
        "plan_summary" => {
            let Summarise {
                plan,
                result,
                selection,
            } = serde_json::from_slice(&sent)?;
            to_value(summarise(&plan, &data, &result, &selection)?)?
        }
        // The file itself on stdin.
        "plan_import" => to_value(import(&sent, || Ok::<_, PlanError>(&data))?)?,
        "optimise_catalogue" => to_value(catalogue(&data))?,
        "optimise" => {
            let Optimise { request } = serde_json::from_slice(&sent)?;
            to_value(optimise(&request, &data, &go_on)?)?
        }
        _ => return Err(format!("unknown command {command:?}").into()),
    };
    println!("{answer}");
    Ok(())
}
