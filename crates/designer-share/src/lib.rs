//! An encrypted line between two apps, straight from one to the other where the
//! networks allow it, else through a public relay that cannot read it. The host
//! makes a code, the guest joins with it.
//!
//! Whoever is on the other side is not trusted. Without the secret of the code
//! it gets no data, it can only be one, and all it can send is messages of a
//! limited size.

#![forbid(unsafe_code)]

mod code;
mod link;

use std::future::Future;
use std::time::Duration;

use iroh::endpoint::{presets, Connection, Incoming, QuicTransportConfig};
use iroh::{Endpoint, SecretKey};
use tokio::sync::{mpsc, Mutex};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{sleep, timeout, Instant};

use code::{Code, Secret};
use link::{close, Link};

/// Goes up when apps of before no longer understand this one, also when only
/// what the messages say changes.
pub const VERSION: u8 = 1;
const ALPN: &[u8] = b"satisfactory-designer/share/1";

/// A whole factory goes over as one message.
pub const MAX_MESSAGE: usize = 16 * 1024 * 1024;

/// Until a silent connection counts as lost.
const IDLE: Duration = Duration::from_secs(15);
/// For a relay to answer; without one only the local network can join.
const ONLINE: Duration = Duration::from_secs(10);
/// From the first packet until the secret is there.
const HANDSHAKE: Duration = Duration::from_secs(20);
/// Between two tries to get back to the host.
const RETRY: Duration = Duration::from_secs(2);
const CLOSING: Duration = Duration::from_secs(2);
/// How many may be on their way in at once.
const MAX_KNOCKING: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ShareError {
    #[error("not a valid code")]
    BadCode,
    #[error("the other app shares in another way: one of the two is older")]
    Version,
    #[error("the network cannot be used")]
    Network,
    #[error("the other app cannot be reached")]
    Unreachable,
    #[error("the other app does not know this code")]
    Denied,
    #[error("someone else has already joined")]
    Full,
    #[error("the other app stopped")]
    Stopped,
    #[error("the connection was lost")]
    Lost,
    #[error("a message is too large")]
    TooLarge,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    /// Both sides can send. What was sent before may not have arrived.
    Connected,
    Message(Vec<u8>),
    /// The connection is gone, but may come back.
    Lost,
    /// The guest left; the code still works.
    Left,
    /// Nothing comes after this.
    Ended(ShareError),
}

/// What the host gives to the guest.
pub struct Invite {
    pub code: String,
    /// No relay answered, so it only works within the same network.
    pub local: bool,
}

/// The host's or the guest's side of one shared factory.
pub struct Session {
    outgoing: mpsc::Sender<Vec<u8>>,
    /// Small, so that a side that sends too much has to wait.
    events: Mutex<mpsc::Receiver<Event>>,
    endpoint: Endpoint,
    task: JoinHandle<()>,
}

async fn bind(builder: iroh::endpoint::Builder) -> Result<Endpoint, ShareError> {
    let idle = IDLE.try_into().expect("a short timeout");
    let transport = QuicTransportConfig::builder().max_idle_timeout(Some(idle));
    let bound = builder.transport_config(transport.build()).bind().await;
    bound.map_err(|_| ShareError::Network)
}

impl Session {
    pub async fn host() -> Result<(Self, Invite), ShareError> {
        let endpoint = bind(Endpoint::builder(presets::N0)).await?;
        let _ = timeout(ONLINE, endpoint.online()).await;
        Ok(Self::host_on(endpoint))
    }

    pub async fn join(code: &str) -> Result<Self, ShareError> {
        let code = Code::parse(code)?;
        let endpoint = bind(Endpoint::builder(presets::N0)).await?;
        Ok(Self::join_on(endpoint, code))
    }

    fn host_on(endpoint: Endpoint) -> (Self, Invite) {
        endpoint.set_alpns(vec![ALPN.to_vec()]);
        let random = SecretKey::generate().to_bytes();
        let secret: Secret = *random.first_chunk().expect("half of it");
        let code = Code {
            secret,
            addr: endpoint.addr(),
        };
        let invite = Invite {
            local: code.addr.relay_urls().next().is_none(),
            code: code.text(),
        };
        let session = Self::run(endpoint, |endpoint, outgoing, events| {
            host(endpoint, secret, outgoing, events)
        });
        (session, invite)
    }

    fn join_on(endpoint: Endpoint, code: Code) -> Self {
        Self::run(endpoint, |endpoint, outgoing, events| {
            guest(endpoint, code, outgoing, events)
        })
    }

