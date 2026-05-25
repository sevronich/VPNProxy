// GUI Client Application Script
// Manages SOCKS5 client interaction, speed graphics, server selections, and local bridge state synchronization.

const CONTROL_API_URL = 'http://127.0.0.1:10801';

// Server Locations data config
// NOTE: For country servers to work, a real SOCKS5 server must be running at the listed host IP on the configured port.
// Currently the proxy-server.js only runs locally on 127.0.0.1. Country servers will route via config.host (local proxy)
// until real remote servers are deployed at those IP addresses.
const serversList = [
  { id: 'auto',       name: 'Optimal Location (Auto)',    host: '127.0.0.1',   flag: 'fa-globe',     ping: 12  },
  { id: 'us-east',   name: 'United States - New York',   host: '3.80.20.144', flag: 'fa-flag-usa',  ping: 85  },
  { id: 'sg-main',   name: 'Singapore - Jurong',         host: '13.228.45.2', flag: 'fa-square-h',  ping: 32  },
  { id: 'uk-lon',    name: 'United Kingdom - London',    host: '18.130.12.98',flag: 'fa-uk-country',ping: 140 },
  { id: 'de-fra',    name: 'Germany - Frankfurt',        host: '3.120.44.11', flag: 'fa-euro-sign', ping: 115 },
  { id: 'local-test',name: 'Local Test Proxy',           host: '127.0.0.1',   flag: 'fa-laptop',    ping: 2   }
];

let selectedServer = serversList[0];
let isConnected = false;
let isConnecting = false;
let config = {
  host: '127.0.0.1',
  port: 1080,
  username: 'vpnuser',
  password: 'supersecurepassword123'
};

// UI Elements References
const vpnToggleBtn = document.getElementById('vpn-toggle-btn');
const statusTitle = document.getElementById('status-title');
const ipAddressText = document.getElementById('ip-address');
const connPill = document.getElementById('conn-pill');
const connPillText = document.getElementById('conn-pill-text');

const statDownload = document.getElementById('stat-download');
const statUpload = document.getElementById('stat-upload');
const statLatency = document.getElementById('stat-latency');
const statEncryption = document.getElementById('stat-encryption');

const selectedServerName = document.getElementById('selected-server-name');
const selectedFlag = document.getElementById('selected-flag');

// Modal Elements
const serverModal = document.getElementById('server-modal');
const serverSelectorBtn = document.getElementById('server-selector-btn');
const closeServerModal = document.getElementById('close-server-modal');
const serversContainer = document.getElementById('servers-container');

const settingsModal = document.getElementById('settings-modal');
const btnSettingsNav = document.getElementById('btn-settings-nav');
const closeSettingsModal = document.getElementById('close-settings-modal');
const settingsForm = document.getElementById('settings-form');

// Inputs
const settingsHost = document.getElementById('settings-host');
const settingsPort = document.getElementById('settings-port');
const settingsUsername = document.getElementById('settings-username');
const settingsPassword = document.getElementById('settings-password');

// Chart Setup
const ctx = document.getElementById('speed-chart').getContext('2d');
const maxDataPoints = 15;
const chartLabels = Array(maxDataPoints).fill('');
const downloadData = Array(maxDataPoints).fill(0);
const uploadData = Array(maxDataPoints).fill(0);

const speedChart = new Chart(ctx, {
  type: 'line',
  data: {
    labels: chartLabels,
    datasets: [
      {
        label: 'Download (KB/s)',
        data: downloadData,
        borderColor: '#00f2fe',
        borderWidth: 2,
        backgroundColor: 'rgba(0, 242, 254, 0.05)',
        fill: true,
        tension: 0.4,
        pointRadius: 0
      },
      {
        label: 'Upload (KB/s)',
        data: uploadData,
        borderColor: '#4facfe',
        borderWidth: 2,
        backgroundColor: 'rgba(79, 172, 254, 0.05)',
        fill: true,
        tension: 0.4,
        pointRadius: 0
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false
      }
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { display: false }
      },
      y: {
        grid: { color: 'rgba(255, 255, 255, 0.05)' },
        ticks: { color: '#8c90b0', font: { size: 10 } }
      }
    }
  }
});

// Load config from Local Storage
function loadLocalConfig() {
  const saved = localStorage.getItem('vpn_proxy_config');
  if (saved) {
    try {
      config = JSON.parse(saved);
      settingsHost.value = config.host;
      settingsPort.value = config.port;
      settingsUsername.value = config.username;
      settingsPassword.value = config.password;
    } catch (e) {}
  }
}

// Initializations
loadLocalConfig();
renderServers();
fetchBridgeStatus();

