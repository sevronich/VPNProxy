/**
 * Local Client Bridge for VPN Proxy Suite
 * Runs locally on the client's machine.
 * Starts a local HTTP/SOCKS proxy server that requires NO password,
 * and transparently forwards all traffic to the authenticated remote Proxy/VPN Server.
 * Communicates connection stats with the Web UI Client.
 */

const net = require('net');
const http = require('http');

// Configuration (Defaults, can be modified via Web UI settings)
let remoteConfig = {
  host: '127.0.0.1', // Default to localhost for testing, change to VPS IP later
  socksPort: 1080,
  httpPort: 8080,
  username: 'vpnuser',
  password: 'supersecurepassword123'
};

const LOCAL_SOCKS_PORT = 10800; // Local SOCKS proxy without auth for browser/system
const CONTROL_PORT = 10801;    // Websocket/HTTP control server for GUI client

let isConnected = false;
let bytesSent = 0;
let bytesReceived = 0;
let latency = 0;

// Set up control API for the GUI dashboard
const controlServer = http.createServer((req, res) => {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      connected: isConnected,
      bytesSent,
      bytesReceived,
      latency,
      remoteConfig
    }));
  } else if (url.pathname === '/connect' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        if (data.host) remoteConfig.host = data.host;
        if (data.socksPort) remoteConfig.socksPort = data.socksPort;
        if (data.username) remoteConfig.username = data.username;
        if (data.password) remoteConfig.password = data.password;

        connectToRemoteVPN((success) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success }));
        });
      } catch (err) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'Invalid input' }));
      }
    });
  } else if (url.pathname === '/disconnect' && req.method === 'POST') {
    isConnected = false;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true }));
  } else {
    res.writeHead(404);
    res.end();
  }
});

controlServer.listen(CONTROL_PORT, () => {
  console.log(`VPN Client Control Bridge running on port ${CONTROL_PORT}`);
});

// Periodic latency checker
setInterval(() => {
  if (!isConnected) return;
  const start = Date.now();
  const socket = net.createConnection(remoteConfig.socksPort, remoteConfig.host, () => {
    latency = Date.now() - start;
    socket.end();
  });
  socket.on('error', () => {
    latency = 999;
  });
}, 5000);

// SOCKS5 Tunnel Bridge (Local unauthenticated -> Remote Authenticated SOCKS5)
function constructSocksConnectPacket(host, port) {
  const isIP = net.isIP(host);
  if (isIP === 4) {
    const ipBuf = Buffer.from(host.split('.').map(num => parseInt(num, 10)));
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(port, 0);
    return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x01]), ipBuf, portBuf]);
  } else {
    const hostBuf = Buffer.from(host, 'utf8');
    const lenBuf = Buffer.from([hostBuf.length]);
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(port, 0);
    return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03]), lenBuf, hostBuf, portBuf]);
  }
}