    fn run<F: Future<Output = ()> + Send + 'static>(
        endpoint: Endpoint,
        side: impl FnOnce(Endpoint, mpsc::Receiver<Vec<u8>>, mpsc::Sender<Event>) -> F,
    ) -> Self {
        let (outgoing, sent) = mpsc::channel(4);
        let (events, received) = mpsc::channel(4);
        Self {
            outgoing,
            events: Mutex::new(received),
            task: tokio::spawn(side(endpoint.clone(), sent, events)),
            endpoint,
        }
    }

    /// Waits while the other side is slow. Without a connection it is dropped.
    pub async fn send(&self, message: Vec<u8>) -> Result<(), ShareError> {
        if message.len() > MAX_MESSAGE {
            return Err(ShareError::TooLarge);
        }
        // Fails after the end, which is an event of its own.
        let _ = self.outgoing.send(message).await;
        Ok(())
    }

    /// `None` once it has ended.
    pub async fn next(&self) -> Option<Event> {
        self.events.lock().await.recv().await
    }

    /// Tells the other side, if it can.
    pub async fn stop(&self) {
        self.task.abort();
        let _ = timeout(CLOSING, self.endpoint.close()).await;
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn host(
    endpoint: Endpoint,
    secret: Secret,
    mut outgoing: mpsc::Receiver<Vec<u8>>,
    events: mpsc::Sender<Event>,
) {
    let (admit, mut admitted) = mpsc::channel(1);
    let serve = async {
        while let Some(link) = link::discard_until(&mut outgoing, admitted.recv()).await {
            let end = match Link::run(link, &mut outgoing, &events).await {
                ShareError::Stopped => Event::Left,
                ShareError::TooLarge => Event::Ended(ShareError::TooLarge),
                _ => Event::Lost,
            };
            let ended = matches!(end, Event::Ended(_));
            if events.send(end).await.is_err() || ended {
                return;
            }
        }
    };
    tokio::select! {
        () = door(&endpoint, secret, admit) => {}
        () = serve => {}
    }
}

/// Lets in who knows the secret, one at a time.
async fn door(endpoint: &Endpoint, secret: Secret, admit: mpsc::Sender<Link>) {
    let mut inside: Option<Connection> = None;
    let mut knocking = JoinSet::new();
    loop {
        tokio::select! {
            incoming = endpoint.accept() => match incoming {
                None => return,
                Some(incoming) if knocking.len() >= MAX_KNOCKING => incoming.refuse(),
                Some(incoming) => {
                    knocking.spawn(timeout(HANDSHAKE, knock(incoming, secret)));
                }
            },
            Some(knocked) = knocking.join_next() => {
                let Ok(Ok(Some(mut link))) = knocked else { continue };
                if let Some(other) = inside.take_if(|c| c.close_reason().is_none()) {
                    if other.remote_id() != link.connection.remote_id() {
                        close(&link.connection, ShareError::Full);
                        inside = Some(other);
                        continue;
                    }
                    // The same guest is back before the loss was noticed.
                    close(&other, ShareError::Lost);
                }
                if link.welcome().await {
                    inside = Some(link.connection.clone());
                    if admit.send(link).await.is_err() {
                        return;
                    }
                }
            }
        }
    }
}

async fn knock(incoming: Incoming, secret: Secret) -> Option<Link> {
    let connection = incoming.await.ok()?;
    let (send, mut recv) = connection.accept_bi().await.ok()?;
    let mut given = Secret::default();
    recv.read_exact(&mut given).await.ok()?;
    // As long for every wrong one.
    let wrong = given
        .iter()
        .zip(secret)
        .fold(0, |all, (a, b)| all | (a ^ b));
    if wrong != 0 {
        close(&connection, ShareError::Denied);
        // Kept until the other side has read why.
        connection.closed().await;
        return None;
    }
    Some(Link {
        connection,
        send,
        recv,
    })
}

/// How long a guest tries to get back to the host.
const GIVE_UP: Duration = Duration::from_secs(5 * 60);

async fn guest(
    endpoint: Endpoint,
    code: Code,
    mut outgoing: mpsc::Receiver<Vec<u8>>,
    events: mpsc::Sender<Event>,
) {
    let mut lost: Option<Instant> = None;
    loop {
        let entering = timeout(HANDSHAKE, enter(&endpoint, &code));
        let entered = link::discard_until(&mut outgoing, entering).await;
        let mut end = match entered.unwrap_or(Err(ShareError::Unreachable)) {
            Ok(link) => {
                lost = None;
                Link::run(link, &mut outgoing, &events).await
            }
            Err(error) => error,
        };
        if end == ShareError::Lost {
            lost = Some(Instant::now());
            if events.send(Event::Lost).await.is_err() {
                return;
            }
            continue;
        }
        if let (ShareError::Unreachable, Some(since)) = (end, lost) {
            if since.elapsed() < GIVE_UP {
                link::discard_until(&mut outgoing, sleep(RETRY)).await;
                continue;
            }
            end = ShareError::Lost;
        }
        let _ = events.send(Event::Ended(end)).await;
        return;
    }
}

async fn enter(endpoint: &Endpoint, code: &Code) -> Result<Link, ShareError> {
    let connected = endpoint.connect(code.addr.clone(), ALPN).await;
    let connection = connected.map_err(|_| ShareError::Unreachable)?;
    let mut link = match connection.open_bi().await {
        Ok((send, recv)) => Link {
            connection,
            send,
            recv,
        },
        Err(_) => return Err(ShareError::Unreachable),
    };
    match link.knock(&code.secret).await {
        Ok(()) => Ok(link),
        // Lost on the way in: it was never inside.
        Err(ShareError::Lost) => Err(ShareError::Unreachable),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// On this machine only: no relay and no DNS.
    async fn local() -> Endpoint {
        let builder = Endpoint::builder(presets::Minimal).clear_ip_transports();
        bind(builder.bind_addr("127.0.0.1:0").unwrap())
            .await
            .unwrap()
    }

    async fn hosting() -> (Session, Code) {
        let (session, invite) = Session::host_on(local().await);
        assert!(invite.local);
        (session, Code::parse(&invite.code).unwrap())
    }

    fn with_secret(code: &Code, secret: Secret) -> Code {
        Code {
            secret,
            addr: code.addr.clone(),
        }
    }

    async fn joined(code: &Code) -> Session {
        Session::join_on(local().await, with_secret(code, code.secret))
    }

    async fn next(session: &Session) -> Event {
        let event = timeout(Duration::from_secs(30), session.next()).await;
        event.expect("an event in time").expect("not ended")
    }

    async fn pair() -> (Session, Code, Session) {
        let (host, code) = hosting().await;
        let guest = joined(&code).await;
        assert_eq!(next(&guest).await, Event::Connected);
        assert_eq!(next(&host).await, Event::Connected);
        (host, code, guest)
    }

    #[tokio::test]
    async fn carries_messages_both_ways_in_order() {
        let (host, _, guest) = pair().await;
        let large: Vec<u8> = (0..3_000_000u32).map(|i| i as u8).collect();
        for message in [vec![], b"one".to_vec(), large] {
            host.send(message.clone()).await.unwrap();
            guest.send(message.clone()).await.unwrap();
            assert_eq!(next(&guest).await, Event::Message(message.clone()));
            assert_eq!(next(&host).await, Event::Message(message));
        }
        let too_large = guest.send(vec![0; MAX_MESSAGE + 1]).await;
        assert_eq!(too_large, Err(ShareError::TooLarge));
    }

    #[tokio::test]
    async fn turns_away_a_wrong_secret_without_a_word_to_the_host() {
        let (host, code) = hosting().await;
        host.send(b"the factory".to_vec()).await.unwrap();
        for secret in [[0; 16], [255; 16]] {
            let stranger = Session::join_on(local().await, with_secret(&code, secret));
            assert_eq!(next(&stranger).await, Event::Ended(ShareError::Denied));
            assert_eq!(stranger.next().await, None);
        }
        let quiet = timeout(Duration::from_millis(200), host.next()).await;
        assert!(quiet.is_err(), "{quiet:?}");
        // And the right one still gets in.
        let guest = joined(&code).await;
        assert_eq!(next(&guest).await, Event::Connected);
        assert_eq!(next(&host).await, Event::Connected);
    }

    #[tokio::test]
    async fn takes_one_guest_and_the_next_when_that_one_left() {
        let (host, code, guest) = pair().await;
        let third = joined(&code).await;
        assert_eq!(next(&third).await, Event::Ended(ShareError::Full));
        host.send(b"still here".to_vec()).await.unwrap();
        assert_eq!(
            next(&guest).await,
            Event::Message(b"still here".to_vec()),
            "the first one notices nothing"
        );

        guest.stop().await;
        assert_eq!(next(&host).await, Event::Left);
        let again = joined(&code).await;
        assert_eq!(next(&again).await, Event::Connected);
        assert_eq!(next(&host).await, Event::Connected);
        host.stop().await;
        assert_eq!(next(&again).await, Event::Ended(ShareError::Stopped));
    }

    #[tokio::test]
    async fn comes_back_after_a_lost_connection() {
        let (host, code, guest) = pair().await;
        // To the host this is the guest that comes back, so it drops the first
        // connection. That one's session then does come back, and drops this.
        let _other = enter(&guest.endpoint, &code).await.unwrap();
        assert_eq!(next(&guest).await, Event::Lost);
        assert_eq!(next(&guest).await, Event::Connected);
        for _ in 0..2 {
            assert_eq!(next(&host).await, Event::Lost);
            assert_eq!(next(&host).await, Event::Connected);
        }
        guest.send(b"after".to_vec()).await.unwrap();
        assert_eq!(next(&host).await, Event::Message(b"after".to_vec()));
    }

    #[tokio::test]
    async fn refuses_a_message_that_is_too_large() {
        let (host, code) = hosting().await;
        let other = local().await;
        let mut link = enter(&other, &code).await.unwrap();
        assert_eq!(next(&host).await, Event::Connected);
        let length = (MAX_MESSAGE as u32 + 1).to_be_bytes();
        link.send.write_all(&length).await.unwrap();
        assert_eq!(next(&host).await, Event::Ended(ShareError::TooLarge));
        assert_eq!(host.next().await, None);
    }

    #[tokio::test]
    async fn says_when_there_is_no_host() {
        let (host, code) = hosting().await;
        host.stop().await;
        let guest = joined(&code).await;
        assert_eq!(next(&guest).await, Event::Ended(ShareError::Unreachable));
    }
}
