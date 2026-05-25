#!/bin/bash
# =============================================================================
# VPN Proxy Server - Auto Setup Script for Ubuntu/Debian VPS
# =============================================================================
# Usage: bash setup.sh
# Run this AFTER uploading server.js and package.json to /root/vpn-proxy/
# =============================================================================

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${GREEN}=====================================================${NC}"
echo -e "${GREEN}  VPN Proxy Server - Auto Setup                      ${NC}"
echo -e "${GREEN}=====================================================${NC}"

# --- Step 1: Update packages ---
echo -e "\n${YELLOW}[1/6] Updating system packages...${NC}"
apt-get update -y -q

# --- Step 2: Install Node.js 18 ---
echo -e "\n${YELLOW}[2/6] Installing Node.js 18...${NC}"
if ! command -v node &> /dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
  apt-get install -y nodejs
else
  echo "  Node.js already installed: $(node -v)"
fi

# --- Step 3: Ensure proxy files exist ---
echo -e "\n${YELLOW}[3/6] Checking proxy server files...${NC}"
PROXY_DIR="/root/vpn-proxy"
mkdir -p "$PROXY_DIR"

if [ ! -f "$PROXY_DIR/server.js" ]; then
  echo -e "${RED}  ERROR: server.js not found in $PROXY_DIR${NC}"
  echo -e "${RED}  Please upload server.js first using:${NC}"
  echo -e "${RED}  scp proxy-server/server.js root@<VPS_IP>:/root/vpn-proxy/${NC}"
  exit 1
fi
echo -e "  Files found in $PROXY_DIR ✓"

# --- Step 4: Install PM2 ---
echo -e "\n${YELLOW}[4/6] Installing PM2 process manager...${NC}"
npm install -g pm2 -q
echo -e "  PM2 installed ✓"

# --- Step 5: Start proxy server with PM2 ---
echo -e "\n${YELLOW}[5/6] Starting VPN Proxy Server with PM2...${NC}"
cd "$PROXY_DIR"

# Stop existing instance if running
pm2 stop vpn-proxy 2>/dev/null || true
pm2 delete vpn-proxy 2>/dev/null || true

pm2 start server.js --name "vpn-proxy"
pm2 save
pm2 startup | tail -1 | bash || true
echo -e "  PM2 process started ✓"

# --- Step 6: Configure Firewall ---
echo -e "\n${YELLOW}[6/6] Configuring firewall rules...${NC}"
if command -v ufw &> /dev/null; then
  ufw allow 1080/tcp comment 'VPN SOCKS5 Proxy'
  ufw allow 8080/tcp comment 'VPN HTTP Proxy'
  echo -e "  UFW rules added ✓"
elif command -v firewall-cmd &> /dev/null; then
  firewall-cmd --permanent --add-port=1080/tcp
  firewall-cmd --permanent --add-port=8080/tcp
  firewall-cmd --reload
  echo -e "  firewalld rules added ✓"
else
  echo -e "${YELLOW}  WARNING: No firewall tool found. Please open ports 1080 and 8080 manually in your cloud provider's Security Group/Firewall settings.${NC}"
fi

# --- Done ---
echo ""
echo -e "${GREEN}=====================================================${NC}"
echo -e "${GREEN}  Setup Complete!                                     ${NC}"
echo -e "${GREEN}=====================================================${NC}"
echo ""
echo -e "  SOCKS5 Proxy:  ${GREEN}$(curl -s ifconfig.me):1080${NC}"
echo -e "  HTTP Proxy:    ${GREEN}$(curl -s ifconfig.me):8080${NC}"
echo ""
echo -e "  Credentials:   vpnuser / supersecurepassword123"
echo -e "  (Edit /root/vpn-proxy/server.js to change credentials)"
echo ""
echo -e "  PM2 Status:    ${YELLOW}pm2 status${NC}"
echo -e "  View Logs:     ${YELLOW}pm2 logs vpn-proxy${NC}"
echo ""
echo -e "${YELLOW}  IMPORTANT: Also open ports 1080 and 8080 in your${NC}"
echo -e "${YELLOW}  Oracle Cloud Security List / VCN Ingress Rules!${NC}"
echo ""
