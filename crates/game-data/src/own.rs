//! The game data in use: what the user loaded from the game, else what comes with
//! the app.

use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
    time::UNIX_EPOCH,
};

use designer_core::{
    storage::{millis, write_atomic},
    DataError, GameData, Recipe,
};
use serde::Serialize;

/// In the folder of the app's own files.
const FILE: &str = "game_data.json";
/// The docs file of the game is 11 MB.
const MAX_DOCS: u64 = 64 << 20;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "source", rename_all = "camelCase")]
pub enum Source {
    BuiltIn,
    #[serde(rename_all = "camelCase")]
    Own {
        /// Milliseconds since 1970.
        loaded_at: u64,
    },
    /// What comes with the app, because the user's own cannot be read any more.
    Broken,
}

#[derive(Debug)]
pub struct InUse {
    pub data: GameData,
    pub source: Source,
}

#[derive(Debug, thiserror::Error)]
pub enum LoadError {
    #[error(transparent)]
    Io(#[from] io::Error),
    #[error("{0}")]
    Docs(String),
}

/// `built_in` is the file that comes with the app, `dir` the folder of its own files.
pub fn load(built_in: &Path, dir: &Path) -> Result<InUse, DataError> {
    let source = match GameData::load(&dir.join(FILE)) {
        Ok(data) => return Ok(own(with_classes(data, built_in), dir)),
        Err(DataError::Read(e)) if e.kind() == io::ErrorKind::NotFound => Source::BuiltIn,
        Err(_) => Source::Broken,
    };
    Ok(InUse {
        data: GameData::load(built_in)?,
        source,
    })
}

/// Version 0.1.3 kept alternates without their class, by which a save names them. Those
/// that come with the app too get it from there.
fn with_classes(mut data: GameData, built_in: &Path) -> GameData {
    let lacks = |r: &Recipe| r.alternate && r.class.is_none();
    if data.recipes.iter().any(lacks) {
        let known = GameData::load(built_in).map_or(vec![], |data| data.recipes);
        for recipe in data.recipes.iter_mut().filter(|r| lacks(r)) {
            let same = known.iter().find(|r| r.name == recipe.name);
            recipe.class = same.and_then(|r| r.class.clone());
        }
    }
    data
}

/// Take the data from the docs file of the game. Whatever is wrong with that file,
/// what was in use stays.
pub fn replace(docs: &Path, dir: &Path) -> Result<InUse, LoadError> {
    // Next to it are the same data in other languages, with names no plan has.
    let name = docs.file_name().unwrap_or_default().to_string_lossy();
    if !name.to_ascii_lowercase().starts_with("en-us") {
        return Err(LoadError::Docs(format!("{name} is not en-US.json")));
    }
    let mut bytes = Vec::new();
    File::open(docs)?
        .take(MAX_DOCS + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_DOCS {
        return Err(LoadError::Docs("the file is too large".to_owned()));
    }
    let (data, json) = crate::from_docs(&bytes).map_err(LoadError::Docs)?;
    keep(data, &json, dir)
}

fn keep(data: GameData, json: &str, dir: &Path) -> Result<InUse, LoadError> {
    fs::create_dir_all(dir)?;
    write_atomic(&dir.join(FILE), json.as_bytes())?;
    Ok(own(data, dir))
}

fn own(data: GameData, dir: &Path) -> InUse {
    let written = fs::metadata(dir.join(FILE)).and_then(|file| file.modified());
    InUse {
        data,
        source: Source::Own {
            loaded_at: millis(written.unwrap_or(UNIX_EPOCH)),
        },
    }
}

/// Go back to what comes with the app.
pub fn reset(built_in: &Path, dir: &Path) -> Result<InUse, DataError> {
    // Read first: without it there is nothing to go back to.
    let data = GameData::load(built_in)?;
    match fs::remove_file(dir.join(FILE)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e.into()),
        _ => {}
    }
    Ok(InUse {
        data,
        source: Source::BuiltIn,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const OWN: &str = r#"{ "machines": [], "multiMachines": [], "recipes": [],
        "parts": [{ "name": "New", "tier": "0-0", "sinkPoints": 1 }] }"#;

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let name = format!("sfd-own-{}-{name}", std::process::id());
            let path = std::env::temp_dir().join(name);
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn built_in() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../game/game_data.json")
    }

    #[test]
    fn keeps_what_was_loaded_until_the_reset() {
        let temp = Temp::new("round-trip");
        let dir = temp.0.join("not yet there");
        let first = load(&built_in(), &dir).unwrap();
        assert_eq!(first.source, Source::BuiltIn);

        // Twice: the second replaces a file that is there.
        for _ in 0..2 {
            let data = GameData::from_json(OWN).unwrap();
            let kept = keep(data, OWN, &dir).unwrap();
            assert!(matches!(kept.source, Source::Own { loaded_at: 1.. }));
            let again = load(&built_in(), &dir).unwrap();
            assert_eq!(again.source, kept.source);
            assert_eq!(again.data.parts[0].name, "New");
        }

        for _ in 0..2 {
            let back = reset(&built_in(), &dir).unwrap();
            assert_eq!(back.source, Source::BuiltIn);
            assert_eq!(back.data.fingerprint(), first.data.fingerprint());
        }
        let last = load(&built_in(), &dir).unwrap();
        assert_eq!(last.source, Source::BuiltIn);
    }

    #[test]
    fn keeps_what_a_save_calls_the_alternates() {
        let temp = Temp::new("classes");
        let data = GameData::load(&built_in()).unwrap();
        let json = crate::write(&data).unwrap();
        // Also what version 0.1.3 kept, without the classes.
        let mut old = GameData::load(&built_in()).unwrap();
        old.recipes.iter_mut().for_each(|r| r.class = None);
        for json in [json, crate::write(&old).unwrap()] {
            let again = GameData::from_json(&json).unwrap();
            keep(again, &json, &temp.0).unwrap();
            let own = load(&built_in(), &temp.0).unwrap();
            assert!(matches!(own.source, Source::Own { .. }));
            assert!(own.data.recipes.iter().any(|r| r.class.is_some()));
            assert_eq!(own.data.fingerprint(), data.fingerprint());
        }
    }

    #[test]
    fn a_bad_file_changes_nothing() {
        let temp = Temp::new("bad");
        let dir = temp.0.join("app");
        keep(GameData::from_json(OWN).unwrap(), OWN, &dir).unwrap();
        let utf16 = |text: &str| -> Vec<u8> {
            let units = text.encode_utf16().flat_map(u16::to_le_bytes);
            [0xFF, 0xFE].into_iter().chain(units).collect()
        };
        for (name, bytes, problem) in [
            ("en-US.json", vec![], "UTF-16"),
            ("en-US.json", vec![0xFF, 0xFE], "EOF"),
            ("en-US.json", b"[]".to_vec(), "UTF-16"),
            ("en-US.json", utf16("["), "EOF"),
            ("en-US.json", utf16("[]"), "no classes"),
            ("en-GB.json", utf16("[]"), "not en-US.json"),
        ] {
            let docs = temp.0.join(name);
            fs::write(&docs, bytes).unwrap();
            let error = replace(&docs, &dir).unwrap_err().to_string();
            assert!(error.contains(problem), "{problem}: {error}");
        }
        let missing = replace(&temp.0.join("en-US (1).json"), &dir);
        assert!(matches!(missing, Err(LoadError::Io(_))));
        assert_eq!(fs::read_to_string(dir.join(FILE)).unwrap(), OWN);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn falls_back_when_the_own_data_cannot_be_read() {
        let temp = Temp::new("broken");
        fs::write(temp.0.join(FILE), "{").unwrap();
        let data = load(&built_in(), &temp.0).unwrap();
        assert_eq!(data.source, Source::Broken);
        assert!(!data.data.recipes.is_empty());
    }
}
