# QuickFlick

QuickFlick shows videos on macOS and Linux.
You select a folder. The app shows the videos in a grid.

![QuickFlick screenshot](./screenshot.png)

## Functions

- Scan a folder and all subfolders for video files.
- Support these file types: mov, mp4, mkv, webm, m4v, avi, flv, wmv, mpg, mpeg, 3gp, m2ts, ts, hevc.
- Make 8 thumbnails for each video.
- Show the thumbnails in a grid.
- Move the pointer over a thumbnail to preview the video.
- Click a thumbnail to open the video in the default video player.
- Right-click a thumbnail to show the file in Finder (macOS) or your file manager (Linux).
- Filter videos by subfolder.
- Search videos by file name.
- Scan the folder again manually and show the progress.
- Export and import your tags and deleted tags to share them between computers.

## Requirements

- Use macOS or Linux.
- Install ffmpeg and ffprobe and put them on the PATH:
  ```bash
  brew install ffmpeg        # macOS
  sudo apt install ffmpeg    # Debian/Ubuntu
  sudo dnf install ffmpeg    # Fedora
  sudo pacman -S ffmpeg      # Arch
  ```

## How to use

1. Install the software:
   ```bash
   yarn install
   ```
2. Start the app:
   ```bash
   yarn dev
   ```
3. Select a folder with videos.
4. Browse the grid.
5. Use search to find a file name.
6. Use the sidebar to filter by subfolder.
7. Click a video to play it.

## Install on Linux

Build the package and install the start-menu / desktop launcher:

```bash
yarn publish:linux
```

This builds an AppImage and a `.deb` in `release/`, then installs:

- the app payload to `~/.local/share/quickflick/`,
- a `quickflick` shim on your `PATH` (`~/.local/bin/`),
- a start-menu entry (`~/.local/share/applications/quickflick.desktop`),
- a desktop icon, and the app icon at all standard sizes.

To refresh the launcher from an existing build without rebuilding, run
`yarn launcher:install`. To remove everything again, run
`yarn launcher:uninstall`.

Note: video players are detected from your `PATH` on Linux (VLC, MPV,
Celluloid, GNOME Videos, Haruna, SMPlayer). Pick one in Settings, or choose
“Other…” to point at any executable or `.desktop` file.
