const { ipcRenderer } = require('electron');

// --- HELPER FUNCTIONS ---
function hexToRgb(hex) {
    const clean = (hex || '#f6b93b').replace('#', '');
    const bigint = parseInt(clean, 16);
    return `${(bigint >> 16) & 255}, ${(bigint >> 8) & 255}, ${bigint & 255}`;
}

function formatTime(ms) {
    const totalSecs = Math.floor(Math.max(0, ms) / 1000);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

// --- GLOBAL VARIABLES & STATE ---
let currentTheme = localStorage.getItem('unite_theme') || 'night';
let currentAccentRgb = '246, 185, 59';
let trackDurationMs = 220000;
let localCurrentMs = 0;
let isPlaying = false;
let isUserDraggingSeek = false;
let stateGracePeriod = null;

// Apply initial theme
document.documentElement.setAttribute('data-theme', currentTheme);

// --- THEME CUSTOM COLOR ENGINE ---
function applyCustomColors() {
    const defaultDay = '["#fdf6e3", "#ffffff", "#e58e26"]';
    const defaultNight = '["#1a1715", "#2b2622", "#f6b93b"]';

    const dayColors = JSON.parse(localStorage.getItem('unite_colors_day') || defaultDay);
    const nightColors = JSON.parse(localStorage.getItem('unite_colors_night') || defaultNight);

    const activeColors = currentTheme === 'day' ? dayColors : nightColors;
    
    document.documentElement.style.setProperty('--bg-color', activeColors[0]);
    document.documentElement.style.setProperty('--surface-color', activeColors[1]);
    document.documentElement.style.setProperty('--accent-color', activeColors[2]);

    currentAccentRgb = hexToRgb(activeColors[2]);

    // Update settings pickers if they exist
    const dayBg = document.getElementById('color-day-bg');
    if (dayBg) {
        dayBg.value = dayColors[0];
        document.getElementById('color-day-surface').value = dayColors[1];
        document.getElementById('color-day-accent').value = dayColors[2];
        document.getElementById('color-night-bg').value = nightColors[0];
        document.getElementById('color-night-surface').value = nightColors[1];
        document.getElementById('color-night-accent').value = nightColors[2];
    }
}
applyCustomColors();

// --- DYNAMIC GOOGLE FONT INJECTOR ---
function applyCustomFont(fontName) {
    if (!fontName || fontName.trim() === '') fontName = 'Outfit';
    const cleanFont = fontName.trim();
    
    let link = document.getElementById('dynamic-google-font');
    if (!link) {
        link = document.createElement('link');
        link.id = 'dynamic-google-font';
        link.rel = 'stylesheet';
        document.head.appendChild(link);
    }
    
    const formattedFont = cleanFont.replace(/\s+/g, '+');
    link.href = `https://fonts.googleapis.com/css2?family=${formattedFont}:wght@400;600;700;800&display=swap`;
    document.body.style.fontFamily = `'${cleanFont}', sans-serif`;
}

// --- DOM ELEMENTS ---
const seekBar = document.getElementById('seek-bar');
const currentTimeLabel = document.getElementById('current-time');
const totalTimeLabel = document.getElementById('total-time');
const playBtn = document.getElementById('play-pause');
const volumeSlider = document.getElementById('volume-slider');
const themeToggle = document.getElementById('theme-toggle');
const themeIcon = themeToggle ? themeToggle.querySelector('span') : null;

if (themeIcon) {
    themeIcon.textContent = currentTheme === 'night' ? 'dark_mode' : 'light_mode';
}

// --- STARTUP VOLUME & SETTINGS ---
window.addEventListener('DOMContentLoaded', () => {
    const savedVolume = localStorage.getItem('unite_volume') || '40';
    if (volumeSlider) {
        volumeSlider.value = savedVolume;
        ipcRenderer.send('set-scrcpy-volume', (savedVolume / 100).toFixed(2));
    }
    loadAllSettings();
});

// --- AUDIO CLOCK ---
let lastTickTime = Date.now();

setInterval(() => {
    const now = Date.now();
    const delta = now - lastTickTime;
    lastTickTime = now;

    if (isPlaying && !isUserDraggingSeek) {
        localCurrentMs += delta;
        currentTimeLabel.textContent = formatTime(localCurrentMs);
        
        // Update seek bar if duration is known
        if (trackDurationMs > 0) {
            seekBar.value = Math.min(100, (localCurrentMs / trackDurationMs) * 100);
        }
    }
}, 100);

// --- THEME TOGGLE ---
themeToggle.addEventListener('click', () => {
    const html = document.documentElement;
    if (html.getAttribute('data-theme') === 'day') {
        html.setAttribute('data-theme', 'night');
        if (themeIcon) themeIcon.textContent = 'dark_mode';
        currentTheme = 'night';
    } else {
        html.setAttribute('data-theme', 'day');
        if (themeIcon) themeIcon.textContent = 'light_mode';
        currentTheme = 'day';
    }
    localStorage.setItem('unite_theme', currentTheme);
    applyCustomColors();
});

// --- MEDIA CONTROLS ---
playBtn.addEventListener('click', () => {
    isPlaying = !isPlaying;
    if (isPlaying) lastTickTime = Date.now(); // Prevent jump on unpause
    updatePlayStateUI();
    ipcRenderer.send('media-play-pause');
    
    clearTimeout(stateGracePeriod);
    stateGracePeriod = setTimeout(() => { stateGracePeriod = null; }, 1500);
});

function updatePlayStateUI() {
    const playIcon = document.getElementById('play-icon');
    if (playIcon) {
        if (isPlaying) {
            document.body.classList.add('is-playing');
            playIcon.textContent = 'pause';
        } else {
            document.body.classList.remove('is-playing');
            playIcon.textContent = 'play_arrow';
        }
    }
    // Sync Discord on Play/Pause toggle
    syncDiscordRPC(true);
}

document.getElementById('next-song').addEventListener('click', () => {
    localCurrentMs = 0;
    currentTimeLabel.textContent = '0:00';
    seekBar.value = 0;
    ipcRenderer.send('media-next');
});

document.getElementById('prev-song').addEventListener('click', () => {
    localCurrentMs = 0;
    currentTimeLabel.textContent = '0:00';
    seekBar.value = 0;
    ipcRenderer.send('media-prev');
});

volumeSlider.addEventListener('input', (e) => {
    ipcRenderer.send('set-scrcpy-volume', (e.target.value / 100).toFixed(2));
    localStorage.setItem('unite_volume', e.target.value);
});

// --- BOOKMARK CONTROLS ---
document.getElementById('win-min').addEventListener('click', () => ipcRenderer.send('window-min'));
document.getElementById('win-max').addEventListener('click', () => ipcRenderer.send('window-max'));
document.getElementById('win-close').addEventListener('click', () => ipcRenderer.send('window-close'));

// --- DISCORD thing to uhh push info into presence (Rate-Limit Proof) ---
let lastDiscordTitle = '';
let lastDiscordState = null;

function syncDiscordRPC(force = false) {
    if (!isPlaying) {
        if (lastDiscordState === 'paused' && !force) return;
        lastDiscordState = 'paused';
        
        ipcRenderer.send('sync-discord-presence', {
            title: currentTitle,
            artist: document.getElementById('artist-name')?.textContent || '',
            album: document.getElementById('album-name')?.textContent || '',
            isPlaying: false,
            coverUrl: currentCoverUrl
        });
        return;
    }

    if (lastDiscordTitle === currentTitle && lastDiscordState === 'playing' && !force) {
        return;
    }

    lastDiscordTitle = currentTitle;
    lastDiscordState = 'playing';

    // Calculate timestamps ONCE
    const startTimestamp = Math.floor(Date.now() - localCurrentMs);
    const endTimestamp = trackDurationMs > 0 ? Math.floor(startTimestamp + trackDurationMs) : undefined;

    ipcRenderer.send('sync-discord-presence', {
        title: currentTitle,
        artist: document.getElementById('artist-name')?.textContent || '',
        album: document.getElementById('album-name')?.textContent || '',
        isPlaying: true,
        startTimestamp: startTimestamp,
        endTimestamp: endTimestamp,
        coverUrl: currentCoverUrl
    });
}

// --- COVER ART FETCHER ---
let currentCoverUrl = ''; // Global cover URL holder

// --- COVER ART AND DURATION FETCHER ---
async function fetchOnlineCover(title, artist) {
    const coverImg = document.getElementById('cover-image');
    const blankCore = document.getElementById('blank-core');

    // Wipe old track data immediately so it never leaks
    currentCoverUrl = '';
    trackDurationMs = 0;
    
    // Explicitly wipe the old image source
    coverImg.src = ''; 
    coverImg.classList.remove('loaded');
    blankCore.style.display = 'flex';

    const cleanTitle = title.replace(/\(.*?\)|\[.*?\]|feat\..*|ft\..*/gi, '').trim();
    const cleanArtist = artist.replace(/feat\..*|ft\..*|;.*/gi, '').trim();

    try {
        const query = encodeURIComponent(`${cleanTitle} ${cleanArtist}`);
        const response = await fetch(`https://itunes.apple.com/search?term=${query}&entity=song&limit=1`, {
            signal: AbortSignal.timeout(2000)
        });
        const data = await response.json();

        if (data.results && data.results.length > 0) {
            const track = data.results[0];
            if (track.trackTimeMillis) {
                trackDurationMs = track.trackTimeMillis;
                totalTimeLabel.textContent = formatTime(trackDurationMs);
            }
            if (track.artworkUrl100) {
                const hdCover = track.artworkUrl100.replace('100x100bb.jpg', '600x600bb.jpg');
                currentCoverUrl = hdCover;
                coverImg.src = hdCover;
                coverImg.onload = () => {
                    coverImg.classList.add('loaded');
                    blankCore.style.display = 'none';
                };
            }
        }
    } catch (err) {
        // Fallback gracefully on error
        coverImg.src = '';
        coverImg.classList.remove('loaded');
        blankCore.style.display = 'flex';
        
        if (!trackDurationMs || trackDurationMs <= 0) {
            trackDurationMs = 180000;
            totalTimeLabel.textContent = formatTime(trackDurationMs);
        }
    }
    syncDiscordRPC();
}

// --- TRACK INFO LISTENER ---
const trackInfoContainer = document.getElementById('track-info-container');
let currentTitle = '';

ipcRenderer.on('track-info', (event, data) => {
    if (!stateGracePeriod) {
        if (isPlaying !== data.isPlaying) {
            isPlaying = data.isPlaying;
            if (isPlaying) lastTickTime = Date.now();
            updatePlayStateUI();
        }
    }

    if (currentTitle !== data.title) {
        currentTitle = data.title;
        localCurrentMs = data.positionMs || 0;
        lastTickTime = Date.now();

        // If phone sent duration over USB, use it immediately
        if (data.durationMs && data.durationMs > 0) {
            trackDurationMs = data.durationMs;
            totalTimeLabel.textContent = formatTime(trackDurationMs);
        }

        trackInfoContainer.classList.add('slide-out');
        setTimeout(() => {
            document.getElementById('song-name').textContent = data.title;
            document.getElementById('artist-name').textContent = data.artist;
            document.getElementById('album-name').textContent = data.album;
            document.getElementById('compact-title').textContent = `${data.title} / ${data.artist}`;
            
            updateMarquee();
            trackInfoContainer.classList.remove('slide-out');
            
            fetchOnlineCover(data.title, data.artist);
        }, 250);
    }
});

// --- DEVICE CONNECTION LISTENER ---
// --- CLEAN RESET ON DISCONNECT ---
ipcRenderer.on('device-status', (event, status) => {
    const body = document.body;
    const statusText = document.getElementById('status-text');

    if (status.connected) {
        body.classList.remove('disconnected');
        statusText.textContent = `Connected: ${status.name}`;
        seekBar.disabled = false;
        volumeSlider.disabled = false;
    } else {
        body.classList.add('disconnected');
        isPlaying = false;
        updatePlayStateUI();
        
        // Wipe cached title so reconnecting the same song refreshes instantly
        currentTitle = ''; 
        currentCoverUrl = '';
        localCurrentMs = 0;

        statusText.textContent = '-';
        document.getElementById('song-name').textContent = '-';
        document.getElementById('artist-name').textContent = '-';
        document.getElementById('album-name').textContent = '-';
        document.getElementById('compact-title').textContent = '- / -';
        currentTimeLabel.textContent = '0:00';
        totalTimeLabel.textContent = '0:00';
        
        const coverImg = document.getElementById('cover-image');
        coverImg.src = '';
        coverImg.classList.remove('loaded');
        document.getElementById('blank-core').style.display = 'flex';
        
        seekBar.disabled = true;
        volumeSlider.disabled = true;
    }
    updateMarquee();
});

// --- COMPACT MODE TOGGLE ---
const compactBtn = document.getElementById('compact-toggle');
if (compactBtn) {
    compactBtn.addEventListener('click', () => ipcRenderer.send('toggle-compact-mode'));
}
const restoreBtn = document.getElementById('compact-restore-btn');
if (restoreBtn) {
    restoreBtn.addEventListener('click', () => ipcRenderer.send('toggle-compact-mode'));
}

ipcRenderer.on('compact-mode-state', (event, isCompact) => {
    document.body.classList.toggle('compact-mode', isCompact);
    resizeCanvas();
    updateMarquee();
});

// --- MARQUEE ---
function updateMarquee() {
    const scrolls = document.querySelectorAll('.smart-scroll');
    scrolls.forEach(el => {
        const containerWidth = el.parentElement.clientWidth;
        const textWidth = el.scrollWidth;
        if (textWidth > containerWidth && !document.body.classList.contains('disconnected')) {
            el.classList.add('is-scrolling');
        } else {
            el.classList.remove('is-scrolling');
        }
    });
}
window.addEventListener('resize', updateMarquee);

// --------------------------*/
// WAVESCAPE CANVAS ENGINE  */
// ------------------------*/
const canvas = document.getElementById('waves-canvas');
const ctx = canvas.getContext('2d');

function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

let waveStep = 0;
let currentMomentum = 0;
let vinylRotation = 0;
const vinylElement = document.getElementById('vinyl-grooves');

let isWindowFocused = true;
let lastFrameTime = 0;
window.addEventListener('focus', () => isWindowFocused = true);
window.addEventListener('blur', () => isWindowFocused = false);

function drawWaves(currentTime) {
    requestAnimationFrame(drawWaves);

    if (!isWindowFocused) {
        if (currentTime - lastFrameTime < 41.6) return;
    }
    lastFrameTime = currentTime;

    const width = canvas.width;
    const height = canvas.height;
    if (!width || !height) return;

    ctx.clearRect(0, 0, width, height);
    const isCompact = document.body.classList.contains('compact-mode');
    const isSquare = document.body.classList.contains('cover-style-square');

    const targetMomentum = isPlaying ? 1.0 : 0.0;
    currentMomentum += (targetMomentum - currentMomentum) * 0.03;

    // Smooth JS rotation clamped to 360 degrees max
    if (!isCompact && !isSquare && vinylElement) {
        vinylRotation = (vinylRotation + currentMomentum * 0.6) % 360;
        vinylElement.style.transform = `rotate(${vinylRotation}deg)`;
    } else if (vinylElement) {
        // Instantly reset angle when in square/compact mode
        vinylRotation = 0;
        vinylElement.style.transform = 'none';
    }

    const speed = 0.0006 + (currentMomentum * 0.0012);
    waveStep += speed;

    const waveLayers = isCompact ? [
        { amp: height * 0.20, freq: 0.005, speedMult: 0.6, yBase: height * 0.50, alpha: 0.35 }
    ] : [
        { amp: height * 0.14, freq: 0.0030, speedMult: 1.0, yBase: height * 0.40, alpha: 0.45 },
        { amp: height * 0.18, freq: 0.0022, speedMult: 0.7, yBase: height * 0.52, alpha: 0.35 },
        { amp: height * 0.22, freq: 0.0016, speedMult: 0.5, yBase: height * 0.65, alpha: 0.25 },
        { amp: height * 0.26, freq: 0.0012, speedMult: 0.3, yBase: height * 0.78, alpha: 0.18 }
    ];

    waveLayers.forEach((w, index) => {
        ctx.beginPath();
        ctx.moveTo(0, height);

        for (let x = 0; x <= width; x += 8) {
            const y = Math.sin(x * w.freq + waveStep * w.speedMult + index) * w.amp +
                      Math.cos(x * (w.freq * 0.6) + waveStep * 0.4) * (w.amp * 0.35) + w.yBase;
            ctx.lineTo(x, y);
        }

        ctx.lineTo(width, height);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, Math.max(0, w.yBase - w.amp), width, height);
        grad.addColorStop(0, `rgba(${currentAccentRgb}, ${w.alpha * 1.3})`);
        grad.addColorStop(0.5, `rgba(${currentAccentRgb}, ${w.alpha * 0.5})`);
        grad.addColorStop(1, `rgba(0, 0, 0, 0)`);

        ctx.fillStyle = grad;
        ctx.fill();

        ctx.lineWidth = 1.5;
        ctx.strokeStyle = `rgba(${currentAccentRgb}, ${w.alpha * 1.8})`;
        ctx.stroke();
    });
}
drawWaves();

