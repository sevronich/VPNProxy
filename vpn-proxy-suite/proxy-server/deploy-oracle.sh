#!/bin/bash
# =============================================================================
# deploy-oracle.sh - Deploy VPN Proxy to Oracle Cloud VM
# =============================================================================
# Prerequisites:
#   1. OCI CLI installed (see guide) AND configured (oci setup config)
#   2. Or: just use SSH/SCP after VM is created manually
#
# Usage (SSH method - simplest):
#   bash deploy-oracle.sh <VM_PUBLIC_IP> [ssh_key_path] [ssh_user]
#
# Examples:
#   bash deploy-oracle.sh 140.238.45.10
#   bash deploy-oracle.sh 140.238.45.10 ~/.ssh/oracle_key ubuntu
# =============================================================================

set -e

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'

VPS_IP="${1}"
SSH_KEY="${2:-~/.ssh/id_rsa}"
SSH_USER="${3:-ubuntu}"   # Oracle Ubuntu images use 'ubuntu', CentOS uses 'opc'
REMOTE_DIR="/home/${SSH_USER}/vpn-proxy"

if [ -z "$VPS_IP" ]; then
  echo -e "${RED}Usage: bash deploy-oracle.sh <VM_PUBLIC_IP> [ssh_key] [ssh_user]${NC}"
  echo -e "${RED}Example: bash deploy-oracle.sh 140.238.45.10${NC}"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo -e "${GREEN}======================================================${NC}"
echo -e "${GREEN}  Deploying VPN Proxy → Oracle VM ${VPS_IP}          ${NC}"
echo -e "${GREEN}======================================================${NC}"

SSH_OPTS="-i ${SSH_KEY} -o StrictHostKeyChecking=no -o ConnectTimeout=15"

echo -e "\n${YELLOW}[1/4] Testing SSH connection...${NC}"
ssh $SSH_OPTS "${SSH_USER}@${VPS_IP}" "echo 'SSH OK'" || {
  echo -e "${RED}Cannot connect! Check:${NC}"
  echo -e "${RED}  1. VM is running and Public IP is correct${NC}"
  echo -e "${RED}  2. SSH key path is correct: ${SSH_KEY}${NC}"
  echo -e "${RED}  3. Oracle VCN Security List has port 22 open${NC}"
  exit 1
}

echo -e "\n${YELLOW}[2/4] Uploading proxy server files...${NC}"
ssh  $SSH_OPTS "${SSH_USER}@${VPS_IP}" "mkdir -p ${REMOTE_DIR}"
scp -i "${SSH_KEY}" -o StrictHostKeyChecking=no \
    "${SCRIPT_DIR}/server.js" \
    "${SCRIPT_DIR}/package.json" \
    "${SCRIPT_DIR}/setup.sh" \
    "${SSH_USER}@${VPS_IP}:${REMOTE_DIR}/"
echo -e "  Files uploaded ✓"

echo -e "\n${YELLOW}[3/4] Running setup on Oracle VM...${NC}"
ssh $SSH_OPTS "${SSH_USER}@${VPS_IP}" "
  # Oracle Linux / Ubuntu: also need to allow in iptables
  sudo chmod +x ${REMOTE_DIR}/setup.sh
  
  # Fix path for non-root
  export PROXY_DIR=${REMOTE_DIR}
  
  # Run setup (modify to use PROXY_DIR instead of /root/vpn-proxy)
  cd ${REMOTE_DIR}
  
  # Install Node.js
  if ! command -v node &>/dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash - 2>/dev/null || \
    curl -fsSL https://rpm.nodesource.com/setup_18.x | sudo bash - 2>/dev/null || true
    sudo apt-get install -y nodejs 2>/dev/null || sudo yum install -y nodejs 2>/dev/null || true
  fi
  echo 'Node.js: '$(node -v)

  # Install PM2
  sudo npm install -g pm2 -q

  # Start proxy
  pm2 stop vpn-proxy 2>/dev/null || true
  pm2 delete vpn-proxy 2>/dev/null || true
  pm2 start ${REMOTE_DIR}/server.js --name vpn-proxy
  pm2 save
  sudo pm2 startup | tail -1 | sudo bash 2>/dev/null || true

  # Open firewall ports
  # UFW (Ubuntu)
  sudo ufw allow 1080/tcp 2>/dev/null && sudo ufw allow 8080/tcp 2>/dev/null || true
  # firewalld (Oracle Linux / CentOS)
  sudo firewall-cmd --permanent --add-port=1080/tcp 2>/dev/null && \
  sudo firewall-cmd --permanent --add-port=8080/tcp 2>/dev/null && \
  sudo firewall-cmd --reload 2>/dev/null || true
  # iptables fallback
  sudo iptables -I INPUT -p tcp --dport 1080 -j ACCEPT 2>/dev/null || true
  sudo iptables -I INPUT -p tcp --dport 8080 -j ACCEPT 2>/dev/null || true

  echo 'PM2 status:'; pm2 list
"

echo -e "\n${YELLOW}[4/4] Testing connectivity from local machine...${NC}"
sleep 2
# Quick port test
if nc -z -w5 "$VPS_IP" 1080 2>/dev/null; then
  echo -e "  Port 1080 open ✓"
else
  echo -e "${YELLOW}  Port 1080 not reachable yet — may need Oracle Security List update!${NC}"
  echo -e "${YELLOW}  (See guide below)${NC}"
fi

echo ""
echo -e "${GREEN}======================================================${NC}"
echo -e "${GREEN}  Deployment Complete!                                ${NC}"
echo -e "${GREEN}======================================================${NC}"
echo ""
echo -e "  VM IP:         ${GREEN}${VPS_IP}${NC}"
echo -e "  SOCKS5:        ${GREEN}${VPS_IP}:1080${NC}"
echo -e "  HTTP Proxy:    ${GREEN}${VPS_IP}:8080${NC}"
echo -e "  Credentials:   vpnuser / supersecurepassword123"
echo ""
echo -e "${YELLOW}  IMPORTANT: Open ports 1080 + 8080 in Oracle Cloud:${NC}"
echo -e "${YELLOW}  Networking → VCN → Security Lists → Add Ingress Rules${NC}"
echo ""
echo -e "${YELLOW}  Test with curl:${NC}"
echo -e "  curl --socks5-hostname ${VPS_IP}:1080 https://ipapi.co/json/ -U vpnuser:supersecurepassword123"
echo ""
echo -e "${GREEN}  Now update app.js with this IP: ${VPS_IP}${NC}"
