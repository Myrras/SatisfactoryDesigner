use std::fmt;

use num_rational::BigRational;
use num_traits::Zero;
use serde::{de, Deserialize, Deserializer, Serialize, Serializer};

/// An exact fraction, written as a string such as `"-4"` or `"1321929/1000000"`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Amount(pub BigRational);

impl Amount {
    fn parse<E: de::Error>(text: &str) -> Result<Self, E> {
        text.parse()
            .map(Self)
            .map_err(|_| E::custom(format!("invalid amount \"{text}\"")))
    }
}

impl fmt::Display for Amount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

impl<'de> Deserialize<'de> for Amount {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Self::parse(&String::deserialize(deserializer)?)
    }
}

impl Serialize for Amount {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

/// A number as typed: `6`, `1.2`, `6/5`, `1 1/5` or `4.32/3.6`. The same rules as
/// `isValidLimit` in the frontend; `None` for anything else.
pub(crate) fn parse_typed(text: &str) -> Option<BigRational> {
    let text = text.trim();
    let Some((top, bottom)) = text.split_once('/') else {
        return decimal(text);
    };
    let (top, bottom) = (top.trim(), bottom.trim());
    let divisor = decimal(bottom).filter(|d| !d.is_zero())?;
    match top.split_once(char::is_whitespace) {
        None => Some(decimal(top)? / divisor),
        // A mixed fraction has whole numbers only.
        Some(_) if text.contains('.') => None,
        Some((whole, part)) => Some(decimal(whole)? + decimal(part.trim())? / divisor),
    }
}

/// `6`, `1.2` or `.5`, but not `1.`.
fn decimal(text: &str) -> Option<BigRational> {
    let (whole, decimals) = text.split_once('.').unwrap_or(("", text));
    let digits = format!("{whole}{decimals}");
    if decimals.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let zeros = if text.contains('.') {
        decimals.len()
    } else {
        0
    };
    format!("{digits}/1{}", "0".repeat(zeros)).parse().ok()
}

#[cfg(test)]
mod tests {
    use super::parse_typed;

    #[test]
    fn reads_numbers_as_typed() {
        for (text, value) in [
            ("6", "6"),
            ("0", "0"),
            ("007", "7"),
            ("1.2", "6/5"),
            (".5", "1/2"),
            ("6/5", "6/5"),
            ("1 1/5", "6/5"),
            ("1  1 / 5", "6/5"),
            (" 4.32/3.6 ", "6/5"),
            ("0.1", "1/10"),
        ] {
            let read = parse_typed(text).map(|n| n.to_string());
            assert_eq!(read.as_deref(), Some(value), "{text}");
        }
        for text in [
            "", " ", "-1", "+1", "1/0", "1/0.0", "1 1/0", "1.5 1/2", "1 1/.5", "1 2 3/4", "6/",
            "/6", "1/2/3", "1.", "1.2.3", ".", "a", "1,5", "1_0", "1e3", "1 2", "٣",
        ] {
            assert_eq!(parse_typed(text), None, "{text}");
        }
    }
}