// ----------------------------------*/
// SETTINGS & CUSTOMIZATION ENGINE  */
// --------------------------------*/
const settingsModal = document.getElementById('settings-modal');
const settingsBtn = document.getElementById('settings-toggle');
const closeSettingsBtn = document.getElementById('close-settings-btn');
const applySettingsBtn = document.getElementById('apply-settings-btn');
const resetSettingsBtn = document.getElementById('reset-settings-btn');

if (settingsBtn) settingsBtn.addEventListener('click', () => { settingsModal.style.display = 'flex'; });
if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', () => { settingsModal.style.display = 'none'; });

function loadAllSettings() {
    const bitrate = localStorage.getItem('unite_bitrate') || '320';
    document.getElementById('setting-bitrate').value = bitrate;

    document.getElementById('setting-buffer').value = localStorage.getItem('unite_buffer') || '150';

    const visualizer = localStorage.getItem('unite_visualizer') !== 'false';
    document.getElementById('setting-visualizer').checked = visualizer;
    document.getElementById('waves-canvas').style.display = visualizer ? 'block' : 'none';

    const discordRpc = localStorage.getItem('unite_discord_rpc') !== 'false';
    document.getElementById('setting-discord-rpc').checked = discordRpc;
    ipcRenderer.send('toggle-discord-rpc', discordRpc);

    const coverStyle = localStorage.getItem('unite_cover_style') || 'vinyl';
    document.getElementById('setting-cover-style').value = coverStyle;
    document.body.classList.toggle('cover-style-square', coverStyle === 'square');

    const font = localStorage.getItem('unite_font') || 'Outfit';
    document.getElementById('setting-font').value = font;
    applyCustomFont(font);

    applyCustomColors();

    // Hotkeys (with safety check in case the user has old string-based settings saved)
    const savedHotkeys = JSON.parse(localStorage.getItem('unite_hotkeys') || 'null');
    if (savedHotkeys && typeof savedHotkeys.play === 'object') {
        currentHotkeys = savedHotkeys;
    }
    if (bindBtns.play) {
        bindBtns.play.textContent = formatHotkeyLabel('play');
        bindBtns.next.textContent = formatHotkeyLabel('next');
        bindBtns.prev.textContent = formatHotkeyLabel('prev');
    }
    // Only send the keyboard shortcuts to the backend (Gamepad is local)
    ipcRenderer.send('update-hotkeys', {
        play: currentHotkeys.play.kbd,
        next: currentHotkeys.next.kbd,
        prev: currentHotkeys.prev.kbd
    });
}

