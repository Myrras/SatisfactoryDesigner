//! The code a host gives to a friend: where the host is, and a secret.

use iroh::{EndpointAddr, TransportAddr};
use iroh_tickets::{endpoint::EndpointTicket, ParseError, Ticket};

use crate::{ShareError, VERSION};

pub type Secret = [u8; 16];

/// More than any code of ours has.
const MAX_LENGTH: usize = 2000;

pub struct Code {
    pub secret: Secret,
    pub addr: EndpointAddr,
}

/// The version goes first, so that a later one can change all that follows.
struct Versioned(Vec<u8>);

impl Ticket for Versioned {
    const KIND: &'static str = "sfd";

    fn encode_bytes(&self) -> Vec<u8> {
        self.0.clone()
    }

    fn decode_bytes(bytes: &[u8]) -> Result<Self, ParseError> {
        Ok(Self(bytes.to_vec()))
    }
}

impl Code {
    pub fn text(&self) -> String {
        let mut addr = self.addr.clone();
        // Through a relay the two find each other, so the code, which may be sent
        // in a chat, does not have to say what the host's IP addresses are.
        if addr.relay_urls().next().is_some() {
            addr.addrs.retain(|a| matches!(a, TransportAddr::Relay(_)));
        }
        let mut bytes = vec![VERSION];
        bytes.extend(self.secret);
        bytes.extend(EndpointTicket::new(addr).encode_bytes());
        Versioned(bytes).encode_string()
    }

    pub fn parse(text: &str) -> Result<Self, ShareError> {
        // A chat may break it over lines.
        let text: String = text.split_whitespace().collect();
        if text.len() > MAX_LENGTH {
            return Err(ShareError::BadCode);
        }
        let read = Versioned::decode_string(&text.to_ascii_lowercase());
        let Versioned(bytes) = read.map_err(|_| ShareError::BadCode)?;
        let (version, rest) = bytes.split_first().ok_or(ShareError::BadCode)?;
        if *version != VERSION {
            return Err(ShareError::Version);
        }
        let (secret, addr) = rest.split_first_chunk().ok_or(ShareError::BadCode)?;
        let ticket = EndpointTicket::decode_bytes(addr).map_err(|_| ShareError::BadCode)?;
        Ok(Self {
            secret: *secret,
            addr: ticket.into(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use iroh::{RelayUrl, SecretKey};

    fn code() -> Code {
        let relay: RelayUrl = "https://relay.example.com".parse().unwrap();
        let addr = EndpointAddr::new(SecretKey::generate().public())
            .with_ip_addr("192.0.2.7:1234".parse().unwrap());
        Code {
            secret: [7; 16],
            addr: addr.with_relay_url(relay),
        }
    }

    #[test]
    fn a_code_survives_a_chat() {
        let code = code();
        let text = code.text();
        for sent in [
            text.clone(),
            text.to_uppercase(),
            format!("  {}\n{} ", &text[..40], &text[40..]),
        ] {
            let read = Code::parse(&sent).unwrap();
            assert_eq!((read.secret, read.addr.id), (code.secret, code.addr.id));
            assert_eq!(read.addr.relay_urls().count(), 1);
            assert_eq!(read.addr.ip_addrs().count(), 0, "it tells no IP address");
        }
    }

    #[test]
    fn says_what_is_wrong_with_a_code() {
        let text = code().text();
        let long = format!("sfd{}", "a".repeat(5000));
        for broken in [
            "",
            "sfd",
            "hello there",
            &text[..text.len() / 2],
            &long,
            "sfdé",
        ] {
            let error = Code::parse(broken).err();
            assert_eq!(error, Some(ShareError::BadCode), "{broken}");
        }
        let newer = Versioned(vec![VERSION + 1, 1, 2, 3]).encode_string();
        assert_eq!(Code::parse(&newer).err(), Some(ShareError::Version));
    }
}
