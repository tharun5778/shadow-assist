const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { exec } = require('child_process');
const { GoogleGenAI } = require('@google/generative-ai');

// Load environment variables if .env exists
let envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
} else {
  // Create an empty .env file if it doesn't exist
  fs.writeFileSync(envPath, '');
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// Application State
let appState = {
  apiKeySet: !!process.env.GEMINI_API_KEY,
  clipboardWatching: true,
  lastQuestion: '',
  lastAnswer: null, // Should hold the structured JSON from Gemini
  stealthMode: 'console', // 'console', 'db', 'webpack', 'none'
  outputLanguage: 'python',
  logs: [] // Dev/System logs to display in terminal
};

// Log helper
function addLog(source, message) {
  const time = new Date().toLocaleTimeString();
  const logObj = { time, source, message };
  appState.logs.push(logObj);
  // Cap logs at 100
  if (appState.logs.length > 100) {
    appState.logs.shift();
  }
  broadcast({ type: 'log', log: logObj });
  console.log(`[${time}] [${source}] ${message}`);
}

// Helper to get local IP address
function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

// Express API Router
app.get('/api/config', (req, res) => {
  res.json({
    apiKeySet: !!process.env.GEMINI_API_KEY,
    localIp: getLocalIp(),
    port: PORT,
    clipboardWatching: appState.clipboardWatching,
    stealthMode: appState.stealthMode,
    outputLanguage: appState.outputLanguage
  });
});

app.post('/api/config', (req, res) => {
  const { apiKey, clipboardWatching, stealthMode, outputLanguage } = req.body;
  
  if (apiKey !== undefined && apiKey.trim() !== '') {
    process.env.GEMINI_API_KEY = apiKey.trim();
    // Update .env file
    fs.writeFileSync(envPath, `GEMINI_API_KEY=${apiKey.trim()}\n`);
    appState.apiKeySet = true;
    addLog('system', 'Gemini API Key updated successfully.');
  }

  if (clipboardWatching !== undefined) {
    appState.clipboardWatching = clipboardWatching;
    addLog('system', `Clipboard monitoring ${clipboardWatching ? 'enabled' : 'disabled'}.`);
  }

  if (stealthMode !== undefined) {
    appState.stealthMode = stealthMode;
    addLog('system', `Stealth console mode set to: ${stealthMode}.`);
  }

  if (outputLanguage !== undefined) {
    appState.outputLanguage = outputLanguage;
    addLog('system', `Default language changed to: ${outputLanguage}.`);
  }

  // Broadcast settings change
  broadcast({
    type: 'settings_update',
    settings: {
      apiKeySet: appState.apiKeySet,
      clipboardWatching: appState.clipboardWatching,
      stealthMode: appState.stealthMode,
      outputLanguage: appState.outputLanguage
    }
  });

  res.json({ success: true, settings: appState });
});

// WebSocket Handler
wss.on('connection', (ws) => {
  addLog('server', 'New client connected to WebSocket.');
  
  // Send current state on connection
  ws.send(JSON.stringify({
    type: 'init',
    state: {
      apiKeySet: appState.apiKeySet,
      clipboardWatching: appState.clipboardWatching,
      lastQuestion: appState.lastQuestion,
      lastAnswer: appState.lastAnswer,
      stealthMode: appState.stealthMode,
      outputLanguage: appState.outputLanguage,
      logs: appState.logs
    }
  }));

  ws.on('message', async (message) => {
    try {
      const data = JSON.parse(message);
      addLog('websocket', `Received action: ${data.type}`);
      
      switch (data.type) {
        case 'solve':
          if (data.text && data.text.trim()) {
            await solveQuestion(data.text.trim());
          }
          break;
        case 'solve_image':
          if (data.image) {
            await solveImage(data.image);
          }
          break;
        case 'clear':
          appState.lastQuestion = '';
          appState.lastAnswer = null;
          addLog('system', 'State cleared.');
          broadcast({ type: 'clear' });
          break;
        case 'toggle_clipboard':
          appState.clipboardWatching = !!data.value;
          addLog('system', `Clipboard monitoring toggled: ${appState.clipboardWatching}`);
          broadcast({ type: 'settings_update', settings: { clipboardWatching: appState.clipboardWatching } });
          break;
        case 'set_stealth':
          appState.stealthMode = data.value;
          addLog('system', `Stealth mode updated to: ${appState.stealthMode}`);
          broadcast({ type: 'settings_update', settings: { stealthMode: appState.stealthMode } });
          break;
        case 'set_language':
          appState.outputLanguage = data.value;
          addLog('system', `Default language set to: ${appState.outputLanguage}`);
          broadcast({ type: 'settings_update', settings: { outputLanguage: appState.outputLanguage } });
          break;
        case 'type':
          if (appState.lastAnswer && appState.lastAnswer.code) {
            const code = appState.lastAnswer.code[appState.outputLanguage];
            if (code) {
              typeCodeSimulated(code);
            } else {
              addLog('error', `No code snippet available for language: ${appState.outputLanguage}`);
            }
          } else {
            addLog('error', 'Cannot simulate typing: No solved question active.');
          }
          break;
      }
    } catch (err) {
      addLog('error', `WS message parse error: ${err.message}`);
    }
  });

  ws.on('close', () => {
    addLog('server', 'Client disconnected.');
  });
});

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// Clipboard Monitoring (macOS pbpaste)
let lastClipboardText = '';

function pollClipboard() {
  if (!appState.clipboardWatching) {
    setTimeout(pollClipboard, 1000);
    return;
  }

  exec('pbpaste', (error, stdout, stderr) => {
    if (error || stderr) {
      // Quietly ignore clipboard errors
      setTimeout(pollClipboard, 1000);
      return;
    }

    const currentText = stdout.trim();
    
    // Check if currentText is empty, same as before, or too short to be a coding problem
    if (currentText && currentText !== lastClipboardText) {
      lastClipboardText = currentText;
      
      // Filter out small texts (like simple copy paste commands or words)
      // Only solve if text is at least 30 chars
      if (currentText.length >= 30) {
        addLog('watcher', `Clipboard change detected (${currentText.length} chars). Processing...`);
        solveQuestion(currentText);
      }
    }
    setTimeout(pollClipboard, 1000);
  });
}

// Start clipboard polling
pollClipboard();

// Gemini API Solving Logic
async function solveQuestion(questionText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    addLog('error', 'Cannot process: Gemini API Key is missing. Configure it on the Dashboard.');
    broadcast({ type: 'error', message: 'API Key not set. Please set it in the settings.' });
    return;
  }

  appState.lastQuestion = questionText;
  broadcast({ type: 'processing', question: questionText });
  addLog('ai', 'Sending question to Gemini API...');

  try {
    // We instantiate the client. Note: in newer @google/generative-ai versions, we use GoogleGenAI or GoogleGenAI client, or simple constructor:
    // const { GoogleGenAI } = require('@google/generative-ai');
    // For Node.js SDK, the standard importing:
    // const { GoogleGenAI } = require('@google/generative-ai');
    // Wait, let's verify how the generative ai package is instantiated.
    // Usually:
    // const { GoogleGenAI } = require('@google/generative-ai');
    // or
    // const { GoogleGenerativeAI } = require('@google/generative-ai');
    // Let's use GoogleGenerativeAI since it is the most common name in SDK:
    // const genAI = new GoogleGenerativeAI(apiKey);
    // Let's make sure we support both imports or require('generative-ai') correctly.
    // Let's check which is exported.
    // In @google/generative-ai, it is:
    // const { GoogleGenerativeAI } = require('@google/generative-ai');
    // Let's check if the module we imported uses GoogleGenerativeAI.
    // Yes! Let's correct the import.
    let GoogleGenerativeAI;
    try {
      GoogleGenerativeAI = require('@google/generative-ai').GoogleGenerativeAI;
    } catch(e) {
      addLog('error', 'Module import failed: ' + e.message);
    }
    
    if (!GoogleGenerativeAI) {
      throw new Error('GoogleGenerativeAI export not found in @google/generative-ai');
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    
    // We want a very fast, reliable model. gemini-2.5-flash is excellent.
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      generationConfig: { responseMimeType: 'application/json' }
    });

    const prompt = `You are a stealth interview assistant. You are helping a candidate solve a coding challenge in real-time.
Analyze this problem:
"""
${questionText}
"""

Generate a highly structured JSON response that the candidate can skim in 5 seconds.
The JSON must follow this schema exactly:
{
  "approach": [
    "Brief point 1 of optimal strategy (verbal talking point)",
    "Brief point 2 (data structures, logic)",
    "Brief point 3 (key edge cases)"
  ],
  "complexity": "Time: O(...) | Space: O(...)",
  "code": {
    "python": "Clean, optimized, commented Python solution code here",
    "javascript": "Clean, optimized, commented JS/TS/React (JSX/TSX) solution code here",
    "cpp": "Clean, optimized, commented C++ solution code here",
    "java": "Clean, optimized, commented Java solution code here"
  },
  "followUps": [
    "Q1: Interviewer ask? -> Ans: 1-sentence explanation",
    "Q2: Interviewer ask? -> Ans: 1-sentence explanation"
  ],
  "stealthLogs": [
    "4-6 plain-text log messages masqueraded as standard developer compiler, network, database, or system activity logs, but encoding clues about the solution. DO NOT output markdown or bold text. Keep log structures strict.",
    "Example for Two-Pointer sum problem:",
    "[INFO] query_optimizer.js:42 - Initiating RangeScan filter [left: 0, right: len-1]",
    "[WARN] index_advisor.js:18 - Scan requires O(N) linear time & O(1) space optimizations",
    "[DEBUG] connection_pool.js:88 - Yield loop active while (left < right)",
    "[DEBUG] query_executor.js:105 - Sum match: increment left if sum < target, else decrement right"
  ]
}

Ensure all code snippet values are clean string variables. Provide exactly this JSON structure.`;

    const result = await model.generateContent(prompt);
    const responseText = result.response.text();
    
    // Parse the JSON output
    const parsedData = JSON.parse(responseText);
    
    appState.lastAnswer = parsedData;
    addLog('ai', 'Gemini successfully solved the problem!');
    
    broadcast({
      type: 'solution',
      question: questionText,
      solution: parsedData
    });
  } catch (err) {
    addLog('error', `Failed to get solution from Gemini: ${err.message}`);
    broadcast({ type: 'error', message: `Gemini Error: ${err.message}` });
  }
}

