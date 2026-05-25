#!/bin/bash
# =============================================================================
# deploy.sh - Upload & Setup proxy-server.js on a remote VPS
# =============================================================================
# Usage: bash deploy.sh <VPS_IP> [ssh_user]
# Example: bash deploy.sh 140.238.45.10 ubuntu
# =============================================================================

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

VPS_IP="$1"
SSH_USER="${2:-root}"
REMOTE_DIR="/root/vpn-proxy"

if [ -z "$VPS_IP" ]; then
  echo -e "${RED}Usage: bash deploy.sh <VPS_IP> [ssh_user]${NC}"
  echo -e "${RED}Example: bash deploy.sh 140.238.45.10 ubuntu${NC}"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo -e "${GREEN}=====================================================${NC}"
echo -e "${GREEN}  Deploying VPN Proxy to ${VPS_IP}                   ${NC}"
echo -e "${GREEN}=====================================================${NC}"

# 1. Create remote directory
echo -e "\n${YELLOW}[1/3] Creating remote directory...${NC}"
ssh "$SSH_USER@$VPS_IP" "mkdir -p $REMOTE_DIR"

# 2. Upload files
echo -e "\n${YELLOW}[2/3] Uploading server files...${NC}"
scp "$SCRIPT_DIR/server.js" "$SSH_USER@$VPS_IP:$REMOTE_DIR/server.js"
scp "$SCRIPT_DIR/package.json" "$SSH_USER@$VPS_IP:$REMOTE_DIR/package.json"
scp "$SCRIPT_DIR/setup.sh" "$SSH_USER@$VPS_IP:$REMOTE_DIR/setup.sh"
echo -e "  Files uploaded ✓"

# 3. Run setup on remote
echo -e "\n${YELLOW}[3/3] Running setup script on VPS...${NC}"
ssh "$SSH_USER@$VPS_IP" "chmod +x $REMOTE_DIR/setup.sh && bash $REMOTE_DIR/setup.sh"

echo ""
echo -e "${GREEN}Deployment complete!${NC}"
echo -e "Copy this IP into app.js serversList: ${GREEN}$VPS_IP${NC}"
