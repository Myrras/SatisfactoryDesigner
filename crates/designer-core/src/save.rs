//! Reads from a save of the game which recipes are unlocked, and nothing else.
//!
//! A save is a header and then zlib chunks, as <https://satisfactory.wiki.gg/wiki/Save_files>
//! describes. Together the chunks hold all objects of the world. Only the list with
//! the recipes matters, so this looks for its name instead of reading everything on the
//! way there: that keeps working when an update changes the rest. Anyone can make a
//! file, so no size in it is believed before it is checked.

use std::collections::BTreeSet;
use std::io::{self, BufRead, Read};

use flate2::bufread::ZlibDecoder;

use crate::GameData;

/// What each chunk starts with: Unreal's mark for a package, and the version of this.
const CHUNK: [u8; 8] = [0xC1, 0x83, 0x2A, 0x9E, 0x22, 0x22, 0x22, 0x22];
const ZLIB: u8 = 3;
/// The game makes chunks of 128 KiB.
const MAX_CHUNK: u64 = 1 << 20;
const MAX_HEADER: u64 = 1 << 20;
/// The list, of which a real one takes about 100 KiB.
const MAX_LIST: usize = 1 << 21;
const MAX_TEXT: usize = 4096;
/// The name of the list as a save has it: with its length before and a zero after it.
const LIST: &[u8] = b"\x12\0\0\0mAvailableRecipes\0";

#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    #[error("cannot read the save: {0}")]
    Io(io::Error),
    #[error("not a save of Satisfactory 1.0 or later")]
    NotASave,
    #[error("the save is damaged")]
    Damaged,
    #[error("the save has no list of recipes")]
    NoRecipes,
}

impl From<io::Error> for SaveError {
    fn from(err: io::Error) -> Self {
        match err.kind() {
            io::ErrorKind::UnexpectedEof => Self::Damaged,
            _ => Self::Io(err),
        }
    }
}

/// The names of the alternate recipes that are unlocked in a save.
pub fn unlocked(save: impl BufRead, data: &GameData) -> Result<Vec<String>, SaveError> {
    let classes = recipes(save)?;
    let alternates = data.recipes.iter().filter(|recipe| {
        let class = recipe.class.as_ref();
        class.is_some_and(|class| classes.contains(class))
    });
    Ok(alternates.map(|r| r.name.clone()).collect())
}

/// The class names of all recipes that are unlocked.
fn recipes(mut save: impl BufRead) -> Result<BTreeSet<String>, SaveError> {
    skip_header(&mut save)?;
    let mut world: Vec<u8> = vec![];
    loop {
        read_chunk(&mut save, &mut world)?;
        let more = next_chunk(&mut save)?;
        let mut from = 0;
        while let Some(at) = find(&world[from..], LIST) {
            from += at;
            match read_list(&world[from + LIST.len()..]) {
                Ok(found) => return Ok(found),
                // It goes on in the next chunk.
                Err(Stop::Short) if more && world.len() - from < MAX_LIST => break,
                // Going on would read all of it again at each next name in it.
                Err(Stop::Damaged) => return Err(SaveError::Damaged),
                // The name was only part of something else.
                Err(_) => from += LIST.len(),
            }
        }
        if !more {
            return Err(SaveError::NoRecipes);
        }
        if !world[from..].starts_with(LIST) {
            // The end can be the start of the name.
            from = from.max(world.len().saturating_sub(LIST.len() - 1));
        }
        world.drain(..from);
    }
}

fn find(bytes: &[u8], wanted: &[u8]) -> Option<usize> {
    bytes.windows(wanted.len()).position(|w| w == wanted)
}

/// Goes to right after the mark of the first chunk.
fn skip_header(save: &mut impl BufRead) -> Result<(), SaveError> {
    let mut last = [0; CHUNK.len()];
    for byte in save.take(MAX_HEADER).bytes() {
        last.rotate_left(1);
        last[CHUNK.len() - 1] = byte?;
        if last == CHUNK {
            return Ok(());
        }
    }
    Err(SaveError::NotASave)
}

/// Whether there is another chunk; if so, goes to right after its mark.
fn next_chunk(save: &mut impl BufRead) -> Result<bool, SaveError> {
    if save.fill_buf()?.is_empty() {
        return Ok(false);
    }
    let mut mark = [0; CHUNK.len()];
    save.read_exact(&mut mark)?;
    if mark != CHUNK {
        return Err(SaveError::Damaged);
    }
    Ok(true)
}

/// Unpacks a chunk to the end of `world`.
fn read_chunk(save: &mut impl BufRead, world: &mut Vec<u8>) -> Result<(), SaveError> {
    // The largest size, how it is packed, and the packed and the real size, twice.
    let mut head = [0; 41];
    save.read_exact(&mut head)?;
    let size = |at: usize| u64::from_le_bytes(head[at..at + 8].try_into().expect("8 bytes"));
    let (packed, real) = (size(9), size(17));
    if head[8] != ZLIB || packed > MAX_CHUNK || real > MAX_CHUNK {
        return Err(SaveError::Damaged);
    }
    let mut packed = save.take(packed);
    let read = ZlibDecoder::new(&mut packed).take(real).read_to_end(world);
    if read.map_err(|_| SaveError::Damaged)? as u64 != real {
        return Err(SaveError::Damaged);
    }
    // Past the checksum at the end.
    io::copy(&mut packed, &mut io::sink())?;
    match packed.limit() {
        0 => Ok(()),
        _ => Err(SaveError::Damaged),
    }
}

