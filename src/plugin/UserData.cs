using System;
using System.Collections.Generic;
using System.IO;

namespace NOXMFD
{
    // The folder for files the player makes or drops in (callsigns.txt, kneeboard/, themes/, kills/):
    // BepInEx/config/NOXMFD/. Mod managers (NOMM, r2modman) delete and recreate a mod's plugins
    // folder on reinstall or update, and NOMM nests it (plugins/NOXMFD/NOXMFD/), so nothing the
    // player owns can live beside the DLL. BCL-only so tools/tests links it directly.
    internal static class UserData
    {
        internal static Action<string>? LogInfo;
        internal static Action<string>? LogWarning;

        internal static string Dir = ".";

        // Never migrated from even when listed: BepInEx/plugins itself, for a DLL dropped straight into
        // it, where kneeboard/ or themes/ would belong to other mods.
        internal static string? ForeignDir;

        // The player's files; anything else in a legacy folder (the DLL) stays put.
        internal static readonly string[] Entries = { "callsigns.txt", "kneeboard", "themes", "kills" };

        // Moves Entries out of each legacy folder (the plugins-folder location releases up to 0.85.0
        // used) into Dir; removable once no supported install predates that. A file already in Dir
        // wins: the legacy copy stays where it is, with a warning. Moving (not copying) keeps a second
        // run a no-op and leaves no stale copy behind for the player to keep editing. Folders are
        // flat, so only their top-level files move.
        internal static void MigrateFrom(params string[] legacyDirs)
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { Full(Dir) };
            if (ForeignDir != null) seen.Add(Full(ForeignDir));
            foreach (string legacy in legacyDirs)
            {
                if (string.IsNullOrEmpty(legacy) || !seen.Add(Full(legacy)) || !Directory.Exists(legacy)) continue;
                foreach (string entry in Entries)
                {
                    string src = Path.Combine(legacy, entry);
                    string dst = Path.Combine(Dir, entry);
                    if (File.Exists(src)) Move(src, dst);
                    else if (Directory.Exists(src))
                    {
                        foreach (string f in SafeFiles(src)) Move(f, Path.Combine(dst, Path.GetFileName(f)));
                        // Best effort: a non-empty folder (a conflict) or a locked one just stays behind.
                        try { Directory.Delete(src); } catch (Exception) { }
                    }
                }
            }
        }

        private static void Move(string src, string dst)
        {
            if (File.Exists(dst))
            {
                LogWarning?.Invoke($"{src} not moved: {dst} already exists and is the one used");
                return;
            }
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(dst)!);
                File.Move(src, dst);
                LogInfo?.Invoke($"Moved {src} to {dst}");
            }
            catch (Exception e) { LogWarning?.Invoke($"Could not move {src} to {dst}: {e.Message}"); }
        }

        private static string[] SafeFiles(string dir)
        {
            try { return Directory.GetFiles(dir); }
            catch (Exception e) { LogWarning?.Invoke($"Could not list {dir}: {e.Message}"); return Array.Empty<string>(); }
        }

        private static string Full(string p) => Path.GetFullPath(p).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
    }
}
