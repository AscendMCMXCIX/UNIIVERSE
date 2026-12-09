//! Opens a public https address in the member's default browser
//! (docs/2.0/decisions/0016-window-and-shell.md). The navigation policy (src/links.rs) hands it the
//! addresses it finds external, through its throttle; nothing here is callable from the page.
//!
//! The work is done on a thread of its own, never on the UI thread, and with no shell in between:
//! the address is one argument, exactly as the url crate serialised it. A failure is dropped (the
//! page could do nothing with it), and the address is never logged: it may carry a Riot ID.

use url::Url;

/// Opens the address in the system browser if it is an https address, and does nothing otherwise.
/// Returns at once.
pub fn open(url: &Url) {
    if let Some(address) = address(url) {
        let address = address.to_owned();
        std::thread::spawn(move || system::open(&address));
    }
}

/// What the system is given: an https address as the url crate serialised it (ASCII, its host in
/// punycode, nothing a shell would read), and nothing else.
fn address(url: &Url) -> Option<&str> {
    (url.scheme() == "https").then_some(url.as_str())
}

#[cfg(windows)]
mod system {
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    /// ShellExecuteW's "open" verb on the address, which Windows hands to the default browser. The
    /// thread initialises COM first, apartment-threaded with OLE1 DDE off, as ShellExecute asks of
    /// its callers, and leaves it afterwards if it entered it.
    pub fn open(address: &str) {
        let wide = |text: &str| {
            text.encode_utf16()
                .chain(std::iter::once(0))
                .collect::<Vec<u16>>()
        };
        let (verb, file) = (wide("open"), wide(address));
        // SAFETY: both strings are NUL-terminated UTF-16 that outlive the calls, and the window,
        // the parameters and the directory may be null. COM is left only if it was entered.
        unsafe {
            let entered = CoInitializeEx(
                std::ptr::null(),
                (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
            );
            // Success is a value above 32; there is nothing to do on a failure.
            let _ = ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            );
            if entered >= 0 {
                CoUninitialize();
            }
        }
    }
}

#[cfg(not(windows))]
mod system {
    use std::process::{Command, Stdio};

    /// xdg-open with the address, its input and output discarded. The thread waits for it to exit,
    /// so it leaves no zombie.
    pub fn open(address: &str) {
        let child = Command::new("xdg-open")
            .arg(address)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if let Ok(mut child) = child {
            let _ = child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_https_address_reaches_the_system_as_serialised() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert_eq!(
            address(&url("https://OP.GG/lol/champions?x=a b")),
            Some("https://op.gg/lol/champions?x=a%20b")
        );
        assert_eq!(
            address(&url("https://bücher.example/")),
            Some("https://xn--bcher-kva.example/")
        );
        for other in [
            "http://example.com/",
            "file:///etc/hostname",
            "mailto:someone@example.com",
            "javascript:alert(1)",
            "ms-settings:display",
            "tauri://localhost/",
        ] {
            assert_eq!(address(&url(other)), None, "{other}");
        }
    }
}