/// Why something cannot be read.
#[derive(Debug, PartialEq)]
enum Stop {
    /// There are too few bytes.
    Short,
    /// It is something else.
    Other,
    /// It is a list of objects, but what is in it is wrong.
    Damaged,
}

struct Bytes<'a>(&'a [u8]);

impl<'a> Bytes<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8], Stop> {
        let (taken, rest) = self.0.split_at_checked(count).ok_or(Stop::Short)?;
        self.0 = rest;
        Ok(taken)
    }

    fn number(&mut self) -> Result<u32, Stop> {
        let bytes = self.take(4)?.try_into().expect("4 bytes");
        Ok(u32::from_le_bytes(bytes))
    }

    /// Goes past exactly this text, as `text` reads it.
    fn expect(&mut self, text: &str) -> Result<(), Stop> {
        let same = self.number()? as usize == text.len() + 1
            && self.take(text.len())? == text.as_bytes()
            && self.take(1)? == [0];
        same.then_some(()).ok_or(Stop::Other)
    }

    /// Its length, negative for UTF-16, and the text with a zero at the end.
    fn text(&mut self) -> Result<String, Stop> {
        let length = self.number()? as i32;
        let count = length.unsigned_abs() as usize;
        if count > MAX_TEXT {
            return Err(Stop::Other);
        }
        let mut text = if length < 0 {
            let (units, _) = self.take(count * 2)?.as_chunks();
            let units: Vec<u16> = units.iter().map(|u| u16::from_le_bytes(*u)).collect();
            String::from_utf16_lossy(&units)
        } else {
            String::from_utf8_lossy(self.take(count)?).into_owned()
        };
        match text.pop() {
            None | Some('\0') => Ok(text),
            Some(_) => Err(Stop::Other),
        }
    }
}

