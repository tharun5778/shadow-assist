// Main Client-Side Controller for ShadowAssist
document.addEventListener('DOMContentLoaded', () => {
  const isMobile = window.location.pathname.includes('mobile.html') || window.location.pathname.includes('overlay.html');
  const isDashboard = !isMobile && !window.location.pathname.includes('stealth.html');
  
  // WebSocket setup
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host || 'localhost:3000';
  const wsUrl = `${wsProtocol}//${host}`;
  let socket;
  let currentSolution = null;
  let activeLanguage = 'python';

  // UI Element bindings
  const statusBadge = document.getElementById('connection-status');

  function updateConnectionStatus(isConnected) {
    if (!statusBadge) return;
    if (isConnected) {
      statusBadge.textContent = isMobile ? 'Online' : 'Connected';
      statusBadge.className = 'badge badge-connected';
    } else {
      statusBadge.textContent = isMobile ? 'Offline' : 'Disconnected';
      statusBadge.className = 'badge badge-disconnected';
    }
  }

  // Connect WebSocket
  function connect() {
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      updateConnectionStatus(true);
      if (isDashboard) {
        logToConsole('system', 'WebSocket connection established.');
      }
    };

    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      handleWebSocketMessage(data);
    };

    socket.onclose = () => {
      updateConnectionStatus(false);
      if (isDashboard) {
        logToConsole('error', 'WebSocket connection lost. Reconnecting in 3s...');
      }
      setTimeout(connect, 3000);
    };
  }

  function sendAction(type, value = null) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type, ...value }));
    }
  }

  // -----------------------------------------------------------------
  // WebSocket Message Router
  // -----------------------------------------------------------------
  function handleWebSocketMessage(data) {
    switch (data.type) {
      case 'init':
        // Synchronize state
        activeLanguage = data.state.outputLanguage || 'python';
        if (isDashboard) {
          syncDashboardUI(data.state);
          // Load past logs
          const consoleBox = document.getElementById('system-console');
          if (consoleBox && data.state.logs) {
            consoleBox.innerHTML = '';
            data.state.logs.forEach(log => appendConsoleLine(log));
          }
        }
        if (isMobile) {
          syncMobileUI(data.state);
        }
        break;

      case 'settings_update':
        if (data.settings.outputLanguage) {
          activeLanguage = data.settings.outputLanguage;
          syncLanguagePillState();
          if (currentSolution) renderCodeSnippet();
        }
        if (isDashboard) {
          syncDashboardUI({ ...data.settings });
        }
        break;

      case 'processing':
        if (isMobile) {
          showMobileLoadingState(data.question);
        }
        if (isDashboard) {
          logToConsole('ai', `Analyzing question: "${data.question.substring(0, 40)}..."`);
        }
        break;

      case 'solution':
        currentSolution = data.solution;
        if (isMobile) {
          renderSolution(data.question, data.solution);
        }
        if (isDashboard) {
          logToConsole('ai', 'Solution received successfully.');
        }
        break;

      case 'clear':
        currentSolution = null;
        if (isMobile) {
          resetMobileUI();
        }
        if (isDashboard) {
          logToConsole('system', 'State reset.');
        }
        break;

      case 'log':
        if (isDashboard) {
          appendConsoleLine(data.log);
        }
        break;

      case 'error':
        if (isDashboard) {
          logToConsole('error', data.message);
        } else if (isMobile) {
          alert(`Error: ${data.message}`);
          resetMobileUI();
        }
        break;
    }
  }

  // -----------------------------------------------------------------
  // Dashboard Specific Controller Logic
  // -----------------------------------------------------------------
  if (isDashboard) {
    const configForm = document.getElementById('settings-form');
    const apiKeyInput = document.getElementById('api-key');
    const defaultLangSelect = document.getElementById('default-lang');
    const sandboxInput = document.getElementById('sandbox-input');
    const btnSolve = document.getElementById('btn-sandbox-solve');

    // Fetch config on load
    fetch('/api/config')
      .then(res => res.json())
      .then(config => {
        // Build companion page QR code
        generateQRCode(config.localIp, config.port);
        
        // Setup initial UI states
        if (config.apiKeySet) {
          apiKeyInput.placeholder = '••••••••••••••••••••••••••••••••';
        }
        defaultLangSelect.value = config.outputLanguage;
        activeLanguage = config.outputLanguage;
      });

    // Form Submission
    configForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const apiKey = apiKeyInput.value.trim();
      const clipboardWatching = document.querySelector('#clipboard-selector .option-card.selected').dataset.value === 'true';
      const stealthMode = document.querySelector('#stealth-selector .option-card.selected').dataset.value;
      const outputLanguage = defaultLangSelect.value;

      const payload = { clipboardWatching, stealthMode, outputLanguage };
      if (apiKey) {
        payload.apiKey = apiKey;
      }

      fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      .then(res => res.json())
      .then(res => {
        if (res.success) {
          apiKeyInput.value = '';
          if (apiKey) {
            apiKeyInput.placeholder = '••••••••••••••••••••••••••••••••';
          }
          alert('Configuration saved & synced.');
        }
      });
    });

    // Option Selector Click Events (Clipboard & Stealth Theme)
    setupCardSelectors('clipboard-selector');
    setupCardSelectors('stealth-selector');

    function setupCardSelectors(containerId) {
      const container = document.getElementById(containerId);
      if (!container) return;

      container.addEventListener('click', (e) => {
        const card = e.target.closest('.option-card');
        if (!card) return;

        // Toggle selected state
        container.querySelectorAll('.option-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        
        // Auto save settings when selector changes (except API key which needs submit)
        if (containerId === 'clipboard-selector') {
          const val = card.dataset.value === 'true';
          sendAction('toggle_clipboard', { value: val });
        } else if (containerId === 'stealth-selector') {
          const val = card.dataset.value;
          sendAction('set_stealth', { value: val });
        }
      });
    }

    // Sync state coming from WS init/update
    function syncDashboardUI(state) {
      if (state.clipboardWatching !== undefined) {
        const selector = document.getElementById('clipboard-selector');
        selector.querySelectorAll('.option-card').forEach(c => {
          c.classList.toggle('selected', c.dataset.value === String(state.clipboardWatching));
        });
      }
      if (state.stealthMode !== undefined) {
        const selector = document.getElementById('stealth-selector');
        selector.querySelectorAll('.option-card').forEach(c => {
          c.classList.toggle('selected', c.dataset.value === state.stealthMode);
        });
      }
      if (state.outputLanguage !== undefined) {
        defaultLangSelect.value = state.outputLanguage;
      }
    }

    // Solve sandbox question
    btnSolve.addEventListener('click', () => {
      const query = sandboxInput.value.trim();
      if (!query) return;
      logToConsole('system', 'Sending manual question from Sandbox...');
      sendAction('solve', { text: query });
    });

    // Console rendering
    function logToConsole(source, msg) {
      const time = new Date().toLocaleTimeString();
      appendConsoleLine({ time, source, message: msg });
    }

    function appendConsoleLine(logObj) {
      const consoleBox = document.getElementById('system-console');
      if (!consoleBox) return;

      const div = document.createElement('div');
      div.className = 'console-line';
      div.innerHTML = `<span class="time">${logObj.time}</span> <span class="src src-${logObj.source}">[${logObj.source}]</span> ${escapeHtml(logObj.message)}`;
      consoleBox.appendChild(div);
      
      // Auto scroll
      consoleBox.scrollTop = consoleBox.scrollHeight;
    }

    // Generate Sync QR code
    function generateQRCode(localIp, port) {
      const link = `http://${localIp}:${port}/mobile.html`;
      const anchor = document.getElementById('companion-link');
      anchor.href = link;
      anchor.textContent = link;

      const qrContainer = document.getElementById('qrcode');
      qrContainer.innerHTML = ''; // clear

      // Use CDN QRCode
      if (typeof QRCode !== 'undefined') {
        new QRCode(qrContainer, {
          text: link,
          width: 180,
          height: 180,
          colorDark : "#0a0b0d",
          colorLight : "#ffffff",
          correctLevel : QRCode.CorrectLevel.H
        });
      } else {
        qrContainer.innerHTML = `<div style="padding:1rem;color:black;">Offline/Could not load QR code. Open link manually: <br><strong style="font-family:monospace">${link}</strong></div>`;
      }
    }
  }

  // -----------------------------------------------------------------
  // Mobile Companion Specific Logic
  // -----------------------------------------------------------------
  if (isMobile) {
    const emptyState = document.getElementById('empty-state');
    const solutionContainer = document.getElementById('solution-container');
    const questionBox = document.getElementById('question-box');
    
    const timeBadge = document.getElementById('time-complexity');
    const spaceBadge = document.getElementById('space-complexity');
    const approachList = document.getElementById('approach-points');
    const codeBox = document.getElementById('code-content');
    const followUpsList = document.getElementById('follow-up-points');
    
    const btnClear = document.getElementById('btn-clear');
    const btnMic = document.getElementById('btn-mic');
    const micText = document.getElementById('mic-text');
    const transcriptOverlay = document.getElementById('transcript-overlay');

    // Language pills listener
    const pillsContainer = document.getElementById('lang-pills');
    pillsContainer.addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;

      pillsContainer.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      activeLanguage = pill.dataset.lang;
      
      // Update server state of default language so it saves for next solve
      sendAction('set_language', { value: activeLanguage });

      if (currentSolution) {
        renderCodeSnippet();
      }
    });

    btnClear.addEventListener('click', () => {
      sendAction('clear');
    });

    // Screenshot bindings (Electron only)
    const btnCaptureScreen = document.getElementById('btn-capture-screen');
    const btnCaptureRegion = document.getElementById('btn-capture-region');

    if (btnCaptureScreen && btnCaptureRegion) {
      try {
        const { ipcRenderer } = require('electron');

        btnCaptureScreen.addEventListener('click', () => {
          showMobileLoadingState('Capturing screen...');
          ipcRenderer.send('capture-screen');
        });

        btnCaptureRegion.addEventListener('click', () => {
          showMobileLoadingState('Select region with crosshairs...');
          ipcRenderer.send('capture-region');
        });

        ipcRenderer.on('screen-captured', (event, base64) => {
          showMobileLoadingState('Sending screenshot to Gemini...');
          sendAction('solve_image', { image: base64 });
        });

        ipcRenderer.on('screen-capture-error', (event, errorMsg) => {
          alert('Screen Capture Error: ' + errorMsg);
          resetMobileUI();
        });
      } catch (err) {
        console.warn('Electron IPC screenshot capture not available in browser.');
        btnCaptureScreen.style.display = 'none';
        btnCaptureRegion.style.display = 'none';
      }
    }

    // Mobile Camera / Image Upload bindings
    const btnCamera = document.getElementById('btn-camera');
    const cameraInput = document.getElementById('camera-input');

    if (btnCamera && cameraInput) {
      btnCamera.addEventListener('click', () => {
        cameraInput.click();
      });

      cameraInput.addEventListener('change', (event) => {
        const file = event.target.files[0];
        if (!file) return;

        showMobileLoadingState('Reading image file...');

        const reader = new FileReader();
        reader.onload = (e) => {
          showMobileLoadingState('Sending photo to Gemini...');
          const rawBase64 = e.target.result.split(',')[1];
          sendAction('solve_image', { image: rawBase64 });
          cameraInput.value = ''; // reset input
        };
        reader.onerror = (err) => {
          alert('Failed to read image: ' + err.message);
          resetMobileUI();
        };
        reader.readAsDataURL(file);
      });
    }

    // Auto-Type Simulator binding
    const btnType = document.getElementById('btn-type');
    if (btnType) {
      btnType.addEventListener('click', () => {
        let count = 5;
        btnType.disabled = true;
        btnType.style.background = 'rgba(239, 68, 68, 0.2)';
        btnType.style.color = 'var(--accent-red)';
        btnType.style.borderColor = 'rgba(239, 68, 68, 0.4)';
        
        const timer = setInterval(() => {
          if (count > 0) {
            btnType.textContent = `Focus Editor! (${count}s)`;
            count--;
          } else {
            clearInterval(timer);
            btnType.textContent = 'Typing...';
            sendAction('type');
            
            // Restore button after countdown triggers
            setTimeout(() => {
              btnType.disabled = false;
              btnType.style.background = 'rgba(139, 92, 246, 0.15)';
              btnType.style.color = '#c084fc';
              btnType.style.borderColor = 'rgba(139, 92, 246, 0.3)';
              btnType.textContent = window.location.pathname.includes('overlay.html') ? '✍️ Auto-Type' : '✍️ Auto-Type Code';
            }, 6000);
          }
        }, 1000);
      });
    }

    function syncMobileUI(state) {
      if (state.lastQuestion && state.lastAnswer) {
        currentSolution = state.lastAnswer;
        renderSolution(state.lastQuestion, state.lastAnswer);
      } else {
        resetMobileUI();
      }
    }

    function showMobileLoadingState(question) {
      emptyState.style.display = 'none';
      solutionContainer.style.display = 'none';
      questionBox.style.display = 'block';
      questionBox.innerHTML = `<strong>Active Question:</strong><br><span style="color:#60a5fa">${escapeHtml(question)}</span>`;
      
      // Set loaders in badges
      const statusBtn = statusBadge;
      statusBtn.textContent = 'Analyzing...';
      statusBtn.className = 'badge badge-processing';
    }

    function renderSolution(question, solution) {
      updateConnectionStatus(true);
      emptyState.style.display = 'none';
      solutionContainer.style.display = 'block';
      questionBox.style.display = 'block';
      
      questionBox.innerHTML = `<strong>Active Question:</strong><br><span style="color:var(--text-secondary)">${escapeHtml(question)}</span>`;

      // Complexity
      const rawComp = solution.complexity || ''; // Time: O(N) | Space: O(1)
      const parts = rawComp.split('|');
      let timeVal = 'N/A', spaceVal = 'N/A';
      
      parts.forEach(part => {
        if (part.toLowerCase().includes('time')) {
          timeVal = part.replace(/time:?/gi, '').trim();
        } else if (part.toLowerCase().includes('space')) {
          spaceVal = part.replace(/space:?/gi, '').trim();
        }
      });
      timeBadge.textContent = timeVal;
      spaceBadge.textContent = spaceVal;

      // Talking points / Approach
      approachList.innerHTML = '';
      if (solution.approach && Array.isArray(solution.approach)) {
        solution.approach.forEach(pt => {
          const li = document.createElement('li');
          li.textContent = pt;
          approachList.appendChild(li);
        });
      }

      // Code Rendering
      renderCodeSnippet();

      // Follow-ups
      followUpsList.innerHTML = '';
      if (solution.followUps && Array.isArray(solution.followUps)) {
        solution.followUps.forEach(f => {
          const li = document.createElement('li');
          
          // Formats "Q: What is X? -> Ans: Y"
          if (f.includes('->')) {
            const fParts = f.split('->');
            li.innerHTML = `<strong style="color:var(--accent-blue);">${escapeHtml(fParts[0].trim())}</strong><br><span style="color:var(--text-secondary);">${escapeHtml(fParts[1].trim())}</span>`;
          } else {
            li.textContent = f;
          }
          followUpsList.appendChild(li);
        });
      }
    }

    function renderCodeSnippet() {
      if (!currentSolution || !currentSolution.code) return;
      const codeString = currentSolution.code[activeLanguage] || 'No snippet available';
      codeBox.textContent = codeString;
    }

    function syncLanguagePillState() {
      const pillsContainer = document.getElementById('lang-pills');
      if (!pillsContainer) return;
      pillsContainer.querySelectorAll('.pill').forEach(p => {
        p.classList.toggle('active', p.dataset.lang === activeLanguage);
      });
    }

    function resetMobileUI() {
      emptyState.style.display = 'block';
      solutionContainer.style.display = 'none';
      questionBox.style.display = 'none';
      questionBox.textContent = '';
      updateConnectionStatus(true);
    }

    // -----------------------------------------------------------------
    // Voice Speech Recognition Controller
    // -----------------------------------------------------------------
    let recognition;
    let isListening = false;

    if (btnMic && ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window)) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onstart = () => {
        isListening = true;
        btnMic.className = 'btn-action btn-action-mic listening';
        micText.textContent = 'Listening...';
        transcriptOverlay.style.display = 'block';
        transcriptOverlay.textContent = 'Listening: "..."';
      };

      recognition.onresult = (event) => {
        let interimTranscript = '';
        let finalTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          } else {
            interimTranscript += event.results[i][0].transcript;
          }
        }

        const activeText = finalTranscript || interimTranscript;
        transcriptOverlay.textContent = `Listening: "${activeText}"`;

        // If a significant final segment is recorded, we can automatically submit or wait until they click stop.
        // To be safe, we will capture the final transcript and when they stop, we submit.
        if (finalTranscript.trim().length > 15) {
          // Store it temporarily in btnMic dataset
          btnMic.dataset.transcript = (btnMic.dataset.transcript || '') + ' ' + finalTranscript;
        }
      };

      recognition.onerror = (e) => {
        console.error('Speech error:', e.error);
        stopListening();
      };

      recognition.onend = () => {
        stopListening();
      };
      
      function stopListening() {
        if (!isListening) return;
        isListening = false;
        recognition.stop();
        btnMic.className = 'btn-action btn-action-mic';
        micText.textContent = 'Listen Question';
        transcriptOverlay.style.display = 'none';
        
        // Send whatever final transcript was accumulated
        const finalQuestion = btnMic.dataset.transcript ? btnMic.dataset.transcript.trim() : '';
        btnMic.dataset.transcript = ''; // clear cache
        
        if (finalQuestion.length > 10) {
          sendAction('solve', { text: finalQuestion });
        }
      }

      btnMic.addEventListener('click', () => {
        if (isListening) {
          stopListening();
        } else {
          btnMic.dataset.transcript = ''; // reset cache
          recognition.start();
        }
      });
    } else if (btnMic) {
      btnMic.style.display = 'none'; // Hide speech feature if not supported
    }
  }

  // Helper utils
  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Connect client WS
  connect();
});
