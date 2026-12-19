// The native check's view of the app's window on Windows (scripts/native-check.mjs and
// scripts/native-check-win32.mjs). A console tool that the check compiles when it starts, with the
// C# compiler of the .NET Framework that every Windows has (csc.exe, so C# 5: no newer syntax here).
// It reads, moves and closes the app's own top-level window through Win32, launches the app for the
// checks that watch its window appear, reads whether the app's session credential is there and
// deletes it, and prints one line of JSON per call.
//
// It touches only what the check names: the process of the app it launched or found by its
// executable, that process's top-level windows of the app's class (the build's identifier, which
// the shell gives its window: src-tauri/src/instance.rs), and the app's session credential by its
// target (src-tauri/src/secure.rs), whose value it never reads out. Coordinates are physical
// pixels: the tool asks to be per-monitor DPI aware, as the app is, so Windows does not scale what
// it reads.
//
// A process is named to it by its id and its creation time, <pid>:<created> (a FILETIME, as
// `processes` and `snapshot` give it): Windows reuses ids, so an id alone can name another process
// by the time it is used.
//
//   native-check-win32.exe windows <pid> <class>          the process's windows of that class
//                                                          (pid 0: any process's)
//   native-check-win32.exe watch <exe> <class> <ms> <poll> launches <exe>, watches its window appear;
//                                                          the app is left running, holding none of
//                                                          this tool's handles
//   native-check-win32.exe set-rect <pid> <class> <x> <y> <width> <height> [close]
//                                                          restores the window if maximised or
//                                                          minimised, sets its outer rectangle, and
//                                                          with "close" asks it to close at once
//   native-check-win32.exe close <pid> <class> <ms>        asks the window to close (WM_CLOSE)
//   native-check-win32.exe monitors                        each monitor, its work area and its DPI
//   native-check-win32.exe processes <exe>                 the running processes of that executable
//   native-check-win32.exe snapshot <exe>                  every process: its parent, its creation
//                                                          time and its image's file name
//   native-check-win32.exe wait-exit <ms> <pid>:<created>...
//                                                          waits until none of them runs
//   native-check-win32.exe end <exe> <ms> <pid>:<created>...
//                                                          ends those still running as themselves
//                                                          that run <exe> or WebView2, and waits
//   native-check-win32.exe cred-read <target>              whether Credential Manager holds a
//                                                          generic credential of that target: a
//                                                          boolean, never its value
//   native-check-win32.exe cred-delete <target>            deletes it from outside the app (N13:
//                                                          behind the app's back)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class NativeCheckWin32
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct WINDOWPLACEMENT
    {
        public int length;
        public int flags;
        public int showCmd;
        public POINT ptMinPosition;
        public POINT ptMaxPosition;
        public RECT rcNormalPosition;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct PROCESSENTRY32W
    {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFOW
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    public delegate bool MonitorEnumProc(IntPtr monitor, IntPtr hdc, ref RECT rect, IntPtr data);

    [DllImport("user32.dll")]
    static extern bool EnumWindows(EnumWindowsProc proc, IntPtr lParam);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")]
    static extern bool GetClientRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")]
    static extern bool GetWindowPlacement(IntPtr hwnd, ref WINDOWPLACEMENT placement);
    [DllImport("user32.dll")]
    static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorEnumProc proc, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool GetMonitorInfoW(IntPtr monitor, ref MONITORINFO info);
    [DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")]
    static extern bool PostMessageW(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("shcore.dll")]
    static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint dpiX, out uint dpiY);
    [DllImport("dwmapi.dll")]
    static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT value, int size);
    [DllImport("kernel32.dll")]
    static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32W entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32W entry);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")]
    static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref uint size);
    [DllImport("kernel32.dll")]
    static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(string applicationName, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint creationFlags, IntPtr environment, string currentDirectory, ref STARTUPINFOW startupInfo, out PROCESS_INFORMATION processInformation);
    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")]
    static extern bool GetProcessTimes(IntPtr process, out long creation, out long exit, out long kernel, out long user);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredDeleteW(string target, uint type, uint flags);
    [DllImport("advapi32.dll")]
    static extern void CredFree(IntPtr buffer);

    const uint SWP_NOZORDER = 0x0004;
    const uint SWP_NOACTIVATE = 0x0010;
    const int SW_SHOWNOACTIVATE = 4;
    const int SW_RESTORE = 9;
    const uint WM_CLOSE = 0x0010;
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    const uint TH32CS_SNAPPROCESS = 0x00000002;
    const uint PROCESS_TERMINATE = 0x0001;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const uint SYNCHRONIZE = 0x00100000;
    const uint STILL_ACTIVE = 259;
    const int ERROR_INVALID_PARAMETER = 87;
    /// The type of the app's credentials (windows-native-keyring-store writes generic ones).
    const uint CRED_TYPE_GENERIC = 1;
    /// The image of WebView2's processes, which the app starts (its browser process) and they start in turn.
    const string WEBVIEW2_IMAGE = "msedgewebview2.exe";

    public static int Main(string[] args)
    {
        try
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: physical pixels, as the app has them.
                SetThreadDpiAwarenessContext(new IntPtr(-4));
            }
            catch (EntryPointNotFoundException)
            {
                // Windows before 10 1607: coordinates are physical at 100% anyway.
            }
            string command = args.Length > 0 ? args[0] : "";
            string json;
            if (command == "windows") json = WindowsJson(UInt(args[1]), args[2]);
            else if (command == "watch") json = Watch(args[1], args[2], Int(args[3]), Int(args[4]));
            else if (command == "set-rect") json = SetRect(UInt(args[1]), args[2], Int(args[3]), Int(args[4]), Int(args[5]), Int(args[6]), args.Length > 7 && args[7] == "close");
            else if (command == "close") json = Close(UInt(args[1]), args[2], Int(args[3]));
            else if (command == "monitors") json = Monitors();
            else if (command == "processes") json = Processes(args[1]);
            else if (command == "snapshot") json = SnapshotJson(args[1]);
            else if (command == "wait-exit") json = WaitExit(Int(args[1]), args, 2);
            else if (command == "end") json = End(args[1], Int(args[2]), args, 3);
            else if (command == "cred-read") json = CredRead(args[1]);
            else if (command == "cred-delete") json = CredDelete(args[1]);
            else throw new ArgumentException("unknown command '" + command + "'");
            Console.Out.WriteLine(json);
            return 0;
        }
        catch (Exception error)
        {
            Console.Out.WriteLine("{\"error\":" + Str(error.GetType().Name + ": " + error.Message) + "}");
            return 1;
        }
    }

    // ---- The session's credentials: present or not, and deleted; never a value ----

    /// Whether Credential Manager holds a generic credential of `target`; the error code when not
    /// (1168, ERROR_NOT_FOUND, when there is none).
    static string CredRead(string target)
    {
        IntPtr credential;
        if (CredReadW(target, CRED_TYPE_GENERIC, 0, out credential))
        {
            CredFree(credential);
            return "{\"present\":true}";
        }
        int code = Marshal.GetLastWin32Error();
        return "{\"present\":false,\"code\":" + code.ToString(CultureInfo.InvariantCulture) + "}";
    }

    /// Deletes the generic credential of `target`: whether it did, and the error code when not.
    static string CredDelete(string target)
    {
        if (CredDeleteW(target, CRED_TYPE_GENERIC, 0)) return "{\"deleted\":true}";
        int code = Marshal.GetLastWin32Error();
        return "{\"deleted\":false,\"code\":" + code.ToString(CultureInfo.InvariantCulture) + "}";
    }

    // ---- The app's windows ----

    static string ClassOf(IntPtr hwnd)
    {
        StringBuilder name = new StringBuilder(256);
        GetClassNameW(hwnd, name, name.Capacity);
        return name.ToString();
    }

    static string TitleOf(IntPtr hwnd)
    {
        StringBuilder text = new StringBuilder(512);
        GetWindowTextW(hwnd, text, text.Capacity);
        return text.ToString();
    }

    /// The top-level windows of process `pid` (0: of any process) whose class is `cls`.
    static List<IntPtr> TopLevel(uint pid, string cls)
    {
        List<IntPtr> found = new List<IntPtr>();
        EnumWindowsProc visit = delegate (IntPtr hwnd, IntPtr lParam)
        {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if ((pid == 0 || owner == pid) && ClassOf(hwnd) == cls) found.Add(hwnd);
            return true;
        };
        EnumWindows(visit, IntPtr.Zero);
        GC.KeepAlive(visit);
        return found;
    }

    static IntPtr One(uint pid, string cls)
    {
        List<IntPtr> found = TopLevel(pid, cls);
        if (found.Count == 0) throw new InvalidOperationException("process " + pid + " has no window of class " + cls);
        return found[0];
    }

    /// A window as Win32 has it: its outer rectangle (GetWindowRect, what tao calls the outer position
    /// and size), its client area (tao's inner size), the visible frame DWM draws, its normal bounds
    /// (in workspace coordinates), its state and its DPI.
    static string Describe(IntPtr hwnd)
    {
        RECT rect;
        GetWindowRect(hwnd, out rect);
        RECT client;
        GetClientRect(hwnd, out client);
        RECT frame;
        bool framed = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out frame, Marshal.SizeOf(typeof(RECT))) == 0;
        WINDOWPLACEMENT placement = new WINDOWPLACEMENT();
        placement.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
        bool placed = GetWindowPlacement(hwnd, ref placement);
        uint dpi = 96;
        try
        {
            dpi = GetDpiForWindow(hwnd);
        }
        catch (EntryPointNotFoundException)
        {
        }
        uint owner;
        GetWindowThreadProcessId(hwnd, out owner);
        return "{\"hwnd\":" + Long(hwnd.ToInt64())
            + ",\"pid\":" + Long(owner)
            + ",\"visible\":" + Bool(IsWindowVisible(hwnd))
            + ",\"iconic\":" + Bool(IsIconic(hwnd))
            + ",\"zoomed\":" + Bool(IsZoomed(hwnd))
            + ",\"title\":" + Str(TitleOf(hwnd))
            + ",\"rect\":" + Rect(rect)
            + ",\"client\":{\"width\":" + I(client.Right - client.Left) + ",\"height\":" + I(client.Bottom - client.Top) + "}"
            + ",\"frame\":" + (framed ? Rect(frame) : "null")
            + ",\"normal\":" + (placed ? Rect(placement.rcNormalPosition) : "null")
            + ",\"dpi\":" + I((int)dpi)
            + "}";
    }

    static string WindowsJson(uint pid, string cls)
    {
        List<string> items = new List<string>();
        foreach (IntPtr hwnd in TopLevel(pid, cls)) items.Add(Describe(hwnd));
        return "[" + string.Join(",", items.ToArray()) + "]";
    }

    /// Starts `exe` in its own folder and in this tool's environment (which the check sets), as
    /// Explorer would: with none of this tool's handles. Process.Start without the shell starts a
    /// process with handle inheritance on, so the app got this tool's output pipes and held them for
    /// as long as it ran; the check, which reads this tool's answer until those pipes close, then
    /// waited for the app, which the check leaves running (Desktop run 48483374917 hung there).
    static PROCESS_INFORMATION Launch(string exe)
    {
        STARTUPINFOW startup = new STARTUPINFOW();
        startup.cb = Marshal.SizeOf(typeof(STARTUPINFOW));
        // The command line as Windows passes it: the executable's own path, quoted, and nothing more.
        StringBuilder commandLine = new StringBuilder("\"" + exe + "\"");
        PROCESS_INFORMATION launched;
        if (!CreateProcessW(exe, commandLine, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, Path.GetDirectoryName(exe), ref startup, out launched))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "CreateProcessW could not start " + exe);
        return launched;
    }

    static bool HasExited(IntPtr process)
    {
        return WaitForSingleObject(process, 0) == 0 /* WAIT_OBJECT_0 */;
    }

    /// Launches `exe` (Launch: in this tool's environment, with none of its handles) and looks for its
    /// window of class `cls` every `poll` ms, until it is visible or `timeoutMs` have passed. Only a
    /// look that finds the window says anything about it: the process's age (in seconds) when the
    /// window was first found, when it was last found hidden and when first found visible, and how
    /// many looks found it hidden (scripts/native-check-window.mjs, noteLook, keeps the same account
    /// on Linux). The app is left running; its id and creation time name it.
    static string Watch(string exe, string cls, int timeoutMs, int poll)
    {
        PROCESS_INFORMATION launched = Launch(exe);
        try
        {
            long created = CreatedOf(launched.hProcess);
            DateTime started = created >= 0 ? DateTime.FromFileTimeUtc(created) : DateTime.UtcNow;
            double found = -1;
            double lastHidden = -1;
            int hiddenLooks = 0;
            double shown = -1;
            Stopwatch clock = Stopwatch.StartNew();
            while (clock.ElapsedMilliseconds < timeoutMs && !HasExited(launched.hProcess))
            {
                double before = (DateTime.UtcNow - started).TotalSeconds;
                List<IntPtr> windows = TopLevel((uint)launched.dwProcessId, cls);
                if (windows.Count > 0)
                {
                    if (found < 0) found = before;
                    if (IsWindowVisible(windows[0]))
                    {
                        shown = (DateTime.UtcNow - started).TotalSeconds;
                        break;
                    }
                    lastHidden = before;
                    hiddenLooks++;
                }
                Thread.Sleep(poll);
            }
            uint code;
            string exitCode = HasExited(launched.hProcess) && GetExitCodeProcess(launched.hProcess, out code) ? Long(code) : "null";
            return "{\"pid\":" + I(launched.dwProcessId)
                + ",\"created\":" + Created(created)
                + ",\"found\":" + (found < 0 ? "null" : Num(found))
                + ",\"lastHidden\":" + (lastHidden < 0 ? "null" : Num(lastHidden))
                + ",\"hiddenLooks\":" + I(hiddenLooks)
                + ",\"shown\":" + (shown < 0 ? "null" : Num(shown))
                + ",\"exitCode\":" + exitCode
                + "}";
        }
        finally
        {
            CloseHandle(launched.hThread);
            CloseHandle(launched.hProcess);
        }
    }

    /// Sets the window's outer rectangle as a member's move and resize would leave it: a maximised or
    /// minimised window is restored first (without taking the focus). With `close`, WM_CLOSE follows
    /// at once, before the app's own save after 500 quiet ms could run, so only its save at close can
    /// have kept the new rectangle; then waits up to 10 s for the process to exit.
    static string SetRect(uint pid, string cls, int x, int y, int width, int height, bool close)
    {
        IntPtr hwnd = One(pid, cls);
        if (IsZoomed(hwnd) || IsIconic(hwnd)) ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        // SW_SHOWNOACTIVATE restores without taking the focus; SW_RESTORE if the window stays maximised.
        if (IsZoomed(hwnd) || IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        bool set = SetWindowPos(hwnd, IntPtr.Zero, x, y, width, height, SWP_NOZORDER | SWP_NOACTIVATE);
        if (close)
        {
            string described = Describe(hwnd);
            bool posted = PostMessageW(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            return "{\"set\":" + Bool(set) + ",\"window\":" + described + ",\"posted\":" + Bool(posted) + "," + Exit(pid, 10000) + "}";
        }
        Thread.Sleep(150);
        return "{\"set\":" + Bool(set) + ",\"window\":" + Describe(hwnd) + "}";
    }

    /// Asks the window to close, as its close button does (WM_CLOSE), and waits up to `timeoutMs` for
    /// the process to exit.
    static string Close(uint pid, string cls, int timeoutMs)
    {
        IntPtr hwnd = One(pid, cls);
        bool posted = PostMessageW(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        return "{\"posted\":" + Bool(posted) + "," + Exit(pid, timeoutMs) + "}";
    }

    /// Whether process `pid` exited within `timeoutMs`, after how long, and its exit code if it did.
    static string Exit(uint pid, int timeoutMs)
    {
        IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | 0x00100000 /* SYNCHRONIZE */, false, pid);
        if (process == IntPtr.Zero) return "\"exited\":true,\"exitCode\":null,\"exitMs\":0";
        try
        {
            Stopwatch clock = Stopwatch.StartNew();
            uint code;
            for (;;)
            {
                if (GetExitCodeProcess(process, out code) && code != STILL_ACTIVE)
                    return "\"exited\":true,\"exitCode\":" + Long(code) + ",\"exitMs\":" + Long(clock.ElapsedMilliseconds);
                if (clock.ElapsedMilliseconds > timeoutMs)
                    return "\"exited\":false,\"exitCode\":null,\"exitMs\":" + Long(clock.ElapsedMilliseconds);
                Thread.Sleep(25);
            }
        }
        finally
        {
            CloseHandle(process);
        }
    }

    // ---- Monitors ----

    static string Monitors()
    {
        List<string> items = new List<string>();
        MonitorEnumProc visit = delegate (IntPtr monitor, IntPtr hdc, ref RECT bounds, IntPtr data)
        {
            MONITORINFO info = new MONITORINFO();
            info.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            GetMonitorInfoW(monitor, ref info);
            uint dpiX = 96;
            uint dpiY = 96;
            try
            {
                GetDpiForMonitor(monitor, 0 /* MDT_EFFECTIVE_DPI */, out dpiX, out dpiY);
            }
            catch (DllNotFoundException)
            {
            }
            catch (EntryPointNotFoundException)
            {
            }
            items.Add("{\"monitor\":" + Rect(info.rcMonitor) + ",\"work\":" + Rect(info.rcWork) + ",\"dpi\":" + I((int)dpiX) + ",\"primary\":" + Bool((info.dwFlags & 1) != 0) + "}");
            return true;
        };
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, visit, IntPtr.Zero);
        GC.KeepAlive(visit);
        return "[" + string.Join(",", items.ToArray()) + "]";
    }

    // ---- Processes ----

    /// A process's creation time (a FILETIME: 100 ns since 1601, UTC) through its handle; -1 if unread.
    static long CreatedOf(IntPtr process)
    {
        long created, exitedAt, kernel, user;
        return GetProcessTimes(process, out created, out exitedAt, out kernel, out user) ? created : -1;
    }

    /// A process's image, its full path, through its handle; null if unread.
    static string ImageOf(IntPtr process)
    {
        StringBuilder name = new StringBuilder(1024);
        uint size = (uint)name.Capacity;
        return QueryFullProcessImageNameW(process, 0, name, ref size) ? name.ToString() : null;
    }

    static bool SamePath(string a, string b)
    {
        try
        {
            return string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception)
        {
            return false;
        }
    }

    /// Every process and the id of its parent as recorded when it was created (Windows never updates
    /// it, and reuses ids: it may name a process that has since exited, or one that took its id), from
    /// one snapshot of the system's processes.
    static List<uint[]> Snapshot()
    {
        List<uint[]> all = new List<uint[]>();
        IntPtr snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snapshot == IntPtr.Zero || snapshot == new IntPtr(-1)) return all;
        try
        {
            PROCESSENTRY32W entry = new PROCESSENTRY32W();
            entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
            for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry))
                all.Add(new uint[] { entry.th32ProcessID, entry.th32ParentProcessID });
        }
        finally
        {
            CloseHandle(snapshot);
        }
        return all;
    }

    /// The running processes of executable `exe`, by their image's full path: each one's id, its
    /// creation time, its age in seconds, and its parent's recorded id.
    static string Processes(string exe)
    {
        List<string> items = new List<string>();
        foreach (uint[] entry in Snapshot())
        {
            IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry[0]);
            if (process == IntPtr.Zero) continue;
            try
            {
                string image = ImageOf(process);
                if (image == null || !SamePath(image, exe)) continue;
                long created = CreatedOf(process);
                double age = created < 0 ? -1 : (DateTime.UtcNow - DateTime.FromFileTimeUtc(created)).TotalSeconds;
                items.Add("{\"pid\":" + Long(entry[0]) + ",\"parent\":" + Long(entry[1]) + ",\"created\":" + Created(created) + ",\"age\":" + (age < 0 ? "null" : Num(age)) + "}");
            }
            finally
            {
                CloseHandle(process);
            }
        }
        return "[" + string.Join(",", items.ToArray()) + "]";
    }

    /// Every process: its id, its parent's recorded id, its creation time, its image's file name (never
    /// its path), and whether its image is `exe`. One this tool cannot open has neither time nor image.
    /// The check works out which processes the app started from this (native-check-win32.mjs,
    /// processTree): a parent's recorded id counts only for a process created after that parent.
    static string SnapshotJson(string exe)
    {
        List<string> items = new List<string>();
        foreach (uint[] entry in Snapshot())
        {
            long created = -1;
            string image = null;
            IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry[0]);
            if (process != IntPtr.Zero)
            {
                try
                {
                    created = CreatedOf(process);
                    image = ImageOf(process);
                }
                finally
                {
                    CloseHandle(process);
                }
            }
            items.Add("{\"pid\":" + Long(entry[0])
                + ",\"parent\":" + Long(entry[1])
                + ",\"created\":" + Created(created)
                + ",\"image\":" + (image == null ? "null" : Str(Path.GetFileName(image)))
                + ",\"build\":" + Bool(image != null && SamePath(image, exe))
                + "}");
        }
        return "[" + string.Join(",", items.ToArray()) + "]";
    }

    /// A process named by "<pid>:<created>".
    static void Identity(string text, out uint pid, out long created)
    {
        int colon = text.IndexOf(':');
        if (colon <= 0) throw new ArgumentException("a process is named <pid>:<created>, not '" + text + "'");
        pid = UInt(text.Substring(0, colon));
        created = long.Parse(text.Substring(colon + 1), NumberStyles.Integer, CultureInfo.InvariantCulture);
    }

    /// Whether process `pid` still runs as the process created at `created`: one that has exited, or
    /// whose id has passed to another process, does not.
    static bool RunningAs(uint pid, long created)
    {
        IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, false, pid);
        if (process == IntPtr.Zero) return false;
        try
        {
            return CreatedOf(process) == created && !HasExited(process);
        }
        finally
        {
            CloseHandle(process);
        }
    }

    /// Waits until none of the processes named from args[first] on (<pid>:<created>) runs as itself,
    /// `timeoutMs` at most.
    static string WaitExit(int timeoutMs, string[] args, int first)
    {
        Stopwatch clock = Stopwatch.StartNew();
        List<string> running;
        for (;;)
        {
            running = new List<string>();
            for (int i = first; i < args.Length; i++)
            {
                uint pid;
                long created;
                Identity(args[i], out pid, out created);
                if (RunningAs(pid, created)) running.Add(Long(pid));
            }
            if (running.Count == 0 || clock.ElapsedMilliseconds > timeoutMs) break;
            Thread.Sleep(50);
        }
        return "{\"exited\":" + Bool(running.Count == 0) + ",\"running\":[" + string.Join(",", running.ToArray()) + "],\"ms\":" + Long(clock.ElapsedMilliseconds) + "}";
    }

    /// Ends each process named from args[first] on (<pid>:<created>) that still runs as itself and
    /// runs the build under test (`exe`) or WebView2, then waits up to `timeoutMs` for those it ended
    /// to exit. Each is checked and ended through one handle, opened first, which keeps its id from
    /// passing to another process in between. Answers which it ended, which had gone (exited, or its
    /// id now another process's), which it refused (another image, or no access: id and image file
    /// name) and which still ran at the end.
    static string End(string exe, int timeoutMs, string[] args, int first)
    {
        List<string> gone = new List<string>();
        List<string> refused = new List<string>();
        List<IntPtr> handles = new List<IntPtr>();
        List<string> ending = new List<string>();
        try
        {
            for (int i = first; i < args.Length; i++)
            {
                uint pid;
                long created;
                Identity(args[i], out pid, out created);
                IntPtr process = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, false, pid);
                if (process == IntPtr.Zero)
                {
                    if (Marshal.GetLastWin32Error() == ERROR_INVALID_PARAMETER) gone.Add(Long(pid));
                    else refused.Add(Named(pid, null));
                    continue;
                }
                if (CreatedOf(process) != created || HasExited(process))
                {
                    CloseHandle(process);
                    gone.Add(Long(pid));
                    continue;
                }
                string image = ImageOf(process);
                bool ours = image != null && (SamePath(image, exe) || string.Equals(Path.GetFileName(image), WEBVIEW2_IMAGE, StringComparison.OrdinalIgnoreCase));
                if (!ours)
                {
                    CloseHandle(process);
                    refused.Add(Named(pid, image));
                    continue;
                }
                TerminateProcess(process, 1);
                handles.Add(process);
                ending.Add(Named(pid, image));
            }
            List<string> ended = new List<string>();
            List<string> survived = new List<string>();
            Stopwatch clock = Stopwatch.StartNew();
            for (int i = 0; i < handles.Count; i++)
            {
                long left = Math.Max(0, timeoutMs - clock.ElapsedMilliseconds);
                if (WaitForSingleObject(handles[i], (uint)left) == 0 /* WAIT_OBJECT_0 */) ended.Add(ending[i]);
                else survived.Add(ending[i]);
            }
            return "{\"ended\":[" + string.Join(",", ended.ToArray())
                + "],\"gone\":[" + string.Join(",", gone.ToArray())
                + "],\"refused\":[" + string.Join(",", refused.ToArray())
                + "],\"survived\":[" + string.Join(",", survived.ToArray())
                + "],\"ms\":" + Long(clock.ElapsedMilliseconds) + "}";
        }
        finally
        {
            foreach (IntPtr handle in handles) CloseHandle(handle);
        }
    }

    /// A process for the check's notes: its id and its image's file name, never its path.
    static string Named(uint pid, string image)
    {
        return "{\"pid\":" + Long(pid) + ",\"image\":" + (image == null ? "null" : Str(Path.GetFileName(image))) + "}";
    }

    // ---- JSON and numbers, culture-free ----

    static int Int(string text)
    {
        return int.Parse(text, NumberStyles.Integer, CultureInfo.InvariantCulture);
    }

    static uint UInt(string text)
    {
        return uint.Parse(text, NumberStyles.Integer, CultureInfo.InvariantCulture);
    }

    static string I(int value)
    {
        return value.ToString(CultureInfo.InvariantCulture);
    }

    static string Long(long value)
    {
        return value.ToString(CultureInfo.InvariantCulture);
    }

    static string Num(double value)
    {
        return value.ToString("0.###", CultureInfo.InvariantCulture);
    }

    /// A creation time as JSON: a string, since a FILETIME does not fit a JavaScript number exactly.
    static string Created(long created)
    {
        return created < 0 ? "null" : Str(created.ToString(CultureInfo.InvariantCulture));
    }

    static string Bool(bool value)
    {
        return value ? "true" : "false";
    }

    static string Rect(RECT r)
    {
        return "{\"x\":" + I(r.Left) + ",\"y\":" + I(r.Top) + ",\"width\":" + I(r.Right - r.Left) + ",\"height\":" + I(r.Bottom - r.Top) + "}";
    }

    static string Str(string text)
    {
        StringBuilder json = new StringBuilder("\"");
        foreach (char c in text)
        {
            if (c == '"') json.Append("\\\"");
            else if (c == '\\') json.Append("\\\\");
            else if (c < 0x20) json.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
            else json.Append(c);
        }
        return json.Append('"').ToString();
    }
}
