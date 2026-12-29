//! The app's files: the current plan and its backups, all inside one folder.

use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU32, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

use crate::{
    plan::{Plan, PlanError},
    settings,
};

pub const EXTENSION: &str = "sfdesign";
const CURRENT: &str = "current.sfdesign";
const BACKUPS: &str = "backups";

#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error(transparent)]
    Io(#[from] io::Error),
    #[error(transparent)]
    Plan(#[from] PlanError),
}

#[derive(Debug, Default, Serialize)]
pub struct Loaded {
    /// `None` when nothing was saved yet, or the saved file is damaged.
    pub plan: Option<Plan>,
    pub damaged: Option<Damaged>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Damaged {
    /// See `PlanError::kind`.
    pub kind: &'static str,
    /// Where the unreadable file was moved to.
    pub kept_as: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub name: String,
    /// Milliseconds since 1970.
    pub saved_at: u64,
}

/// Replace `path` in one step: after a crash it holds the old or the new bytes.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    static WRITES: AtomicU32 = AtomicU32::new(0);
    let mut temp = path.as_os_str().to_owned();
    let n = WRITES.fetch_add(1, Ordering::Relaxed);
    temp.push(format!(".{}-{n}.tmp", std::process::id()));
    let result = File::create(&temp)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        })
        .and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

pub fn read_plan(path: &Path) -> Result<Plan, StorageError> {
    Ok(Plan::parse(&fs::read(path)?)?)
}

/// Write a plan to a file of the user's choice, readable.
pub fn write_plan(path: &Path, plan: &Plan) -> Result<(), StorageError> {
    plan.validate()?;
    let json = serde_json::to_vec_pretty(plan).expect("a plan always serialises");
    Ok(write_atomic(path, &json)?)
}

/// Make `plan` the current one; what it replaces becomes a backup.
pub fn save(dir: &Path, plan: &Plan) -> Result<(), StorageError> {
    plan.validate()?;
    let json = plan.to_json();
    fs::create_dir_all(dir)?;
    let current = dir.join(CURRENT);
    match fs::read(&current) {
        Ok(old) if old == json => return Ok(()),
        // A copy, not a move: there is a current file at every moment.
        Ok(old) => back_up(dir, &old, millis(fs::metadata(&current)?.modified()?))?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    Ok(write_atomic(&current, &json)?)
}

/// Read the current plan. A damaged one is moved aside, so no save can
/// overwrite it.
pub fn load(dir: &Path) -> Result<Loaded, StorageError> {
    let current = dir.join(CURRENT);
    let kind = match read_plan(&current) {
        Ok(plan) => {
            return Ok(Loaded {
                plan: Some(plan),
                damaged: None,
            })
        }
        Err(StorageError::Io(e)) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Loaded::default())
        }
        Err(StorageError::Io(e)) => return Err(e.into()),
        Err(StorageError::Plan(e)) => e.kind(),
    };
    let kept_as = dir.join(format!("damaged-{}.{EXTENSION}", millis(SystemTime::now())));
    fs::rename(&current, &kept_as)?;
    Ok(Loaded {
        plan: None,
        damaged: Some(Damaged {
            kind,
            kept_as: kept_as.display().to_string(),
        }),
    })
}

