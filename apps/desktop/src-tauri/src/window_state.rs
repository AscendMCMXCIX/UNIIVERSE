//! The main window's size, position and maximised state (docs/2.0/decisions/0016-window-and-shell.md),
//! kept in `window-state.json` in the app's local data folder, beside the instance lock.
//!
//! - **Read once, at start, as untrusted input** (`read`, `parse`): only a regular file of at most
//!   4096 bytes is read; unknown fields are refused and every number is range-checked. Anything
//!   else counts as no save: the defaults apply, and the next save replaces the file. Reading never
//!   fails the start. A read that fails is tried again, whatever its error, with 37 ms of waiting
//!   at most (`READ_RETRY_DELAYS`): on Windows a save's rename replacing the file can refuse a read
//!   or leave the name with no file for a moment, and Defender or the indexer can hold the file.
//!   So a start that reads the file at once waits for nothing, and one that finds no file waits
//!   those 37 ms before the defaults apply.
//! - **Placed while the window is hidden** (`place`, then `apply`): a saved window whose title strip
//!   can be reached keeps its position, even partly off the screen; anything else is centred on the
//!   primary monitor, keeping its maximised state; with nothing saved, the default size, centred
//!   where it fits and maximised where it does not.
//! - **Recorded from the window's first show on** (`Recorder`): once its moves, resizes and scale
//!   changes have been quiet for 500 ms, a snapshot taken on the main thread is folded in and the
//!   file written atomically. Closing the window saves at once, and so does an update before its
//!   installer starts (`save_now`): on Windows the updater exits the process itself.
//!
//! Snapshots are taken once things are quiet, never in the event handler itself: on Windows a
//! maximise moves the window (tao's Moved event, sent from WM_WINDOWPOSCHANGED) before tao marks it
//! maximised (in the WM_SIZE that follows), so a snapshot taken at that Moved would record the
//! maximised rectangle as the window's normal bounds. Nothing here is callable from the page.

use std::fs::File;
use std::io::{Read, Write};
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::utils::config::WindowConfig;
use tauri::{
    AppHandle, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, Window,
    WindowEvent,
};

use crate::window::MAIN;

/// The file's name in the app's local data folder.
pub const STATE_FILE: &str = "window-state.json";
/// Where a save is written before it replaces the file, in the same folder.
pub const TEMPORARY_FILE: &str = "window-state.json.tmp";
/// The largest file read; a larger one counts as no save, and is not read.
pub const MAX_BYTES: u64 = 4096;
/// The waits before each new attempt to read the file after an error, NotFound included. On
/// Windows a read can fail for a moment: while a save's rename replaces the file, an open of its
/// name can be refused, or find no file at all (Desktop run 50456332747's race test met NotFound
/// in 5015 of 202251 reads, every save succeeding); and Defender or the search indexer can hold a
/// file just written without sharing reads, as at a start right after a close. Nothing the read
/// can check tells a file that is not there from one a rename is replacing (the save's temporary
/// file may be renamed away at that moment too), so NotFound waits as every error does.
/// Five attempts and 37 ms of waiting at most, and only after an error: a start that reads the
/// file at once waits for nothing, and one that finds no file (the first start, or one after the
/// file was removed) waits the 37 ms before the defaults apply.
const READ_RETRY_DELAYS: [Duration; 4] = [
    Duration::from_millis(2),
    Duration::from_millis(5),
    Duration::from_millis(10),
    Duration::from_millis(20),
];
/// The file's format.
pub const VERSION: u32 = 1;
/// How far a saved position may be from the desktop's origin, in physical pixels.
pub const COORDINATES: RangeInclusive<i32> = -100_000..=100_000;
/// Where Windows puts a minimised window: never a position to restore.
pub const MINIMISED_AT: i32 = -32_000;
/// The largest inner size kept, in logical pixels; a larger one is reduced to it.
pub const LARGEST: f64 = 16_384.0;
/// The scale factors a saved window may have had.
pub const SCALES: RangeInclusive<f64> = 0.5..=8.0;
/// How long the window's moves, resizes and scale changes must have been quiet before a save.
pub const QUIET: Duration = Duration::from_millis(500);
/// How long a save waits for the main thread's snapshot before writing what it already has.
const MAIN_THREAD_WAIT: Duration = Duration::from_secs(2);

/// The title strip: the top of a saved window's outer rectangle, this tall and inset this much at
/// each side (where Windows' invisible resize borders are), in logical pixels. A saved position is
/// kept only if the strip can still be reached, to drag the window by.
const STRIP_HEIGHT: f64 = 32.0;
const STRIP_INSET: f64 = 8.0;
/// How much of the strip must lie on one monitor's work area, in that monitor's logical pixels.
const REACHABLE_WIDTH: f64 = 120.0;
const REACHABLE_HEIGHT: f64 = 16.0;
/// With nothing saved, a window whose default size does not fit opens maximised; its normal bounds,
/// which it is restored to, take this share of the work area.
const NORMAL_SHARE: f64 = 0.9;

/// A window as saved: its normal bounds and whether it was maximised. It comes from the file only
/// once validated (`parse`), and from snapshots only when the file could hold them (`fold`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Saved {
    /// The outer position, in physical pixels (`outer_position`).
    pub position: PhysicalPosition<i32>,
    /// The inner size, in logical pixels (`inner_size` over `scale_factor`).
    pub size: LogicalSize<f64>,
    /// The scale factor where it was saved.
    pub scale: f64,
    pub maximized: bool,
}

/// The file's fields, exactly: an unknown field, a missing one, or a number of the wrong kind
/// (a fraction or a value too large for an x or y) makes the whole file no save.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    version: u32,
    x: i32,
    y: i32,
    width: f64,
    height: f64,
    scale: f64,
    maximized: bool,
}

/// The saved window in `bytes`, the file's contents, if they are a valid save: at most `MAX_BYTES`,
/// version 1, x and y within `COORDINATES` and neither of them Windows' minimised position, a scale
/// within `SCALES`, and a finite, positive width and height. A size below `minimum` is raised to
/// it, and one above `LARGEST` reduced to it. Anything else is None, and the defaults apply.
pub fn parse(bytes: &[u8], minimum: LogicalSize<f64>) -> Option<Saved> {
    if bytes.len() as u64 > MAX_BYTES {
        return None;
    }
    let stored: Stored = serde_json::from_slice(bytes).ok()?;
    let position = PhysicalPosition::new(stored.x, stored.y);
    let size = LogicalSize::new(
        length(stored.width, minimum.width)?,
        length(stored.height, minimum.height)?,
    );
    let valid = stored.version == VERSION && restorable(position) && SCALES.contains(&stored.scale);
    valid.then_some(Saved {
        position,
        size,
        scale: stored.scale,
        maximized: stored.maximized,
    })
}

/// Whether a window can be restored to this position: x and y within `COORDINATES`, and neither of
/// them the position Windows gives a minimised window.
fn restorable(position: PhysicalPosition<i32>) -> bool {
    [position.x, position.y]
        .iter()
        .all(|coordinate| COORDINATES.contains(coordinate) && *coordinate != MINIMISED_AT)
}

/// Whether the file can hold `saved` so that `parse` reads it back: a restorable position, a scale
/// within `SCALES`, and a finite, positive width and height. Nothing else is ever written.
fn storable(saved: &Saved) -> bool {
    let positive = |length: f64| length.is_finite() && length > 0.0;
    restorable(saved.position)
        && SCALES.contains(&saved.scale)
        && positive(saved.size.width)
        && positive(saved.size.height)
}

/// A saved length, raised to the minimum or reduced to `LARGEST`; None unless finite and positive.
fn length(value: f64, minimum: f64) -> Option<f64> {
    (value.is_finite() && value > 0.0).then(|| value.min(LARGEST).max(minimum))
}

/// The saved window in `folder`, if its file is a valid save (`parse`). Only a regular file is read,
/// and only if it is no larger than `MAX_BYTES`: never a pipe or a device, never a large read. A
/// read that fails, NotFound included, is tried again (`READ_RETRY_DELAYS`); a failure that
/// remains counts as no save, so a file that is not there is no save after 37 ms of waiting.
pub fn read(folder: &Path, minimum: LogicalSize<f64>) -> Option<Saved> {
    read_with(&folder.join(STATE_FILE), minimum, read_bytes)
        .ok()
        .flatten()
}

/// `read`'s work on the file at `path`, with `attempt` as its step that reads the file (tests make
/// it fail): the save, None for a file that is no save, or the error that kept the file from being
/// read. After an error of any kind, NotFound included, `attempt` is called again after each of
/// `READ_RETRY_DELAYS`, five attempts at most, and the last error is given if none succeeds. A
/// file that is no save (not a regular file, over `MAX_BYTES`, not a valid save) is never tried
/// again.
fn read_with(
    path: &Path,
    minimum: LogicalSize<f64>,
    mut attempt: impl FnMut(&Path) -> std::io::Result<Option<Vec<u8>>>,
) -> std::io::Result<Option<Saved>> {
    let mut delays = READ_RETRY_DELAYS.iter();
    loop {
        match attempt(path) {
            Ok(bytes) => return Ok(bytes.and_then(|bytes| parse(&bytes, minimum))),
            Err(error) => match delays.next() {
                Some(delay) => std::thread::sleep(*delay),
                None => return Err(error),
            },
        }
    }
}

/// One attempt at reading the file at `path`: its bytes; None, unopened, if it is not a regular
/// file or is larger than `MAX_BYTES` (never a pipe or a device, never a large read); or the error
/// that stopped the metadata, the open or the read.
fn read_bytes(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    // One byte more than the limit at most, in case the file grew since: parse refuses it then.
    File::open(path)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

/// Writes `saved` to `folder`'s file atomically: a temporary file in the same folder, flushed to
/// the disk, then renamed over the file, so that a reader never finds half a save and a damaged file
/// is replaced whole. The temporary file is removed if the write fails. A window the file cannot
/// hold (`storable`) is not written, and the file is left as it was.
pub fn write(folder: &Path, saved: &Saved) -> std::io::Result<()> {
    if !storable(saved) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "not a window the file can hold",
        ));
    }
    let temporary = folder.join(TEMPORARY_FILE);
    let written = (|| {
        std::fs::create_dir_all(folder)?;
        let mut file = File::create(&temporary)?;
        file.write_all(&encode(saved))?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temporary, folder.join(STATE_FILE))
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    written
}

/// The file's contents for `saved`.
fn encode(saved: &Saved) -> Vec<u8> {
    let stored = Stored {
        version: VERSION,
        x: saved.position.x,
        y: saved.position.y,
        width: saved.size.width,
        height: saved.size.height,
        scale: saved.scale,
        maximized: saved.maximized,
    };
    // A struct of numbers and a bool always serialises; an empty file would count as no save.
    serde_json::to_vec(&stored).unwrap_or_default()
}

/// A monitor's work area (the screen less the taskbar), in physical pixels, and its scale factor.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorArea {
    pub position: PhysicalPosition<i32>,
    pub size: PhysicalSize<u32>,
    pub scale: f64,
}

impl From<&Monitor> for MonitorArea {
    fn from(monitor: &Monitor) -> Self {
        let work = monitor.work_area();
        Self {
            position: work.position,
            size: work.size,
            scale: monitor_scale(monitor.scale_factor()),
        }
    }
}

/// A monitor's scale factor as reported, or 1 for one out of `SCALES` (no system reports one: it
/// would make the placement's arithmetic meaningless, not just wrong).
fn monitor_scale(reported: f64) -> f64 {
    if SCALES.contains(&reported) {
        reported
    } else {
        1.0
    }
}

/// The main window's default and minimum inner sizes, in logical pixels: tauri.conf.json's.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sizes {
    pub default: LogicalSize<f64>,
    pub minimum: LogicalSize<f64>,
}

impl Sizes {
    /// A window's sizes as configured; no minimum where none is.
    pub fn of(window: &WindowConfig) -> Self {
        Self {
            default: LogicalSize::new(window.width, window.height),
            minimum: LogicalSize::new(
                window.min_width.unwrap_or(0.0),
                window.min_height.unwrap_or(0.0),
            ),
        }
    }
}

