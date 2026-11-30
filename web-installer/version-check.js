// Compare the build a connected SquachEmit reports (VERSION reply) with the
// build selected in the installer. Pure functions: no DOM, no serial.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SquachVersionCheck = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const BOARD_IDS = {
    'ESP32-2432S032R-ST7798': 'cyd32-st7798',
    'ESP32-C5-Waveshare-2.8': 'c5-waveshare-28',
    'ESP32-S3': 's3-devkit'
  };
  // VERSION,<firmware>,<commit or local>,<board>,<cases>
  function parseVersion(line) {
    const v = /^VERSION,([A-Za-z0-9._-]{1,32}),([A-Za-z0-9]{1,40}),([A-Za-z0-9._-]{1,40}),(\d{1,5})$/.exec(String(line).trim());
    return v ? {version: v[1], sha: v[2], board: v[3], cases: Number(v[4])} : null;
  }
  // running: parsed VERSION, 'old' (no VERSION command), or null.
  function describe(running, selected, boardLabel) {
    if (!running) return '';
    if (running === 'old')
      return 'CONNECTED BOARD: SquachEmit firmware older than v1.2.0-dev (no VERSION command). ' +
             'Installing the selected build will update it.';
    const label = typeof boardLabel === 'function' ? boardLabel : (b) => b;
    const parts = [`CONNECTED BOARD: SquachEmit ${running.version} · build ${running.sha.slice(0, 8)} · ` +
                   `${running.cases} cases · ${running.board}`];
    const board = BOARD_IDS[running.board];
    if (selected && board && board !== selected.board)
      parts.push(`WARNING: this board reports ${running.board}, but the selected build is for ${label(selected.board)}.`);
    if (!selected) parts.push('Choose a build above to compare.');
    else if (running.sha === 'local')
      parts.push('It runs a locally built firmware (no CI commit), so it cannot be matched to a published build.');
    else if (selected.sha && selected.sha.toLowerCase().startsWith(running.sha.toLowerCase()))
      parts.push('✓ ALREADY RUNNING THE SELECTED BUILD — no need to reinstall.');
    else parts.push(`DIFFERENT from the selected build (${selected.short_sha}). Install to update.`);
    parts.push('Disconnect the serial console before installing.');
    return parts.join('\n');
  }
  return {BOARD_IDS, parseVersion, describe};
});