const localSocksServer = net.createServer((localSocket) => {
  if (!isConnected) {
    localSocket.end();
    return;
  }

  let handshakeStage = 0; // 0 = initial greeting / detection

  localSocket.on('data', (data) => {
    try {
      if (handshakeStage === 0) {
        if (data[0] === 0x05) {
          // --- SOCKS5 Protocol Greeting ---
          localSocket.write(Buffer.from([0x05, 0x00]));
          handshakeStage = 1;
        } else {
          // --- HTTP/HTTPS Proxy Protocol Detection ---
          const requestStr = data.toString('utf8');
          const match = requestStr.match(/^([A-Z]+)\s+([^\s]+)\s+HTTP/);
          if (!match) {
            localSocket.end();
            return;
          }
          const method = match[1];
          const target = match[2];

          let host = '';
          let port = 80;

          if (method === 'CONNECT') {
            const parts = target.split(':');
            host = parts[0];
            port = parseInt(parts[1] || '443', 10);
          } else {
            try {
              const url = new URL(target);
              host = url.hostname;
              port = parseInt(url.port || '80', 10);
            } catch (e) {
              const hostHeader = requestStr.match(/Host:\s*([^\r\n]+)/i);
              if (hostHeader) {
                const parts = hostHeader[1].split(':');
                host = parts[0].trim();
                port = parseInt(parts[1] || '80', 10);
              } else {
                localSocket.end();
                return;
              }
            }
          }

          console.log(`[Bridge HTTP] Routing ${method} request to target: ${host}:${port}`);

          // Connect to remote secure SOCKS5 proxy server
          const remoteSocket = net.connect(remoteConfig.socksPort, remoteConfig.host, () => {
            remoteSocket.write(Buffer.from([0x05, 0x01, 0x02])); // Request User/Pass Auth (0x02)
          });

          let remoteStage = 0; // 0 = remote greeting response, 1 = remote auth response, 2 = remote connection response

          remoteSocket.on('data', (remoteData) => {
            try {
              if (remoteStage === 0) {
                // Remote greeting response. Expect SOCKS5 + Username/Password Auth Method (0x05, 0x02)
                if (remoteData[0] === 0x05 && remoteData[1] === 0x02) {
                  const uBuf = Buffer.from(remoteConfig.username, 'utf8');
                  const pBuf = Buffer.from(remoteConfig.password, 'utf8');
                  const authReq = Buffer.concat([
                    Buffer.from([0x01, uBuf.length]),
                    uBuf,
                    Buffer.from([pBuf.length]),
                    pBuf
                  ]);
                  remoteSocket.write(authReq);
                  remoteStage = 1;
                } else {
                  failConnection();
                }
              } else if (remoteStage === 1) {
                // Remote authentication response. Expect status success (0x01, 0x00)
                if (remoteData[0] === 0x01 && remoteData[1] === 0x00) {
                  const clientRequestPacket = constructSocksConnectPacket(host, port);
                  remoteSocket.write(clientRequestPacket);
                  remoteStage = 2;
                } else {
                  failConnection();
                }
              } else if (remoteStage === 2) {
                // Remote connection response (Success/Fail).
                if (remoteData[1] === 0x00) {
                  if (method === 'CONNECT') {
                    // Send 200 Connection Established back to the browser
                    localSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                  } else {
                    // Send the original HTTP request to the remote server
                    remoteSocket.write(data);
                  }

                  // Remove data handlers and pipe
                  localSocket.removeAllListeners('data');
                  remoteSocket.removeAllListeners('data');

                  localSocket.pipe(remoteSocket);
                  remoteSocket.pipe(localSocket);

                  localSocket.on('data', (d) => { bytesSent += d.length; });
                  remoteSocket.on('data', (d) => { bytesReceived += d.length; });
                } else {
                  failConnection();
                }
              }
            } catch (e) {
              failConnection();
            }
          });

          function failConnection() {
            try {
              localSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
            } catch (e) {}
            localSocket.end();
            remoteSocket.end();
          }

          remoteSocket.on('error', () => {
            failConnection();
          });

          localSocket.on('error', () => {
            remoteSocket.end();
          });
        }
      } else if (handshakeStage === 1) {
        // 2. Client Connection Request. Expect: 0x05, cmd, rsv, atyp, address, port...
        if (data[0] !== 0x05 || data[1] !== 0x01) {
          console.log(`[Bridge Error] Unsupported SOCKS5 command. Version: ${data[0]}, CMD: ${data[1]}`);
          localSocket.write(Buffer.from([0x05, 0x07, 0x00, 0x01, 0,0,0,0, 0,0]));
          localSocket.end();
          return;
        }

        const clientRequestPacket = data;

        // Parse target destination for diagnostic logs
        const atyp = data[3];
        let dstAddr = '';
        let dstPort = 0;
        if (atyp === 0x01) {
          dstAddr = `${data[4]}.${data[5]}.${data[6]}.${data[7]}`;
          dstPort = data.readUInt16BE(8);
        } else if (atyp === 0x03) {
          const len = data[4];
          dstAddr = data.slice(5, 5 + len).toString('utf8');
          dstPort = data.readUInt16BE(5 + len);
        }

        console.log(`[Bridge SOCKS5] Routing request to target: ${dstAddr}:${dstPort}`);

        // Connect to remote secure SOCKS5 proxy server
        const remoteSocket = net.connect(remoteConfig.socksPort, remoteConfig.host, () => {
          // Initiate authentication handshake with remote server
          remoteSocket.write(Buffer.from([0x05, 0x01, 0x02])); // Request User/Pass Auth (0x02)
        });

        let remoteStage = 0; // 0 = remote greeting response, 1 = remote auth response, 2 = remote connection response

        remoteSocket.on('data', (remoteData) => {
          try {
            if (remoteStage === 0) {
              // Remote greeting response. Expect SOCKS5 + Username/Password Auth Method (0x05, 0x02)
              if (remoteData[0] === 0x05 && remoteData[1] === 0x02) {
                // Send Username/Password authentication payload
                const uBuf = Buffer.from(remoteConfig.username, 'utf8');
                const pBuf = Buffer.from(remoteConfig.password, 'utf8');
                const authReq = Buffer.concat([
                  Buffer.from([0x01, uBuf.length]),
                  uBuf,
                  Buffer.from([pBuf.length]),
                  pBuf
                ]);
                remoteSocket.write(authReq);
                remoteStage = 1;
              } else {
                failConnectionSocks();
              }
            } else if (remoteStage === 1) {
              // Remote authentication response. Expect status success (0x01, 0x00)
              if (remoteData[0] === 0x01 && remoteData[1] === 0x00) {
                // Forward the client request packet containing target hostname/port to the remote proxy
                remoteSocket.write(clientRequestPacket);
                remoteStage = 2;
              } else {
                failConnectionSocks();
              }
            } else if (remoteStage === 2) {
              // Remote connection response (Success/Fail details). Forward back to client browser.
              localSocket.write(remoteData);
              handshakeStage = 2;

              // Remove data handlers to start raw piping
              localSocket.removeAllListeners('data');
              remoteSocket.removeAllListeners('data');

              // Setup pipelining
              localSocket.pipe(remoteSocket);
              remoteSocket.pipe(localSocket);

              // Bandwidth usage metrics tracking
              localSocket.on('data', (d) => { bytesSent += d.length; });
              remoteSocket.on('data', (d) => { bytesReceived += d.length; });
            }
          } catch (e) {
            failConnectionSocks();
          }
        });

        function failConnectionSocks() {
          try {
            localSocket.write(Buffer.from([0x05, 0x01, 0x00, 0x01, 0,0,0,0, 0,0]));
          } catch (e) {}
          localSocket.end();
          remoteSocket.end();
        }

        remoteSocket.on('error', () => {
          failConnectionSocks();
        });

        localSocket.on('error', () => {
          remoteSocket.end();
        });
      }
    } catch (err) {
      localSocket.end();
    }
  });
});

function connectToRemoteVPN(callback) {
  // Verify remote connectivity
  console.log(`[Bridge] Attempting to connect to remote SOCKS5 server at ${remoteConfig.host}:${remoteConfig.socksPort}...`);
  let called = false;
  const done = (result) => {
    if (called) return;
    called = true;
    callback(result);
  };

  const start = Date.now();
  const socket = net.createConnection(remoteConfig.socksPort, remoteConfig.host, () => {
    latency = Date.now() - start;
    isConnected = true;
    console.log(`[Bridge] Successfully connected to remote SOCKS5 server! Ping latency: ${latency}ms`);
    socket.end();
    done(true);
  });

  socket.on('error', (err) => {
    console.error(`[Bridge Error] Failed to connect to remote SOCKS5 server at ${remoteConfig.host}:${remoteConfig.socksPort}. Error: ${err.message}`);
    isConnected = false;
    done(false);
  });
}

localSocksServer.listen(LOCAL_SOCKS_PORT, () => {
  console.log(`Local SOCKS Proxy Bridge active at 127.0.0.1:${LOCAL_SOCKS_PORT} (Set this in browser settings)`);
});
