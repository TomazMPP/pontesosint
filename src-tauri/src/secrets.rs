//! API credentials in the OS credential store (Windows Credential Manager,
//! macOS Keychain, Secret Service on Linux).
//!
//! Secrets can be written and deleted from the UI, but are never returned to
//! the webview: only Rust reads them, to inject into outgoing requests.

use crate::error::{AppError, AppResult};

const SERVICE: &str = "com.pontes.osint";

/// Only these names may be stored. Keeps the webview from using the keychain
/// as a general-purpose store.
pub const ALLOWED: &[&str] = &[
    "anthropic",
    "openai",
    "openrouter",
    "abliteration",
    "brave",
    "tavily",
    "exa",
];

fn entry(name: &str) -> AppResult<keyring::Entry> {
    if !ALLOWED.contains(&name) {
        return Err(AppError::msg(format!("unknown credential '{name}'")));
    }
    keyring::Entry::new(SERVICE, name).map_err(|e| AppError::msg(format!("credential store: {e}")))
}

pub fn set(name: &str, value: &str) -> AppResult<()> {
    let value = value.trim();
    if value.is_empty() || value.len() > 4096 {
        return Err(AppError::msg("credential must be 1-4096 characters"));
    }
    entry(name)?
        .set_password(value)
        .map_err(|e| AppError::msg(format!("credential store: {e}")))
}

pub fn get(name: &str) -> AppResult<Option<String>> {
    match entry(name)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::msg(format!("credential store: {e}"))),
    }
}

pub fn delete(name: &str) -> AppResult<()> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::msg(format!("credential store: {e}"))),
    }
}