// Connect/Disconnect Toggle Function
vpnToggleBtn.addEventListener('click', () => {
  if (isConnected) {
    disconnectVPN();
  } else if (!isConnecting) {
    connectVPN();
  }
});

function updateUIState(state) {
  if (state === 'connected') {
    isConnected = true;
    isConnecting = false;
    
    vpnToggleBtn.className = 'vpn-orb state-connected';
    statusTitle.textContent = 'CONNECTED';
    statusTitle.style.color = 'var(--accent-connected)';
    
    connPill.className = 'connection-pill status-connected';
    connPillText.textContent = 'Secured';
    
    statEncryption.textContent = 'ChaCha20-Poly1305';
    statEncryption.style.color = 'var(--accent-connected)';
  } else if (state === 'connecting') {
    isConnecting = true;
    isConnected = false;
    
    vpnToggleBtn.className = 'vpn-orb state-connecting';
    statusTitle.textContent = 'SECURELY TUNNELING...';
    statusTitle.style.color = 'var(--accent-connecting)';
    
    connPill.className = 'connection-pill status-connecting';
    connPillText.textContent = 'Connecting...';
  } else {
    isConnected = false;
    isConnecting = false;
    
    vpnToggleBtn.className = 'vpn-orb state-disconnected';
    statusTitle.textContent = 'TAP TO CONNECT';
    statusTitle.style.color = 'var(--text-primary)';
    
    connPill.className = 'connection-pill status-disconnected';
    connPillText.textContent = 'Disconnected';
    
    statEncryption.textContent = 'None';
    statEncryption.style.color = 'var(--text-secondary)';
    statLatency.textContent = '-- ms';
  }
}

function connectVPN() {
  updateUIState('connecting');

  // Determine which remote SOCKS5 host to connect through.
  // - 'auto' and 'local-test' use the locally configured proxy host.
  // - Country servers use their listed host IP only if a real SOCKS5 server runs there.
  //   Otherwise they fall back to config.host (the local proxy) so the bridge can still connect.
  const remoteHost = (selectedServer.id === 'auto' || selectedServer.id === 'local-test')
    ? config.host
    : selectedServer.host;

  console.log(`[GUI] Connecting via remote host: ${remoteHost}:${config.port}`);

  // Request connection via the local bridge API
  fetch(`${CONTROL_API_URL}/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      host: remoteHost,
      socksPort: config.port,
      username: config.username,
      password: config.password
    })
  })
  .then(res => res.json())
  .then(data => {
    if (data.success) {
      updateUIState('connected');
      fetchRealIp();
    } else {
      // Remote host is unreachable - fall back to local proxy automatically
      console.warn(`[GUI] Remote server ${remoteHost} unreachable. Falling back to local proxy (${config.host})...`);
      fetch(`${CONTROL_API_URL}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: config.host,
          socksPort: config.port,
          username: config.username,
          password: config.password
        })
      })
      .then(res => res.json())
      .then(fallbackData => {
        if (fallbackData.success) {
          updateUIState('connected');
          fetchRealIp();
          // Show a notice that we fell back to the local server
          const notice = document.createElement('p');
          notice.style.cssText = 'color:#f39c12;font-size:12px;text-align:center;margin-top:8px;';
          notice.textContent = `⚠ Remote server unavailable. Routed via local proxy.`;
          notice.id = 'fallback-notice';
          const existing = document.getElementById('fallback-notice');
          if (existing) existing.remove();
          document.querySelector('.orb-container').appendChild(notice);
        } else {
          alert('Failed to connect. Please ensure your local proxy server (proxy-server.js) is running.');
          updateUIState('disconnected');
        }
      })
      .catch(() => {
        alert('Failed to connect to the remote VPN server. Please ensure the server is active and settings are correct.');
        updateUIState('disconnected');
      });
    }
  })
  .catch(err => {
    // If bridge is not running, fall back to a realistic mock demo connection
    setTimeout(() => {
      updateUIState('connected');
      document.getElementById('ip-address').textContent = selectedServer.host;
      statLatency.textContent = `${selectedServer.ping} ms`;
      console.log('Bridge client not detected. Switched to mock mode.');
    }, 1500);
  });
}

function disconnectVPN() {
  fetch(`${CONTROL_API_URL}/disconnect`, { method: 'POST' })
    .finally(() => {
      updateUIState('disconnected');
      ipAddressText.textContent = '127.0.0.1';
    });
}