if (applySettingsBtn) {
    applySettingsBtn.addEventListener('click', () => {
        const bitrate = document.getElementById('setting-bitrate').value;
        const buffer = document.getElementById('setting-buffer').value;
        
        const visualizer = document.getElementById('setting-visualizer').checked;
        const discordRpc = document.getElementById('setting-discord-rpc').checked;
        const coverStyle = document.getElementById('setting-cover-style').value;
        const font = document.getElementById('setting-font').value;

        // 1. Read old values BEFORE saving the new ones
        const oldBitrate = localStorage.getItem('unite_bitrate') || '320';
        const oldBuffer = localStorage.getItem('unite_buffer') || '150';
        const audioSettingsChanged = (bitrate !== oldBitrate || buffer !== oldBuffer);

        const dayColors = [
            document.getElementById('color-day-bg').value,
            document.getElementById('color-day-surface').value,
            document.getElementById('color-day-accent').value
        ];
        const nightColors = [
            document.getElementById('color-night-bg').value,
            document.getElementById('color-night-surface').value,
            document.getElementById('color-night-accent').value
        ];

        // 2. Save new values to LocalStorage
        localStorage.setItem('unite_bitrate', bitrate);
        localStorage.setItem('unite_buffer', buffer);
        localStorage.setItem('unite_visualizer', visualizer);
        localStorage.setItem('unite_discord_rpc', discordRpc);
        localStorage.setItem('unite_cover_style', coverStyle);
        localStorage.setItem('unite_font', font);
        localStorage.setItem('unite_colors_day', JSON.stringify(dayColors));
        localStorage.setItem('unite_colors_night', JSON.stringify(nightColors));
        localStorage.setItem('unite_hotkeys', JSON.stringify(currentHotkeys));
        ipcRenderer.send('update-hotkeys', {
            play: currentHotkeys.play.kbd,
            next: currentHotkeys.next.kbd,
            prev: currentHotkeys.prev.kbd
        });

        // 3. Trigger restart only when audio settings changed
        if (audioSettingsChanged) {
            ipcRenderer.send('update-audio-settings', { bitrate: bitrate, buffer: buffer });
        }
        ipcRenderer.send('toggle-discord-rpc', discordRpc);

        loadAllSettings();
        settingsModal.style.display = 'none';
    });
}