/// Where and how large the window opens.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Placement {
    /// The outer position, in physical pixels. None leaves the configuration's: centred, and kept
    /// within the work area, on the primary monitor, when Tauri knows of one.
    pub position: Option<PhysicalPosition<i32>>,
    /// The inner size, in logical pixels.
    pub size: LogicalSize<f64>,
    pub maximized: bool,
    /// The scale factor of the monitor it opens on, when a monitor is reported.
    pub scale: Option<f64>,
}

impl Placement {
    /// What is recorded until the first snapshot after the window is shown: its normal bounds as
    /// placed. `here` and `scale` are the window's own position and scale, for a placement that
    /// leaves the position to the configuration.
    pub fn seed(&self, here: PhysicalPosition<i32>, scale: f64) -> Saved {
        Saved {
            position: self.position.unwrap_or(here),
            size: self.size,
            scale: self.scale.unwrap_or(scale),
            maximized: self.maximized,
        }
    }
}

/// Where the window opens, from what was saved (if anything), the monitors' work areas, the primary
/// monitor (the first reported stands in when none is), and the window's frame (its outer size less
/// its inner size, in logical pixels):
///
/// 1. No monitor reported: the configuration's position; the saved or default size, raised to the
///    minimum; the saved maximised state.
/// 2. A saved window whose title strip lies on some monitor's work area by at least 120 × 16 logical
///    pixels: its position is kept, so a window placed partly off the screen on purpose stays there.
///    Its size is kept within the work area (less the frame) of the monitor its outer rectangle
///    shares most with, and at least the minimum.
/// 3. A saved window whose strip cannot be reached (its monitor gone, the layout or resolution
///    changed): centred on the primary monitor, its size kept within it, maximised if it was.
/// 4. Nothing saved: the default size centred, if it fits the primary monitor's work area with its
///    frame. Otherwise maximised, with normal bounds of 90% of the work area (never below the
///    minimum), centred.
/// 5. Centring a window that does not fit the work area along an axis puts it at the work area's
///    start along that axis, so that its title bar stays reachable: a work area smaller than the
///    minimum gets the minimum at its top-left corner.
pub fn place(
    saved: Option<&Saved>,
    monitors: &[MonitorArea],
    primary: Option<&MonitorArea>,
    frame: LogicalSize<f64>,
    sizes: Sizes,
) -> Placement {
    let Some(primary) = primary.or(monitors.first()).copied() else {
        return Placement {
            position: None,
            size: fit(
                saved.map_or(sizes.default, |saved| saved.size),
                None,
                frame,
                sizes.minimum,
            ),
            maximized: saved.is_some_and(|saved| saved.maximized),
            scale: None,
        };
    };
    let reported = if monitors.is_empty() {
        vec![primary]
    } else {
        monitors.to_vec()
    };
    let centred = |size: LogicalSize<f64>, maximized: bool| Placement {
        position: Some(centre(&primary, size, frame)),
        size,
        maximized,
        scale: Some(primary.scale),
    };
    match saved {
        Some(saved) => match home(saved, frame, &reported) {
            Some(monitor) => Placement {
                position: Some(saved.position),
                size: fit(saved.size, Some(monitor), frame, sizes.minimum),
                maximized: saved.maximized,
                scale: Some(monitor.scale),
            },
            None => centred(
                fit(saved.size, Some(&primary), frame, sizes.minimum),
                saved.maximized,
            ),
        },
        None => {
            let work = logical_work(&primary);
            let fits = sizes.default.width + frame.width <= work.width
                && sizes.default.height + frame.height <= work.height;
            if fits {
                centred(sizes.default, false)
            } else {
                let normal = LogicalSize::new(
                    work.width * NORMAL_SHARE - frame.width,
                    work.height * NORMAL_SHARE - frame.height,
                );
                centred(fit(normal, Some(&primary), frame, sizes.minimum), true)
            }
        }
    }
}

/// A rectangle in physical pixels, by its edges.
#[derive(Debug, Clone, Copy)]
struct Area {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

impl Area {
    fn work(monitor: &MonitorArea) -> Self {
        let (left, top) = (f64::from(monitor.position.x), f64::from(monitor.position.y));
        Self {
            left,
            top,
            right: left + f64::from(monitor.size.width),
            bottom: top + f64::from(monitor.size.height),
        }
    }

    /// The width and height of the part `self` and `other` share: zero where they do not meet.
    fn overlap(&self, other: &Self) -> (f64, f64) {
        (
            (self.right.min(other.right) - self.left.max(other.left)).max(0.0),
            (self.bottom.min(other.bottom) - self.top.max(other.top)).max(0.0),
        )
    }
}

/// A saved window's outer rectangle: its inner size and the frame, at the scale it was saved at.
fn outer(saved: &Saved, frame: LogicalSize<f64>) -> Area {
    let (left, top) = (f64::from(saved.position.x), f64::from(saved.position.y));
    Area {
        left,
        top,
        right: left + (saved.size.width + frame.width) * saved.scale,
        bottom: top + (saved.size.height + frame.height) * saved.scale,
    }
}

/// A saved window's title strip (`STRIP_HEIGHT`, `STRIP_INSET`).
fn strip(saved: &Saved, frame: LogicalSize<f64>) -> Area {
    let outer = outer(saved, frame);
    let inset = STRIP_INSET * saved.scale;
    Area {
        left: outer.left + inset,
        top: outer.top,
        right: outer.right - inset,
        bottom: outer.top + STRIP_HEIGHT * saved.scale,
    }
}

/// The monitor a saved window keeps its position on: if its title strip lies on some monitor's work
/// area by at least `REACHABLE_WIDTH` × `REACHABLE_HEIGHT`, the monitor its outer rectangle shares
/// most with. None if the strip cannot be reached.
fn home<'a>(
    saved: &Saved,
    frame: LogicalSize<f64>,
    monitors: &'a [MonitorArea],
) -> Option<&'a MonitorArea> {
    let strip = strip(saved, frame);
    let reachable = monitors.iter().any(|monitor| {
        let (width, height) = strip.overlap(&Area::work(monitor));
        width >= REACHABLE_WIDTH * monitor.scale && height >= REACHABLE_HEIGHT * monitor.scale
    });
    if !reachable {
        return None;
    }
    let outer = outer(saved, frame);
    let shared = |monitor: &MonitorArea| {
        let (width, height) = outer.overlap(&Area::work(monitor));
        width * height
    };
    monitors
        .iter()
        .max_by(|a, b| shared(a).total_cmp(&shared(b)))
}

/// A monitor's work area, in its logical pixels. Divided here rather than with `to_logical`, which
/// panics on a scale that is not a positive, normal number.
fn logical_work(monitor: &MonitorArea) -> LogicalSize<f64> {
    LogicalSize::new(
        f64::from(monitor.size.width) / monitor.scale,
        f64::from(monitor.size.height) / monitor.scale,
    )
}

/// `size` kept at least `minimum` and, on `monitor`, no larger than its work area less the frame.
/// On a work area smaller than the minimum, the minimum wins.
fn fit(
    size: LogicalSize<f64>,
    monitor: Option<&MonitorArea>,
    frame: LogicalSize<f64>,
    minimum: LogicalSize<f64>,
) -> LogicalSize<f64> {
    let room = monitor.map_or(LogicalSize::new(f64::INFINITY, f64::INFINITY), |monitor| {
        let work = logical_work(monitor);
        LogicalSize::new(work.width - frame.width, work.height - frame.height)
    });
    LogicalSize::new(
        size.width.min(room.width).max(minimum.width),
        size.height.min(room.height).max(minimum.height),
    )
}

/// The outer position that centres a window of inner `size` and `frame` on `monitor`'s work area;
/// along an axis where it does not fit, at the work area's start.
fn centre(
    monitor: &MonitorArea,
    size: LogicalSize<f64>,
    frame: LogicalSize<f64>,
) -> PhysicalPosition<i32> {
    let axis = |start: i32, room: u32, length: f64| {
        let outer = (length * monitor.scale).round() as i64;
        let room = i64::from(room);
        let offset = if outer <= room { (room - outer) / 2 } else { 0 };
        i32::try_from(i64::from(start) + offset).unwrap_or(start)
    };
    PhysicalPosition::new(
        axis(
            monitor.position.x,
            monitor.size.width,
            size.width + frame.width,
        ),
        axis(
            monitor.position.y,
            monitor.size.height,
            size.height + frame.height,
        ),
    )
}

/// The window's frame, in logical pixels: its outer size less its inner size (the title bar and the
/// borders on Windows; nothing under a display without a window manager). Nothing for a scale out of
/// `SCALES`.
pub fn frame_of(
    outer: PhysicalSize<u32>,
    inner: PhysicalSize<u32>,
    scale: f64,
) -> LogicalSize<f64> {
    if !SCALES.contains(&scale) {
        return LogicalSize::new(0.0, 0.0);
    }
    PhysicalSize::new(
        outer.width.saturating_sub(inner.width),
        outer.height.saturating_sub(inner.height),
    )
    .to_logical(scale)
}

/// Puts the hidden window where `placement` says: the position first (physical), so that any change
/// of scale happens on the target monitor; then the size (logical), which tao converts with the
/// window's scale then and keeps logical on a later WM_DPICHANGED; then the maximised state, which
/// tao applies only as the window is shown (before showing it), so it never flashes at its normal
/// size. A failure leaves the rest of the configuration's placement.
///
/// On Windows, tao marks a hidden window maximised by its style alone, and Windows then keeps the
/// restore rectangle it last took, where un-maximising puts the window: where the window was made
/// (centred and kept within the work area by Tauri's preventOverflow), not where it was just placed.
/// Windows run 48666020174 saw it: both maximised placements came out restorable to 1040x728 at
/// (-8, 0), the made window's bounds, for 922x648 at (51, 36) and 816x599 at (100, 80). So the
/// placed bounds are read from Windows before tao's call and given back to it after
/// (`system::normal_bounds`, `system::keep_normal_bounds`).
fn apply<R: Runtime>(window: &Window<R>, placement: &Placement) -> tauri::Result<()> {
    if let Some(position) = placement.position {
        window.set_position(position)?;
    }
    window.set_size(placement.size)?;
    if placement.maximized {
        let normal = system::normal_bounds(window);
        window.maximize()?;
        system::keep_normal_bounds(window, normal);
    }
    Ok(())
}

/// Windows' restore rectangle of the main window, around tao's maximise of the hidden window
/// (`apply`). Its calls are made on the main thread, where setup runs, and they never show the window.
#[cfg(windows)]
mod system {
    use tauri::{Runtime, Window};
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowPlacement, IsWindowVisible, SetWindowPlacement, SW_HIDE, WINDOWPLACEMENT,
    };

    /// The window's normal bounds as Windows holds them: its restore rectangle, in workspace
    /// coordinates. For a window that is neither maximised nor minimised, its bounds now.
    pub fn normal_bounds<R: Runtime>(window: &Window<R>) -> Option<RECT> {
        restore_rectangle(window.hwnd().ok()?.0)
    }

    /// Gives the hidden window back the normal bounds read before tao maximised it; nothing without
    /// them. Not reported: a window left restorable elsewhere is still placed and maximised.
    pub fn keep_normal_bounds<R: Runtime>(window: &Window<R>, normal: Option<RECT>) {
        if let (Ok(handle), Some(normal)) = (window.hwnd(), normal) {
            let _ = set_restore_rectangle(handle.0, normal);
        }
    }

    fn placement(window: HWND) -> Option<WINDOWPLACEMENT> {
        let mut placement = WINDOWPLACEMENT {
            length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        // SAFETY: the structure is this function's own, with its length set as the call requires;
        // a window that has gone makes the call fail, which is reported as None.
        (unsafe { GetWindowPlacement(window, &mut placement) } != 0).then_some(placement)
    }

    /// The window's restore rectangle, in workspace coordinates.
    pub fn restore_rectangle(window: HWND) -> Option<RECT> {
        placement(window).map(|placement| placement.rcNormalPosition)
    }

    /// Sets a hidden window's restore rectangle, leaving it hidden and its maximised state as it
    /// is; whether Windows took it. A shown window is left alone (false): tao maximises a shown
    /// window with ShowWindow, which keeps its bounds as the restore rectangle itself.
    pub fn set_restore_rectangle(window: HWND, normal: RECT) -> bool {
        // SAFETY: the call takes the window's handle alone; a window that has gone reads as hidden,
        // and the placement below then fails.
        if unsafe { IsWindowVisible(window) } != 0 {
            return false;
        }
        let Some(mut placement) = placement(window) else {
            return false;
        };
        placement.flags = 0;
        placement.showCmd = SW_HIDE as u32;
        placement.rcNormalPosition = normal;
        // SAFETY: the structure is the one GetWindowPlacement filled, length included, with the
        // restore rectangle and the hidden state changed; it outlives the call.
        unsafe { SetWindowPlacement(window, &placement) != 0 }
    }
}

