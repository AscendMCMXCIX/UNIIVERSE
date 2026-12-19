// No console window behind the app in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // First, before any thread starts: the process looks for DLLs in System32 and its own folder
    // only, never in the working folder or on PATH (K17; encryption-gate.md §1.5). Whether it took
    // effect is kept for the protection reader's log.
    uniiverse_desktop::protection::harden_dll_search();
    uniiverse_desktop::run();
}