if (resetSettingsBtn) {
    resetSettingsBtn.addEventListener('click', () => {
        localStorage.clear();
        currentHotkeys = { play: { kbd: '', gp: '' }, next: { kbd: '', gp: '' }, prev: { kbd: '', gp: '' } };
        loadAllSettings();
        settingsModal.style.display = 'none';
    });
}

// --- HELP MODAL ---
const helpModal = document.getElementById('help-modal');
document.getElementById('help-toggle').addEventListener('click', () => helpModal.style.display = 'flex');
document.getElementById('close-help-btn').addEventListener('click', () => helpModal.style.display = 'none');

// -------------------------------------------------------------
// DUAL-BINDING HOTKEY & GAMEPAD ENGINE
// -------------------------------------------------------------
let activeBindingId = null; 
let currentHotkeys = {
    play: { kbd: '', gp: '' },
    next: { kbd: '', gp: '' },
    prev: { kbd: '', gp: '' }
};

const bindBtns = {
    play: document.getElementById('bind-play'),
    next: document.getElementById('bind-next'),
    prev: document.getElementById('bind-prev')
};

function formatHotkeyLabel(action) {
    const h = currentHotkeys[action];
    if (h.kbd && h.gp) return `${h.kbd} OR ${h.gp}`;
    if (h.kbd) return h.kbd;
    if (h.gp) return h.gp;
    return 'Unbound';
}

