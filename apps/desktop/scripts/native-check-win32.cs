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
// Local mode's commands (PLAN-phase8 8c): credentials by the build's identifier (a whole name in the
// target, as scripts/native-check-local.mjs matches it), never a value printed; keys and the context
// menu of the app's window, once it is the foreground window; a crash of the build under test.
//
//   native-check-win32.exe cred-count <identifier> [<host>] how many credentials name the identifier,
//                                                          and of those how many name the host
//   native-check-win32.exe cred-clear <identifier>        deletes every credential naming it
//                                                          (the native check's reset)
//   native-check-win32.exe has-snapshot <identifier> <host>
//                                                          whether a session record of that build and
//                                                          host is there, and holds a snapshot: booleans
//   native-check-win32.exe keys <pid>:<created> <class> <ctrl+s|ctrl+p|ctrl+shift+s>...
//                                                          sends each combination to the window, then
//                                                          counts the dialogs that opened (new visible
//                                                          top-level windows of the app or of a
//                                                          WebView2 process)
//   native-check-win32.exe menu <pid>:<created> <class> [<ms>]
//                                                          opens its context menu (Shift+F10), names
//                                                          its items (Active Accessibility, else UI
//                                                          Automation), and closes it (Escape)
//   native-check-win32.exe crash-thread <pid>:<created> <exe>
//                                                          starts a thread at address 0 in that
//                                                          process of the build under test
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
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: physical pixels, as the app has them. Not
                // asked off Windows (the unit test's PowerShell), where only the argument checks answer.
                if (Environment.OSVersion.Platform == PlatformID.Win32NT) SetThreadDpiAwarenessContext(new IntPtr(-4));
            }
            catch (EntryPointNotFoundException)
            {
                // Windows before 10 1607: coordinates are physical at 100% anyway.
            }
            string command = args.Length > 0 ? args[0] : "";
            string json;
            if (command == "cred-count") json = CredCount(args[1], args.Length > 2 ? args[2] : null);
            else if (command == "cred-clear") json = CredClear(args[1]);
            else if (command == "has-snapshot") json = HasSnapshot(args[1], args[2]);
            else if (command == "keys") json = Keys(args[1], args[2], args, 3);
            else if (command == "menu") json = Menu(args[1], args[2], args.Length > 3 ? Int(args[3]) : 3000);
            else if (command == "crash-thread") json = CrashThread(args[1], args[2]);
            else if (command == "windows") json = WindowsJson(UInt(args[1]), args[2]);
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

    // ---- Local mode's commands (PLAN-phase8 8c) ----
    // Their declarations have names of their own (EntryPoint), apart from any other command's.

    [StructLayout(LayoutKind.Sequential)]
    public struct CREDENTIAL_ENTRY
    {
        public uint Flags;
        public uint Type;
        public IntPtr TargetName;
        public IntPtr Comment;
        public uint LastWrittenLow;
        public uint LastWrittenHigh;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public IntPtr TargetAlias;
        public IntPtr UserName;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    /// INPUT's union: as large as its largest member, the mouse's.
    [StructLayout(LayoutKind.Explicit)]
    public struct INPUT_UNION
    {
        [FieldOffset(0)]
        public MOUSEINPUT mi;
        [FieldOffset(0)]
        public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT
    {
        public uint type;
        public INPUT_UNION u;
    }

    /// IAccessible (oleacc), its members up to accRole in its vtable's order: what the menu's walk reads.
    [ComImport, Guid("618736E0-3C3D-11CF-810C-00AA00389B71"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    public interface IAccessibleMenu
    {
        [return: MarshalAs(UnmanagedType.IDispatch)]
        object Parent();
        int ChildCount();
        [return: MarshalAs(UnmanagedType.IDispatch)]
        object Child(object child);
        [return: MarshalAs(UnmanagedType.BStr)]
        string Name(object child);
        [return: MarshalAs(UnmanagedType.BStr)]
        string Value(object child);
        [return: MarshalAs(UnmanagedType.BStr)]
        string Description(object child);
        object Role(object child);
    }

    // UI Automation's client interfaces (UIAutomationClient.h), declared here because the tool is
    // compiled with no reference beyond the framework's own: each up to the last member the menu's
    // read calls, in its vtable's order, the members before it named and never called.

    /// IUIAutomation: ElementFromHandle (its 4th member) and CreateTrueCondition (its 19th).
    [ComImport, Guid("30CBE57D-D9D0-452A-AB13-7AC5AC4825EE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IUIAutomationMenu
    {
        void CompareElements();
        void CompareRuntimeIds();
        void GetRootElement();
        IUIAutomationElementMenu ElementFromHandle(IntPtr hwnd);
        void ElementFromPoint();
        void GetFocusedElement();
        void GetRootElementBuildCache();
        void ElementFromHandleBuildCache();
        void ElementFromPointBuildCache();
        void GetFocusedElementBuildCache();
        void CreateTreeWalker();
        void GetControlViewWalker();
        void GetContentViewWalker();
        void GetRawViewWalker();
        void GetRawViewCondition();
        void GetControlViewCondition();
        void GetContentViewCondition();
        void CreateCacheRequest();
        IUIAutomationConditionMenu CreateTrueCondition();
    }

    /// IUIAutomationElement: FindAll (its 4th member) and GetCurrentPropertyValue (its 8th).
    [ComImport, Guid("D22108AA-8AC5-49A5-837B-37BBB3D7591E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IUIAutomationElementMenu
    {
        void SetFocus();
        void GetRuntimeId();
        void FindFirst();
        IUIAutomationElementArrayMenu FindAll(int scope, IUIAutomationConditionMenu condition);
        void FindFirstBuildCache();
        void FindAllBuildCache();
        void BuildUpdatedCache();
        object GetCurrentPropertyValue(int propertyId);
    }

    /// IUIAutomationElementArray: get_Length and GetElement.
    [ComImport, Guid("14314595-B4BC-4055-95F2-58F2E42C9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IUIAutomationElementArrayMenu
    {
        int Length();
        IUIAutomationElementMenu GetElement(int index);
    }

    /// IUIAutomationCondition: a condition, passed and never called.
    [ComImport, Guid("352FFBA8-0973-437C-A61F-F64CAFD81DF9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IUIAutomationConditionMenu
    {
    }

    [DllImport("advapi32.dll", EntryPoint = "CredEnumerateW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumerateCredentials(string filter, uint flags, out uint count, out IntPtr credentials);
    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool DeleteCredential(string target, uint type, uint flags);
    [DllImport("advapi32.dll", EntryPoint = "CredFree")]
    static extern void FreeCredentials(IntPtr buffer);
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint objectId, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object accessible);
    [DllImport("oleacc.dll")]
    static extern int AccessibleChildren(IAccessibleMenu container, int start, int count, [Out] object[] children, out int obtained);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateRemoteThread(IntPtr process, IntPtr attributes, UIntPtr stackSize, IntPtr start, IntPtr parameter, uint flags, out uint threadId);

    const int ERROR_NOT_FOUND = 1168;
    const uint INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const ushort VK_SHIFT = 0x10;
    const ushort VK_CONTROL = 0x11;
    const ushort VK_MENU = 0x12;
    const ushort VK_ESCAPE = 0x1B;
    const ushort VK_F10 = 0x79;
    const uint OBJID_CLIENT = 0xFFFFFFFC;
    const int CHILDID_SELF = 0;
    const int ROLE_SYSTEM_MENUITEM = 12;
    /// CUIAutomation, UI Automation's client object.
    static readonly Guid CLSID_CUIAUTOMATION = new Guid("FF48DBA4-60EF-4201-AA87-54103EEF594E");
    const int TREESCOPE_SUBTREE = 7;
    const int UIA_CONTROLTYPE_PROPERTY = 30003;
    const int UIA_NAME_PROPERTY = 30005;
    const int UIA_MENUITEM_CONTROLTYPE = 50011;
    const uint PROCESS_CREATE_THREAD = 0x0002;
    const uint PROCESS_VM_OPERATION = 0x0008;
    const uint PROCESS_VM_READ = 0x0010;
    const uint PROCESS_VM_WRITE = 0x0020;
    const uint PROCESS_QUERY_INFORMATION = 0x0400;
    /// The start of phase 8's end record's target (desktop-session-end:<identifier>@<host>…): not a session record.
    const string END_RECORD = "desktop-session-end:";

    /// Refuses anything but a build's identifier as Tauri's are, reverse-DNS labels (two at least) of
    /// letters, digits and hyphens: so that no command matches every credential.
    public static void CheckIdentifier(string identifier)
    {
        if (identifier == null || !System.Text.RegularExpressions.Regex.IsMatch(identifier, "^[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+$"))
            throw new ArgumentException("an identifier is reverse-DNS labels, such as app.uniiverse.desktop");
    }

    /// Whether a credential's target names the identifier as a whole name: after its start, ':', '@'
    /// or '.', and before its end or '@' (scripts/native-check-local.mjs, namesIdentifier).
    public static bool NamesIdentifier(string target, string identifier)
    {
        if (string.IsNullOrEmpty(target) || string.IsNullOrEmpty(identifier)) return false;
        for (int at = target.IndexOf(identifier, StringComparison.Ordinal); at >= 0; at = target.IndexOf(identifier, at + 1, StringComparison.Ordinal))
        {
            int end = at + identifier.Length;
            char before = at == 0 ? '\0' : target[at - 1];
            char after = end < target.Length ? target[end] : '\0';
            if ((before == '\0' || before == ':' || before == '@' || before == '.') && (after == '\0' || after == '@')) return true;
        }
        return false;
    }

    /// Whether a target names the host (with or without its port) after an '@' (namesHost).
    public static bool NamesHost(string target, string host)
    {
        if (string.IsNullOrEmpty(target) || string.IsNullOrEmpty(host)) return false;
        string needle = "@" + host;
        for (int at = target.IndexOf(needle, StringComparison.Ordinal); at >= 0; at = target.IndexOf(needle, at + 1, StringComparison.Ordinal))
        {
            int end = at + needle.Length;
            char after = end < target.Length ? target[end] : '\0';
            if (after == '\0' || after == ':' || after == '.' || after == '@') return true;
        }
        return false;
    }

    /// One credential as CredEnumerateW gives it: its target, its type, and its blob when asked for.
    sealed class CredentialSeen
    {
        public string Target;
        public uint Type;
        public byte[] Blob;
    }

    /// Every credential of this account (CredEnumerateW, no filter): ERROR_NOT_FOUND is none.
    static List<CredentialSeen> AllCredentials(bool blobs)
    {
        List<CredentialSeen> all = new List<CredentialSeen>();
        uint count;
        IntPtr list;
        if (!EnumerateCredentials(null, 0, out count, out list))
        {
            int code = Marshal.GetLastWin32Error();
            if (code == ERROR_NOT_FOUND) return all;
            throw new InvalidOperationException("CredEnumerateW failed with " + I(code));
        }
        try
        {
            for (int i = 0; i < count; i++)
            {
                CREDENTIAL_ENTRY entry = (CREDENTIAL_ENTRY)Marshal.PtrToStructure(Marshal.ReadIntPtr(list, i * IntPtr.Size), typeof(CREDENTIAL_ENTRY));
                CredentialSeen seen = new CredentialSeen();
                seen.Target = entry.TargetName == IntPtr.Zero ? null : Marshal.PtrToStringUni(entry.TargetName);
                seen.Type = entry.Type;
                seen.Blob = new byte[blobs ? entry.CredentialBlobSize : 0];
                if (blobs && entry.CredentialBlobSize > 0 && entry.CredentialBlob != IntPtr.Zero) Marshal.Copy(entry.CredentialBlob, seen.Blob, 0, seen.Blob.Length);
                all.Add(seen);
            }
        }
        finally
        {
            FreeCredentials(list);
        }
        return all;
    }

    /// How many credentials name the identifier, and of those how many name the host (null without one).
    static string CredCount(string identifier, string host)
    {
        CheckIdentifier(identifier);
        int count = 0;
        int withHost = 0;
        foreach (CredentialSeen seen in AllCredentials(false))
        {
            if (!NamesIdentifier(seen.Target, identifier)) continue;
            count++;
            if (host != null && NamesHost(seen.Target, host)) withHost++;
        }
        return "{\"count\":" + I(count) + ",\"withHost\":" + (host == null ? "null" : I(withHost)) + "}";
    }

    /// Deletes every credential naming the identifier (CredDeleteW): how many it found, deleted and
    /// could not delete. One already gone counts as deleted.
    static string CredClear(string identifier)
    {
        CheckIdentifier(identifier);
        int found = 0;
        int deleted = 0;
        int failed = 0;
        foreach (CredentialSeen seen in AllCredentials(false))
        {
            if (!NamesIdentifier(seen.Target, identifier)) continue;
            found++;
            if (DeleteCredential(seen.Target, seen.Type, 0) || Marshal.GetLastWin32Error() == ERROR_NOT_FOUND) deleted++;
            else failed++;
        }
        return "{\"found\":" + I(found) + ",\"deleted\":" + I(deleted) + ",\"failed\":" + I(failed) + "}";
    }

    /// Whether a session record of the build and host is there (a credential naming both that is not
    /// the end record), and whether one holds a snapshot: booleans and a count, never a value. Each
    /// blob is cleared once read.
    static string HasSnapshot(string identifier, string host)
    {
        CheckIdentifier(identifier);
        if (string.IsNullOrEmpty(host)) throw new ArgumentException("has-snapshot needs the server's host");
        int records = 0;
        bool snapshot = false;
        foreach (CredentialSeen seen in AllCredentials(true))
        {
            if (NamesIdentifier(seen.Target, identifier) && NamesHost(seen.Target, host) && !seen.Target.StartsWith(END_RECORD, StringComparison.Ordinal))
            {
                records++;
                if (SnapshotIn(BlobText(seen.Blob))) snapshot = true;
            }
            Array.Clear(seen.Blob, 0, seen.Blob.Length);
        }
        return "{\"present\":" + Bool(records > 0) + ",\"records\":" + I(records) + ",\"hasSnapshot\":" + Bool(snapshot) + "}";
    }

    /// A credential's blob as text: UTF-16LE when it looks so (a password the keyring store wrote),
    /// UTF-8 otherwise (a secret's bytes, as phase 8's record is written).
    public static string BlobText(byte[] blob)
    {
        if (blob == null || blob.Length == 0) return "";
        bool wide = blob.Length % 2 == 0;
        for (int i = 1; wide && i < blob.Length; i += 2) wide = blob[i] == 0;
        return wide ? Encoding.Unicode.GetString(blob) : Encoding.UTF8.GetString(blob);
    }

    /// Whether `json` is an object whose top-level "snapshot" is an object (phase 8's record:
    /// "snapshot": {...} or null). A small scanner: strings with their escapes, other values skipped.
    public static bool SnapshotIn(string json)
    {
        if (json == null) return false;
        int i = 0;
        SkipSpace(json, ref i);
        if (i >= json.Length || json[i] != '{') return false;
        i++;
        for (;;)
        {
            SkipSpace(json, ref i);
            if (i >= json.Length || json[i] != '"') return false;
            string key = ReadString(json, ref i);
            if (key == null) return false;
            SkipSpace(json, ref i);
            if (i >= json.Length || json[i] != ':') return false;
            i++;
            SkipSpace(json, ref i);
            if (i >= json.Length) return false;
            if (key == "snapshot") return json[i] == '{';
            if (!SkipValue(json, ref i)) return false;
            SkipSpace(json, ref i);
            if (i >= json.Length || json[i] != ',') return false;
            i++;
        }
    }

    static void SkipSpace(string s, ref int i)
    {
        while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) i++;
    }

    /// The string at s[i] (its opening quote), unescaped; i then after its closing quote. Null if it does not end.
    static string ReadString(string s, ref int i)
    {
        StringBuilder text = new StringBuilder();
        i++;
        while (i < s.Length)
        {
            char c = s[i++];
            if (c == '"') return text.ToString();
            if (c != '\\')
            {
                text.Append(c);
                continue;
            }
            if (i >= s.Length) return null;
            char e = s[i++];
            if (e == 'u')
            {
                int code;
                if (i + 4 > s.Length || !int.TryParse(s.Substring(i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out code)) return null;
                text.Append((char)code);
                i += 4;
            }
            else text.Append(e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e == 'b' ? '\b' : e == 'f' ? '\f' : e);
        }
        return null;
    }

    /// Skips the value at s[i]: a string, an object or array (nested, strings and all), or a literal.
    static bool SkipValue(string s, ref int i)
    {
        if (s[i] == '"') return ReadString(s, ref i) != null;
        if (s[i] == '{' || s[i] == '[')
        {
            int depth = 0;
            while (i < s.Length)
            {
                char c = s[i];
                if (c == '"')
                {
                    if (ReadString(s, ref i) == null) return false;
                    continue;
                }
                if (c == '{' || c == '[') depth++;
                else if (c == '}' || c == ']')
                {
                    depth--;
                    if (depth == 0)
                    {
                        i++;
                        return true;
                    }
                }
                i++;
            }
            return false;
        }
        int start = i;
        while (i < s.Length && s[i] != ',' && s[i] != '}' && s[i] != ']' && s[i] != ' ' && s[i] != '\t' && s[i] != '\r' && s[i] != '\n') i++;
        return i > start;
    }

    /// The key combinations `keys` sends (LM23), each as its virtual keys in the order pressed.
    public static ushort[] Combination(string name)
    {
        if (name == "ctrl+s") return new ushort[] { VK_CONTROL, (ushort)'S' };
        if (name == "ctrl+p") return new ushort[] { VK_CONTROL, (ushort)'P' };
        if (name == "ctrl+shift+s") return new ushort[] { VK_CONTROL, VK_SHIFT, (ushort)'S' };
        throw new ArgumentException("keys sends ctrl+s, ctrl+p or ctrl+shift+s, not '" + name + "'");
    }

    /// The app's window of class `cls` in the process named by "<pid>:<created>", while that process
    /// still runs as itself. The arguments are checked before anything is asked of Windows.
    static IntPtr AppWindow(string process, string cls)
    {
        uint pid;
        long created;
        Identity(process, out pid, out created);
        if (string.IsNullOrEmpty(cls)) throw new ArgumentException("a window class is needed");
        if (!RunningAs(pid, created)) throw new InvalidOperationException("process " + pid + " no longer runs as itself");
        return One(pid, cls);
    }

    static INPUT Key(ushort key, bool up)
    {
        INPUT input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.u.ki.wVk = key;
        input.u.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
        return input;
    }

    /// Presses `keys` in order and releases them in reverse, as one SendInput: how many events went.
    static uint Press(ushort[] keys)
    {
        INPUT[] inputs = new INPUT[keys.Length * 2];
        for (int i = 0; i < keys.Length; i++)
        {
            inputs[i] = Key(keys[i], false);
            inputs[keys.Length * 2 - 1 - i] = Key(keys[i], true);
        }
        return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    /// Makes `hwnd` the foreground window (an Alt press first, which lets a process in the background
    /// do so), and says whether it is: keys go only to the foreground window, never to another's.
    static bool Foreground(IntPtr hwnd)
    {
        if (GetForegroundWindow() == hwnd) return true;
        Press(new ushort[] { VK_MENU });
        SetForegroundWindow(hwnd);
        for (int i = 0; i < 40 && GetForegroundWindow() != hwnd; i++) Thread.Sleep(50);
        return GetForegroundWindow() == hwnd;
    }

    /// How long `keys` waits after the last combination before it counts the dialogs.
    const int DIALOGS_AFTER_MS = 1500;

    /// Sends each combination to the app's window (LM23), once it is the foreground window and while
    /// it stays so: how many were sent, and how many dialogs then opened: visible top-level windows
    /// that were not there before the keys, of the app's process or of a WebView2 process
    /// (msedgewebview2.exe), counted DIALOGS_AFTER_MS after the last key.
    static string Keys(string process, string cls, string[] args, int first)
    {
        List<ushort[]> combinations = new List<ushort[]>();
        for (int i = first; i < args.Length; i++) combinations.Add(Combination(args[i]));
        if (combinations.Count == 0) throw new ArgumentException("keys needs at least one combination");
        IntPtr hwnd = AppWindow(process, cls);
        uint pid;
        long created;
        Identity(process, out pid, out created);
        List<IntPtr> before = VisibleTopLevel();
        if (!Foreground(hwnd)) return "{\"foreground\":false,\"sent\":0,\"dialogs\":0}";
        int sent = 0;
        foreach (ushort[] keys in combinations)
        {
            if (GetForegroundWindow() != hwnd) break;
            if (Press(keys) == keys.Length * 2) sent++;
            Thread.Sleep(300);
        }
        Thread.Sleep(DIALOGS_AFTER_MS);
        int dialogs = 0;
        foreach (IntPtr window in VisibleTopLevel())
        {
            if (!before.Contains(window) && OfTheApp(window, pid)) dialogs++;
        }
        return "{\"foreground\":true,\"sent\":" + I(sent) + ",\"dialogs\":" + I(dialogs) + "}";
    }

    /// Whether a window belongs to the app's process `pid` or to a WebView2 process.
    static bool OfTheApp(IntPtr window, uint pid)
    {
        uint owner;
        GetWindowThreadProcessId(window, out owner);
        if (owner == pid) return true;
        IntPtr handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, owner);
        if (handle == IntPtr.Zero) return false;
        try
        {
            string image = ImageOf(handle);
            return image != null && string.Equals(Path.GetFileName(image), "msedgewebview2.exe", StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            CloseHandle(handle);
        }
    }

    /// Every visible top-level window.
    static List<IntPtr> VisibleTopLevel()
    {
        List<IntPtr> found = new List<IntPtr>();
        EnumWindowsProc visit = delegate (IntPtr hwnd, IntPtr lParam)
        {
            if (IsWindowVisible(hwnd)) found.Add(hwnd);
            return true;
        };
        EnumWindows(visit, IntPtr.Zero);
        GC.KeepAlive(visit);
        return found;
    }

    static int RoleOf(IAccessibleMenu node, object child)
    {
        try
        {
            object role = node.Role(child);
            return role is int ? (int)role : -1;
        }
        catch (Exception)
        {
            return -1;
        }
    }

    static void AddName(List<string> names, IAccessibleMenu node, object child)
    {
        try
        {
            string name = node.Name(child);
            if (!string.IsNullOrEmpty(name)) names.Add(name);
        }
        catch (Exception)
        {
            // An item without a name is left out.
        }
    }

    /// The names of the menu items under `node`, through IAccessible, a few levels deep.
    static void MenuItemsUnder(IAccessibleMenu node, int depth, List<string> names)
    {
        if (depth > 6 || names.Count > 64) return;
        int count;
        try
        {
            count = node.ChildCount();
        }
        catch (Exception)
        {
            return;
        }
        if (count <= 0) return;
        object[] children = new object[count];
        int obtained;
        if (AccessibleChildren(node, 0, count, children, out obtained) != 0) return;
        for (int i = 0; i < obtained; i++)
        {
            IAccessibleMenu element = children[i] as IAccessibleMenu;
            if (element != null)
            {
                if (RoleOf(element, CHILDID_SELF) == ROLE_SYSTEM_MENUITEM) AddName(names, element, CHILDID_SELF);
                MenuItemsUnder(element, depth + 1, names);
            }
            else if (children[i] is int && RoleOf(node, children[i]) == ROLE_SYSTEM_MENUITEM) AddName(names, node, children[i]);
        }
    }

    /// The names of the menu items in window `hwnd` (none for a window that is not a menu).
    static List<string> MenuItems(IntPtr hwnd)
    {
        List<string> names = new List<string>();
        Guid iid = typeof(IAccessibleMenu).GUID;
        object found;
        if (AccessibleObjectFromWindow(hwnd, OBJID_CLIENT, ref iid, out found) != 0) return names;
        IAccessibleMenu root = found as IAccessibleMenu;
        if (root != null) MenuItemsUnder(root, 0, names);
        return names;
    }

    /// The names of the menu items in window `hwnd`, through UI Automation (none for a window that is
    /// not a menu, or when UI Automation cannot read it): what Active Accessibility did not read of
    /// WebView2's menu in runs 50538638294, 50546667108 and 50560316934.
    static List<string> MenuItemsByAutomation(IntPtr hwnd)
    {
        List<string> names = new List<string>();
        try
        {
            IUIAutomationMenu automation = (IUIAutomationMenu)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_CUIAUTOMATION, true));
            IUIAutomationElementMenu window = automation.ElementFromHandle(hwnd);
            if (window == null) return names;
            IUIAutomationElementArrayMenu found = window.FindAll(TREESCOPE_SUBTREE, automation.CreateTrueCondition());
            int count = found == null ? 0 : found.Length();
            for (int i = 0; i < count && names.Count < 64; i++)
            {
                IUIAutomationElementMenu element = found.GetElement(i);
                if (element == null) continue;
                object type = element.GetCurrentPropertyValue(UIA_CONTROLTYPE_PROPERTY);
                if (!(type is int) || (int)type != UIA_MENUITEM_CONTROLTYPE) continue;
                string name = element.GetCurrentPropertyValue(UIA_NAME_PROPERTY) as string;
                if (!string.IsNullOrEmpty(name)) names.Add(name);
            }
        }
        catch (Exception)
        {
            // UI Automation could not read the window: no item is named.
        }
        return names;
    }

    /// Opens the app's context menu as the keyboard does (Shift+F10, once its window is the foreground
    /// window), reads its items' names through Active Accessibility, else through UI Automation (the
    /// menu is WebView2's own window, which appears as the menu opens), says which read them, and
    /// closes it with Escape (LM23).
    static string Menu(string process, string cls, int timeoutMs)
    {
        IntPtr hwnd = AppWindow(process, cls);
        List<IntPtr> before = VisibleTopLevel();
        if (!Foreground(hwnd)) return "{\"foreground\":false,\"opened\":false,\"items\":[]}";
        Press(new ushort[] { VK_SHIFT, VK_F10 });
        Stopwatch clock = Stopwatch.StartNew();
        List<string> items = new List<string>();
        string by = null;
        while (items.Count == 0 && clock.ElapsedMilliseconds < timeoutMs)
        {
            Thread.Sleep(100);
            foreach (IntPtr window in VisibleTopLevel())
            {
                if (before.Contains(window)) continue;
                items = MenuItems(window);
                by = "accessibility";
                if (items.Count == 0)
                {
                    items = MenuItemsByAutomation(window);
                    by = "automation";
                }
                if (items.Count > 0) break;
            }
        }
        Press(new ushort[] { VK_ESCAPE });
        List<string> quoted = new List<string>();
        foreach (string item in items) quoted.Add(Str(item));
        return "{\"foreground\":true,\"opened\":" + Bool(items.Count > 0) + ",\"items\":[" + string.Join(",", quoted.ToArray()) + "],\"by\":" + (items.Count > 0 ? Str(by) : "null") + ",\"ms\":" + Long(clock.ElapsedMilliseconds) + "}";
    }

    /// Starts a thread at address 0 in the process named by "<pid>:<created>" (LM24's recorded
    /// observation: what a crash of the shell leaves): only while it runs as itself and runs `exe`,
    /// the build under test. Whether the thread started, and whether the process then exited.
    static string CrashThread(string process, string exe)
    {
        uint pid;
        long created;
        Identity(process, out pid, out created);
        if (string.IsNullOrEmpty(exe)) throw new ArgumentException("crash-thread needs the build's executable");
        IntPtr handle = OpenProcess(PROCESS_CREATE_THREAD | PROCESS_QUERY_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_VM_WRITE | SYNCHRONIZE, false, pid);
        if (handle == IntPtr.Zero) return "{\"started\":false,\"code\":" + I(Marshal.GetLastWin32Error()) + "}";
        try
        {
            if (CreatedOf(handle) != created || HasExited(handle)) return "{\"started\":false,\"why\":\"gone\"}";
            string image = ImageOf(handle);
            if (image == null || !SamePath(image, exe)) return "{\"started\":false,\"why\":\"not the build under test\"}";
            uint thread;
            IntPtr started = CreateRemoteThread(handle, IntPtr.Zero, UIntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 0, out thread);
            if (started == IntPtr.Zero) return "{\"started\":false,\"code\":" + I(Marshal.GetLastWin32Error()) + "}";
            CloseHandle(started);
            return "{\"started\":true,\"exited\":" + Bool(WaitForSingleObject(handle, 15000) == 0) + "}";
        }
        finally
        {
            CloseHandle(handle);
        }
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
