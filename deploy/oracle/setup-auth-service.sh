#!/usr/bin/env bash
# Sets up the Arcella auth service on an Oracle Cloud Always Free VM (Ubuntu 22.04/24.04, arm64 or x86).
# Run once as root, over SSH:  sudo bash setup-auth-service.sh <public-ip>  (INTERNAL_AUTH_SECRET and MONGODB_URI in the
# environment). Run it again to update to the latest main: keys and settings already on the server are kept.
#
# What it does:
# - builds the service from the public repository inside Docker, so the server needs no Java or Maven of its own;
# - makes the token-signing key and a certificate for the server's address on the server itself (they never leave it);
# - serves HTTPS on port 8443, opened by the host firewall only to Render's outbound addresses (the API);
# - restarts the service on failure and at boot.
# docs/DEPLOYMENT_GUIDE.md walks through the whole cutover.
set -euo pipefail

PUBLIC_IP="${1:?usage: setup-auth-service.sh <public-ip>}"
: "${INTERNAL_AUTH_SECRET:?set INTERNAL_AUTH_SECRET (the same value as the API on Render)}"
: "${MONGODB_URI:?set MONGODB_URI (the same database as the API)}"
REPO="${REPO:-https://github.com/Pablojha/arcella.git}"
# Render Singapore's outbound ranges: the only addresses that may reach the service.
ALLOWED="${ALLOWED_SOURCES:-74.220.52.0/24 74.220.60.0/24}"
ETC=/etc/arcella-auth
SRC=/opt/arcella

