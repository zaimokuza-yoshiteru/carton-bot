// Compiled only by Windows PowerShell during portable packaging.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;

public static class CartonIcon
{
    static readonly IntPtr Icon = new IntPtr(3), Group = new IntPtr(14);
    delegate bool NameCallback(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
    delegate bool LanguageCallback(IntPtr module, IntPtr type, IntPtr name, ushort lang, IntPtr param);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr LoadLibraryEx(string path, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumResourceNames(IntPtr module, IntPtr type, NameCallback callback, IntPtr param);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name, LanguageCallback callback, IntPtr param);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr BeginUpdateResource(string path, bool deleteExisting);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr id, ushort lang, byte[] bytes, int size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EndUpdateResource(IntPtr update, bool discard);

    static void Check(bool ok)
    {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public static void Apply(string exe, string ico)
    {
        // Inspect resources without executing the binary. Preserve secondary icon groups.
        var languages = new List<ushort>();
        IntPtr primary = IntPtr.Zero;
        int lastId = 0;
        var module = LoadLibraryEx(exe, IntPtr.Zero, 0x02 | 0x20);
        Check(module != IntPtr.Zero);
        try {
            Check(EnumResourceNames(module, Group, delegate(IntPtr m, IntPtr t, IntPtr name, IntPtr p) {
                if (primary == IntPtr.Zero) primary = name;
                return true;
            }, IntPtr.Zero));
            if (primary == IntPtr.Zero || (primary.ToInt64() >> 16) != 0)
                throw new InvalidDataException("Expected an Electron icon group with a numeric ID");
            Check(EnumResourceLanguages(module, Group, primary, delegate(IntPtr m, IntPtr t, IntPtr n, ushort lang, IntPtr p) {
                languages.Add(lang);
                return true;
            }, IntPtr.Zero));
            Check(EnumResourceNames(module, Icon, delegate(IntPtr m, IntPtr t, IntPtr name, IntPtr p) {
                if ((name.ToInt64() >> 16) == 0) lastId = Math.Max(lastId, name.ToInt32());
                return true;
            }, IntPtr.Zero));
        } finally { Check(FreeLibrary(module)); }

        var source = File.ReadAllBytes(ico);
        int count = BitConverter.ToUInt16(source, 4);
        if (BitConverter.ToInt32(source, 0) != 0x10000 || count == 0 || lastId + count > ushort.MaxValue)
            throw new InvalidDataException("Invalid icon directory or too many icons");
        var group = new byte[6 + 14 * count];
        Buffer.BlockCopy(source, 0, group, 0, 6);
        var update = BeginUpdateResource(exe, false);
        Check(update != IntPtr.Zero);
        try {
            for (int i = 0; i < count; ++i) {
                // GRPICONDIRENTRY replaces the ICO file offset with a 16-bit resource ID.
                int entry = 6 + 16 * i, dest = 6 + 14 * i;
                ushort id = (ushort)(lastId + 1 + i);
                Buffer.BlockCopy(source, entry, group, dest, 12);
                Buffer.BlockCopy(BitConverter.GetBytes(id), 0, group, dest + 12, 2);
                var image = new byte[BitConverter.ToInt32(source, entry + 8)];
                Buffer.BlockCopy(source, BitConverter.ToInt32(source, entry + 12), image, 0, image.Length);
                foreach (ushort lang in languages)
                    Check(UpdateResource(update, Icon, new IntPtr(id), lang, image, image.Length));
            }
            foreach (ushort lang in languages)
                Check(UpdateResource(update, Group, primary, lang, group, group.Length));
        } catch {
            EndUpdateResource(update, true);
            throw;
        }
        Check(EndUpdateResource(update, false));
    }
}
