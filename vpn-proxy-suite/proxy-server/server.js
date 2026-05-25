/**
 * Secure Dual HTTP and SOCKS5 Proxy Server (Node.js native implementation)
 * Supports basic authentication for both protocols to secure the tunnel.
 */

const net = require('net');
const http = require('http');

// Configuration
// Credentials can be overridden via environment variables:
//   PROXY_USER=myuser PROXY_PASS=mypassword node server.js
const HTTP_PORT  = parseInt(process.env.HTTP_PORT  || '8080', 10);
const SOCKS_PORT = parseInt(process.env.SOCKS_PORT || '1080', 10);
const USERNAME   = process.env.PROXY_USER || 'vpnuser';
const PASSWORD   = process.env.PROXY_PASS || 'supersecurepassword123';


console.log('Starting secure Proxy Server...');

// --- SECTION 1: HTTP & HTTPS CONNECT Proxy ---
const httpServer = http.createServer((req, res) => {
  // Simple HTTP GET/POST proxying
  try {
    const url = new URL(req.url);
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
      method: req.method,
      headers: req.headers
    };

    // Authenticate
    if (!authenticateHttp(req, res)) return;

    const proxyReq = http.request(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', (err) => {
      res.writeHead(502);
      res.end('Bad Gateway');
    });

    req.pipe(proxyReq);
  } catch (err) {
    res.writeHead(400);
    res.end('Invalid URL');
  }
});

// HTTPS Connect tunnel handling
httpServer.on('connect', (req, clientSocket, head) => {
  if (!authenticateHttp(req, clientSocket, true)) return;

  const parts = req.url.split(':');
  const targetHost = parts[0];
  const targetPort = parseInt(parts[1] || '443', 10);

  const serverSocket = net.connect(targetPort, targetHost, () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    serverSocket.write(head);
    clientSocket.pipe(serverSocket);
    serverSocket.pipe(clientSocket);
  });

  serverSocket.on('error', (err) => {
    clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });

  clientSocket.on('error', () => {
    serverSocket.end();
  });
});

function authenticateHttp(req, resOrSocket, isSocket = false) {
  const authHeader = req.headers['proxy-authorization'];
  if (!authHeader) {
    sendHttpAuthRequired(resOrSocket, isSocket);
    return false;
  }

  const [type, credentials] = authHeader.split(' ');
  if (type.toLowerCase() !== 'basic' || !credentials) {
    sendHttpAuthRequired(resOrSocket, isSocket);
    return false;
  }

  const decoded = Buffer.from(credentials, 'base64').toString('utf8');
  const [user, pass] = decoded.split(':');

  if (user === USERNAME && pass === PASSWORD) {
    return true;
  }

  sendHttpAuthRequired(resOrSocket, isSocket);
  return false;
}

function sendHttpAuthRequired(resOrSocket, isSocket) {
  if (isSocket) {
    resOrSocket.write(
      'HTTP/1.1 407 Proxy Authentication Required\r\n' +
      'Proxy-Authenticate: Basic realm="Secure VPN Proxy"\r\n\r\n'
    );
    resOrSocket.end();
  } else {
    resOrSocket.writeHead(407, {
      'Proxy-Authenticate': 'Basic realm="Secure VPN Proxy"'
    });
    resOrSocket.end('Proxy Authentication Required');
  }
}

httpServer.listen(HTTP_PORT, () => {
  console.log(`HTTP/HTTPS Connect Proxy listening on port ${HTTP_PORT}`);
});