/// Reads what comes after the name of the list: a property that is an array of
/// references to objects, each the name of a level and a path.
fn read_list(bytes: &[u8]) -> Result<BTreeSet<String>, Stop> {
    let is = |yes: bool| yes.then_some(()).ok_or(Stop::Other);
    let mut bytes = Bytes(bytes);
    bytes.expect("ArrayProperty")?;
    let first = bytes.number()?;
    let size;
    if first == 1 {
        // Since game version 1.1 the type comes in full: it has one type inside,
        // which has none. A 1 cannot be the size, that would be too small.
        bytes.expect("ObjectProperty")?;
        is(bytes.number()? == 0)?;
        size = bytes.number()?;
        // Nothing extra, such as an index.
        is(bytes.take(1)? == [0])?;
    } else {
        size = first;
        is(bytes.number()? == 0)?;
        bytes.expect("ObjectProperty")?;
        is(bytes.take(1)? == [0])?;
    }
    is(size as usize <= MAX_LIST)?;
    let mut bytes = Bytes(bytes.take(size as usize)?);
    // It is all there, so what is short from here on is wrong.
    let mut read = || {
        let count = bytes.number()?;
        let mut classes = BTreeSet::new();
        for _ in 0..count {
            bytes.text()?;
            let path = bytes.text()?;
            let class = path.rsplit_once('.').map_or(&*path, |(_, class)| class);
            classes.insert(class.to_owned());
        }
        Ok(classes)
    };
    read().map_err(|_: Stop| Stop::Damaged)
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use flate2::{write::ZlibEncoder, Compression};

    use super::*;

    fn text(text: &str) -> Vec<u8> {
        let mut bytes = (text.len() as u32 + 1).to_le_bytes().to_vec();
        bytes.extend(text.bytes().chain([0]));
        bytes
    }

    fn wide(text: &str) -> Vec<u8> {
        let units: Vec<u16> = text.encode_utf16().chain([0]).collect();
        let mut bytes = (-(units.len() as i32)).to_le_bytes().to_vec();
        bytes.extend(units.iter().flat_map(|u| u.to_le_bytes()));
        bytes
    }

    /// The property as the game writes it, `new` as it does since 1.1.
    fn property(classes: &[&str], new: bool) -> Vec<u8> {
        let mut list = (classes.len() as u32).to_le_bytes().to_vec();
        for (i, class) in classes.iter().enumerate() {
            let path = format!("/Game/FactoryGame/Recipes/{class}.{class}");
            list.extend([0; 4]);
            list.extend(if i % 2 == 0 { text(&path) } else { wide(&path) });
        }
        let size = (list.len() as u32).to_le_bytes();
        let mut bytes = text("mAvailableRecipes");
        bytes.extend(text("ArrayProperty"));
        if new {
            bytes.extend(1_u32.to_le_bytes());
            bytes.extend(text("ObjectProperty"));
            bytes.extend([0; 4]);
            bytes.extend(size);
        } else {
            bytes.extend(size);
            bytes.extend([0; 4]);
            bytes.extend(text("ObjectProperty"));
        }
        bytes.push(0);
        bytes.extend(list);
        bytes
    }

    fn pack(world: &[u8], chunk: usize) -> Vec<u8> {
        let mut save = b"\x0e\0\0\0 a header ".to_vec();
        for part in world.chunks(chunk) {
            let mut packed = ZlibEncoder::new(vec![], Compression::fast());
            packed.write_all(part).unwrap();
            let packed = packed.finish().unwrap();
            save.extend(CHUNK);
            save.extend((128_u64 << 10).to_le_bytes());
            save.push(ZLIB);
            for _ in 0..2 {
                save.extend((packed.len() as u64).to_le_bytes());
                save.extend((part.len() as u64).to_le_bytes());
            }
            save.extend(packed);
        }
        save
    }

    const CLASSES: [&str; 3] = [
        "Recipe_IngotIron_C",
        "Recipe_Alternate_Screw_C",
        "Recipe_Alternate_FromSomeMod_C",
    ];

    fn world(new: bool) -> Vec<u8> {
        let mut world = vec![7; 300];
        // The name alone, as in the text of a sign.
        world.extend(LIST);
        world.extend(text("ArrayProperty is what comes next"));
        world.extend(property(&CLASSES, new));
        world.extend([9; 300]);
        world
    }

    #[test]
    fn finds_the_recipes_wherever_the_chunks_end() {
        for new in [false, true] {
            for size in [1, 7, 64, 333, 1 << 17] {
                let found = recipes(&pack(&world(new), size)[..]).unwrap();
                assert_eq!(found, CLASSES.map(str::to_owned).into(), "{new} {size}");
            }
        }
    }

    #[test]
    fn gives_the_names_of_the_alternates() {
        let data = include_str!("../../../game/game_data.json");
        let data = GameData::from_json(data).unwrap();
        let found = unlocked(&pack(&world(true), 1000)[..], &data).unwrap();
        assert_eq!(found, ["Cast Screw"]);
        // Without its class an alternate could not be found.
        for recipe in &data.recipes {
            assert_eq!(recipe.alternate, recipe.class.is_some(), "{}", recipe.name);
        }
    }

    #[test]
    fn refuses_what_is_no_save_or_damaged() {
        let error = |save: &[u8]| recipes(save).unwrap_err();
        assert!(matches!(error(b""), SaveError::NotASave));
        assert!(matches!(error(&[0; 5000]), SaveError::NotASave));
        assert!(matches!(
            error(&pack(b"nothing here", 5)),
            SaveError::NoRecipes
        ));
        let whole = pack(&property(&CLASSES, true), 100);
        // Cut off anywhere it is an error, and never a shorter list.
        for end in 0..whole.len() {
            error(&whole[..end]);
        }
        // Nor does any wrong byte make it panic or go on for ever.
        for at in 0..whole.len() {
            let mut broken = whole.clone();
            broken[at] ^= 0xFF;
            let _ = recipes(&broken[..]);
        }
        let list = property(&CLASSES, true);
        for at in 0..list.len() {
            let mut broken = list.clone();
            broken[at] ^= 0xFF;
            let _ = recipes(&pack(&broken, 100)[..]);
        }
    }

    #[test]
    fn reads_a_crafted_list_once() {
        // Each name starts a list that goes on to the end, and only breaks there.
        let header = &property(&[], true)[..LIST.len() + 18 + 4 + 19 + 4];
        let mut world = vec![];
        for left in (1..=20_000_usize).rev() {
            world.extend(header);
            let size = left * (header.len() + 9) - 9;
            world.extend((size as u32).to_le_bytes());
            world.push(0);
            world.extend([0xFF; 4]);
        }
        world.extend([0; 100]);
        let error = recipes(&pack(&world, 1 << 17)[..]).unwrap_err();
        assert!(matches!(error, SaveError::Damaged), "{error}");
        // A name with something else after it is no list.
        let names = LIST.repeat(50_000);
        let error = recipes(&pack(&names, 1 << 17)[..]).unwrap_err();
        assert!(matches!(error, SaveError::NoRecipes), "{error}");
    }

    #[test]
    fn believes_no_size() {
        let save = pack(&[0; 1000], 1000);
        let at = 15 + CHUNK.len() + 9;
        for (field, value) in [
            (at, u64::MAX),
            (at + 8, u64::MAX),
            (at + 8, 10),
            (at + 8, 1001),
        ] {
            let mut broken = save.clone();
            broken[field..field + 8].copy_from_slice(&value.to_le_bytes());
            let error = recipes(&broken[..]).unwrap_err();
            let expected = matches!(error, SaveError::Damaged | SaveError::NoRecipes);
            assert!(expected, "{value}: {error}");
        }
    }
}