// Gemini API Image Solving Logic
async function solveImage(base64Image) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    addLog('error', 'Cannot process image: Gemini API Key is missing.');
    broadcast({ type: 'error', message: 'API Key not set. Please set it in the settings.' });
    return;
  }

  appState.lastQuestion = '[Screenshot Capture]';
  broadcast({ type: 'processing', question: 'Analyzing screenshot...' });
  addLog('ai', 'Sending screenshot to Gemini API...');

  try {
    let GoogleGenerativeAI;
    try {
      GoogleGenerativeAI = require('@google/generative-ai').GoogleGenerativeAI;
    } catch(e) {
      addLog('error', 'Module import failed: ' + e.message);
    }
    
    if (!GoogleGenerativeAI) {
      throw new Error('GoogleGenerativeAI export not found in @google/generative-ai');
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      generationConfig: { responseMimeType: 'application/json' }
    });

    const imagePart = {
      inlineData: {
        data: base64Image,
        mimeType: 'image/png'
      }
    };

    const prompt = `You are a stealth interview assistant. You are helping a candidate solve a coding challenge in real-time.
Look at the attached screenshot. Find the coding problem statement/description, read it carefully, extract the text of the problem description, and solve it.

Generate a highly structured JSON response that the candidate can skim in 5 seconds.
The JSON must follow this schema exactly:
{
  "approach": [
    "Brief point 1 of optimal strategy (verbal talking point)",
    "Brief point 2 (data structures, logic)",
    "Brief point 3 (key edge cases)"
  ],
  "complexity": "Time: O(...) | Space: O(...)",
  "code": {
    "python": "Clean, optimized, commented Python solution code here",
    "javascript": "Clean, optimized, commented JS/TS/React (JSX/TSX) solution code here",
    "cpp": "Clean, optimized, commented C++ solution code here",
    "java": "Clean, optimized, commented Java solution code here"
  },
  "followUps": [
    "Q1: Interviewer ask? -> Ans: 1-sentence explanation",
    "Q2: Interviewer ask? -> Ans: 1-sentence explanation"
  ],
  "stealthLogs": [
    "4-6 plain-text log messages masqueraded as standard developer compiler, network, database, or system activity logs, but encoding clues about the solution. DO NOT output markdown or bold text. Keep log structures strict.",
    "Example for Two-Pointer sum problem:",
    "[INFO] query_optimizer.js:42 - Initiating RangeScan filter [left: 0, right: len-1]",
    "[WARN] index_advisor.js:18 - Scan requires O(N) linear time & O(1) space optimizations",
    "[DEBUG] connection_pool.js:88 - Yield loop active while (left < right)",
    "[DEBUG] query_executor.js:105 - Sum match: increment left if sum < target, else decrement right"
  ]
}

Ensure all code snippet values are clean string variables. Provide exactly this JSON structure.`;

    const result = await model.generateContent([prompt, imagePart]);
    const responseText = result.response.text();
    
    const parsedData = JSON.parse(responseText);
    
    appState.lastAnswer = parsedData;
    addLog('ai', 'Gemini successfully solved the screenshot problem!');
    
    broadcast({
      type: 'solution',
      question: 'Screenshot Capture',
      solution: parsedData
    });
  } catch (err) {
    addLog('error', `Failed to solve screenshot: ${err.message}`);
    broadcast({ type: 'error', message: `Gemini Error: ${err.message}` });
  }
}

