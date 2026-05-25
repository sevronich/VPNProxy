# Deploying Your Proxy Server on a Cloud VPS

This proxy server acts similarly to a VPN by routing your traffic through a secure tunnel and changing your visible public IP. Follow these steps to host it on a Cloud VPS (like AWS EC2, DigitalOcean Droplet, Vultr, Linode, etc.).

## 1. Prerequisites
- A remote server running Ubuntu/Debian/CentOS.
- Node.js (v16+) installed on the server.
- Ports `8080` (HTTP) and `1080` (SOCKS5) open in the cloud provider's firewall/security group.

## 2. Server Setup Instructions

### Step 1: Log in to your remote server
```bash
ssh root@your-server-ip
```

### Step 2: Install Node.js (Ubuntu/Debian)
```bash
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt-get install -y nodejs
```

### Step 3: Upload files
Upload `server.js` and `package.json` to the server under a directory (e.g. `/root/proxy`). You can use `scp` or create the files directly on the server.

### Step 4: Run the server in background with PM2
To keep the server running continuously:
```bash
npm install -g pm2
cd /root/proxy
pm2 start server.js --name "vpn-proxy"
pm2 save
pm2 startup
```

## 3. Configuration & Customization
Edit the credentials at the top of `server.js` to secure your server:
```javascript
const USERNAME = 'your_username';
const PASSWORD = 'your_password';
```
Ensure you update the clients with these new credentials!
