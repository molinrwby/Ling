'use strict';
const fs = require('node:fs');
const path = require('node:path');

function validLevel(value) { return Number.isInteger(value) && value >= 0 && value <= 100; }

function musicVolumePreference(profile) {
  const file = path.join(profile, 'music-volume.json');
  return {
    read() {
      try {
        const level = JSON.parse(fs.readFileSync(file, 'utf8'));
        return validLevel(level) ? level : null;
      } catch { return null; }
    },
    write(level) {
      if (!validLevel(level)) return;
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(level), 'utf8');
      fs.renameSync(`${file}.tmp`, file);
    }
  };
}

// Runs only inside the named provider frame. Some players use detached new Audio() objects.
function applyVolume(level) {
  const key = Symbol.for('ling.music.volume');
  if (!window[key]) {
    const media = new Set();
    const seen = new WeakSet();
    const track = element => {
      if (!(element instanceof HTMLMediaElement)) return;
      if (!seen.has(element)) {
        seen.add(element);
        media.add(new WeakRef(element));
      }
      element.volume = window[key].level;
    };
    window[key] = { media, level, track };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      track(this);
      return play.apply(this, args);
    };
    document.addEventListener('play', event => track(event.target), true);
  }
  const state = window[key];
  state.level = level;
  document.querySelectorAll('audio,video').forEach(state.track);
  for (const ref of state.media) {
    const element = ref.deref();
    if (element) element.volume = level;
    else state.media.delete(ref);
  }
  return state.media.size > 0;
}

function bindMusicVolume(contents, origin, preference) {
  const trusted = event => {
    try { return event.senderFrame === contents.mainFrame && new URL(contents.getURL()).origin === origin; }
    catch { return false; }
  };
  contents.ipc.handle('ling:music-volume-read', event => trusted(event) ? preference?.read() ?? null : null);
  contents.ipc.handle('ling:music-volume', async (event, percent, remember) => {
    if (!trusted(event) || !validLevel(percent)) return false;
    // Remember the last audible setting, not a temporary mute.
    if (remember === true && percent > 0) {
      try { preference?.write(percent); } catch { /* Playback remains available. */ }
    }
    const frame = contents.mainFrame.frames.find(child => child.name === 'ling-music-player' &&
      (child.url.startsWith('https://music.163.com/outchain/player?') || child.url.startsWith('https://open.spotify.com/embed/')));
    if (!frame) return false;
    return frame.executeJavaScript(`(${applyVolume.toString()})(${percent / 100})`);
  });
}

module.exports = { bindMusicVolume, musicVolumePreference };