function startBinding(action) {
    if (activeBindingId) stopBinding();
    activeBindingId = action;
    bindBtns[action].textContent = "Listening...";
    bindBtns[action].classList.add('listening');
}

function stopBinding() {
    if (activeBindingId) {
        bindBtns[activeBindingId].classList.remove('listening');
        bindBtns[activeBindingId].textContent = formatHotkeyLabel(activeBindingId);
        activeBindingId = null;
    }
}

function getElectronKeyString(e) {
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null; 
    let keys = [];
    if (e.ctrlKey) keys.push('CommandOrControl');
    if (e.altKey) keys.push('Alt');
    if (e.shiftKey) keys.push('Shift');
    
    let key = e.key.toUpperCase();
    if (key === ' ') key = 'Space';
    if (key.length === 1 || key.startsWith('F') || key === 'Space' || key === 'Escape' || key === 'Enter') {
        keys.push(key);
        return keys.join('+');
    }
    return null;
}

window.addEventListener('keydown', (e) => {
    if (!activeBindingId) return;
    if (e.key === 'Escape') {
        currentHotkeys[activeBindingId] = { kbd: '', gp: '' }; // Wipe BOTH
        stopBinding();
        return;
    }
    
    e.preventDefault();
    const shortcut = getElectronKeyString(e);
    if (shortcut) {
        currentHotkeys[activeBindingId].kbd = shortcut; // Save Keyboard
        stopBinding();
    }
});

