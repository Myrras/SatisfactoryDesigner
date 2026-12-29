use std::{
    mem,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, PoisonError,
    },
};

use designer_core::{
    calc::{self, CalcResult},
    plan::Plan,
    settings::Solver,
    summary::{self, Selection, Summary},
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State};

use super::game_data;
use crate::error::IpcError;

/// Cancels the calculation that was started last.
#[derive(Default)]
pub struct Running(Mutex<Arc<AtomicBool>>);

impl Running {
    /// Cancels it, and returns what cancels the next one.
    pub(super) fn replace(&self) -> Arc<AtomicBool> {
        let next = Arc::<AtomicBool>::default();
        let mut last = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        mem::replace(&mut *last, Arc::clone(&next)).store(true, Ordering::Relaxed);
        next
    }
}

/// A call that is overtaken by another one fails with kind `cancelled`.
#[tauri::command]
pub async fn plan_calculate(
    app: AppHandle,
    plan: Plan,
    mode: Solver,
) -> Result<CalcResult, IpcError> {
    let cancel = app.state::<Running>().replace();
    spawn_blocking(move || {
        Ok(calc::calculate(
            &plan,
            &game_data(&app)?.data,
            mode,
            &cancel,
        )?)
    })
    .await
    .map_err(|e| IpcError::new("internal", e.to_string()))?
}

/// Apart from the calculation, so that the numbers never wait for it.
#[tauri::command]
pub async fn plan_summary(
    app: AppHandle,
    plan: Plan,
    result: CalcResult,
    selection: Selection,
) -> Result<Summary, IpcError> {
    spawn_blocking(move || {
        let data = game_data(&app)?;
        Ok(summary::summarise(&plan, &data.data, &result, &selection)?)
    })
    .await
    .map_err(|e| IpcError::new("internal", e.to_string()))?
}

#[tauri::command]
pub fn plan_calculate_stop(running: State<Running>) {
    running.replace();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_calculation_cancels_only_the_one_before() {
        let running = Running::default();
        let first = running.replace();
        let second = running.replace();
        assert!(first.load(Ordering::Relaxed) && !second.load(Ordering::Relaxed));
    }
}
