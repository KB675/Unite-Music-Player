const { app, BrowserWindow, ipcMain, globalShortcut } = require('electron');
const { exec, spawn } = require('child_process');
const path = require('path');
const { Client } = require('@xhayper/discord-rpc');

let mainWindow;

// --- PATH RESOLVER ---
const basePath = app.isPackaged 
    ? path.join(process.resourcesPath, 'bin') 
    : path.join(__dirname, 'bin');

const adbPath = path.join(basePath, 'adb.exe');
const scrcpyPath = path.join(basePath, 'scrcpy.exe');
const nircmdPath = path.join(basePath, 'nircmd.exe');
const adbCmd = `"${adbPath}"`; 

let isDeviceConnected = false;
let audioProcess = null;
let metadataInterval = null;
let currentBitrate = '320';
let currentBuffer = '150';

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 450,
        height: 700,
        minWidth: 350,
        minHeight: 300,
        frame: false,
        transparent: true,
        icon: path.join(__dirname, 'assets', 'UniteIcon.ico'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    });

    mainWindow.loadFile('index.html');
}

app.whenReady().then(() => {
    createWindow();
    initDiscordRPC();
});

// --- METADATA, POSITION & DURATION FETCHER ---
function fetchMetadata() {
    exec(`${adbCmd} shell dumpsys media_session`, (error, stdout) => {
        if (error || !stdout) return;

        const descMatch = stdout.match(/description=([^,\r\n]+)(?:,\s*([^,\r\n]+))?(?:,\s*([^,\r\n]+))?/i);
        const posMatch = stdout.match(/position=(\d+)/);
        const durMatch = stdout.match(/(?:DURATION|duration)=(\d+)/i); // EXTRACTS DURATION OFFLINE!
        const isPlaying = /state=PLAYING\(3\)/i.test(stdout);

        if (mainWindow && !mainWindow.isDestroyed() && descMatch && descMatch[1] && descMatch[1] !== 'null') {
            mainWindow.webContents.send('track-info', {
                title: descMatch[1].trim(),
                artist: descMatch[2] && descMatch[2] !== 'null' ? descMatch[2].trim() : 'Unknown Artist',
                album: descMatch[3] && descMatch[3] !== 'null' ? descMatch[3].trim() : 'Unknown Album',
                positionMs: posMatch ? parseInt(posMatch[1], 10) : 0,
                durationMs: durMatch ? parseInt(durMatch[1], 10) : 0,
                isPlaying: isPlaying
            });
        }
    });
}

// --- DEVICE CONNECTION TRACKER ---
let disconnectCounter = 0;

function checkDeviceConnection() {
    exec(`${adbCmd} devices`, (error, stdout) => {
        if (error) return;

        const lines = stdout.trim().split(/\r?\n/);
        lines.shift();
        const connectedDevice = lines.find(line => line.includes('device') && !line.includes('offline') && !line.includes('unauthorized'));

        if (connectedDevice) {
            disconnectCounter = 0;
            if (!isDeviceConnected) {
                isDeviceConnected = true;
                
                exec(`${adbCmd} shell getprop ro.product.model`, (err, nameOut) => {
                    const deviceName = nameOut ? nameOut.trim() : 'Android Device';
                    if (mainWindow && !mainWindow.isDestroyed()) {
                        mainWindow.webContents.send('device-status', { connected: true, name: deviceName });
                    }
                    
                    if (metadataInterval) clearInterval(metadataInterval);
                    metadataInterval = setInterval(fetchMetadata, 1000);

                    console.log("Starting Audio Stream...");
                    if (audioProcess) audioProcess.kill();
                    
                    audioProcess = spawn(scrcpyPath, [
                        '--no-video', 
                        '--require-audio', 
                        '--no-window', 
                        `--audio-buffer=${currentBuffer}`, 
                        `--audio-bit-rate=${currentBitrate}K`
                    ]);
                    
                    audioProcess.on('exit', () => { audioProcess = null; });
                    audioProcess.on('error', (err) => console.error('Audio Stream Error:', err));
                });
            }
        } else if (isDeviceConnected) {
            disconnectCounter++;
            if (disconnectCounter >= 2) {
                isDeviceConnected = false;
                if (metadataInterval) {
                    clearInterval(metadataInterval);
                    metadataInterval = null;
                }
                if (audioProcess) {
                    audioProcess.kill();
                    audioProcess = null;
                }
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('device-status', { connected: false });
                }
            }
        }
    });
}

