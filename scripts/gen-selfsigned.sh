#!/usr/bin/env bash
# Generate a self-signed TLS certificate (or a private CA plus a server
# certificate signed by it) for Dashing Boulders.
#
#   scripts/gen-selfsigned.sh                      # ./tls, CN=localhost
#   scripts/gen-selfsigned.sh -n game.lan -s DNS:game -s IP:192.168.1.10
#   scripts/gen-selfsigned.sh --ca -o /etc/dashing-boulders/tls -n game.lan
#
# With --ca a local certificate authority is created (ca.pem / ca-key.pem);
# import ca.pem into your browsers/OS trust store once and every server
# certificate you issue with it will be trusted without warnings.
set -euo pipefail

OUT=./tls
CN=localhost
DAYS=825
KEYTYPE=ec
USE_CA=0
OWNER=""
SANS=()

usage() {
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
  cat <<USAGE
Options:
  -o, --out DIR        output directory (default ./tls)
  -n, --name CN        common name / primary DNS name (default localhost)
  -s, --san SAN        extra subjectAltName, e.g. DNS:foo or IP:10.0.0.1 (repeatable)
  -d, --days N         validity in days (default 825, the browser maximum)
  -t, --type ec|rsa    key type: ECDSA P-256 (default) or RSA 3072
      --ca             create/use a local CA in DIR and sign the server cert with it
      --owner U:G      chown the key/cert (e.g. root:dashing-boulders)
  -h, --help           this help
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    -o|--out) OUT=$2; shift 2 ;;
    -n|--name) CN=$2; shift 2 ;;
    -s|--san) SANS+=("$2"); shift 2 ;;
    -d|--days) DAYS=$2; shift 2 ;;
    -t|--type) KEYTYPE=$2; shift 2 ;;
    --ca) USE_CA=1; shift ;;
    --owner) OWNER=$2; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option $1" >&2; usage; exit 2 ;;
  esac
done

command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
[[ "$CN" =~ ^[A-Za-z0-9.*-]+$ ]] || { echo "invalid name: $CN" >&2; exit 2; }

umask 077
mkdir -p "$OUT"

newkey() {
  case "$KEYTYPE" in
    ec) openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1" ;;
    rsa) openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$1" ;;
    *) echo "unknown key type $KEYTYPE" >&2; exit 2 ;;
  esac
}

SAN="DNS:${CN}"
if [ "$CN" = localhost ]; then SAN="$SAN,IP:127.0.0.1,IP:::1"; fi
for s in "${SANS[@]+"${SANS[@]}"}"; do SAN="$SAN,$s"; done

KEY="$OUT/privkey.pem"
CERT="$OUT/fullchain.pem"
newkey "$KEY"

if [ "$USE_CA" = 1 ]; then
  if [ ! -f "$OUT/ca.pem" ]; then
    echo ">> creating local CA in $OUT/ca.pem"
    newkey "$OUT/ca-key.pem"
    openssl req -x509 -new -key "$OUT/ca-key.pem" -sha256 -days 3650 \
      -subj "/CN=Dashing Boulders Local CA" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
      -addext "keyUsage=critical,keyCertSign,cRLSign" \
      -out "$OUT/ca.pem"
  fi
  CSR=$(mktemp); EXT=$(mktemp)
  trap 'rm -f "$CSR" "$EXT"' EXIT
  openssl req -new -key "$KEY" -subj "/CN=${CN}" -out "$CSR"
  cat > "$EXT" <<EXTEOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=${SAN}
EXTEOF
  openssl x509 -req -in "$CSR" -CA "$OUT/ca.pem" -CAkey "$OUT/ca-key.pem" -CAcreateserial \
    -days "$DAYS" -sha256 -extfile "$EXT" -out "$OUT/cert.pem"
  cat "$OUT/cert.pem" "$OUT/ca.pem" > "$CERT"
else
  openssl req -x509 -new -key "$KEY" -sha256 -days "$DAYS" -subj "/CN=${CN}" \
    -addext "subjectAltName=${SAN}" \
    -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
    -addext "extendedKeyUsage=serverAuth" \
    -out "$CERT"
fi

chmod 600 "$KEY"; chmod 644 "$CERT"
if [ -n "$OWNER" ]; then chown "$OWNER" "$KEY" "$CERT"; chmod 640 "$KEY"; fi

echo ">> certificate: $CERT"
echo ">> private key: $KEY"
openssl x509 -in "$CERT" -noout -subject -enddate -ext subjectAltName 2>/dev/null || true
cat <<NEXT

Start the server with:
  dashing-boulders -port 8443 -tls-cert $CERT -tls-key $KEY
NEXT