if (bindBtns.play) bindBtns.play.addEventListener('click', () => startBinding('play'));
if (bindBtns.next) bindBtns.next.addEventListener('click', () => startBinding('next'));
if (bindBtns.prev) bindBtns.prev.addEventListener('click', () => startBinding('prev'));

let lastGamepadState = {};
function pollGamepads() {
    const gamepads = navigator.getGamepads();
    for (let i = 0; i < gamepads.length; i++) {
        const gp = gamepads[i];
        if (!gp) continue;
        
        for (let b = 0; b < gp.buttons.length; b++) {
            const pressed = gp.buttons[b].pressed;
            const stateKey = `${i}-${b}`;
            const btnName = `Gamepad ${b}`;

            if (pressed && !lastGamepadState[stateKey]) {
                if (activeBindingId) {
                    currentHotkeys[activeBindingId].gp = btnName; // Save Gamepad
                    stopBinding();
                } else {
                    if (currentHotkeys.play.gp === btnName) document.getElementById('play-pause').click();
                    if (currentHotkeys.next.gp === btnName) document.getElementById('next-song').click();
                    if (currentHotkeys.prev.gp === btnName) document.getElementById('prev-song').click();
                }
            }
            lastGamepadState[stateKey] = pressed;
        }
    }
    requestAnimationFrame(pollGamepads);
}
requestAnimationFrame(pollGamepads);