# ASUSTOR NAS дээр байршуулах заавар

NAS дээрх бусад сайттай ижил аргаар хийнэ. `<...>` утгуудыг өөрийнхөөрөө солино.

| Зүйл | Утга |
|---|---|
| Хаяг | **https://zar.example.mn** (санал болгож буй, өөрөөр сонгож болно) |
| NAS | ASUSTOR, `<NAS-IP>`, ARM (aarch64), RAM 824MB |
| Зам | `~/jagsaalt` |
| Порт | **`3200`** (NAS дээр сул байгаа порт) |
| Гадаад хандалт | Cloudflare Tunnel «<TUNNEL>» → `zar.example.mn` → `http://localhost:3200` |
| Өгөгдөл | Зарууд → Google Sheet. Хэрэглэгчид, зураг, Google түлхүүр → `~/jagsaalt/data/` |
| Нууц | `~/jagsaalt/.env` |

Онцлог (өмнөх сайтуудаас сурсан):
- **NAS дээр `npm install` хийхгүй.** node_modules-ийг компьютер дээр ARM64-д бэлдэнэ (`npm run pack:nas`). Тиймээс build нь хэдхэн секунд үргэлжилж, RAM дүүрэхгүй.
- **`network_mode: host`.** Bridge сүлжээнээс интернэт рүү гарах боломжгүй, харин апп Google Sheet, Facebook, Claude руу хандах ёстой.

---

## Анх удаа байршуулах

### 1. Компьютер дээр (Git Bash)
```bash
cd /c/dev/jagsaalt/Jagsaalt/server
npm run pack:nas                       # → ../jagsaalt-nas.tgz
ssh -i ~/.ssh/<SSH-KEY> <NAS-USER>@<NAS-IP> 'mkdir -p ~/jagsaalt/data'
scp -i ~/.ssh/<SSH-KEY> ../jagsaalt-nas.tgz <NAS-USER>@<NAS-IP>:~/jagsaalt/
# Google service account түлхүүр (README-ийн 1-р алхам):
scp -i ~/.ssh/<SSH-KEY> google-service-account.json <NAS-USER>@<NAS-IP>:~/jagsaalt/data/
ssh -i ~/.ssh/<SSH-KEY> <NAS-USER>@<NAS-IP> 'cd ~/jagsaalt && tar xzf jagsaalt-nas.tgz && rm jagsaalt-nas.tgz && cp -n .env.example .env && chmod 600 .env'
```

### 2. `.env` бөглөх
```bash
ssh -i ~/.ssh/<SSH-KEY> <NAS-USER>@<NAS-IP>
cd ~/jagsaalt && vi .env
```
Заавал бөглөх утгууд:
```
PUBLIC_BASE_URL=https://zar.example.mn
PORT=3200
ADMIN_USERNAME=admin
ADMIN_PASSWORD=анхны-админы-нууц-үг (8+ тэмдэгт)
```
Дараа нь нэмж болох утгууд: `ANTHROPIC_API_KEY` (AI chatbot), `FB_*` (Messenger).

### 3. Асаах
```bash
cd ~/jagsaalt && docker compose up -d --build
docker compose logs --tail 30 app      # "✓ Сервер ажиллаж байна ... N зар уншлаа"
```
LAN дотроос **http://<NAS-IP>:3200** нээгдвэл болсон. `/admin` хаягаар нэвтэрч, **Тохиргоо** табаас нууц үгээ солино.

### 4. Интернэтэд гаргах (Cloudflare Tunnel «<TUNNEL>»)
Шинэ контейнер хэрэггүй, учир нь NAS дээрх `cloudflared` host горимд ажиллаж байгаа.
1. <https://one.dash.cloudflare.com/> → **Networks → Tunnels** → **<TUNNEL>** → **Published application routes** → **Add**.
2. Subdomain `zar`, Domain `example.mn`, Service **HTTP** → `localhost:3200` → **Save**.
3. **https://zar.example.mn** нээгдвэл болсон.

---

## Шинэ хувилбар байршуулах (код өөрчлөгдсөн үед)
Компьютер дээрээ (Git Bash):
```bash
cd /c/dev/jagsaalt/Jagsaalt/server && npm test && npm run pack:nas
scp -i ~/.ssh/<SSH-KEY> ../jagsaalt-nas.tgz <NAS-USER>@<NAS-IP>:~/jagsaalt/
ssh -i ~/.ssh/<SSH-KEY> <NAS-USER>@<NAS-IP> 'cd ~/jagsaalt && tar xzf jagsaalt-nas.tgz && rm jagsaalt-nas.tgz && docker compose up -d --build'
```
- `.env` болон `data/` хэвээр үлдэнэ.
- `.env`-ийн утга солих бол build хэрэггүй, `docker compose up -d` хийхэд хангалттай.
- NAS дахин асах бүрд Docker-ийн эрх хаагддаг. `permission denied ... docker.sock` гэвэл нэг удаа ажиллуулна (NAS-ийн нууц үг асууна):
  `ssh -t -i ~/.ssh/<SSH-KEY> <NAS-USER>@<NAS-IP> "sudo chgrp administrators /var/run/docker.sock && sudo chmod 660 /var/run/docker.sock"`

## Өдөр тутмын ажиллагаа

| Ажил | Команд (`~/jagsaalt` дотор) |
|---|---|
| Байдал харах | `docker compose ps` |
| Алдааны лог | `docker compose logs --tail 100 app` |
| Дахин асаах | `docker compose restart` |
| Агент нэмэх | `docker compose exec -u node app npm run user -- add bat --name "Бат" --phone 99112233` |
| Админы нууц үг мартсан | `docker compose exec -u node app npm run user -- passwd admin` |

## Нөөцлөлт
Зарууд Google Sheet-д байдаг тул Google өөрөө нөөцөлнө. NAS дээр зөвхөн `~/jagsaalt/data/` (хэрэглэгчид, upload хийсэн зураг, Google түлхүүр) болон `.env`-ийг Backup Central-аар нөөцөлнө.