/// Elsewhere the window manager keeps a maximised window's normal bounds: there is nothing to read
/// or give back.
#[cfg(not(windows))]
mod system {
    use tauri::{Runtime, Window};

    pub fn normal_bounds<R: Runtime>(_window: &Window<R>) -> Option<()> {
        None
    }

    pub fn keep_normal_bounds<R: Runtime>(_window: &Window<R>, _normal: Option<()>) {}
}

/// Setup's placement step (src/window.rs), while the window is hidden: reads what was saved, places
/// the window on the monitors reported now with its frame measured on the hidden window, and readies
/// the recorder with the bounds it was placed at.
pub fn restore<R: Runtime>(window: &Window<R>, recorder: &Recorder, sizes: Sizes) {
    let saved = recorder
        .folder()
        .and_then(|folder| read(folder, sizes.minimum));
    let monitors: Vec<MonitorArea> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(MonitorArea::from)
        .collect();
    let primary = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| MonitorArea::from(&monitor));
    let frame = match (
        window.outer_size(),
        window.inner_size(),
        window.scale_factor(),
    ) {
        (Ok(outer), Ok(inner), Ok(scale)) => frame_of(outer, inner, scale),
        _ => LogicalSize::new(0.0, 0.0),
    };
    let placement = place(saved.as_ref(), &monitors, primary.as_ref(), frame, sizes);
    let _ = apply(window, &placement);
    recorder.placed(placement.seed(
        window.outer_position().unwrap_or_default(),
        window.scale_factor().unwrap_or(1.0),
    ));
}

/// What the window looks like at one moment.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Snapshot {
    /// The outer position, in physical pixels.
    pub position: PhysicalPosition<i32>,
    /// The inner size, in physical pixels.
    pub inner: PhysicalSize<u32>,
    pub scale: f64,
    pub maximized: bool,
    pub minimized: bool,
}

/// The window now. On the main thread, where Tauri answers these directly.
fn snapshot<R: Runtime>(window: &Window<R>) -> Option<Snapshot> {
    Some(Snapshot {
        minimized: window.is_minimized().ok()?,
        maximized: window.is_maximized().ok()?,
        position: window.outer_position().ok()?,
        inner: window.inner_size().ok()?,
        scale: window.scale_factor().ok()?,
    })
}

/// What is recorded once `snapshot` is taken into account. A minimised window changes nothing: its
/// normal bounds and maximised state are what it is restored to. A maximised one keeps the last
/// normal bounds and is recorded maximised. Any other gives its bounds and scale, and is recorded
/// not maximised, unless the file could not hold them (a position out of `COORDINATES` or Windows'
/// minimised one, a scale out of `SCALES`, an empty size), which changes nothing.
pub fn fold(recorded: Saved, snapshot: &Snapshot) -> Saved {
    if snapshot.minimized {
        return recorded;
    }
    if snapshot.maximized {
        return Saved {
            maximized: true,
            ..recorded
        };
    }
    // Checked first: `to_logical` panics on a scale that is not a positive, normal number.
    if !SCALES.contains(&snapshot.scale) {
        return recorded;
    }
    let normal = Saved {
        position: snapshot.position,
        size: snapshot.inner.to_logical(snapshot.scale),
        scale: snapshot.scale,
        maximized: false,
    };
    if storable(&normal) {
        normal
    } else {
        recorded
    }
}

/// Where the recorder is in the window's life.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Stage {
    /// Neither placed nor shown yet; or nothing to keep, with no data folder.
    Waiting,
    /// Shown before it was placed: recording starts from the placement, once there is one.
    Shown,
    /// Placed while hidden: the bounds recording starts from.
    Placed(Saved),
    /// Placed and shown: the bounds recorded so far.
    Recording(Saved),
}

/// Records the main window's bounds from its first show on, and saves them. Its moves before that,
/// while it is placed, are not the member's.
#[derive(Debug)]
pub struct Recorder {
    folder: Option<PathBuf>,
    stage: Mutex<Stage>,
    /// Held while the file is written: saves never interleave, and since each takes the recorded
    /// bounds once it holds this, the last one written holds the latest. The stage's lock is never
    /// held during a write, so the main thread never waits for the disk to record a snapshot.
    file: Mutex<()>,
    changes: Sender<()>,
}

impl Recorder {
    /// A recorder that saves in `folder` (None: nothing is read or saved), and the receiving end of
    /// the window's changes, for `spawn_writer`.
    pub fn new(folder: Option<PathBuf>) -> (Self, Receiver<()>) {
        let (changes, received) = mpsc::channel();
        let recorder = Self {
            folder,
            stage: Mutex::new(Stage::Waiting),
            file: Mutex::new(()),
            changes,
        };
        (recorder, received)
    }

    /// Where the file is read from and saved to.
    pub fn folder(&self) -> Option<&Path> {
        self.folder.as_deref()
    }

    fn stage(&self) -> MutexGuard<'_, Stage> {
        self.stage.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The window has been placed, at `seed`. Later calls change nothing, and nothing is kept
    /// without a folder to save in.
    pub fn placed(&self, seed: Saved) {
        if self.folder.is_none() {
            return;
        }
        let mut stage = self.stage();
        *stage = match *stage {
            Stage::Waiting => Stage::Placed(seed),
            Stage::Shown => Stage::Recording(seed),
            placed @ (Stage::Placed(_) | Stage::Recording(_)) => placed,
        };
    }

    /// The window has been shown: recording starts from its placement. Later calls change nothing.
    pub fn start(&self) {
        let mut stage = self.stage();
        *stage = match *stage {
            Stage::Waiting => Stage::Shown,
            Stage::Placed(seed) => Stage::Recording(seed),
            shown @ (Stage::Shown | Stage::Recording(_)) => shown,
        };
    }

    /// What has been recorded, once recording has started.
    pub fn recorded(&self) -> Option<Saved> {
        match *self.stage() {
            Stage::Recording(saved) => Some(saved),
            Stage::Waiting | Stage::Shown | Stage::Placed(_) => None,
        }
    }

    /// The window moved, was resized or changed scale: the writer saves once things are quiet.
    /// Nothing before the first show.
    pub fn changed(&self) {
        if self.recorded().is_some() {
            let _ = self.changes.send(());
        }
    }

    /// Takes a snapshot into account (`fold`). Nothing before the first show.
    pub fn record(&self, snapshot: &Snapshot) {
        let mut stage = self.stage();
        if let Stage::Recording(saved) = *stage {
            *stage = Stage::Recording(fold(saved, snapshot));
        }
    }

    /// Writes what has been recorded (`write`). Nothing before the first show.
    pub fn save(&self) -> std::io::Result<()> {
        let _writing = self.file.lock().unwrap_or_else(PoisonError::into_inner);
        match (self.folder(), self.recorded()) {
            (Some(folder), Some(saved)) => write(folder, &saved),
            _ => Ok(()),
        }
    }
}

/// Calls `flush` once for each burst of `changes`, when `quiet` has passed without another change.
/// Returns once every sender is gone, after flushing a burst in progress.
pub fn debounce(changes: &Receiver<()>, quiet: Duration, mut flush: impl FnMut()) {
    while changes.recv().is_ok() {
        while changes.recv_timeout(quiet).is_ok() {}
        flush();
    }
}

/// Starts the thread that saves the window's bounds once each burst of its changes has been quiet
/// for `QUIET`.
pub fn spawn_writer<R: Runtime>(window: Window<R>, recorder: Arc<Recorder>, changes: Receiver<()>) {
    std::thread::spawn(move || {
        debounce(&changes, QUIET, || {
            let _ = flush(&window, &recorder);
        })
    });
}

/// A snapshot of the window, taken and recorded on the main thread (where Tauri's getters answer
/// directly, after whatever message the window is handling), then the recorded bounds written from
/// this thread. The snapshot is waited for `MAIN_THREAD_WAIT` at most; past that, what was recorded
/// before is written, and the snapshot is recorded whenever it is taken.
fn flush<R: Runtime>(window: &Window<R>, recorder: &Arc<Recorder>) -> std::io::Result<()> {
    let (taken, waiting) = mpsc::channel();
    let (main, recording) = (window.clone(), Arc::clone(recorder));
    let asked = window.run_on_main_thread(move || {
        if let Some(snapshot) = snapshot(&main) {
            recording.record(&snapshot);
        }
        let _ = taken.send(());
    });
    if asked.is_ok() {
        let _ = waiting.recv_timeout(MAIN_THREAD_WAIT);
    }
    recorder.save()
}

/// The app's window events (`Builder::on_window_event`), for the main window: a move, a resize or a
/// change of scale is saved once things are quiet; closing saves at once, from a snapshot taken now.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    let Some(recorder) = window.try_state::<Arc<Recorder>>() else {
        return;
    };
    match event {
        WindowEvent::Moved(_)
        | WindowEvent::Resized(_)
        | WindowEvent::ScaleFactorChanged { .. } => recorder.changed(),
        WindowEvent::CloseRequested { .. } => {
            if let Some(snapshot) = snapshot(window) {
                recorder.record(&snapshot);
            }
            let _ = recorder.save();
        }
        WindowEvent::Destroyed => {
            let _ = recorder.save();
        }
        _ => {}
    }
}

