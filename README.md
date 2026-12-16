# Cuefold

[Try the demo](https://technology1521.github.io/cuefold/#en) · [Offline HTML](https://github.com/technology1521/cuefold/releases/latest/download/cuefold.html) · [Source ZIP](https://github.com/technology1521/cuefold/archive/refs/heads/main.zip) · [Mobile preview](docs/mobile.png) · [简体中文](README.zh-CN.md)

Mark podcast chapters while you listen. Press **M** at a topic change, type the title later, then download timestamps for your show notes or WebVTT chapters for a player. Cuefold opens local audio in your browser and runs offline.

[![Cuefold showing a lighthouse cover, a 36-second waveform, four editable chapters and a text preview](docs/preview.png)](https://technology1521.github.io/cuefold/#en)

## Try one edit

The demo synthesizes **Low Tide Radio**, an original 36-second instrumental. It opens paused with four chapters and the playhead at `00:14.250`.

1. Press **M** or select **Add chapter**. A fifth chapter appears between *A buoy answers* and *Turning tide*.
2. Replace its title with `Harbor lights`. Change the start to `00:15` and press Enter. Select the chapter number to jump there, then press Play.
3. Switch to **WebVTT**. The new chapter runs from `00:00:15.000` to `00:00:18.000`. Download it or choose **Project** to save the whole edit.
4. Reopen the demo and select **Import** to load the downloaded JSON. Your titles, times and playback position return.

The original [timestamps](examples/low-tide.txt), [WebVTT](examples/low-tide.vtt) and [project](examples/low-tide.json) are included. Each works with the built-in demo.

## Edit your episode

Open the downloaded `cuefold.html` or extract the source ZIP and open `index.html` in a modern browser. No server, account or package installation is needed.

Choose **Open audio** or drop a file onto the page. Click or drag on the waveform, use the zoom controls, or click the current time and enter an exact position. The speed button cycles through 1×, 1.25×, 1.5×, 2× and 0.75×.

| Key | Action |
| --- | --- |
| Space | Play or pause |
| M | Mark the current position without interrupting playback |
| ← / → | Back or forward 5 seconds |
| Shift + ← / → | Move 100 milliseconds |
| Ctrl / Cmd + Z | Undo a chapter edit or import |
| Ctrl / Cmd + Shift + Z | Redo |
| Enter / Esc | Commit or cancel a field edit |

While typing, the keyboard stays with the field. Chapter times sort automatically. A duplicate start, an invalid title or a time at or beyond the end leaves the previous list intact. Undo history holds 50 edits for the current track.

## Save and share

| Format | What it contains |
| --- | --- |
| Text | One start and title per line, such as `00:15 Harbor lights`. Use `MM:SS` or `HH:MM:SS` with up to three fractional digits. |
| WebVTT | Ordered, non-overlapping chapters with one title line per cue. Ends follow the next start or track end. Imports keep starts and titles, so gaps close on export. |
| Project JSON | Format version, duration, playback position, chapter times and titles. Times are integer milliseconds. |

**Save a project before closing the tab.** Cuefold keeps edits in memory. To resume, open the original audio first and import its JSON. The duration must match to the millisecond. Two recordings can have the same duration, so check the audio yourself. Imports replace the list and can be undone.

The files contain no audio or source path. Titles and timing are visible in every export. Cuefold does not upload recordings or use the clipboard. The hosted demo needs a connection to load. Use the standalone HTML to work entirely offline.

## Long recordings

Playback depends on the browser's audio support. A track may be up to 1 GiB and 24 hours. Import UTF-8 chapter files up to 2 MiB, with at most 500 chapters and 160 UTF-16 code units per title.

- Cuefold reads standard 16-bit PCM WAV in slices of at most 1 MiB.
- For other formats up to 10 minutes and 24 MiB, it uses the browser's audio decoder. For longer or larger MP3 files up to 4 hours and 384 MiB, it tries to decode blocks of Layer III frames. The waveform is a navigation aid and can be approximate near block boundaries.
- If analysis is unavailable, a seekable time ruler remains. You can still play supported audio, mark chapters and export. Playback timing depends on the browser and codec.

## Check the examples

With Node.js 20 or later, run the built-in tests from the source folder.

```sh
node --test tests/chapters.test.cjs tests/audio.test.cjs
```

To reproduce the audio as a separate file, run the following command in a folder containing `sound.js`. It creates a new WAV and refuses to overwrite one.

```sh
node -e "require('node:fs').writeFileSync('low-tide.wav',require('./sound.js').score(),{flag:'wx'})"
```

If Playwright and Chromium are installed, `node tests/browser.cjs` exercises the full workflow in a fresh, offline, muted browser. Pass an HTML file path to check a standalone build. The editor itself has no runtime dependencies.

[MIT License](LICENSE)
