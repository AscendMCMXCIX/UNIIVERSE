// No console window behind the app in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // First, before any thread starts: the process looks for DLLs in System32 and its own folder
    // only, never in the working folder or on PATH (K17; encryption-gate.md §1.5). Whether it took
    // effect is kept for the protection reader's log.
    uniiverse_desktop::protection::harden_dll_search();
    // Then, still before any thread starts: the variables that could change where WebView2 runs or
    // what it is told leave the process's environment, each logged as a boolean (8ab;
    // encryption-gate.md §3.2). WEBVIEW2_USER_DATA_FOLDER stays, for the folder check.
    let removed = uniiverse_desktop::webview_env::remove_process_overrides();
    uniiverse_desktop::web_folder::note(&removed.line());
    uniiverse_desktop::run();
}
