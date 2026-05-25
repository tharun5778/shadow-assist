# ShadowAssist - Invisible Coding Interview Helper

**ShadowAssist** is a coding interview assistant designed to provide real-time suggestions, complexity analysis, optimal approaches, and clean reference code without appearing in screen sharing.

---

## 🔑 How It Stays Invisible

Most video-conferencing software (Zoom, Teams, Google Meet) on macOS 14+ captures the composite frame-buffer (ScreenCaptureKit), making standard translucent overlays visible to the interviewer if they request a full-screen share.

ShadowAssist bypasses this using **two discrete interfaces**:

1. **Mobile Companion App (100% Invisible)**:
   A premium, dark-mode web app designed specifically for your phone or tablet. You prop your phone up against your laptop bezel. The phone connects to your local Node.js server via WebSockets. Whenever you copy question text on your Mac (`Cmd+C`), the server grabs it, calls Gemini, and pushes the solution directly to your phone. It is physically separated and completely invisible to any software running on your Mac.
   
2. **Stealth Console Camouflage (In Plain Sight)**:
   If you want to view hints on your screen, you can open the Stealth Console. It emulates a terminal screen running standard compiler or database telemetry output (e.g. `webpack-dev-server`, Vite compilation, or Prisma queries). The programming solutions and complexity targets are translated into mock compiler warnings and debug logs, blending in perfectly.

---

## 🛠️ Getting Started

### 1. Launch the Server
The application runs as a local Node.js server.
In your terminal, navigate to this project folder and start the server:
```bash
npm start
```

### 2. Configure Settings & Gemini Key
1. Open the Setup Dashboard in your browser:  
   👉 **[http://localhost:3000](http://localhost:3000)**
2. Input your **Gemini API Key** and click **Save**. (The key will be saved to your local `.env` file).
3. Choose your default options (clipboard monitoring, stealth theme).

### 3. Connect Your Companion Devices
* **Phone Connection (Recommended)**: Scan the QR code displayed on the Setup Dashboard using your phone, or open the local address shown (e.g., `http://192.168.1.XX:3000/mobile.html`).
* **Stealth Console**: If you want to use the disguised on-screen overlay, open **[http://localhost:3000/stealth.html](http://localhost:3000/stealth.html)** and position it on the side of your workspace.

---

## 💡 Usage Workflows

### Method A: Clipboard Monitoring (Zero-Click)
1. Highlight any problem description on your screen (in browser, PDF, or text editor).
2. Press **`Cmd+C`** (Copy).
3. The server detects the change, queries Gemini, and immediately updates your mobile companion and stealth console with the optimized algorithm.

### Method B: Voice Dictation (Stealth Listening)
1. Tap the **🎙️ Listen Question** button on your phone.
2. The phone microphone will transcribe the interviewer's speech (using the browser's high-quality speech engine).
3. When you stop dictation, it automatically queries Gemini and prints the approach, code, complexity, and common follow-up Q&As.

### Method C: Sandbox Testing
1. Paste or type any prompt/question in the **Test Sandbox** text area on the Setup Dashboard (`http://localhost:3000`).
2. Click **Solve Question** to test your connection and view output.
