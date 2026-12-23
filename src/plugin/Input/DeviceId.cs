using System;

namespace NOXMFD
{
    // Which physical controller something belongs to. Controllers are enumerated in whatever order
    // Windows brings them up, so a joystick number names a different device from one boot to the next.
    //
    // No single value is permanent (docs/keybind-device-profiles.md): the instance GUID and the name
    // depend on which input source Rewired runs on, and the product ID can be changed by some vendors'
    // tools. An XInput pad's GUID and name only say which player slot it sits in.
    internal readonly struct DeviceId
    {
        internal readonly string Guid;   // Rewired deviceInstanceGuid, "" = the source has none
        internal readonly string Hw;     // product + vendor ID, 8 lower-case hex digits, "" = unknown
        internal readonly string Name;

        internal DeviceId(string? guid, string? hw, string? name)
        {
            Guid = guid ?? string.Empty; Hw = hw ?? string.Empty; Name = name ?? string.Empty;
        }

        internal static DeviceId FromRewired(string guid, string? hardwareIdentifier, string? name) =>
            new DeviceId(guid, ProductVendor(hardwareIdentifier), name);

        // "<instance guid>|<name>", the form the .cfg and version 1 export files hold.
        internal static DeviceId Parse(string? identity)
        {
            string s = identity ?? string.Empty;
            int bar = s.IndexOf('|');
            return bar < 0 ? default : new DeviceId(s.Substring(0, bar), string.Empty, s.Substring(bar + 1));
        }

        internal bool IsEmpty => string.IsNullOrEmpty(Guid) && string.IsNullOrEmpty(Hw) && string.IsNullOrEmpty(Name);
        internal bool IsXInput => Name != null && Name.StartsWith("XInput ", StringComparison.Ordinal);

        // How the KEY page refers to a connected device in a command.
        internal string Key => string.IsNullOrEmpty(Guid) ? Name ?? string.Empty : Guid;

        // The name used for matching: an XInput pad's without its trailing slot number.
        internal string Model
        {
            get
            {
                string n = Name ?? string.Empty;
                if (!IsXInput) return n;
                int end = n.Length;
                while (end > 0 && n[end - 1] >= '0' && n[end - 1] <= '9') end--;
                return n.Substring(0, end).TrimEnd();
            }
        }

        // Rewired's hardwareIdentifier is platform + source + name + 4 hex digits of product ID + 4 of
        // vendor ID; some versions append the rest of the DirectInput product GUID. An XInput
        // identifier has no IDs in it.
        private const string ProductGuidTail = "-0000-0000-0000-504944564944";
        internal static string ProductVendor(string? hardwareIdentifier)
        {
            string s = hardwareIdentifier ?? string.Empty;
            if (s.IndexOf("RawInput", StringComparison.Ordinal) < 0 && s.IndexOf("DirectInput", StringComparison.Ordinal) < 0 &&
                s.IndexOf("WindowsGamingInput", StringComparison.Ordinal) < 0) return string.Empty;
            if (s.EndsWith(ProductGuidTail, StringComparison.OrdinalIgnoreCase)) s = s.Substring(0, s.Length - ProductGuidTail.Length);
            if (s.Length < 8) return string.Empty;
            string id = s.Substring(s.Length - 8).ToLowerInvariant();
            foreach (char c in id)
                if (!(c >= '0' && c <= '9') && !(c >= 'a' && c <= 'f')) return string.Empty;
            return id == "00000000" ? string.Empty : id;
        }
    }
}
