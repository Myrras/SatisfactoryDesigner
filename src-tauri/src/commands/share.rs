//! Sharing a factory: hands messages over between the webview and the other
//! app. What is in them is up to the webview, which checks it.

use std::{mem, sync::Arc};

use designer_share::{Event, Session};
use serde::Serialize;
use tauri::{
    async_runtime::Mutex,
    ipc::{InvokeBody, Request, Response},
    State,
};

use crate::error::IpcError;

/// One at a time.
#[derive(Default)]
pub struct Sharing(Mutex<Option<Arc<Session>>>);

impl Sharing {
    async fn replace(&self, next: Option<Session>) {
        let last = mem::replace(&mut *self.0.lock().await, next.map(Arc::new));
        if let Some(session) = last {
            session.stop().await;
        }
    }

    async fn current(&self) -> Option<Arc<Session>> {
        self.0.lock().await.clone()
    }

    /// Tells the other app that this one goes.
    pub async fn stop(&self) {
        self.replace(None).await;
    }
}

#[derive(Serialize)]
pub struct Invite {
    code: String,
    /// It only works within the same network.
    local: bool,
}

#[tauri::command]
pub async fn share_start(sharing: State<'_, Sharing>) -> Result<Invite, IpcError> {
    let (session, invite) = Session::host().await?;
    sharing.replace(Some(session)).await;
    let designer_share::Invite { code, local } = invite;
    Ok(Invite { code, local })
}

#[tauri::command]
pub async fn share_join(sharing: State<'_, Sharing>, code: String) -> Result<(), IpcError> {
    let session = Session::join(&code).await?;
    sharing.replace(Some(session)).await;
    Ok(())
}

/// The body is the message.
#[tauri::command]
pub async fn share_send(sharing: State<'_, Sharing>, request: Request<'_>) -> Result<(), IpcError> {
    let InvokeBody::Raw(message) = request.body() else {
        return Err(IpcError::new("internal", "a message is bytes"));
    };
    if let Some(session) = sharing.current().await {
        session.send(message.clone()).await?;
    }
    Ok(())
}

/// Waits for what happens next: a byte that says what, see `ShareEvent` in the
/// frontend, and what belongs to it. The webview asks for each, so that another
/// app that sends too much has to wait instead of filling the memory.
#[tauri::command]
pub async fn share_next(sharing: State<'_, Sharing>) -> Result<Response, IpcError> {
    let event = match sharing.current().await {
        Some(session) => session.next().await,
        None => None,
    };
    let (what, mut body) = match event {
        Some(Event::Message(message)) => (0, message),
        Some(Event::Connected) => (1, vec![]),
        Some(Event::Lost) => (2, vec![]),
        Some(Event::Left) => (3, vec![]),
        Some(Event::Ended(why)) => (4, IpcError::from(why).kind.into_bytes()),
        None => (5, vec![]),
    };
    body.insert(0, what);
    Ok(Response::new(body))
}

#[tauri::command]
pub async fn share_stop(sharing: State<'_, Sharing>) -> Result<(), IpcError> {
    sharing.stop().await;
    Ok(())
}
