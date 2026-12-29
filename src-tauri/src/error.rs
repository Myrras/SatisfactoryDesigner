//! The IPC-facing error type.

use designer_share::ShareError;
use game_data::LoadError;
use serde::Serialize;

use designer_core::{
    calc::CalcError, optimise::OptimiseError, plan::PlanError, save::SaveError,
    storage::StorageError, DataError,
};

/// A flat, serializable error: `kind` is a stable camelCase category, `message`
/// is app-owned, secret-free text.
#[derive(Debug, Clone, Serialize)]
pub struct IpcError {
    pub message: String,
    pub kind: String,
}

impl IpcError {
    pub fn new(kind: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            kind: kind.into(),
            message: message.into(),
        }
    }
}

impl From<StorageError> for IpcError {
    fn from(err: StorageError) -> Self {
        match err {
            StorageError::Io(e) => Self::new("io", e.to_string()),
            StorageError::Plan(e) => Self::new(e.kind(), e.to_string()),
        }
    }
}

impl From<PlanError> for IpcError {
    fn from(err: PlanError) -> Self {
        StorageError::from(err).into()
    }
}

impl From<DataError> for IpcError {
    fn from(err: DataError) -> Self {
        Self::new("invalidData", err.to_string())
    }
}

impl From<LoadError> for IpcError {
    fn from(err: LoadError) -> Self {
        // It can quote a file that may hold anything.
        let message = err.to_string().chars().take(200).collect::<String>();
        match err {
            LoadError::Io(_) => Self::new("io", message),
            LoadError::Docs(_) => Self::new("docs", message),
        }
    }
}

impl From<CalcError> for IpcError {
    fn from(err: CalcError) -> Self {
        let kind = match &err {
            CalcError::Plan(e) => e.kind(),
            CalcError::Cancelled => "cancelled",
            CalcError::Solve(_) => "internal",
        };
        Self::new(kind, err.to_string())
    }
}

impl From<OptimiseError> for IpcError {
    fn from(err: OptimiseError) -> Self {
        match err {
            OptimiseError::Cancelled => Self::new("cancelled", err.to_string()),
            OptimiseError::Invalid(_) => Self::new("invalidRequest", err.to_string()),
            OptimiseError::Calc(err) => err.into(),
        }
    }
}

impl From<SaveError> for IpcError {
    fn from(err: SaveError) -> Self {
        let kind = match err {
            SaveError::Io(_) => "io",
            SaveError::NotASave => "notASave",
            SaveError::Damaged => "damagedSave",
            SaveError::NoRecipes => "noRecipes",
        };
        Self::new(kind, err.to_string())
    }
}

impl From<ShareError> for IpcError {
    fn from(err: ShareError) -> Self {
        let kind = match err {
            ShareError::BadCode => "badCode",
            ShareError::Version => "version",
            ShareError::Network => "network",
            ShareError::Unreachable => "unreachable",
            ShareError::Denied => "denied",
            ShareError::Full => "full",
            ShareError::Stopped => "stopped",
            ShareError::Lost => "lost",
            ShareError::TooLarge => "tooLarge",
        };
        Self::new(kind, err.to_string())
    }
}
