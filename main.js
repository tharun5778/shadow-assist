const { app, BrowserWindow, globalShortcut, ipcMain, desktopCapturer } = require('electron');
const { fork, exec } = require('child_process');
const path = require('path');
const fs = require('fs');

let mainWindow;
let serverProcess;

// Spawn backend server in a separate Node.js process
function startServer() {
  serverProcess = fork(path.join(__dirname, 'server.js'));
  
  serverProcess.on('error', (err) => {
    console.error('Failed to start backend server:', err);
  });

  serverProcess.on('exit', (code) => {
    console.log(`Backend server exited with code ${code}`);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 420,
    height: 600,
    minWidth: 320,
    minHeight: 400,
    frame: false, // Borderless
    transparent: true, // Transparent window
    alwaysOnTop: true, // Float above other windows
    hasShadow: false, // Clean edges without drop-shadow
    skipTaskbar: true, // Don't clutter the macOS dock
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  // Load the overlay HTML page
  mainWindow.loadFile(path.join(__dirname, 'public', 'overlay.html'));

  // CRITICAL: Hides the window content from screen capture and recording on macOS (NSWindowSharingNone)
  mainWindow.setContentProtection(true);

  // CRITICAL: Floating over full-screen apps and virtual desktops (Spaces)
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setAlwaysOnTop(true, 'screen-saver');

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Electron lifecycle hooks
app.whenReady().then(() => {
  // Start server first
  startServer();
  
  // Create the transparent window
  createWindow();

  // Register global hotkey: Command+Option+H to hide/show overlay (Panic Button)
  const toggleShortcut = 'CommandOrControl+Option+H';
  const registered = globalShortcut.register(toggleShortcut, () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });

  if (registered) {
    console.log(`Global hotkey registered: ${toggleShortcut}`);
  } else {
    console.warn(`Failed to register global hotkey: ${toggleShortcut}`);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  // Unregister all hotkeys
  globalShortcut.unregisterAll();
  
  // Clean up server process
  if (serverProcess) {
    serverProcess.kill();
  }
});

// IPC Handler for Instant Full Screen Capture
ipcMain.on('capture-screen', async (event) => {
  try {
    if (mainWindow && mainWindow.isVisible()) {
      mainWindow.hide();
    }

    setTimeout(async () => {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1920, height: 1080 }
      });

      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }

      if (sources.length > 0) {
        const pngBuffer = sources[0].thumbnail.toPNG();
        const base64 = pngBuffer.toString('base64');
        event.reply('screen-captured', base64);
      } else {
        event.reply('screen-capture-error', 'No screens found to capture.');
      }
    }, 250);
  } catch (err) {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
    event.reply('screen-capture-error', err.message);
  }
});

// IPC Handler for Interactive macOS Region Selection Capture
ipcMain.on('capture-region', (event) => {
  const tempPath = path.join(app.getPath('temp'), `shadow_capture_${Date.now()}.png`);
  const command = `/usr/sbin/screencapture -i -x "${tempPath}"`;
  
  if (mainWindow && mainWindow.isVisible()) {
    mainWindow.hide();
  }

  setTimeout(() => {
    exec(command, (error, stdout, stderr) => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }

      if (error) {
        event.reply('screen-capture-error', 'Capture cancelled.');
        return;
      }

      if (fs.existsSync(tempPath)) {
        try {
          const imageBuffer = fs.readFileSync(tempPath);
          const base64 = imageBuffer.toString('base64');
          fs.unlinkSync(tempPath); // delete temp file
          event.reply('screen-captured', base64);
        } catch (e) {
          event.reply('screen-capture-error', 'Failed to process image: ' + e.message);
        }
      } else {
        event.reply('screen-capture-error', 'No capture file created.');
      }
    });
  }, 250);
});
