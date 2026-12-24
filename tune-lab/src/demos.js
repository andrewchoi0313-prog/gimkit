// Starter songs for the Studio. Written as text patterns so they are easy
// to read and edit: drums use "x" for a hit, pitched tracks list
// "step:row,row" (row 0 is the lowest note of the grid).
(function (exports) {
  'use strict';

  function drums(map) {
    const grid = {};
    for (const id of Object.keys(map)) grid[id] = [...map[id].replace(/[^x.]/gi, '')].map((c) => (c.toLowerCase() === 'x' ? 1 : 0));
    return grid;
  }

  function notes(text, rows) {
    const grid = Array.from({ length: rows }, () => new Array(32).fill(0));
    for (const token of text.trim().split(/\s+/)) {
      const [step, list] = token.split(':');
      for (const row of list.split(',')) grid[Number(row)][Number(step)] = 1;
    }
    return grid;
  }

  const DEMOS = [
    {
      name: 'Sunset Groove',
      bpm: 100, swing: 0.35, steps: 16, key: 9, scale: 'minorPentatonic', loops: 4, reverb: 0.3,
      drums: {
        volume: 0.85,
        grid: drums({
          kick: 'x.....x...x.....',
          snare: '....x.......x...',
          clap: '............x...',
          hat: 'x.x.x.x.x.x.x...',
          openhat: '..............x.',
        }),
      },
      melody: { instrument: 'pluck', volume: 0.7, length: 1, echo: 0.3, octave: 3, grid: notes('0:5 2:6 4:8 6:7 7:6 9:5 11:4 12:5', 25) },
      bass: { instrument: 'sub', volume: 0.8, length: 2, octave: 2, grid: notes('0:0 3:0 7:5 8:1 11:1 14:4', 13) },
    },
    {
      name: 'Pixel Run',
      bpm: 140, swing: 0, steps: 16, key: 0, scale: 'major', loops: 4, reverb: 0.15,
      drums: {
        volume: 0.8,
        grid: drums({
          kick: 'x...x...x...x...',
          snare: '....x.......x...',
          hat: '..x...x...x...x.',
          tom: '..............xx',
        }),
      },
      melody: { instrument: 'chip', volume: 0.6, length: 1, echo: 0.1, octave: 4, grid: notes('0:7 2:9 4:11 6:9 8:12 10:11 12:9 13:8 14:7', 25) },
      bass: { instrument: 'square', volume: 0.7, length: 1, octave: 2, grid: notes('0:0 2:7 4:0 6:7 8:5 10:5 12:4 14:4', 13) },
    },
    {
      name: 'Late Night',
      bpm: 84, swing: 0.2, steps: 32, key: 2, scale: 'dorian', loops: 2, reverb: 0.5,
      drums: {
        volume: 0.8,
        grid: drums({
          kick: 'x.........x.....x.........x.....',
          snare: '........x...............x.......',
          hat: '..x...x...x...x...x...x...x.....',
          openhat: '..............................x.',
        }),
      },
      melody: { instrument: 'pad', volume: 0.65, length: 8, echo: 0, octave: 3, grid: notes('0:7,9,11 8:6,8,10 16:5,7,10 24:4,6,8', 25) },
      bass: { instrument: 'sub', volume: 0.8, length: 2, octave: 2, grid: notes('0:0 6:0 8:6 14:6 16:5 22:5 24:4 30:4', 13) },
    },
    {
      name: 'Floor Filler',
      bpm: 124, swing: 0, steps: 16, key: 5, scale: 'minor', loops: 4, reverb: 0.2,
      drums: {
        volume: 0.85,
        grid: drums({
          kick: 'x...x...x...x...',
          clap: '....x.......x...',
          hat: 'xx.xxx.xxx.xxx.x',
          openhat: '..x...x...x...x.',
        }),
      },
      melody: { instrument: 'organ', volume: 0.55, length: 1, echo: 0.15, octave: 4, grid: notes('3:0,2,4 6:0,2,4 11:5,7,9 14:5,7,9', 25) },
      bass: { instrument: 'saw', volume: 0.75, length: 1, octave: 2, grid: notes('2:0 6:0 7:7 10:5 14:5', 13) },
    },
  ];

  Object.assign(exports, { DEMOS });
})(typeof module !== 'undefined' ? module.exports : ((window.TuneLab = window.TuneLab || {}).demos = {}));