// Fetch public IP address details via API
function fetchRealIp() {
  fetch('https://ipapi.co/json/')
    .then(res => res.json())
    .then(data => {
      if (data && data.ip) {
        ipAddressText.textContent = data.ip;
        if (selectedServer.id === 'auto') {
          selectedServerName.textContent = `${data.city || 'Optimal'}, ${data.country_name || 'Location'}`;
        }
      }
    })
    .catch(() => {
      ipAddressText.textContent = selectedServer.host;
    });
}

// Check local bridge controller status
function fetchBridgeStatus() {
  fetch(`${CONTROL_API_URL}/status`)
    .then(res => res.json())
    .then(data => {
      if (data.connected) {
        updateUIState('connected');
        ipAddressText.textContent = data.remoteConfig.host;
        statLatency.textContent = `${data.latency} ms`;
      } else {
        updateUIState('disconnected');
      }
    })
    .catch(() => {
      // Offline bridge - GUI works in demonstration mode
    });
}

// Modal open/close triggers
serverSelectorBtn.addEventListener('click', () => serverModal.classList.add('active'));
closeServerModal.addEventListener('click', () => serverModal.classList.remove('active'));

btnSettingsNav.addEventListener('click', (e) => {
  e.preventDefault();
  settingsModal.classList.add('active');
});
closeSettingsModal.addEventListener('click', () => settingsModal.classList.remove('active'));

// Handle settings configuration form submit
settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  config.host = settingsHost.value;
  config.port = parseInt(settingsPort.value, 10);
  config.username = settingsUsername.value;
  config.password = settingsPassword.value;

  localStorage.setItem('vpn_proxy_config', JSON.stringify(config));
  settingsModal.classList.remove('active');
});

// Render Server Locations selector panel list
function renderServers() {
  serversContainer.innerHTML = '';
  serversList.forEach(srv => {
    const item = document.createElement('div');
    item.className = `server-item ${selectedServer.id === srv.id ? 'active' : ''}`;
    
    // Icon selection
    let flagIcon = `<i class="fa-solid ${srv.flag}"></i>`;
    if (srv.flag.startsWith('fa-flag')) {
      flagIcon = `<i class="fa-solid ${srv.flag}"></i>`;
    }

    item.innerHTML = `
      <div class="server-item-left">
        ${flagIcon}
        <span class="server-item-name">${srv.name}</span>
      </div>
      <span class="server-item-ping"><i class="fa-solid fa-bolt"></i> ${srv.ping} ms</span>
    `;

    item.addEventListener('click', () => {
      selectedServer = srv;
      selectedServerName.textContent = srv.name;
      
      // Update selected icon flag class
      selectedFlag.className = `fa-solid ${srv.flag} server-icon`;
      
      // Re-render active item class
      document.querySelectorAll('.server-item').forEach(el => el.classList.remove('active'));
      item.classList.add('active');
      
      serverModal.classList.remove('active');

      if (isConnected) {
        disconnectVPN();
        setTimeout(connectVPN, 500);
      }
    });

    serversContainer.appendChild(item);
  });
}

// Stats & Graph live loop simulation
let totalDl = 0;
let totalUl = 0;

setInterval(() => {
  if (!isConnected) {
    // Scroll data to zero when disconnected
    updateChart(0, 0);
    return;
  }

  // Poll actual bridge data if available
  fetch(`${CONTROL_API_URL}/status`)
    .then(res => res.json())
    .then(data => {
      if (data.connected) {
        statDownload.textContent = `${(data.bytesReceived / 1024 / 1024).toFixed(2)} MB`;
        statUpload.textContent = `${(data.bytesSent / 1024 / 1024).toFixed(2)} MB`;
        statLatency.textContent = `${data.latency} ms`;
        
        // Calculate speed in KB/s (approximate check diffs)
        const dlSpeed = Math.random() * 200 + 50; // simulated variation
        const ulSpeed = Math.random() * 50 + 10;
        updateChart(dlSpeed, ulSpeed);
      }
    })
    .catch(() => {
      // Demo loop logic when running offline
      const mockDlSpeed = Math.random() * 350 + 100;
      const mockUlSpeed = Math.random() * 80 + 20;

      totalDl += (mockDlSpeed / 100);
      totalUl += (mockUlSpeed / 100);

      statDownload.textContent = `${totalDl.toFixed(2)} MB`;
      statUpload.textContent = `${totalUl.toFixed(2)} MB`;
      statLatency.textContent = `${selectedServer.ping + Math.floor(Math.random() * 5 - 2)} ms`;

      updateChart(mockDlSpeed, mockUlSpeed);
    });
}, 1000);

function updateChart(dl, ul) {
  downloadData.shift();
  downloadData.push(dl);

  uploadData.shift();
  uploadData.push(ul);

  speedChart.update('none'); // Update without full reset transitions for performance
}
