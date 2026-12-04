# Tune Lab 🎛️

Make beats and melodies in your browser, then play them in one library next to songs you upload (like ones you made on Suno) and songs from links.

## Open it

Open `index.html` in a browser. No install or build step is needed. Some browsers limit pages opened straight from a file, so if something doesn't work, serve the folder instead:

```sh
cd tune-lab
python3 -m http.server 8000   # then visit http://localhost:8000
```

## Studio: make music

- **Drums**: six drum sounds on a step grid. Click a pad to turn it on; drag to paint several.
- **Melody** and **Bass**: piano-roll grids whose rows are the notes of the key and scale you pick, so everything you draw is in tune. Choose the sound, note length, octave and echo.
- **Keyboard**: play the melody sound with the mouse, touch, or your computer keys (`Z`–`M` for the low octave, `Q`–`I` for the high one). Turn on **Record** while the loop plays and your notes land in the Melody grid.
- **Tempo, swing, steps (1 or 2 bars), key, scale, reverb**, plus mute and volume for each track.
- **Save** keeps the song in your library. **Undo** and **Redo** (`Ctrl+Z`, `Ctrl+Shift+Z`) cover every edit. `Space` starts and stops the loop.
- **Copy link** puts the whole song in a link you can send to someone. **WAV** downloads it as an audio file. **Add to Player** saves it and plays it in the Player.
- Four demo songs to start from are in the **Open a song** menu.

## Player: play music

- Your library holds your Studio songs, uploaded files, links, and the demos. Filter by **Made here**, **Uploads** or **Links**.
- **Upload** MP3, WAV, M4A, OGG or FLAC files: drop them anywhere on the page or choose them. Songs downloaded from Suno work, and their title, artist and cover art are read from the file.
- **Paste a link** to add music from the web:
  - Suno song links (`suno.com/song/…`) play the song's audio. Short `suno.com/s/…` links can't be opened from another site; open the link and copy the full address instead.
  - YouTube and SoundCloud links play in their own embedded player.
  - Dropbox and Google Drive share links, and any direct link to an audio file, play in the Tune Lab player.
  - Spotify and Apple Music only play inside their own apps, so they can't be added.
- Shuffle, repeat (all or one song), seek, volume, a live visualizer, and media keys or lock-screen controls.

Everything is saved in your browser on this device (songs in `localStorage`, uploads in IndexedDB). Nothing is uploaded anywhere.

## Develop

```sh
npm test   # runs the tests with Node's built-in test runner
```

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | Page layout and styles |
| `src/music.js` | Scales, pitches, step timing, the song format and share-link codes (no DOM) |
| `src/links.js` | Turns a pasted link into something playable (no DOM) |
| `src/id3.js` | Reads title, artist and cover art from MP3 tags (no DOM) |
| `src/wav.js` | Writes WAV files (no DOM) |
| `src/demos.js` | The demo songs, written as text patterns |
| `src/synth.js` | Drum and instrument sounds, the mixer, and offline rendering |
| `src/store.js` | Saving in the browser |
| `src/core.js` | Shared audio context, tabs, and generated cover art |
| `src/studio.js` | The Studio: sequencer, grids, keyboard, undo, saving |
| `src/player.js` | The Player: library, uploads, links, playback, visualizer |
| `src/main.js` | Starts the app |

To add a demo, append a song to `DEMOS` in `src/demos.js`. To add an instrument, add a sound to `SPECS` in `src/synth.js` and list it in `INSTRUMENTS` in `src/music.js`.
