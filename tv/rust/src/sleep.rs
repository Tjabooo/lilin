//! The sleep timer (the player's Sleep timer button): playback stops after a while, or when what's on ends. Kept while
//! the app runs, so it carries on across episodes.
use crate::screens::live::clock;
use crate::{host, t, Cx};
use alloc::string::{String, ToString};

#[derive(Clone, Copy, PartialEq, Default)]
pub enum Sleep {
    #[default]
    Off,
    /// When the episode or film that's playing ends.
    End,
    /// At this moment (host::time), after this many minutes.
    At(f64, u32),
}
pub const MINUTES: [u32; 4] = [30, 45, 60, 90];

impl Sleep {
    pub fn after(minutes: u32) -> Sleep {
        Sleep::At(host::time() + minutes as f64 * 60_000.0, minutes)
    }
    pub fn due(self) -> bool {
        matches!(self, Sleep::At(at, _) if host::time() >= at)
    }
    /// On its button: "Sleep timer", "28 min" or "After this".
    pub fn label(self) -> String {
        match self {
            Sleep::Off => String::from(t!("Sleep timer")),
            Sleep::End => String::from(t!("Sleep: after this")),
            Sleep::At(at, _) => t!("Sleep: {0} min", (libm::ceil((at - host::time()) / 60_000.0).max(1.0) as i64).to_string()),
        }
    }
}
/// Sets it and says when the TV goes quiet.
pub fn set(cx: &mut Cx, to: Sleep) {
    cx.sleep = to;
    let words = match to {
        Sleep::Off => String::from(t!("The sleep timer is off.")),
        Sleep::End => String::from(t!("Lilin stops when this ends.")),
        Sleep::At(at, _) => t!("Lilin stops at {0}.", clock(host::epoch_ms() + at - host::time())),
    };
    cx.toast(&words);
}
