//! One connection, with messages over it.

use std::future::Future;

use iroh::endpoint::{Connection, ConnectionError, RecvStream, SendStream, VarInt};
use tokio::sync::mpsc;

use crate::code::Secret;
use crate::{Event, ShareError, MAX_MESSAGE};

/// What the host answers to the right secret.
const WELCOME: [u8; 1] = [1];

/// The reasons that go over the line. An app that quits closes with 0.
const REASONS: [(u32, ShareError); 4] = [
    (0, ShareError::Stopped),
    (1, ShareError::Denied),
    (2, ShareError::Full),
    (3, ShareError::TooLarge),
];

/// Any other reason counts as a lost connection there.
pub fn close(connection: &Connection, why: ShareError) {
    let known = REASONS.iter().find(|(_, reason)| *reason == why);
    connection.close(VarInt::from_u32(known.map_or(9, |r| r.0)), b"");
}

pub struct Link {
    pub connection: Connection,
    pub send: SendStream,
    pub recv: RecvStream,
}

impl Link {
    pub async fn knock(&mut self, secret: &Secret) -> Result<(), ShareError> {
        let mut answer = [0];
        let sent = self.send.write_all(secret).await.is_ok();
        if sent && self.recv.read_exact(&mut answer).await.is_ok() && answer == WELCOME {
            return Ok(());
        }
        Err(self.reason())
    }

    pub async fn welcome(&mut self) -> bool {
        self.send.write_all(&WELCOME).await.is_ok()
    }

    /// Why it is closed. Of a connection that is not, the other side did
    /// something that ours never does.
    fn reason(&self) -> ShareError {
        match self.connection.close_reason() {
            Some(ConnectionError::ApplicationClosed(close)) => REASONS
                .iter()
                .find(|(code, _)| VarInt::from_u32(*code) == close.error_code)
                .map_or(ShareError::Lost, |r| r.1),
            _ => ShareError::Lost,
        }
    }

    /// Carries messages both ways until the connection ends, and says why.
    pub async fn run(
        mut self,
        outgoing: &mut mpsc::Receiver<Vec<u8>>,
        events: &mpsc::Sender<Event>,
    ) -> ShareError {
        // Those were for the connection before this one.
        while outgoing.try_recv().is_ok() {}
        if events.send(Event::Connected).await.is_err() {
            return ShareError::Stopped;
        }
        let (send, recv) = (&mut self.send, &mut self.recv);
        let write = async {
            while let Some(message) = outgoing.recv().await {
                let length = (message.len() as u32).to_be_bytes();
                if send.write_all(&length).await.is_err() || send.write_all(&message).await.is_err()
                {
                    break;
                }
            }
            None
        };
        let read = async {
            loop {
                let mut length = [0; 4];
                recv.read_exact(&mut length).await.ok()?;
                let length = u32::from_be_bytes(length) as usize;
                if length > MAX_MESSAGE {
                    return Some(ShareError::TooLarge);
                }
                let mut message = vec![0; length];
                recv.read_exact(&mut message).await.ok()?;
                events.send(Event::Message(message)).await.ok()?;
            }
        };
        let end = tokio::select! {
            end = write => end,
            end = read => end,
            _ = self.connection.closed() => None,
        };
        let end = end.unwrap_or_else(|| self.reason());
        close(&self.connection, end);
        end
    }
}

/// Waits for `other`, and drops what is sent meanwhile: nobody is there.
pub async fn discard_until<T>(
    outgoing: &mut mpsc::Receiver<Vec<u8>>,
    other: impl Future<Output = T>,
) -> T {
    let discard = async {
        while outgoing.recv().await.is_some() {}
        std::future::pending().await
    };
    tokio::select! {
        done = other => done,
        never = discard => never,
    }
}
