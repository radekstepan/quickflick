---
"quickflick": minor
---

Add Linux support and Linux packaging. The app detects video players from
`PATH` on Linux (VLC, MPV, Celluloid, GNOME Videos, Haruna, SMPlayer, or a
custom executable / `.desktop` file), uses `xdg-open` and the file manager for
system open/reveal, shows platform-correct install hints and labels, and uses
the native window frame outside macOS. Adds `package:linux` (AppImage + deb),
`publish:linux`, and a Linux launcher installer (start-menu entry, desktop
icon, hicolor icons, `~/.local/bin` shim) mirroring acdsee-classic.