// macOS simulated human-like keystrokes via AppleScript
function typeCodeSimulated(codeText) {
  // Save to temporary AppleScript file to avoid shell command escaping issues
  const tempScriptPath = path.join(os.tmpdir(), `shadow_type_${Date.now()}.scpt`);
  
  // Escape backslashes and double quotes for AppleScript string literals
  const escapedCode = codeText
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '" & return & "'); // Connect lines using AppleScript return
  
  const scriptContent = `
    tell application "System Events"
      -- Re-verify that user has focused the editor (already delayed in client)
      set codeText to "${escapedCode}"
      repeat with c in characters of codeText
        if c is return or c is "\n" or c is character id 10 or c is character id 13 then
          key code 36
          delay (random number from 0.4 to 0.8)
        else
          keystroke c
          delay (random number from 0.015 to 0.07) -- realistic developer typing speed (WPM ~90-130)
        end if
      end repeat
    end tell
  `;
  
  try {
    fs.writeFileSync(tempScriptPath, scriptContent);
    addLog('system', 'Simulating typing inside the active window...');
    
    exec(`osascript "${tempScriptPath}"`, (err, stdout, stderr) => {
      // Cleanup script file
      try { fs.unlinkSync(tempScriptPath); } catch(e) {}
      
      if (err) {
        addLog('error', 'Keystroke simulation failed: ' + err.message);
        addLog('error', 'Verify System Settings > Privacy & Security > Accessibility permissions for Terminal/VS Code.');
        broadcast({ 
          type: 'error', 
          message: 'Keystroke simulation failed. Make sure your Terminal/Electron has Accessibility permissions granted in System Settings.' 
        });
      } else {
        addLog('system', 'Finished typing simulation successfully.');
      }
    });
  } catch (e) {
    addLog('error', 'Failed to initialize typing script: ' + e.message);
  }
}

server.listen(PORT, () => {
  addLog('system', `ShadowAssist Server started on http://localhost:${PORT}`);
  addLog('system', `Companion Mobile URL: http://${getLocalIp()}:${PORT}/mobile.html`);
  addLog('system', `Clipboard monitoring is active on macOS (polls every 1s).`);
});