/// Newest first.
pub fn backups(dir: &Path) -> io::Result<Vec<Backup>> {
    let entries = match fs::read_dir(dir.join(BACKUPS)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut found = Vec::new();
    for entry in entries {
        let Ok(name) = entry?.file_name().into_string() else {
            continue;
        };
        // Only our own names, so rotation never deletes anything else.
        let saved_at = name
            .strip_suffix(EXTENSION)
            .and_then(|stem| stem.strip_suffix('.'))
            .and_then(|stem| stem.parse().ok());
        if let Some(saved_at) = saved_at {
            found.push(Backup { name, saved_at });
        }
    }
    found.sort_by_key(|b| std::cmp::Reverse(b.saved_at));
    Ok(found)
}

/// `name` is one that `backups` listed; anything else is not found.
pub fn read_backup(dir: &Path, name: &str) -> Result<Plan, StorageError> {
    if !backups(dir)?.iter().any(|b| b.name == name) {
        return Err(io::Error::new(io::ErrorKind::NotFound, "no such backup").into());
    }
    read_plan(&dir.join(BACKUPS).join(name))
}

fn back_up(dir: &Path, bytes: &[u8], mut time: u64) -> io::Result<()> {
    let folder = dir.join(BACKUPS);
    fs::create_dir_all(&folder)?;
    let path = |time: u64| -> PathBuf { folder.join(format!("{time}.{EXTENSION}")) };
    // Make room first, so the new backup is never the one that goes.
    if let Some(keep) = settings::backup_limit(dir) {
        for old in backups(dir)?.iter().skip(keep as usize - 1) {
            // A stuck old backup must not stop the save.
            let _ = fs::remove_file(folder.join(&old.name));
        }
    }
    while path(time).exists() {
        time += 1;
    }
    write_atomic(&path(time), bytes)
}

/// Milliseconds since 1970.
pub fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan::tests::SAMPLE;

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("sfd-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn files(&self) -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(&self.0)
                .unwrap()
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn plan(limit: &str) -> Plan {
        let mut plan = Plan::parse(SAMPLE.as_bytes()).unwrap();
        plan.nodes[0].limit = limit.into();
        plan
    }

    #[test]
    fn saves_and_loads_without_leftovers() {
        let temp = Temp::new("round-trip");
        let dir = temp.0.join("not yet there");
        assert!(load(&dir).unwrap().plan.is_none());

        save(&dir, &plan("3")).unwrap();
        let loaded = load(&dir).unwrap();
        assert_eq!(loaded.plan, Some(plan("3")));
        assert!(loaded.damaged.is_none());
        // The same content again makes no backup.
        save(&dir, &plan("3")).unwrap();
        assert!(backups(&dir).unwrap().is_empty());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn keeps_the_ten_newest_backups_and_nothing_elses_files() {
        let temp = Temp::new("rotation");
        let dir = &temp.0;
        fs::create_dir_all(dir.join(BACKUPS)).unwrap();
        fs::write(dir.join(BACKUPS).join("mine.sfdesign"), "keep").unwrap();
        for n in 0..14 {
            save(dir, &plan(&n.to_string())).unwrap();
        }

        let list = backups(dir).unwrap();
        assert_eq!(list.len(), 10);
        let limits: Vec<_> = list
            .iter()
            .map(|b| {
                read_backup(dir, &b.name).unwrap().nodes[0]
                    .limit
                    .parse::<u32>()
                    .unwrap()
            })
            .collect();
        assert_eq!(limits, (3..13).rev().collect::<Vec<_>>());
        assert!(dir.join(BACKUPS).join("mine.sfdesign").exists());
    }

    #[test]
    fn keeps_the_chosen_number_of_backups() {
        let temp = Temp::new("backup-count");
        let dir = &temp.0;
        for n in 0..5 {
            save(dir, &plan(&n.to_string())).unwrap();
        }
        assert_eq!(backups(dir).unwrap().len(), 4);
        for keep in [2, 1] {
            settings::save(
                dir,
                &settings::Settings {
                    backups: keep,
                    ..Default::default()
                },
            )
            .unwrap();
            save(dir, &plan(&(10 + keep).to_string())).unwrap();
            assert_eq!(backups(dir).unwrap().len(), keep as usize);
        }
    }

    #[test]
    fn trims_no_backups_while_the_settings_cannot_be_read() {
        let temp = Temp::new("unreadable-settings");
        let dir = &temp.0;
        let settings = dir.join("settings.json");
        fs::write(&settings, r#"{"backups":20}"#).unwrap();
        for n in 0..15 {
            save(dir, &plan(&n.to_string())).unwrap();
        }
        assert_eq!(backups(dir).unwrap().len(), 14);

        // Damaged, and not readable as a file at all.
        fs::write(&settings, "{\"backups\":2").unwrap();
        save(dir, &plan("15")).unwrap();
        fs::remove_file(&settings).unwrap();
        fs::create_dir(&settings).unwrap();
        save(dir, &plan("16")).unwrap();
        assert_eq!(backups(dir).unwrap().len(), 16);
    }

    #[test]
    fn moves_a_damaged_current_file_aside_and_keeps_it() {
        for (name, content) in [("broken", "{\"version\":1,"), ("newer", "{\"version\":9}")] {
            let temp = Temp::new(name);
            fs::write(temp.0.join(CURRENT), content).unwrap();

            let loaded = load(&temp.0).unwrap();
            assert!(loaded.plan.is_none());
            let kept = PathBuf::from(loaded.damaged.unwrap().kept_as);
            assert_eq!(fs::read_to_string(&kept).unwrap(), content);

            save(&temp.0, &plan("1")).unwrap();
            assert_eq!(fs::read_to_string(&kept).unwrap(), content);
            assert_eq!(temp.files().len(), 2);
        }
    }

    #[test]
    fn a_failed_write_leaves_the_old_file() {
        let temp = Temp::new("failed-write");
        save(&temp.0, &plan("1")).unwrap();
        // The backup folder cannot be made, so the save must not go on.
        fs::write(temp.0.join(BACKUPS), "in the way").unwrap();
        assert!(save(&temp.0, &plan("2")).is_err());
        assert_eq!(read_plan(&temp.0.join(CURRENT)).unwrap(), plan("1"));

        let mut invalid = plan("2");
        invalid.nodes[0].x = f64::NAN;
        assert!(write_plan(&temp.0.join("export.sfdesign"), &invalid).is_err());
        assert_eq!(temp.files(), [BACKUPS, CURRENT]);
    }

    #[test]
    fn reads_only_listed_backups() {
        let temp = Temp::new("traversal");
        write_plan(&temp.0.join("1.sfdesign"), &plan("1")).unwrap();
        assert!(read_backup(&temp.0, "../1.sfdesign").is_err());
    }
}
