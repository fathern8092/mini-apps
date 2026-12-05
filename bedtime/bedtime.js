"use strict";

const key = "bedtime.sessions.v1";
const byId = id => document.getElementById(id);
const audio = byId("lullaby");
const song = byId("song");
const songKey = "bedtime.song.v1";
const action = byId("action");
const resume = byId("resume");
const notice = byId("notice");
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
let state = { start: null, history: [] };
let busy = false;
let tick;

function read() {
  const raw = localStorage.getItem(key);
  return raw ? JSON.parse(raw) : { start: null, history: [] };
}

function duration(ms) {
  const secs = Math.max(0, Math.floor(ms / 1000));
  const parts = [Math.floor(secs / 60) % 60, secs % 60].map(n => String(n).padStart(2, "0"));
  if (secs >= 3600) parts.unshift(String(Math.floor(secs / 3600)));
  return parts.join(":");
}

function updateTime() {
  const last = state.history[0];
  const elapsed = state.start !== null ? Date.now() - state.start : last ? last.end - last.start : 0;
  const value = duration(elapsed);
  byId("elapsed").textContent = value;
  byId("elapsed").classList.toggle("long", value.length > 5);
}

function updateAudio() {
  resume.hidden = state.start === null || !audio.paused;
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState = state.start === null ? "none" : audio.paused ? "paused" : "playing";
  }
}

function render() {
  const running = state.start !== null;
  if (!running) {
    audio.pause();
    if (audio.readyState) audio.currentTime = 0;
  }
  byId("label").textContent = running ? "Time settling" : state.history.length ? "Last bedtime" : "Time to sleep";
  action.textContent = running ? "Asleep" : "Start bedtime";
  clearInterval(tick);
  updateTime();
  if (running) tick = setInterval(updateTime, 250);
  updateAudio();

  const list = byId("sessions");
  list.replaceChildren();
  for (const session of state.history) {
    const row = document.createElement("li");
    const day = document.createElement("span");
    day.textContent = dateFormat.format(session.start);
    const when = document.createElement("span");
    when.className = "when";
    when.textContent = "Started " + timeFormat.format(session.start);
    day.appendChild(when);
    const length = document.createElement("strong");
    length.textContent = duration(session.end - session.start);
    row.append(day, length);
    list.appendChild(row);
  }
  const times = state.history.slice(0, 7).map(s => s.end - s.start).sort((a, b) => a - b);
  if (times.length) {
    const mid = Math.floor(times.length / 2);
    const median = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
    byId("summary").textContent = "Typical bedtime · " + duration(median) + " across " +
      (times.length === 1 ? "1 session" : "your last " + times.length + " sessions");
  } else {
    byId("summary").textContent = "Your first bedtime will appear here.";
  }
}

async function playLullaby() {
  if (state.start === null) return;
  try {
    await audio.play();
    notice.textContent = "";
  } catch (error) {
    if (error.name !== "AbortError" && state.start !== null) notice.textContent = "The timer is running. Tap Resume lullaby to play the music.";
  }
  updateAudio();
}

async function toggleSession() {
  if (busy) return;
  busy = true;
  const expectedStart = state.start;
  const change = () => {
    const next = read();
    if (next.start === expectedStart) {
      const now = Date.now();
      if (next.start === null) next.start = now;
      else {
        next.history.unshift({ start: next.start, end: Math.max(now, next.start) });
        next.start = null;
      }
      localStorage.setItem(key, JSON.stringify(next));
      state = next;
      render();
      notice.textContent = "";
      if (state.start !== null) void playLullaby();
    } else {
      state = next;
      render();
    }
  };
  try {
    if (navigator.locks) await navigator.locks.request(key, change);
    else change();
  } catch {
    notice.textContent = "Bedtime could not save the change on this device. Please try again.";
  } finally {
    busy = false;
  }
}

function restore() {
  try {
    state = read();
    render();
  } catch {
    notice.textContent = "Bedtime could not read the sessions saved on this device.";
  }
}

function applySong() {
  const source = "./" + song.value + ".ogg";
  if (audio.getAttribute("src") !== source) audio.src = source;
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.selectedOptions[0].textContent,
      artist: "Bedtime",
      artwork: [{ src: "./icon-512.png", sizes: "512x512", type: "image/png" }]
    });
  }
}

try {
  const saved = localStorage.getItem(songKey);
  if (Array.from(song.options).some(option => option.value === saved)) song.value = saved;
} catch { /* Use the default when device storage is unavailable. */ }
applySong();

song.addEventListener("change", () => {
  const wasPlaying = !audio.paused;
  applySong();
  try { localStorage.setItem(songKey, song.value); } catch { /* Keep this session's choice. */ }
  if (wasPlaying) void playLullaby();
  else updateAudio();
});

action.addEventListener("click", toggleSession);
resume.addEventListener("click", playLullaby);
audio.addEventListener("play", updateAudio);
audio.addEventListener("pause", updateAudio);
window.addEventListener("storage", event => {
  if (event.key === key || event.key === null) restore();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) restore();
});
window.addEventListener("pageshow", restore);
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", playLullaby);
  navigator.mediaSession.setActionHandler("pause", () => audio.pause());
}
restore();
