//! `game-data <docs file>` prints the game data for `game/game_data.json`.

fn main() -> Result<(), String> {
    let path = std::env::args()
        .nth(1)
        .ok_or("usage: game-data <en-US.json>")?;
    let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    print!("{}", game_data::from_docs(&bytes)?.1);
    Ok(())
}