/// Saves the main window's bounds now, from a snapshot taken on the main thread: before an update's
/// installer starts. On Windows the updater hides the window, starts the installer and exits the
/// process itself, so no window event or exit handler runs after it. Nothing before the window's
/// first show.
pub fn save_now<R: Runtime>(app: &AppHandle<R>) {
    let (Some(recorder), Some(window)) = (
        app.try_state::<Arc<Recorder>>(),
        app.get_webview_window(MAIN),
    ) else {
        return;
    };
    let _ = flush(&window.as_ref().window(), &recorder);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Barrier;
    use std::time::Instant;

    /// A folder of the test's own in the system's temporary folder, removed when dropped.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "uniiverse-window-state-test-{}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn file(&self) -> PathBuf {
            self.0.join(STATE_FILE)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// tauri.conf.json's main window: 1440×900 by default, 768×520 at least.
    const SIZES: Sizes = Sizes {
        default: LogicalSize {
            width: 1440.0,
            height: 900.0,
        },
        minimum: LogicalSize {
            width: 768.0,
            height: 520.0,
        },
    };
    const MINIMUM: LogicalSize<f64> = SIZES.minimum;
    /// About Windows 11's title bar and borders at 100% (its outer size less its inner size).
    const FRAME: LogicalSize<f64> = LogicalSize {
        width: 16.0,
        height: 39.0,
    };

    fn saved(x: i32, y: i32, width: f64, height: f64, scale: f64, maximized: bool) -> Saved {
        Saved {
            position: PhysicalPosition::new(x, y),
            size: LogicalSize::new(width, height),
            scale,
            maximized,
        }
    }

    fn json(x: i32, y: i32, width: f64, height: f64, scale: f64, maximized: bool) -> String {
        format!(
            r#"{{"version":1,"x":{x},"y":{y},"width":{width},"height":{height},"scale":{scale},"maximized":{maximized}}}"#
        )
    }

    /// A valid file with one field's value replaced by `value`, as written.
    fn with(field: &str, value: &str) -> String {
        let fields = [
            ("version", "1"),
            ("x", "100"),
            ("y", "80"),
            ("width", "1000.0"),
            ("height", "700.0"),
            ("scale", "1.0"),
            ("maximized", "false"),
        ];
        assert!(fields.iter().any(|(name, _)| *name == field), "{field}");
        let body: Vec<String> = fields
            .iter()
            .map(|(name, valid)| {
                format!("\"{name}\":{}", if *name == field { value } else { valid })
            })
            .collect();
        format!("{{{}}}", body.join(","))
    }

    fn monitor(x: i32, y: i32, width: u32, height: u32, scale: f64) -> MonitorArea {
        MonitorArea {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(width, height),
            scale,
        }
    }

    /// 1920×1080 at 100%, less a 48 px taskbar at the bottom.
    fn primary() -> MonitorArea {
        monitor(0, 0, 1920, 1032, 1.0)
    }

    fn placement(
        position: Option<(i32, i32)>,
        width: f64,
        height: f64,
        maximized: bool,
        scale: Option<f64>,
    ) -> Placement {
        Placement {
            position: position.map(|(x, y)| PhysicalPosition::new(x, y)),
            size: LogicalSize::new(width, height),
            maximized,
            scale,
        }
    }

    fn shot(x: i32, y: i32, width: u32, height: u32, scale: f64) -> Snapshot {
        Snapshot {
            position: PhysicalPosition::new(x, y),
            inner: PhysicalSize::new(width, height),
            scale,
            maximized: false,
            minimized: false,
        }
    }

    // ---- parse and read ----

    #[test]
    fn a_valid_file_is_read() {
        let file = json(-1712, 96, 1440.0, 900.0, 1.0, false);
        assert_eq!(
            parse(file.as_bytes(), MINIMUM),
            Some(saved(-1712, 96, 1440.0, 900.0, 1.0, false))
        );
        let maximised = json(2400, 150, 1200.5, 800.25, 1.5, true);
        assert_eq!(
            parse(maximised.as_bytes(), MINIMUM),
            Some(saved(2400, 150, 1200.5, 800.25, 1.5, true))
        );
        // At the edges of every range.
        for (x, y, scale) in [(100_000, -100_000, 0.5), (-100_000, 100_000, 8.0)] {
            let edge = json(x, y, 768.0, 520.0, scale, false);
            assert_eq!(
                parse(edge.as_bytes(), MINIMUM),
                Some(saved(x, y, 768.0, 520.0, scale, false)),
                "{edge}"
            );
        }
    }

    #[test]
    fn garbage_is_no_save() {
        for garbage in [
            "",
            "not json",
            "null",
            "[]",
            "{}",
            "1440",
            "{\"version\":1",
            "\u{feff}{}",
        ] {
            assert_eq!(parse(garbage.as_bytes(), MINIMUM), None, "{garbage:?}");
        }
        assert_eq!(parse(&[0xff, 0xfe, 0x00, 0x7b], MINIMUM), None);
    }

    #[test]
    fn a_file_over_4096_bytes_is_no_save_even_if_valid() {
        let file = json(100, 80, 1000.0, 700.0, 1.0, false);
        let at_limit = format!("{file:<4096}");
        assert_eq!(at_limit.len(), 4096);
        assert!(parse(at_limit.as_bytes(), MINIMUM).is_some());
        let over = format!("{file:<4097}");
        assert_eq!(parse(over.as_bytes(), MINIMUM), None);
    }

    #[test]
    fn an_unknown_or_missing_field_is_no_save() {
        let unknown = r#"{"version":1,"x":100,"y":80,"width":1000.0,"height":700.0,"scale":1.0,"maximized":false,"monitor":"DISPLAY1"}"#;
        assert_eq!(parse(unknown.as_bytes(), MINIMUM), None);
        let missing = r#"{"version":1,"x":100,"y":80,"width":1000.0,"height":700.0,"scale":1.0}"#;
        assert_eq!(parse(missing.as_bytes(), MINIMUM), None);
        let repeated = r#"{"version":1,"x":100,"x":200,"y":80,"width":1000.0,"height":700.0,"scale":1.0,"maximized":false}"#;
        assert_eq!(parse(repeated.as_bytes(), MINIMUM), None);
    }

    #[test]
    fn another_version_is_no_save() {
        for version in ["0", "2", "-1", "1.5", "\"1\""] {
            let file = format!(
                r#"{{"version":{version},"x":100,"y":80,"width":1000.0,"height":700.0,"scale":1.0,"maximized":false}}"#
            );
            assert_eq!(parse(file.as_bytes(), MINIMUM), None, "{file}");
        }
    }

    #[test]
    fn not_a_number_and_infinity_are_no_save() {
        for field in ["width", "height", "scale"] {
            let valid = with(field, if field == "scale" { "1.0" } else { "1000.0" });
            assert!(parse(valid.as_bytes(), MINIMUM).is_some(), "{valid}");
            // JSON has no NaN or infinity, and a number too large for an f64 is refused rather
            // than read as infinite.
            for value in [
                "NaN",
                "nan",
                "Infinity",
                "-Infinity",
                "inf",
                "1e999",
                "-1e999",
                "null",
            ] {
                let file = with(field, value);
                assert_eq!(parse(file.as_bytes(), MINIMUM), None, "{file}");
            }
        }
        // Past the parser, a length that is not finite is refused all the same.
        for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 0.0, -0.0, -1.0] {
            assert_eq!(length(value, 768.0), None, "{value}");
        }
        assert_eq!(length(1e-300, 768.0), Some(768.0));
        assert_eq!(length(f64::MAX, 768.0), Some(LARGEST));
    }

    #[test]
    fn windows_minimised_position_is_no_save() {
        for (x, y) in [(-32_000, -32_000), (-32_000, 80), (100, -32_000)] {
            let file = json(x, y, 1000.0, 700.0, 1.0, false);
            assert_eq!(parse(file.as_bytes(), MINIMUM), None, "{file}");
        }
    }

    #[test]
    fn numbers_out_of_range_are_no_save() {
        for file in [
            json(100_001, 80, 1000.0, 700.0, 1.0, false),
            json(100, -100_001, 1000.0, 700.0, 1.0, false),
            json(100, 80, 1000.0, 700.0, 0.49, false),
            json(100, 80, 1000.0, 700.0, 8.01, false),
            json(100, 80, 1000.0, 700.0, 0.0, false),
            json(100, 80, 1000.0, 700.0, -1.0, false),
            json(100, 80, 0.0, 700.0, 1.0, false),
            json(100, 80, 1000.0, -700.0, 1.0, false),
            // An x or y too large for 32 bits, or with a fraction, does not parse as one.
            json(100, 80, 1000.0, 700.0, 1.0, false).replace("\"x\":100", "\"x\":4294967396"),
            json(100, 80, 1000.0, 700.0, 1.0, false).replace("\"y\":80", "\"y\":80.5"),
            json(100, 80, 1000.0, 700.0, 1.0, false).replace("\"x\":100", "\"x\":\"100\""),
            json(100, 80, 1000.0, 700.0, 1.0, false).replace("false", "0"),
        ] {
            assert_eq!(parse(file.as_bytes(), MINIMUM), None, "{file}");
        }
    }

    #[test]
    fn a_size_below_the_minimum_is_raised_and_one_too_large_reduced() {
        let small = json(100, 80, 500.0, 300.0, 1.0, false);
        assert_eq!(
            parse(small.as_bytes(), MINIMUM),
            Some(saved(100, 80, 768.0, 520.0, 1.0, false))
        );
        let large = json(100, 80, 20_000.0, 1e300, 1.0, false);
        assert_eq!(
            parse(large.as_bytes(), MINIMUM),
            Some(saved(100, 80, LARGEST, LARGEST, 1.0, false))
        );
    }

    #[test]
    fn reading_never_fails_and_reads_only_a_small_regular_file() {
        let scratch = Scratch::new("read");
        assert_eq!(read(&scratch.0, MINIMUM), None, "no file");
        assert_eq!(read(&scratch.0.join("missing"), MINIMUM), None, "no folder");
        std::fs::create_dir(scratch.file()).unwrap();
        assert_eq!(read(&scratch.0, MINIMUM), None, "a folder in its place");
        std::fs::remove_dir(scratch.file()).unwrap();
        let file = json(100, 80, 1000.0, 700.0, 1.0, false);
        std::fs::write(scratch.file(), format!("{file:<5000}")).unwrap();
        assert_eq!(read(&scratch.0, MINIMUM), None, "over the limit");
        std::fs::write(scratch.file(), &file).unwrap();
        assert_eq!(
            read(&scratch.0, MINIMUM),
            Some(saved(100, 80, 1000.0, 700.0, 1.0, false))
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_pipe_in_the_file_s_place_is_never_opened() {
        let scratch = Scratch::new("pipe");
        // mkfifo is part of every Unix system this builds on.
        let made = std::process::Command::new("mkfifo")
            .arg(scratch.file())
            .status()
            .unwrap();
        assert!(made.success());
        // Opening a pipe to read it waits for a writer: a read that opened it would never return.
        assert_eq!(read(&scratch.0, MINIMUM), None);
    }

    /// `read`'s work on the file at `path`, its first `refused` attempts refused with an error of
    /// `kind`, the rest left to the real read: what it found (an error as its kind), and how many
    /// attempts it made.
    fn read_refused(
        path: &Path,
        refused: usize,
        kind: std::io::ErrorKind,
    ) -> (Result<Option<Saved>, std::io::ErrorKind>, usize) {
        let mut attempts = 0;
        let found = read_with(path, MINIMUM, |path| {
            attempts += 1;
            // A read that tried past its bound fails here at once, rather than hanging the test.
            assert!(
                attempts <= READ_RETRY_DELAYS.len() + 1,
                "more attempts than the bound"
            );
            if attempts <= refused {
                Err(std::io::Error::from(kind))
            } else {
                read_bytes(path)
            }
        });
        (found.map_err(|error| error.kind()), attempts)
    }

    #[test]
    fn a_read_refused_for_a_moment_is_tried_again_and_finds_the_save() {
        // On Windows a save's rename replacing the file, or Defender or the indexer holding a file
        // just written without sharing reads, refuses a read for a moment: access denied, or a
        // sharing violation, which has no error kind of its own (Other stands in for it here).
        let scratch = Scratch::new("refused");
        let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&scratch.0, &window).unwrap();
        for kind in [
            std::io::ErrorKind::PermissionDenied,
            std::io::ErrorKind::Other,
        ] {
            assert_eq!(
                read_refused(&scratch.file(), 2, kind),
                (Ok(Some(window)), 3),
                "{kind:?}"
            );
        }
    }

    #[test]
    fn a_file_that_is_no_save_is_not_tried_again() {
        // Nothing that waiting could change is waited for: a file that is not a regular one, is
        // over the limit or is not a valid save is no save at once.
        use std::io::ErrorKind::PermissionDenied;
        let scratch = Scratch::new("at-once");
        let file = scratch.file();
        std::fs::create_dir(&file).unwrap();
        assert_eq!(read_refused(&file, 0, PermissionDenied), (Ok(None), 1));
        std::fs::remove_dir(&file).unwrap();
        let valid = json(100, 80, 1000.0, 700.0, 1.0, false);
        for no_save in [format!("{valid:<5000}"), valid.replace('}', "")] {
            std::fs::write(&file, no_save).unwrap();
            assert_eq!(read_refused(&file, 0, PermissionDenied), (Ok(None), 1));
        }
    }

    #[test]
    fn a_read_refused_every_time_is_no_save_after_the_bounded_attempts() {
        use std::io::ErrorKind::PermissionDenied;
        let scratch = Scratch::new("refused-always");
        write(&scratch.0, &saved(100, 80, 1000.0, 700.0, 1.0, false)).unwrap();
        let waits: Duration = READ_RETRY_DELAYS.iter().sum();
        assert!(
            waits < Duration::from_millis(100),
            "a start would wait {waits:?}"
        );
        let started = Instant::now();
        let attempts = READ_RETRY_DELAYS.len() + 1;
        assert_eq!(
            read_refused(&scratch.file(), usize::MAX, PermissionDenied),
            (Err(PermissionDenied), attempts)
        );
        // Half the waits at least: Windows can end a sleep a little early.
        assert!(started.elapsed() >= waits / 2, "it waited between attempts");
    }

    #[test]
    fn a_file_not_found_while_a_save_replaces_it_is_tried_again_and_its_save_found() {
        // On Windows an open of the file's name can find no file while a save's rename replaces
        // it: the race test's reader met NotFound (OS error 2) in 5015 of 202251 reads in Desktop
        // run 50456332747, every save succeeding. Here the first attempt meets the system's own
        // NotFound, and the save lands before the next attempt, which finds it. A read that meets
        // NotFound in every attempt but its last finds the save too.
        use std::io::ErrorKind::NotFound;
        let scratch = Scratch::new("not-found-while-saving");
        let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
        let mut attempts = 0;
        let found = read_with(&scratch.file(), MINIMUM, |path| {
            attempts += 1;
            let answer = read_bytes(path);
            if attempts == 1 {
                assert!(
                    matches!(&answer, Err(error) if error.kind() == NotFound),
                    "the file is not there yet: {answer:?}"
                );
                write(&scratch.0, &window).unwrap();
            }
            answer
        });
        assert_eq!(
            (found.map_err(|error| error.kind()), attempts),
            (Ok(Some(window)), 2)
        );
        let attempts = READ_RETRY_DELAYS.len() + 1;
        assert_eq!(
            read_refused(&scratch.file(), attempts - 1, NotFound),
            (Ok(Some(window)), attempts)
        );
    }

    #[test]
    fn a_file_that_is_not_there_is_no_save_after_the_bounded_attempts() {
        // Nothing tells a file that is not there from one a save's rename is replacing, so its
        // NotFound is tried again as any error is, after a refusal too: five attempts and 37 ms of
        // waiting, then no save. So is a folder that is not there.
        use std::io::ErrorKind::{NotFound, PermissionDenied};
        let scratch = Scratch::new("not-there");
        let file = scratch.file();
        let no_folder = scratch.0.join("missing").join(STATE_FILE);
        let waits: Duration = READ_RETRY_DELAYS.iter().sum();
        let attempts = READ_RETRY_DELAYS.len() + 1;
        let started = Instant::now();
        assert_eq!(
            read_refused(&file, 0, PermissionDenied),
            (Err(NotFound), attempts)
        );
        // Half the waits at least, as above.
        assert!(started.elapsed() >= waits / 2, "it waited between attempts");
        assert_eq!(
            read_refused(&file, 1, PermissionDenied),
            (Err(NotFound), attempts)
        );
        assert_eq!(
            read_refused(&no_folder, 0, PermissionDenied),
            (Err(NotFound), attempts)
        );
        assert_eq!(read(&scratch.0, MINIMUM), None, "no file");
        assert_eq!(read(&scratch.0.join("missing"), MINIMUM), None, "no folder");
    }

    #[test]
    fn errors_of_every_kind_share_one_bound_of_five_attempts_and_37_ms_of_waiting() {
        // The most a start waits, whatever the errors: READ_RETRY_DELAYS' four waits, 37 ms in
        // all, before five attempts at most, and then the last error. A NotFound among refusals
        // neither ends the read early nor starts the waits again.
        use std::io::ErrorKind::{NotFound, Other, PermissionDenied};
        let waits: Duration = READ_RETRY_DELAYS.iter().sum();
        assert_eq!(waits, Duration::from_millis(37));
        let bound = READ_RETRY_DELAYS.len() + 1;
        for (errors, last) in [
            (
                [NotFound, PermissionDenied, NotFound, Other, NotFound],
                NotFound,
            ),
            (
                [PermissionDenied, NotFound, NotFound, NotFound, Other],
                Other,
            ),
        ] {
            let mut attempts = 0;
            let found = read_with(Path::new(STATE_FILE), MINIMUM, |_| {
                attempts += 1;
                assert!(attempts <= bound, "more attempts than the bound");
                let kind = errors.get(attempts - 1).copied().unwrap_or(NotFound);
                Err(std::io::Error::from(kind))
            });
            assert_eq!(
                (found.map_err(|error| error.kind()), attempts),
                (Err(last), bound),
                "{errors:?}"
            );
        }
    }

    /// Windows' answer to an open that another handle's sharing refuses (ERROR_SHARING_VIOLATION),
    /// as std gives it: the system's own code, with no error kind of its own.
    #[cfg(windows)]
    const SHARING_VIOLATION: Option<i32> =
        Some(windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION as i32);

    /// The file at `path` held as Defender or the search indexer can hold a file just written: open,
    /// and sharing nothing (share mode 0), so that Windows refuses every other open of it for as
    /// long as the handle is held. Its metadata can still be read: `read_bytes` is refused at its
    /// open, with a sharing violation, as checked here before the handle is handed back.
    #[cfg(windows)]
    fn hold_without_sharing(path: &Path) -> File {
        use std::os::windows::fs::OpenOptionsExt;
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(path)
            .unwrap();
        assert!(std::fs::metadata(path).is_ok(), "the metadata is read");
        let refused = read_bytes(path).unwrap_err();
        assert_eq!(
            refused.raw_os_error(),
            SHARING_VIOLATION,
            "{}",
            described(&refused)
        );
        held
    }

    #[cfg(windows)]
    #[test]
    fn a_file_held_without_sharing_for_a_moment_is_tried_again_and_its_save_found() {
        // The refusal the retry is for, from the system itself: the file is held from before the
        // read starts, and another thread lets it go about 10 ms later, while the read waits. The
        // fourth attempt, at 17 ms, finds the save, and a thread that runs late still has until
        // the fifth, at 37 ms at the soonest. Read only once, the file would be no save.
        let scratch = Scratch::new("held-for-a-moment");
        let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&scratch.0, &window).unwrap();
        let held = hold_without_sharing(&scratch.file());
        let letting_go = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(10));
            drop(held);
        });
        let found = read(&scratch.0, MINIMUM);
        letting_go.join().unwrap();
        assert_eq!(found, Some(window));
    }

    #[cfg(windows)]
    #[test]
    fn a_file_held_without_sharing_throughout_is_no_save_after_the_bounded_attempts() {
        // The file is held until the reads are over, longer than all the waits however late they
        // run: every attempt meets the sharing violation, and the read gives up after the bounded
        // attempts. Once it is let go, the same file is read.
        let scratch = Scratch::new("held-throughout");
        let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&scratch.0, &window).unwrap();
        let held = hold_without_sharing(&scratch.file());
        let waits: Duration = READ_RETRY_DELAYS.iter().sum();
        let mut met = Vec::new();
        let started = Instant::now();
        let found = read_with(&scratch.file(), MINIMUM, |path| {
            read_bytes(path).inspect_err(|error| met.push(error.raw_os_error()))
        });
        let took = started.elapsed();
        let attempts = READ_RETRY_DELAYS.len() + 1;
        assert_eq!(
            met,
            vec![SHARING_VIOLATION; attempts],
            "each attempt's error"
        );
        assert_eq!(
            found.map_err(|error| error.raw_os_error()),
            Err(SHARING_VIOLATION)
        );
        // Half the waits at least, as above.
        assert!(took >= waits / 2, "it waited between attempts");
        assert_eq!(read(&scratch.0, MINIMUM), None, "while it is held");
        drop(held);
        assert_eq!(read(&scratch.0, MINIMUM), Some(window), "once it is let go");
    }

    // ---- write ----

    #[test]
    fn a_save_is_read_back_and_leaves_no_temporary_file() {
        let scratch = Scratch::new("write");
        for window in [
            saved(-1712, 96, 1440.0, 900.0, 1.0, false),
            saved(2400, 150, 1200.5, 800.25, 1.5, true),
        ] {
            write(&scratch.0, &window).unwrap();
            assert_eq!(read(&scratch.0, MINIMUM), Some(window));
            assert!(!scratch.0.join(TEMPORARY_FILE).exists());
        }
        let names: Vec<String> = std::fs::read_dir(&scratch.0)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, [STATE_FILE]);
    }

    #[test]
    fn a_damaged_file_is_replaced_whole() {
        let scratch = Scratch::new("damaged");
        std::fs::write(scratch.file(), "{\"version\":1,\"x\":10").unwrap();
        assert_eq!(read(&scratch.0, MINIMUM), None);
        let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&scratch.0, &window).unwrap();
        assert_eq!(read(&scratch.0, MINIMUM), Some(window));
        assert_eq!(
            std::fs::read_to_string(scratch.file()).unwrap(),
            r#"{"version":1,"x":100,"y":80,"width":1000.0,"height":700.0,"scale":1.0,"maximized":false}"#
        );
    }

    #[test]
    fn the_folder_is_made_if_it_is_missing() {
        let scratch = Scratch::new("folder");
        let folder = scratch.0.join("local").join("app.uniiverse.desktop");
        let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&folder, &window).unwrap();
        assert_eq!(read(&folder, MINIMUM), Some(window));
    }

    #[test]
    fn a_save_replaces_the_file_while_another_handle_reads_it() {
        // Windows' rename over a file another handle has open (std opens files sharing reads,
        // writes and deletion) is the case that differs between systems; on Linux it always works.
        let scratch = Scratch::new("open");
        let first = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&scratch.0, &first).unwrap();
        let mut reader = File::open(scratch.file()).unwrap();
        let second = saved(300, 200, 1100.0, 760.0, 1.0, false);
        write(&scratch.0, &second).unwrap();
        assert_eq!(read(&scratch.0, MINIMUM), Some(second));
        let mut before = String::new();
        reader.read_to_string(&mut before).unwrap();
        assert_eq!(parse(before.as_bytes(), MINIMUM), Some(first));
    }

    #[test]
    fn a_window_the_file_cannot_hold_is_not_written() {
        let scratch = Scratch::new("unstorable");
        let kept = saved(100, 80, 1000.0, 700.0, 1.0, false);
        write(&scratch.0, &kept).unwrap();
        for unstorable in [
            saved(100_001, 80, 1000.0, 700.0, 1.0, false),
            saved(100, MINIMISED_AT, 1000.0, 700.0, 1.0, false),
            saved(100, 80, 1000.0, 700.0, 0.0, false),
            saved(100, 80, 1000.0, 700.0, f64::NAN, false),
            saved(100, 80, 0.0, 700.0, 1.0, false),
            saved(100, 80, 1000.0, f64::INFINITY, 1.0, false),
        ] {
            let refused = write(&scratch.0, &unstorable).unwrap_err();
            assert_eq!(refused.kind(), std::io::ErrorKind::InvalidInput);
            assert_eq!(read(&scratch.0, MINIMUM), Some(kept), "{unstorable:?}");
            assert!(!scratch.0.join(TEMPORARY_FILE).exists());
        }
    }

    #[test]
    fn a_failed_save_leaves_no_temporary_file() {
        let scratch = Scratch::new("failed");
        // A folder where the file should be, with a file in it: nothing can be renamed over it on
        // any system (an empty one could be replaced under the POSIX rename that std's Windows
        // rename falls back to).
        std::fs::create_dir(scratch.file()).unwrap();
        std::fs::write(scratch.file().join("kept"), "").unwrap();
        assert!(write(&scratch.0, &saved(100, 80, 1000.0, 700.0, 1.0, false)).is_err());
        assert!(!scratch.0.join(TEMPORARY_FILE).exists());
        assert!(scratch.file().is_dir());
    }

    // ---- place ----

    /// Sizes compared to a millionth of a pixel (90% of a work area is not exact in binary).
    fn assert_placed(placed: Placement, expected: Placement) {
        let close = |a: f64, b: f64| (a - b).abs() < 1e-6;
        assert!(
            placed.position == expected.position
                && close(placed.size.width, expected.size.width)
                && close(placed.size.height, expected.size.height)
                && placed.maximized == expected.maximized
                && placed.scale == expected.scale,
            "placed {placed:?}, expected {expected:?}"
        );
    }

    #[test]
    fn place_1_with_no_monitor_reported_the_configuration_s_position_stays() {
        assert_placed(
            place(None, &[], None, FRAME, SIZES),
            placement(None, 1440.0, 900.0, false, None),
        );
        let window = saved(100, 80, 1000.0, 700.0, 1.0, true);
        assert_placed(
            place(Some(&window), &[], None, FRAME, SIZES),
            placement(None, 1000.0, 700.0, true, None),
        );
    }

    #[test]
    fn place_2_with_nothing_saved_the_default_is_centred_where_it_fits() {
        // 1440×900 and the frame, 1456×939, centred on 1920×1032.
        let expected = placement(Some((232, 46)), 1440.0, 900.0, false, Some(1.0));
        assert_placed(
            place(None, &[primary()], Some(&primary()), FRAME, SIZES),
            expected,
        );
        // With no monitor marked primary, the first reported stands in.
        assert_placed(place(None, &[primary()], None, FRAME, SIZES), expected);
        assert_placed(place(None, &[], Some(&primary()), FRAME, SIZES), expected);
    }

    #[test]
    fn place_2_the_default_fits_only_with_room_for_its_frame() {
        let exact = monitor(0, 0, 1440 + 16, 900 + 39, 1.0);
        assert_placed(
            place(None, &[exact], Some(&exact), FRAME, SIZES),
            placement(Some((0, 0)), 1440.0, 900.0, false, Some(1.0)),
        );
        // One pixel narrower: 1440 still fits, but not with the frame.
        let narrower = monitor(0, 0, 1440 + 15, 900 + 39, 1.0);
        let (width, height) = (1455.0 * 0.9 - 16.0, 939.0 * 0.9 - 39.0);
        // 1309.5 × 845.1 with the frame, rounded to 1310 × 845, centred on 1455 × 939.
        assert_placed(
            place(None, &[narrower], Some(&narrower), FRAME, SIZES),
            placement(Some((72, 47)), width, height, true, Some(1.0)),
        );
    }

    #[test]
    fn place_3_where_the_default_does_not_fit_it_opens_maximised_with_normal_bounds_of_90_percent()
    {
        // 1920×1080 at 150% less its taskbar: a work area of 1280×672 logical pixels.
        let small = monitor(0, 0, 1920, 1008, 1.5);
        let (width, height) = (1280.0 * 0.9 - 16.0, 672.0 * 0.9 - 39.0);
        // Its outer size, 1152×604.8 logical, is 1728×907 physical, centred on 1920×1008.
        assert_placed(
            place(None, &[small], Some(&small), FRAME, SIZES),
            placement(Some((96, 50)), width, height, true, Some(1.5)),
        );
    }

    #[test]
    fn place_4_a_window_saved_on_an_attached_monitor_stays_there() {
        let window = saved(200, 150, 1000.0, 700.0, 1.0, false);
        assert_placed(
            place(Some(&window), &[primary()], Some(&primary()), FRAME, SIZES),
            placement(Some((200, 150)), 1000.0, 700.0, false, Some(1.0)),
        );
        // Maximised there, it opens maximised there, its normal bounds kept.
        let maximised = saved(200, 150, 1000.0, 700.0, 1.0, true);
        assert_placed(
            place(
                Some(&maximised),
                &[primary()],
                Some(&primary()),
                FRAME,
                SIZES,
            ),
            placement(Some((200, 150)), 1000.0, 700.0, true, Some(1.0)),
        );
        // With only a primary monitor reported, the same.
        assert_placed(
            place(Some(&window), &[], Some(&primary()), FRAME, SIZES),
            placement(Some((200, 150)), 1000.0, 700.0, false, Some(1.0)),
        );
    }

    #[test]
    fn place_5_a_window_saved_left_of_the_primary_at_negative_x_stays_there() {
        let left = monitor(-1920, 0, 1920, 1080, 1.0);
        let window = saved(-1712, 96, 1440.0, 900.0, 1.0, false);
        assert_placed(
            place(
                Some(&window),
                &[primary(), left],
                Some(&primary()),
                FRAME,
                SIZES,
            ),
            placement(Some((-1712, 96)), 1440.0, 900.0, false, Some(1.0)),
        );
    }

    #[test]
    fn place_6_a_window_partly_off_the_screen_stays_while_its_title_strip_can_be_reached() {
        let at = |x: i32| {
            place(
                Some(&saved(x, 100, 1000.0, 700.0, 1.0, false)),
                &[primary()],
                Some(&primary()),
                FRAME,
                SIZES,
            )
        };
        // The strip runs from 8 px into the window to 8 px before its right edge: at x 1792 its
        // first 120 px are on the screen, at 1793 only 119.
        for x in [1620, 1792] {
            assert_placed(
                at(x),
                placement(Some((x, 100)), 1000.0, 700.0, false, Some(1.0)),
            );
        }
        // 1016×739 with the frame, centred on 1920×1032.
        assert_placed(
            at(1793),
            placement(Some((452, 146)), 1000.0, 700.0, false, Some(1.0)),
        );
        // Off the left edge, the same: the strip ends 8 px before the window's outer right edge
        // (x + 1016), so at x -888 its last 120 px are on the screen, at -889 only 119.
        assert_placed(
            at(-888),
            placement(Some((-888, 100)), 1000.0, 700.0, false, Some(1.0)),
        );
        assert_placed(
            at(-889),
            placement(Some((452, 146)), 1000.0, 700.0, false, Some(1.0)),
        );
    }

    #[test]
    fn place_7_a_window_whose_title_strip_is_above_every_work_area_is_centred_on_the_primary() {
        let at = |y: i32| {
            place(
                Some(&saved(100, y, 1000.0, 700.0, 1.0, false)),
                &[primary()],
                Some(&primary()),
                FRAME,
                SIZES,
            )
        };
        let centred = placement(Some((452, 146)), 1000.0, 700.0, false, Some(1.0));
        assert_placed(at(-200), centred);
        // The strip is 32 px tall: 16 of them on the screen are enough, 15 are not.
        assert_placed(at(-17), centred);
        assert_placed(
            at(-16),
            placement(Some((100, -16)), 1000.0, 700.0, false, Some(1.0)),
        );
        // Below the work area (on the taskbar or under it): the same.
        assert_placed(at(1032 - 15), centred);
    }

    #[test]
    fn place_8_a_window_saved_on_a_detached_monitor_is_centred_on_the_primary() {
        let window = saved(2500, 100, 1000.0, 700.0, 1.0, false);
        assert_placed(
            place(Some(&window), &[primary()], Some(&primary()), FRAME, SIZES),
            placement(Some((452, 146)), 1000.0, 700.0, false, Some(1.0)),
        );
    }

    #[test]
    fn place_9_a_window_larger_than_its_work_area_is_reduced_to_it() {
        let window = saved(0, 0, 3000.0, 2000.0, 1.0, false);
        assert_placed(
            place(Some(&window), &[primary()], Some(&primary()), FRAME, SIZES),
            placement(Some((0, 0)), 1920.0 - 16.0, 1032.0 - 39.0, false, Some(1.0)),
        );
        // Centred, the same: reduced to the primary's work area.
        let away = saved(5000, 0, 3000.0, 2000.0, 1.0, false);
        assert_placed(
            place(Some(&away), &[primary()], Some(&primary()), FRAME, SIZES),
            placement(Some((0, 0)), 1920.0 - 16.0, 1032.0 - 39.0, false, Some(1.0)),
        );
    }

    #[test]
    fn place_10_a_window_maximised_on_a_detached_monitor_opens_maximised_on_the_primary() {
        let window = saved(2500, 100, 1000.0, 700.0, 1.0, true);
        assert_placed(
            place(Some(&window), &[primary()], Some(&primary()), FRAME, SIZES),
            placement(Some((452, 146)), 1000.0, 700.0, true, Some(1.0)),
        );
    }

    #[test]
    fn place_11_a_window_saved_on_a_150_percent_monitor_beside_a_100_percent_primary_stays_with_its_logical_size(
    ) {
        // A 4K monitor at 150% to the right, less its taskbar: 2560×1392 logical pixels.
        let right = monitor(1920, 0, 3840, 2088, 1.5);
        let window = saved(2400, 150, 1200.0, 800.0, 1.5, false);
        assert_placed(
            place(
                Some(&window),
                &[primary(), right],
                Some(&primary()),
                FRAME,
                SIZES,
            ),
            placement(Some((2400, 150)), 1200.0, 800.0, false, Some(1.5)),
        );
        // With that monitor gone, the same logical size on the primary: 1216×839 with the frame.
        assert_placed(
            place(Some(&window), &[primary()], Some(&primary()), FRAME, SIZES),
            placement(Some((352, 96)), 1200.0, 800.0, false, Some(1.0)),
        );
    }

    #[test]
    fn place_11_the_title_strip_s_reach_is_counted_in_the_monitor_s_logical_pixels() {
        // On the 150% monitor, 120 × 16 logical pixels are 180 × 24 physical ones.
        let right = monitor(1920, 0, 3840, 2088, 1.5);
        let monitors = [primary(), right];
        let at = |x: i32, y: i32| {
            place(
                Some(&saved(x, y, 1200.0, 800.0, 1.5, false)),
                &monitors,
                Some(&primary()),
                FRAME,
                SIZES,
            )
        };
        let centred = placement(Some((352, 96)), 1200.0, 800.0, false, Some(1.0));
        // Off the monitor's right edge (5760): the strip starts 12 px into the window.
        assert_placed(
            at(5568, 150),
            placement(Some((5568, 150)), 1200.0, 800.0, false, Some(1.5)),
        );
        assert_placed(at(5569, 150), centred);
        // Above its top edge: the strip is 48 px tall.
        assert_placed(
            at(2400, -24),
            placement(Some((2400, -24)), 1200.0, 800.0, false, Some(1.5)),
        );
        assert_placed(at(2400, -25), centred);
    }

    #[test]
    fn place_12_a_work_area_smaller_than_the_minimum_gets_the_minimum_at_its_top_left() {
        // 1024×600 at 150% with a 48 px taskbar at the top: 682.7×368 logical pixels.
        let tiny = monitor(0, 48, 1024, 552, 1.5);
        assert_placed(
            place(None, &[tiny], Some(&tiny), FRAME, SIZES),
            placement(Some((0, 48)), 768.0, 520.0, true, Some(1.5)),
        );
        let away = saved(5000, 100, 1000.0, 700.0, 1.0, false);
        assert_placed(
            place(Some(&away), &[tiny], Some(&tiny), FRAME, SIZES),
            placement(Some((0, 48)), 768.0, 520.0, false, Some(1.5)),
        );
        // Kept where it was, its size is still at least the minimum.
        let kept = saved(10, 60, 1000.0, 700.0, 1.5, false);
        assert_placed(
            place(Some(&kept), &[tiny], Some(&tiny), FRAME, SIZES),
            placement(Some((10, 60)), 768.0, 520.0, false, Some(1.5)),
        );
    }

    #[test]
    fn place_centres_along_an_axis_that_fits_and_starts_along_one_that_does_not() {
        // 1024×552 at 100%: 1000 wide fits (1016 with the frame), 520 tall does not (559).
        let short = monitor(0, 48, 1024, 552, 1.0);
        let away = saved(5000, 100, 1000.0, 700.0, 1.0, false);
        assert_placed(
            place(Some(&away), &[short], Some(&short), FRAME, SIZES),
            placement(Some((4, 48)), 1000.0, 520.0, false, Some(1.0)),
        );
    }

    #[test]
    fn a_monitor_s_meaningless_scale_counts_as_1_and_never_stops_the_placement() {
        for reported in [1.0, 1.25, 1.5, 2.0, 0.5, 8.0] {
            assert_eq!(monitor_scale(reported), reported);
        }
        for reported in [0.0, -1.0, 0.25, 9.0, f64::NAN, f64::INFINITY, 1e-310] {
            assert_eq!(monitor_scale(reported), 1.0, "{reported}");
        }
        // place itself does not panic on one: a pure function of whatever it is given.
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let odd = monitor(0, 0, 1920, 1032, scale);
            let window = saved(100, 80, 1000.0, 700.0, 1.0, false);
            for saved in [None, Some(&window)] {
                let placed = place(saved, &[odd], Some(&odd), FRAME, SIZES);
                assert!(placed.size.width >= MINIMUM.width, "{placed:?}");
                assert!(placed.size.height >= MINIMUM.height, "{placed:?}");
            }
        }
    }

    #[test]
    fn the_seed_is_the_placement_or_the_window_s_own_position_and_scale() {
        let placed = placement(Some((232, 46)), 1440.0, 900.0, false, Some(1.25));
        assert_eq!(
            placed.seed(PhysicalPosition::new(1, 2), 2.0),
            saved(232, 46, 1440.0, 900.0, 1.25, false)
        );
        let unplaced = placement(None, 1000.0, 700.0, true, None);
        assert_eq!(
            unplaced.seed(PhysicalPosition::new(240, 90), 2.0),
            saved(240, 90, 1000.0, 700.0, 2.0, true)
        );
    }

    #[test]
    fn the_frame_is_the_outer_size_less_the_inner_size_in_logical_pixels() {
        let frame = |outer: (u32, u32), inner: (u32, u32), scale: f64| {
            let frame = frame_of(outer.into(), inner.into(), scale);
            (frame.width, frame.height)
        };
        assert_eq!(frame((1456, 939), (1440, 900), 1.0), (16.0, 39.0));
        assert_eq!(frame((2184, 1410), (2160, 1350), 1.5), (16.0, 40.0));
        assert_eq!(frame((1440, 900), (1440, 900), 1.0), (0.0, 0.0));
        assert_eq!(frame((800, 600), (1440, 900), 1.0), (0.0, 0.0));
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert_eq!(frame((1456, 939), (1440, 900), scale), (0.0, 0.0));
        }
    }

    #[test]
    fn the_sizes_are_the_main_window_s_configured_ones() {
        let window = WindowConfig {
            width: 1440.0,
            height: 900.0,
            min_width: Some(768.0),
            min_height: Some(520.0),
            ..WindowConfig::default()
        };
        assert_eq!(Sizes::of(&window), SIZES);
        let unbounded = WindowConfig::default();
        assert_eq!(Sizes::of(&unbounded).minimum, LogicalSize::new(0.0, 0.0));
    }

    // ---- snapshots ----

    #[test]
    fn a_minimised_window_is_ignored() {
        let recorded = saved(200, 150, 1000.0, 700.0, 1.0, true);
        let minimised = Snapshot {
            minimized: true,
            ..shot(-32_000, -32_000, 160, 28, 1.0)
        };
        assert_eq!(fold(recorded, &minimised), recorded);
        // Minimised where it was (as GTK reports an iconified window): ignored all the same.
        let iconified = Snapshot {
            minimized: true,
            ..shot(300, 200, 1100, 760, 1.0)
        };
        assert_eq!(fold(recorded, &iconified), recorded);
        // Windows' minimised position with the flag not (yet) set: ignored too.
        assert_eq!(
            fold(recorded, &shot(-32_000, -32_000, 160, 28, 1.0)),
            recorded
        );
    }

    #[test]
    fn a_maximised_window_keeps_the_last_normal_bounds() {
        let recorded = saved(200, 150, 1000.0, 700.0, 1.0, false);
        // Maximised on 1920×1032: Windows puts the outer rectangle 8 px past each edge.
        let maximised = Snapshot {
            maximized: true,
            ..shot(-8, -8, 1920, 1009, 1.0)
        };
        assert_eq!(
            fold(recorded, &maximised),
            saved(200, 150, 1000.0, 700.0, 1.0, true)
        );
    }

    #[test]
    fn a_normal_window_gives_its_bounds() {
        let recorded = saved(200, 150, 1000.0, 700.0, 1.0, true);
        assert_eq!(
            fold(recorded, &shot(2400, 150, 1800, 1200, 1.5)),
            saved(2400, 150, 1200.0, 800.0, 1.5, false)
        );
    }

    #[test]
    fn bounds_the_file_could_not_hold_are_ignored() {
        let recorded = saved(200, 150, 1000.0, 700.0, 1.0, false);
        for unusable in [
            shot(100_001, 150, 1000, 700, 1.0),
            shot(200, -100_001, 1000, 700, 1.0),
            shot(200, 150, 0, 700, 1.0),
            shot(200, 150, 1000, 0, 1.0),
            shot(200, 150, 1000, 700, 0.0),
            shot(200, 150, 1000, 700, f64::NAN),
            shot(200, 150, 1000, 700, 9.0),
        ] {
            assert_eq!(fold(recorded, &unusable), recorded, "{unusable:?}");
        }
    }

    // ---- the recorder ----

    #[test]
    fn nothing_is_recorded_before_the_first_show() {
        let scratch = Scratch::new("before-show");
        let (recorder, changes) = Recorder::new(Some(scratch.0.clone()));
        recorder.changed();
        recorder.placed(saved(232, 46, 1440.0, 900.0, 1.0, false));
        // Placed while hidden: its own moves, and snapshots, are not the member's.
        recorder.changed();
        recorder.record(&shot(0, 0, 800, 600, 1.0));
        recorder.save().unwrap();
        assert_eq!(recorder.recorded(), None);
        assert!(changes.try_recv().is_err(), "the writer is not woken");
        assert!(!scratch.file().exists(), "nothing is written");
    }

    #[test]
    fn from_the_first_show_the_placement_is_recorded_then_each_snapshot() {
        let scratch = Scratch::new("recording");
        let (recorder, changes) = Recorder::new(Some(scratch.0.clone()));
        let seed = saved(232, 46, 1440.0, 900.0, 1.0, false);
        recorder.placed(seed);
        recorder.placed(saved(0, 0, 800.0, 600.0, 1.0, false));
        recorder.start();
        assert_eq!(recorder.recorded(), Some(seed), "placed once");
        recorder.changed();
        recorder.changed();
        assert_eq!(
            changes.try_iter().count(),
            2,
            "each change wakes the writer"
        );
        // Moved and resized, then maximised, then minimised, then closed.
        recorder.record(&shot(300, 200, 1100, 760, 1.0));
        recorder.record(&Snapshot {
            maximized: true,
            ..shot(-8, -8, 1920, 1009, 1.0)
        });
        recorder.record(&Snapshot {
            minimized: true,
            ..shot(-32_000, -32_000, 160, 28, 1.0)
        });
        recorder.start();
        let expected = saved(300, 200, 1100.0, 760.0, 1.0, true);
        assert_eq!(recorder.recorded(), Some(expected), "started once");
        recorder.save().unwrap();
        assert_eq!(read(&scratch.0, MINIMUM), Some(expected));
    }

    #[test]
    fn a_window_shown_before_it_is_placed_records_from_its_placement() {
        let scratch = Scratch::new("shown-first");
        let (recorder, changes) = Recorder::new(Some(scratch.0.clone()));
        recorder.start();
        recorder.changed();
        recorder.record(&shot(0, 0, 800, 600, 1.0));
        assert_eq!(recorder.recorded(), None);
        assert!(changes.try_recv().is_err());
        let seed = saved(232, 46, 1440.0, 900.0, 1.0, false);
        recorder.placed(seed);
        assert_eq!(recorder.recorded(), Some(seed));
        recorder.changed();
        assert!(changes.try_recv().is_ok());
    }

    #[test]
    fn without_a_data_folder_nothing_is_recorded_or_written() {
        let (recorder, changes) = Recorder::new(None);
        recorder.placed(saved(232, 46, 1440.0, 900.0, 1.0, false));
        recorder.start();
        recorder.changed();
        recorder.record(&shot(300, 200, 1100, 760, 1.0));
        assert_eq!(recorder.recorded(), None);
        assert!(changes.try_recv().is_err());
        assert!(recorder.save().is_ok());
    }

    /// An error as the race test counts it: its kind, and the system's own code where it has one
    /// (Windows' sharing violation, for one, has no kind of its own).
    fn described(error: &std::io::Error) -> String {
        match error.raw_os_error() {
            Some(code) => format!("{:?} (OS error {code})", error.kind()),
            None => format!("{:?}", error.kind()),
        }
    }

    #[test]
    fn saves_from_several_threads_never_interleave_and_the_last_holds_the_latest() {
        // The writer thread's flush, a close on the main thread and update_install's save on an
        // async worker can save at the same moment, through one recorder and one temporary file.
        // Each save holds the file's lock, and takes what has been recorded once it holds it: every
        // save succeeds, a reader never finds half a save, and once the saves are over the file
        // holds what was recorded last. Without the lock, one save truncates or renames away
        // another's temporary file; with what it writes taken before the lock, an older window can
        // be written last.
        const THREADS: u32 = 4;
        const ROUNDS: u32 = 100;
        const SAVES: u32 = 2;
        // A read that found the file with no save in it, as the reader counts it.
        const NO_SAVE: &str = "no save in the file";
        // A window of each save's own: thread t's save n records (1000t + n, 80), 1000+t × 700+n.
        let window = |thread: u32, save: u32| {
            let x = i32::try_from(thread * 1000 + save).unwrap();
            (x, 1000 + thread, 700 + save)
        };
        let scratch = Scratch::new("overlapping");
        let (recorder, _changes) = Recorder::new(Some(scratch.0.clone()));
        recorder.placed(saved(232, 46, 1440.0, 900.0, 1.0, false));
        recorder.start();
        recorder.save().unwrap();
        let recorder = Arc::new(recorder);
        let saving = Arc::new(AtomicBool::new(true));
        let reader = {
            let (file, saving) = (scratch.file(), Arc::clone(&saving));
            std::thread::spawn(move || {
                // `read`'s own work, keeping why a read found no save (its last error, or none for
                // a file that is no save), and every error met on the way, those a new attempt got
                // past included: a failure then says what the system answered.
                let (mut reads, mut misses, mut errors) = (0_u32, BTreeMap::new(), BTreeMap::new());
                while saving.load(Ordering::Acquire) {
                    reads += 1;
                    let found = read_with(&file, MINIMUM, |path| {
                        read_bytes(path).inspect_err(|error| {
                            *errors.entry(described(error)).or_insert(0_u32) += 1;
                        })
                    });
                    let missed = match found {
                        Ok(Some(_)) => continue,
                        Ok(None) => NO_SAVE.to_owned(),
                        Err(error) => described(&error),
                    };
                    *misses.entry(missed).or_insert(0_u32) += 1;
                }
                (reads, misses, errors)
            })
        };
        let (mut failed, mut stale) = (Vec::new(), Vec::new());
        for round in 0..ROUNDS {
            let start = Arc::new(Barrier::new(THREADS as usize));
            let savers: Vec<_> = (0..THREADS)
                .map(|thread| {
                    let (recorder, start) = (Arc::clone(&recorder), Arc::clone(&start));
                    std::thread::spawn(move || {
                        start.wait();
                        let mut failed = Vec::new();
                        for save in round * SAVES..(round + 1) * SAVES {
                            let (x, width, height) = window(thread, save);
                            recorder.record(&shot(x, 80, width, height, 1.0));
                            if let Err(error) = recorder.save() {
                                failed.push(error.to_string());
                            }
                        }
                        failed
                    })
                })
                .collect();
            for saver in savers {
                // A saver that panicked counts as failed, and the reader is still stopped.
                failed.extend(saver.join().unwrap_or_else(|_| vec!["panicked".to_owned()]));
            }
            // The round's saves are over: the file holds what was recorded last.
            let (found, latest) = (read(&scratch.0, MINIMUM), recorder.recorded());
            if found != latest {
                stale.push((round, found, latest));
            }
        }
        saving.store(false, Ordering::Release);
        let (reads, misses, errors) = reader.join().unwrap();
        assert!(
            failed.is_empty(),
            "{} of {} saves failed, the first: {:?}",
            failed.len(),
            THREADS * ROUNDS * SAVES,
            failed.first()
        );
        // A read that found the file with no save in it found half a save, or a damaged file:
        // never, on any platform.
        let damaged = misses.get(NO_SAVE).copied().unwrap_or(0);
        assert_eq!(
            damaged, 0,
            "half a save found in {damaged} of {reads} reads; every error met: {errors:?}"
        );
        // A read whose every attempt failed found the file's name empty, or refused, for longer
        // than the 37 ms it waits (ADR 0028). Where a rename replaces the file in one step, as on
        // Linux, never. On Windows one absence can outlast the 37 ms: Desktop runs 50486773444,
        // 50508150298 and 50540972661 each missed 1 read (of 176,168, 218,430 and 152,926), where
        // NotFound not tried again missed 5,015 of 202,251 (run 50456332747). Production never
        // reads beside a save (the instance lock), so on Windows one read in 10,000 may miss
        // (ADR 0029).
        let absent: u32 = misses.values().sum::<u32>() - damaged;
        let allowed = if cfg!(windows) { reads / 10_000 } else { 0 };
        assert!(
            absent <= allowed,
            "no save found in {absent} of {reads} reads, {allowed} allowed; the misses, by their \
             last error: {misses:?}; every error met, tried again or not: {errors:?}"
        );
        assert!(
            stale.is_empty(),
            "after {} of {ROUNDS} rounds the file did not hold the latest, the first: {:?}",
            stale.len(),
            stale.first()
        );
        // What was recorded last is one thread's last window.
        let last_of = |thread: u32| {
            let (x, width, height) = window(thread, ROUNDS * SAVES - 1);
            Some(saved(x, 80, width.into(), height.into(), 1.0, false))
        };
        let latest = recorder.recorded();
        assert!(
            (0..THREADS).any(|thread| latest == last_of(thread)),
            "{latest:?}"
        );
        assert!(!scratch.0.join(TEMPORARY_FILE).exists());
    }

    #[test]
    fn a_save_waits_for_the_one_writing_and_then_writes_what_is_recorded_by_then() {
        // The test holds the file's lock, as a save that is writing does. Another save waits for
        // it, and then writes what has been recorded by the time it holds the lock, not what was
        // recorded when it began to wait.
        let scratch = Scratch::new("waiting");
        let (recorder, _changes) = Recorder::new(Some(scratch.0.clone()));
        recorder.placed(saved(232, 46, 1440.0, 900.0, 1.0, false));
        recorder.start();
        let recorder = Arc::new(recorder);
        let writing = recorder.file.lock().unwrap();
        recorder.record(&shot(300, 200, 1100, 760, 1.0));
        let waiting = {
            let recorder = Arc::clone(&recorder);
            std::thread::spawn(move || recorder.save())
        };
        // Time for the waiting save to reach the lock (and to read the recorder, were it to read
        // it before the lock). Nothing is written meanwhile.
        std::thread::sleep(Duration::from_millis(200));
        assert!(
            !scratch.file().exists(),
            "written while another save held the lock"
        );
        recorder.record(&shot(500, 300, 1200, 800, 1.0));
        drop(writing);
        waiting.join().unwrap().unwrap();
        let latest = saved(500, 300, 1200.0, 800.0, 1.0, false);
        assert_eq!(read(&scratch.0, MINIMUM), Some(latest));
    }

    // ---- the writer ----

    #[test]
    fn a_burst_of_changes_is_written_once_when_it_has_been_quiet() {
        let quiet = Duration::from_millis(50);
        let (changes, received) = mpsc::channel();
        for _ in 0..10 {
            changes.send(()).unwrap();
        }
        let (flushed, flushes) = mpsc::channel();
        let started = Instant::now();
        let writer = std::thread::spawn(move || {
            debounce(&received, quiet, || flushed.send(Instant::now()).unwrap())
        });
        let first = flushes
            .recv_timeout(Duration::from_secs(30))
            .expect("the burst is written");
        assert!(first - started >= quiet, "only once it has been quiet");
        assert!(
            flushes.recv_timeout(quiet * 4).is_err(),
            "the burst is written once"
        );
        changes.send(()).unwrap();
        flushes
            .recv_timeout(Duration::from_secs(30))
            .expect("a later change is written again");
        drop(changes);
        writer.join().unwrap();
        assert!(flushes.try_recv().is_err());
    }

    #[test]
    fn a_burst_in_progress_is_written_when_the_changes_end() {
        let (changes, received) = mpsc::channel();
        changes.send(()).unwrap();
        changes.send(()).unwrap();
        drop(changes);
        let mut flushed = 0;
        // No quiet to wait for once every sender is gone.
        debounce(&received, Duration::from_secs(3600), || flushed += 1);
        assert_eq!(flushed, 1);
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    //! What placing the window while it is hidden relies on, with hidden windows of the tests' own
    //! that are never shown: Windows reports a hidden window's outer rectangle and client area, so
    //! its frame is measured before it is shown; a hidden window can be placed anywhere, left of the
    //! primary monitor included, without being shown; and a hidden window marked maximised as tao
    //! marks it keeps the restore rectangle `apply` gives back to it.
    use super::*;
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        AdjustWindowRectEx, CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect,
        GetWindowLongW, GetWindowRect, IsWindowVisible, IsZoomed, RegisterClassW, SetWindowLongW,
        SetWindowPos, UnregisterClassW, GWL_STYLE, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SWP_NOZORDER, WNDCLASSW, WS_MAXIMIZE, WS_OVERLAPPEDWINDOW,
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// A hidden top-level window with a title bar and borders, as the main window is while it is
    /// placed, of a class of its own. Destroyed, with its class, when dropped.
    struct HiddenWindow {
        class: Vec<u16>,
        window: HWND,
    }

    impl HiddenWindow {
        fn new(test: &str, x: i32, y: i32, width: i32, height: i32) -> Self {
            let class = wide(&format!(
                "app.uniiverse.desktop.window-state-test.{}.{test}",
                std::process::id()
            ));
            // SAFETY: the class name outlives the window and its class (both go in drop); the
            // window procedure is the system's default; the window has no parent, menu or data.
            unsafe {
                let module = GetModuleHandleW(std::ptr::null());
                let registration = WNDCLASSW {
                    lpfnWndProc: Some(DefWindowProcW),
                    hInstance: module,
                    lpszClassName: class.as_ptr(),
                    ..Default::default()
                };
                assert_ne!(RegisterClassW(&registration), 0, "the class is registered");
                // No WS_VISIBLE: the window is made hidden, and nothing here shows it.
                let window = CreateWindowExW(
                    0,
                    class.as_ptr(),
                    std::ptr::null(),
                    WS_OVERLAPPEDWINDOW,
                    x,
                    y,
                    width,
                    height,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    module,
                    std::ptr::null(),
                );
                assert!(!window.is_null(), "the window is made");
                Self { class, window }
            }
        }

        /// Its outer rectangle, as tao's outer position and outer size read it.
        fn outer(&self) -> RECT {
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            // SAFETY: the window is this test's own and still exists; the rectangle is ours.
            assert_ne!(unsafe { GetWindowRect(self.window, &mut rect) }, 0);
            rect
        }

        /// Its client area, as tao's inner size reads it.
        fn inner(&self) -> RECT {
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            // SAFETY: as in outer.
            assert_ne!(unsafe { GetClientRect(self.window, &mut rect) }, 0);
            rect
        }

        fn visible(&self) -> bool {
            // SAFETY: the window is this test's own, and still exists.
            unsafe { IsWindowVisible(self.window) != 0 }
        }
    }

    impl Drop for HiddenWindow {
        fn drop(&mut self) {
            // SAFETY: the window and its class are this test's own, made on this thread.
            unsafe {
                DestroyWindow(self.window);
                UnregisterClassW(self.class.as_ptr(), GetModuleHandleW(std::ptr::null()));
            }
        }
    }

    fn size(rect: &RECT) -> PhysicalSize<u32> {
        PhysicalSize::new(
            u32::try_from(rect.right - rect.left).unwrap(),
            u32::try_from(rect.bottom - rect.top).unwrap(),
        )
    }

    #[test]
    fn a_hidden_window_reports_its_frame_before_it_is_shown() {
        let window = HiddenWindow::new("frame", 100, 80, 416, 340);
        let outer = window.outer();
        assert_eq!((outer.left, outer.top), (100, 80));
        let frame = frame_of(size(&outer), size(&window.inner()), 1.0);
        // The frame Windows gives the style, which tao adds to an inner size it is asked for: the
        // title bar and the borders (Windows' invisible resize borders included).
        let mut adjusted = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        // SAFETY: the rectangle is ours; the style is the window's.
        assert_ne!(
            unsafe { AdjustWindowRectEx(&mut adjusted, WS_OVERLAPPEDWINDOW, 0, 0) },
            0
        );
        let expected = size(&adjusted);
        // Within a pixel: the test process is not DPI-aware, so on a scaled display Windows
        // converts both rectangles for it, rounding each.
        let close = |measured: f64, adjusted: u32| (measured - f64::from(adjusted)).abs() <= 1.0;
        assert!(
            close(frame.width, expected.width) && close(frame.height, expected.height),
            "{frame:?} against {expected:?}"
        );
        assert!(frame.width > 0.0 && frame.height > frame.width, "{frame:?}");
        assert!(!window.visible(), "measuring it does not show it");
    }

    #[test]
    fn a_hidden_window_is_placed_left_of_the_primary_monitor_without_being_shown() {
        let window = HiddenWindow::new("placed", 0, 0, 416, 340);
        // As tao places a window: its outer position, keeping its size, order and activation.
        // SAFETY: the window is this test's own and still exists.
        let placed = unsafe {
            SetWindowPos(
                window.window,
                std::ptr::null_mut(),
                -1712,
                96,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            )
        };
        assert_ne!(placed, 0);
        let outer = window.outer();
        assert_eq!((outer.left, outer.top), (-1712, 96));
        assert_eq!(size(&outer), PhysicalSize::new(416, 340));
        assert!(!window.visible(), "placing it does not show it");
    }

    /// As tao marks a hidden window maximised (its apply_diff, when the window is not visible): the
    /// style alone, then the frame refreshed, without moving, sizing, ordering or activating it.
    fn mark_maximised_as_tao_does(window: HWND) {
        // SAFETY: the window is the test's own and still exists.
        unsafe {
            let style = GetWindowLongW(window, GWL_STYLE) as u32;
            SetWindowLongW(window, GWL_STYLE, (style | WS_MAXIMIZE) as i32);
            SetWindowPos(
                window,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | SWP_FRAMECHANGED | SWP_NOACTIVATE,
            );
        }
    }

    fn edges(rect: &RECT) -> (i32, i32, i32, i32) {
        (rect.left, rect.top, rect.right, rect.bottom)
    }

    #[test]
    fn a_hidden_window_s_restore_rectangle_is_where_it_was_placed() {
        let window = HiddenWindow::new("normal-bounds", 0, 0, 416, 340);
        // SAFETY: the window is this test's own and still exists.
        let placed = unsafe {
            SetWindowPos(
                window.window,
                std::ptr::null_mut(),
                40,
                30,
                500,
                400,
                SWP_NOZORDER | SWP_NOACTIVATE,
            )
        };
        assert_ne!(placed, 0);
        let normal = system::restore_rectangle(window.window).expect("Windows reports it");
        assert_eq!(size(&normal), PhysicalSize::new(500, 400));
        assert!(!window.visible(), "reading it does not show it");
    }

    /// `apply`'s steps for a maximised placement, with this test's window in tao's place: placed
    /// while hidden, its bounds read, marked maximised by its style as tao marks it, and the bounds
    /// given back. Windows run 48666020174 showed the main window restorable to where it was made
    /// without the last step.
    #[test]
    fn a_hidden_window_marked_maximised_keeps_the_bounds_it_was_placed_at() {
        let window = HiddenWindow::new("keep-normal-bounds", 0, 0, 416, 340);
        // Where the window was made, taken by Windows as its restore rectangle.
        let made = system::restore_rectangle(window.window).expect("Windows reports it");
        // SAFETY: the window is this test's own and still exists.
        let placed = unsafe {
            SetWindowPos(
                window.window,
                std::ptr::null_mut(),
                made.left + 40,
                made.top + 30,
                500,
                400,
                SWP_NOZORDER | SWP_NOACTIVATE,
            )
        };
        assert_ne!(placed, 0);
        let normal = system::restore_rectangle(window.window).expect("Windows reports it");
        assert_eq!(size(&normal), PhysicalSize::new(500, 400));
        mark_maximised_as_tao_does(window.window);
        assert!(system::set_restore_rectangle(window.window, normal));
        let kept = system::restore_rectangle(window.window).expect("Windows reports it");
        assert_eq!(edges(&kept), edges(&normal));
        // SAFETY: the window is this test's own and still exists.
        assert_ne!(
            unsafe { IsZoomed(window.window) },
            0,
            "still marked maximised"
        );
        assert!(!window.visible(), "giving it back does not show it");
    }
}
