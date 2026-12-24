//! Core logic for Bible Notes, independent of the UI shell.

pub mod api;
pub mod library;
pub mod modules;
pub mod notedate;
pub mod online;
pub mod text;
pub mod update;

pub use api::{Core, Settings};

pub type Result<T> = std::result::Result<T, String>;

pub(crate) fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}