// --- SECTION 2: SOCKS5 Server ---
// Native implementation of SOCKS5 (RFC 1928) with Username/Password Authentication (RFC 1929)
const socksServer = net.createServer((socket) => {
  let authenticated = false;

  socket.on('data', (data) => {
    try {
      if (!authenticated) {
        // SOCKS Handshake / Authentication Stage
        handleSocksHandshake(socket, data);
      } else {
        // SOCKS Command/Connection Stage
        handleSocksRequest(socket, data);
      }
    } catch (err) {
      socket.end();
    }
  });

  function handleSocksHandshake(socket, data) {
    // SOCKS version check (must be v5)
    if (data[0] !== 0x05) {
      socket.end();
      return;
    }

    const numMethods = data[1];
    const methods = data.slice(2, 2 + numMethods);

    // We support SOCKS5 username/password auth (0x02)
    if (methods.includes(0x02)) {
      // Respond with selected auth method (0x02)
      socket.write(Buffer.from([0x05, 0x02]));
      
      // Swap out the listener to handle the incoming auth payload
      socket.removeAllListeners('data');
      socket.on('data', (authData) => {
        handleSocksAuth(socket, authData);
      });
    } else {
      // No acceptable methods
      socket.write(Buffer.from([0x05, 0xFF]));
      socket.end();
    }
  }

  function handleSocksAuth(socket, authData) {
    // RFC 1929: auth subnegotiation version must be 0x01
    if (authData[0] !== 0x01) {
      socket.write(Buffer.from([0x01, 0x01])); // Status code 0x01: Failure
      socket.end();
      return;
    }

    const ulen = authData[1];
    const user = authData.slice(2, 2 + ulen).toString('utf8');
    const plen = authData[2 + ulen];
    const pass = authData.slice(3 + ulen, 3 + ulen + plen).toString('utf8');

    if (user === USERNAME && pass === PASSWORD) {
      socket.write(Buffer.from([0x01, 0x00])); // Status code 0x00: Success
      authenticated = true;

      // Swap parser back to handle commands
      socket.removeAllListeners('data');
      socket.on('data', (cmdData) => {
        handleSocksRequest(socket, cmdData);
      });
    } else {
      socket.write(Buffer.from([0x01, 0x01])); // Status code 0x01: Failure
      socket.end();
    }
  }

  function handleSocksRequest(socket, cmdData) {
    if (cmdData[0] !== 0x05) {
      socket.end();
      return;
    }

    const cmd = cmdData[1]; // 0x01 = CONNECT
    if (cmd !== 0x01) {
      // Command not supported
      socket.write(Buffer.from([0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
      socket.end();
      return;
    }

    const atyp = cmdData[3];
    let offset = 4;
    let dstAddr = '';

    if (atyp === 0x01) {
      // IPv4 (4 bytes)
      dstAddr = `${cmdData[4]}.${cmdData[5]}.${cmdData[6]}.${cmdData[7]}`;
      offset += 4;
    } else if (atyp === 0x03) {
      // Domain Name
      const len = cmdData[4];
      dstAddr = cmdData.slice(5, 5 + len).toString('utf8');
      offset += 1 + len;
    } else {
      // Address type not supported
      socket.write(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
      socket.end();
      return;
    }

    const dstPort = cmdData.readUInt16BE(offset);

    // Establish connection to destination server
    const remote = net.connect(dstPort, dstAddr, () => {
      // Reply SOCKS Success
      const reply = Buffer.alloc(10);
      reply[0] = 0x05; // Version
      reply[1] = 0x00; // Success code
      reply[2] = 0x00; // Reserved
      reply[3] = 0x01; // IPv4 address type
      // Rest of bytes are bind address/port (can be zeros)
      socket.write(reply);

      // Remove listener only when we are ready to pipe
      socket.removeAllListeners('data');

      // Start forwarding data
      socket.pipe(remote);
      remote.pipe(socket);
    });

    remote.on('error', (err) => {
      const reply = Buffer.alloc(10);
      reply[0] = 0x05;
      reply[1] = 0x04; // Host unreachable
      reply[2] = 0x00;
      reply[3] = 0x01;
      try { socket.write(reply); } catch (e) {}
      socket.end();
    });

    socket.on('error', () => {
      remote.end();
    });
  }
});

socksServer.listen(SOCKS_PORT, () => {
  console.log(`SOCKS5 Secure Proxy Server listening on port ${SOCKS_PORT}`);
});
