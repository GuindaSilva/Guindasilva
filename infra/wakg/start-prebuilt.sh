#!/bin/sh
set -eu
: "${DATABASE_URL:?}" "${ADMIN_EMAIL:?}" "${ADMIN_PASSWORD:?}" "${WAKG_API_KEY:?}"
mkdir -p /data/uploads
if [ ! -s /data/auth-secret ]; then
  umask 077
  node -e 'process.stdout.write(require("crypto").randomBytes(48).toString("hex"))' > /data/auth-secret
fi
export AUTH_SECRET="$(cat /data/auth-secret)"
export NEXTAUTH_SECRET="$AUTH_SECRET"
export NEXTAUTH_URL="$BASE_URL"
rm -rf /tmp/wa-akg /tmp/wakg-release
mkdir -p /tmp/wa-akg /tmp/wakg-release
cd /tmp/wakg-release
BASE_RELEASE=https://github.com/GuindaSilva/Guindasilva/releases/download/wakg-runtime-v1.7.1
echo "Obtendo pacote WA-AKG v1.7.1 pré-compilado..."
curl --fail --silent --show-error --location --retry 35 --retry-delay 10 --retry-all-errors --retry-max-time 380 "$BASE_RELEASE/wakg-runtime.sha256" -o wakg-runtime.sha256
curl --fail --silent --show-error --location --retry 3 --retry-all-errors --max-time 120 "$BASE_RELEASE/wakg-runtime.tar.gz" -o wakg-runtime.tar.gz
sha256sum -c wakg-runtime.sha256
tar -xzf wakg-runtime.tar.gz -C /tmp/wa-akg
rm -rf /tmp/wakg-release
cd /tmp/wa-akg
node -e 'const fs=require("fs"),p="src/server/index.ts";const s=fs.readFileSync(p,"utf8"),needle="if (!req.url) return;";if(!s.includes(needle))throw Error("Unexpected upstream");fs.writeFileSync(p,s.replace(needle,needle+"\n      if(req.url === \"/health\") { res.writeHead(200, {\"Content-Type\":\"application/json\"}); res.end(JSON.stringify({ok:true})); return; }"));'
node -e 'const fs=require("fs"),p="src/modules/whatsapp/instance.ts",s=fs.readFileSync(p,"utf8"),a="    fetchLatestBaileysVersion,",b="const { version } = await fetchLatestBaileysVersion();";if(!s.includes(a)||!s.includes(b))throw Error("Unexpected WA-AKG instance");fs.writeFileSync(p,s.replace(a,a+"\n    fetchLatestWaWebVersion,").replace(b,"const liveVersion = await fetchLatestWaWebVersion({signal: AbortSignal.timeout(12000)});\n        const { version } = liveVersion.isLatest ? liveVersion : await fetchLatestBaileysVersion({signal: AbortSignal.timeout(12000)});\n        logger.info(\"Instance\", \"WA version \" + version.join(\".\") + (liveVersion.isLatest ? \" (live)\" : \" (fallback)\"));").replace("const isLoggedOut = code === DisconnectReason.loggedOut;","logger.warn(\"Instance\", \"WA connection close code: \" + String(code));\n                const isLoggedOut = code === DisconnectReason.loggedOut;"));'
npx --no-install prisma db push
node scripts/setup-admin.js "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
node -e 'const {PrismaClient}=require("@prisma/client");const p=new PrismaClient();p.user.update({where:{email:process.env.ADMIN_EMAIL},data:{apiKey:process.env.WAKG_API_KEY}}).then(()=>p.$disconnect()).catch(()=>{console.error("Gateway API key setup failed");process.exit(1)})'
exec node node_modules/tsx/dist/cli.mjs src/server/index.ts