setInterval(checkDeviceConnection, 2000);

// --- AUDIO SETTING CHANGER ---
ipcMain.on('update-audio-settings', (event, config) => {
    const newBitrate = config.bitrate || '320';
    const newBuffer = config.buffer || '150';

    // Don't restart audio if bitrate and buffer didn't change!
    if (newBitrate === currentBitrate && newBuffer === currentBuffer) return;

    currentBitrate = newBitrate;
    currentBuffer = newBuffer;

    if (audioProcess) {
        audioProcess.kill();
        audioProcess = null;
    }

    // 350ms cooldown allows the Android ADB socket to flush cleanly without audio bursting
    setTimeout(() => {
        if (isDeviceConnected) {
            console.log(`Restarting Audio Stream at ${currentBitrate}K with ${currentBuffer}ms buffer...`);
            audioProcess = spawn(scrcpyPath, [
                '--no-video', 
                '--require-audio', 
                '--no-window', 
                `--audio-buffer=${currentBuffer}`, 
                `--audio-bit-rate=${currentBitrate}K`
            ]);
            audioProcess.on('exit', () => { audioProcess = null; });
            audioProcess.on('error', (err) => console.error('Audio Stream Error:', err));
        }
    }, 350);
});

// --- MEDIA CONTROLS ---
ipcMain.on('media-play-pause', () => exec(`${adbCmd} shell input keyevent 85`));
ipcMain.on('media-next', () => exec(`${adbCmd} shell input keyevent 87`));
ipcMain.on('media-prev', () => exec(`${adbCmd} shell input keyevent 88`));

ipcMain.on('seek-to-second', (event, targetSecond) => {
    exec(`${adbCmd} shell am broadcast -a com.maxmpz.audioplayer.API_COMMAND -n com.maxmpz.audioplayer/.player.PlayerService --ei cmd 51 --ei pos ${targetSecond}`);
});

ipcMain.on('set-scrcpy-volume', (event, volFraction) => {
    exec(`"${nircmdPath}" setappvolume scrcpy.exe ${volFraction}`);
});

// --- GLOBAL HOTKEY REGISTRATION (Keyboard Only) ---
ipcMain.on('update-hotkeys', (event, hotkeys) => {
    globalShortcut.unregisterAll(); // Clear old hotkeys
    
    // Helper to safely register
    const registerSafe = (key, action) => {
        if (key && !key.startsWith('Gamepad')) {
            try { globalShortcut.register(key, action); } 
            catch(err) { console.error(`Failed to register hotkey: ${key}`); }
        }
    };

    registerSafe(hotkeys.play, () => exec(`${adbCmd} shell input keyevent 85`));
    registerSafe(hotkeys.next, () => exec(`${adbCmd} shell input keyevent 87`));
    registerSafe(hotkeys.prev, () => exec(`${adbCmd} shell input keyevent 88`));
});

// Clear hotkeys when app closes
app.on('will-quit', () => {
    globalShortcut.unregisterAll();
});