if ((${#INTERNAL_AUTH_SECRET} < 32)); then echo "INTERNAL_AUTH_SECRET must be at least 32 characters" >&2; exit 1; fi

echo "== packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq docker.io git openssl iptables-persistent >/dev/null
systemctl enable --now docker >/dev/null

# The 1 GB micro shape needs swap to build; larger shapes skip this.
if (( $(awk '/MemTotal/ { print $2 }' /proc/meminfo) < 2000000 )) && ! swapon --show | grep -q /swapfile; then
  echo "== swap"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== source"
if [[ -d "$SRC/.git" ]]; then git -C "$SRC" fetch -q origin main && git -C "$SRC" reset -q --hard origin/main; else git clone -q --depth 1 "$REPO" "$SRC"; fi

echo "== build"
docker volume create arcella-m2 >/dev/null
docker run --rm -v arcella-m2:/root/.m2 -v "$SRC/backend-springboot":/app -w /app maven:3.9.16-eclipse-temurin-25 mvn -B -q package -DskipTests
install -d -m 755 /opt/arcella-auth
install -m 644 "$SRC/backend-springboot/target/arcella-auth.jar" /opt/arcella-auth/arcella-auth.jar

echo "== keys (kept if they exist)"
install -d -m 750 -o root -g 1000 "$ETC"
if [[ ! -f "$ETC/jwt-private.pem" ]]; then
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$ETC/jwt-private.pem" 2>/dev/null
fi
if [[ ! -f "$ETC/tls.crt" ]] || ! openssl x509 -in "$ETC/tls.crt" -noout -ext subjectAltName 2>/dev/null | grep -q "IP Address:$PUBLIC_IP"; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=arcella-auth" -addext "subjectAltName=IP:$PUBLIC_IP" \
    -keyout "$ETC/tls.key" -out "$ETC/tls.crt" 2>/dev/null
fi
chgrp 1000 "$ETC"/*.pem "$ETC"/tls.* && chmod 640 "$ETC"/*.pem "$ETC"/tls.*

echo "== settings"
umask 077
{
  echo "SPRING_PROFILES_ACTIVE=prod"
  echo "SERVER_PORT=8443"
  echo "SERVER_SSL_ENABLED=true"
  echo "SERVER_SSL_CERTIFICATE=file:$ETC/tls.crt"
  echo "SERVER_SSL_CERTIFICATE_PRIVATE_KEY=file:$ETC/tls.key"
  echo "MONGODB_URI=$MONGODB_URI"
  echo "INTERNAL_AUTH_SECRET=$INTERNAL_AUTH_SECRET"
  # One line, with each newline written as \n (Docker's env files can't hold line breaks; the service reads \n back).
  # printf, not echo: some shells' echo would turn the \n back into line breaks.
  printf 'JWT_PRIVATE_KEY=%s\n' "$(tr -d '\r' < "$ETC/jwt-private.pem" | awk '{ printf "%s\\n", $0 }')"
  echo "ADMIN_EMAIL=${ADMIN_EMAIL:-}"
  echo "MAIL_HOST=${MAIL_HOST:-}"
  echo "MAIL_PORT=${MAIL_PORT:-587}"
  echo "MAIL_USERNAME=${MAIL_USERNAME:-}"
  echo "MAIL_PASSWORD=${MAIL_PASSWORD:-}"
  echo "MAIL_FROM=${MAIL_FROM:-Arcella <no-reply@arcella.app>}"
  echo "GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID:-}"
  echo "GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET:-}"
  echo "GOOGLE_REDIRECT_URI=${GOOGLE_REDIRECT_URI:-https://arcella-seven.vercel.app/api/auth/google/callback}"
} > "$ETC/service.env.new"
# Settings given before (for example Google or mail added later) survive a rerun that leaves them empty.
if [[ -f "$ETC/service.env" ]]; then
  awk 'NR == FNR { i = index($0, "="); if (i && length(substr($0, i + 1))) old[substr($0, 1, i - 1)] = substr($0, i + 1); next }
       { i = index($0, "="); k = substr($0, 1, i - 1); v = substr($0, i + 1); if (v == "" && (k in old)) v = old[k]; print k "=" v }' \
    "$ETC/service.env" "$ETC/service.env.new" > "$ETC/service.env.merged"
  mv "$ETC/service.env.merged" "$ETC/service.env.new"
fi
mv "$ETC/service.env.new" "$ETC/service.env"
chmod 600 "$ETC/service.env"

echo "== service"
cat > /etc/systemd/system/arcella-auth.service <<UNIT
[Unit]
Description=Arcella auth service
After=docker.service
Requires=docker.service

[Service]
Restart=always
RestartSec=5
ExecStartPre=-/usr/bin/docker rm -f arcella-auth
ExecStart=/usr/bin/docker run --name arcella-auth --user 1000:1000 --read-only --tmpfs /tmp -p 8443:8443 \
  --env-file $ETC/service.env -v $ETC:$ETC:ro -v /opt/arcella-auth:/app:ro \
  --memory 700m eclipse-temurin:25-jre java -XX:MaxRAMPercentage=75 -jar /app/arcella-auth.jar
ExecStop=/usr/bin/docker stop arcella-auth

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable arcella-auth >/dev/null
systemctl restart arcella-auth

echo "== firewall: 8443 only from Render"
while iptables -C INPUT -p tcp --dport 8443 -j DROP 2>/dev/null; do iptables -D INPUT -p tcp --dport 8443 -j DROP; done
for source in $ALLOWED; do
  while iptables -C INPUT -p tcp -s "$source" --dport 8443 -j ACCEPT 2>/dev/null; do iptables -D INPUT -p tcp -s "$source" --dport 8443 -j ACCEPT; done
done
for source in $ALLOWED; do iptables -I INPUT 1 -p tcp -s "$source" --dport 8443 -j ACCEPT; done
iptables -A INPUT -p tcp --dport 8443 -j DROP
netfilter-persistent save >/dev/null

echo "== waiting for the service"
for _ in $(seq 1 60); do
  if curl -sk "https://127.0.0.1:8443/actuator/health/readiness" | grep -q '"UP"'; then
    echo "ready on https://$PUBLIC_IP:8443"
    echo "== certificate for the API's AUTH_SERVICE_CA"
    cat "$ETC/tls.crt"
    exit 0
  fi
  sleep 5
done
echo "the service didn't become ready; see: journalctl -u arcella-auth -n 100" >&2
exit 1
