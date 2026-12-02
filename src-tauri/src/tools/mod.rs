//! Collection tools. Every request to a public source leaves from here, never
//! from the webview, under the rules in `docs/ferramentas-osint.md`.

pub mod fetch;
mod html;
pub mod net;
pub mod search;
pub mod wmn;