// --- WINDOW CONTROLS ---
ipcMain.on('window-min', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.on('window-max', () => {
    if (mainWindow) {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
    }
});
ipcMain.on('window-close', () => { if (mainWindow) mainWindow.close(); });

// --- COMPACT MODE OVERLAY TOGGLE ---
let isCompact = false;
let normalBounds = { width: 450, height: 700 };

ipcMain.on('toggle-compact-mode', () => {
    if (!mainWindow) return;
    isCompact = !isCompact;
    
    if (isCompact) {
        normalBounds = mainWindow.getBounds();
        mainWindow.setMinimumSize(250, 70);
        mainWindow.setAlwaysOnTop(true, 'screen-saver'); 
        mainWindow.setSize(380, 86);
        mainWindow.webContents.send('compact-mode-state', true);
    } else {
        mainWindow.setMinimumSize(350, 300);
        mainWindow.setAlwaysOnTop(false);
        mainWindow.setBounds(normalBounds);
        mainWindow.webContents.send('compact-mode-state', false);
    }
});

// -------------------------*/
// DISCORD RICH PRESENCE   */
// -----------------------*/
const DISCORD_CLIENT_ID = '1538988792432689173'; 

let rpc = null;
let isDiscordRpcEnabled = true;
let lastActivityPayload = null;

function setDiscordActivity(payload) {
    if (!rpc || !rpc.user || !isDiscordRpcEnabled || !payload) return;
    
    const title = payload.title || payload.track?.title;
    const artist = payload.artist || payload.track?.artist;
    const album = payload.album || payload.track?.album;
    const isPlaying = payload.isPlaying !== undefined ? payload.isPlaying : payload.track?.isPlaying;
    const coverUrl = payload.coverUrl || ''; // Grabs the live album artwork URL
    
    if (!title || title === '-') {
        rpc.user.clearActivity().catch(() => {});
        return;
    }

    // DISCORD API SANITIZER (Forces >= 2 characters to satisfy Discord's schema)
    const safeTitle = title.length < 2 ? `${title} ` : title;
    const safeArtist = artist ? (artist.length < 2 ? `by ${artist} ` : `by ${artist}`) : undefined;
    let safeAlbum = album || 'Unite Music Player';
    if (safeAlbum.length < 2) safeAlbum = `Album: ${safeAlbum}`;

    const activity = {
        type: 2,
        details: safeTitle,
        state: safeArtist,
        largeImageKey: (coverUrl && coverUrl.startsWith('http')) ? coverUrl : 'unite_logo',
        largeImageText: safeAlbum,
        instance: false
    };

    if (isPlaying) {
        const start = Date.now() - (payload.positionMs || 0);
        activity.startTimestamp = Math.floor(start);
        if (payload.durationMs && payload.durationMs > (payload.positionMs || 0)) {
            activity.endTimestamp = Math.floor(start + payload.durationMs);
        }
        activity.smallImageKey = 'https://raw.githubusercontent.com/google/material-design-icons/master/png/av/play_arrow/materialicons/24dp/2x/baseline_play_arrow_black_24dp.png';
        activity.smallImageText = 'Playing';
    } else {
        activity.smallImageKey = 'https://raw.githubusercontent.com/google/material-design-icons/master/png/av/pause/materialicons/24dp/2x/baseline_pause_black_24dp.png';
        activity.smallImageText = 'Paused';
    }

    rpc.user.setActivity(activity)
        .then(() => console.log(`Discord Status Updated: ${safeTitle}`))
        .catch((err) => console.error('Discord setActivity Error:', err.message));
}

async function initDiscordRPC() {
    try {
        if (rpc) await rpc.destroy().catch(() => {});
        rpc = new Client({ clientId: DISCORD_CLIENT_ID.trim() });
        
        rpc.on('ready', () => {
            console.log(`Discord RPC Connected as: ${rpc.user?.username}`);
            if (lastActivityPayload) {
                setDiscordActivity(lastActivityPayload);
            }
        });
        
        await rpc.login();
    } catch (err) {
        console.error('Discord RPC Login Error:', err.message);
    }
}

ipcMain.on('sync-discord-presence', (event, payload) => {
    lastActivityPayload = payload;
    setDiscordActivity(payload);
});

ipcMain.on('toggle-discord-rpc', (event, enabled) => {
    isDiscordRpcEnabled = enabled;
    if (!enabled && rpc && rpc.user) {
        rpc.user.clearActivity().catch(() => {});
    }
});

app.on('window-all-closed', () => {
    if (audioProcess) audioProcess.kill();
    app.quit();
});