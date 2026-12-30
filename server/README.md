# Үл хөдлөхийн туслах — NAS сервер хувилбар

Google Sheet-тэй шууд холбогдсон бодит вэб сайт + агентын удирдлага + Facebook Messenger AI chatbot.
Таны NAS дээр Docker контейнер хэлбэрээр ажиллаж, **Cloudflare Tunnel**-ээр интернэтэд гарна (router-т порт нээх, статик IP хэрэггүй, HTTPS үнэгүй).

```
                      ┌──────────── NAS (Docker) ─────────────┐
Интернэт ── Cloudflare ── tunnel ──► app :3200                │
                      │              ├─ /          нийтийн каталог
                      │              ├─ /l/12      зарын хуудас (FB preview-тэй)
                      │              ├─ /admin     агентын удирдлага
                      │              ├─ /webhook   Messenger chatbot ──► Claude AI
                      │              └─ data/      хэрэглэгчид, зурагнууд
                      └──────────────────┬────────────────────────┘
                                         ▼
                               Google Sheet "Жагсаалт" (бодит өгөгдөл)
```

## Юу шинэчлэгдсэн бэ

| | Хуучин (Apps Script) | Шинэ (NAS сервер) |
|---|---|---|
| Хаяг | `script.google.com/macros/...` | Өөрийн домэйн, ж: `zar.example.mn` |
| Үйлчлүүлэгч | Харах боломжгүй (PIN) | **Нийтэд нээлттэй каталог**, зар бүр өөрийн хуудастай, Facebook-т хуваалцахад зурагтай preview |
| Нэвтрэлт | Нэг PIN | **Хэрэглэгч бүр нэр/нууц үгтэй**, админ/агент эрх, нууц үг scrypt hash, brute-force хязгаар |
| Зураг | Зөвхөн URL | **Утаснаас шууд upload** → автоматаар 1600px JPEG болгож NAS-д хадгална |
| Chatbot | Түлхүүр үгэнд суурилсан | **Claude AI**: чөлөөт яриа, тодруулах асуулт, утас үлдээвэл "lead" бүртгэнэ. Түлхүүр байхгүй бол хуучин дүрмийн горим |
| Лавлагаа | Зөвхөн Messenger | Вэб форм + Messenger + AI lead, утасны дугаартай, шүүлтүүртэй |
| Өгөгдөл | Sheet | **Мөн л тэр Sheet** — баганын бүтэц өөрчлөгдөөгүй, Sheet дээр гараар засаж болно |

---

## 1. Google Sheet холбох (service account, ≈5 мин)

Сервер Sheet-ийг таны нэрийн өмнөөс биш, тусгай "service account"-аар уншиж/бичнэ.

1. <https://console.cloud.google.com/> → шинэ төсөл үүсгэнэ (ж: `jagsaalt`).
2. **APIs & Services → Library** → **Google Sheets API** → **Enable**.
3. **APIs & Services → Credentials → Create credentials → Service account** → нэр өгөөд **Done**.
4. Үүссэн service account дээр дарж → **Keys → Add key → Create new key → JSON** → файл татагдана.
5. Энэ файлыг `data/google-service-account.json` нэрээр хадгална.
6. Google Sheet-ээ нээгээд **Share** → service account-ын имэйлийг (`...@...iam.gserviceaccount.com`) **Editor** эрхтэй нэмнэ.

> ⚠️ JSON түлхүүр бол нууц үг. Git, чат, имэйлээр бүү илгээ.

## 2–3. NAS дээр суулгах ба интернэтэд гаргах

👉 **[DEPLOY_ASUSTOR.md](DEPLOY_ASUSTOR.md)** — `~/jagsaalt`, порт **3200**, Cloudflare Tunnel «<TUNNEL>» → `https://zar.example.mn`.

### `.env` тохиргоо

| Түлхүүр | Тайлбар |
|---|---|
| `PUBLIC_BASE_URL` | Сайтын бүтэн хаяг, ж: `https://zar.example.mn` (зураг, Messenger линкэд ордог) |
| `PORT` | Апп сонсох порт (NAS дээр 3200) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Анх асахад үүсэх админ. Нэвтэрсний дараа **Тохиргоо** табаас нууц үгээ солино |
| `AGENT_NAME`, `AGENT_PHONE` | Сайт болон chatbot-д харагдана |
| `SHEET_ID` | Sheet-ийн URL дахь `/d/<ID>/` хэсэг (одоогийнх аль хэдийн бичигдсэн) |
| `FB_PAGE_TOKEN`, `FB_VERIFY_TOKEN`, `FB_APP_SECRET`, `FB_PAGE_USERNAME` | 4-р алхам |
| `ANTHROPIC_API_KEY` | 5-р алхам. Хоосон бол chatbot дүрмийн горимоор ажиллана |

## 4. Facebook Messenger-ийг шинэ сервер рүү шилжүүлэх

Хуучин Apps Script webhook-ийг шинэ хаяг руу солино:

1. <https://developers.facebook.com/apps> → таны App → **Messenger → Messenger API Settings**.
2. **Webhooks → Edit callback URL**:
   - Callback URL: `https://zar.example.mn/webhook`
   - Verify token: `.env`-ийн `FB_VERIFY_TOKEN` (дурын урт нууц үг сонгоно)
3. **App settings → Basic → App Secret** → `.env`-ийн `FB_APP_SECRET`. *(Үүгээр Facebook-аас ирсэн эсэхийг шалгана — заавал тохируулна.)*
4. Page access token-ийг `FB_PAGE_TOKEN`-д тавина. `docker compose up -d` (эсвэл Project → Restart).
5. Админ хэсгийн **Тохиргоо** табд бүх мөр ✓ болсон эсэхийг шалгана.

## 5. AI chatbot (Claude) асаах

1. <https://console.anthropic.com/> → **API Keys → Create key**.
2. `.env`-ийн `ANTHROPIC_API_KEY`-д тавиад дахин эхлүүлнэ.

Chatbot юу хийдэг вэ:
- "Хан-Уулд 300 саяас хэтрэхгүй, шинэ байранд 2 өрөө байна уу?" гэх мэт чөлөөт асуултыг ойлгож Sheet-ээс хайна.
- Тохирох заруудыг зурагтай карт болгон илгээж, товч тайлбарлана. Тодорхойгүй бол тодруулах асуулт асууна.
- Хэрэглэгч утасны дугаараа өгвөл **Лавлагаа → Утас үлдээсэн** хэсэгт "lead" болж бүртгэгдэнэ.
- Зөвхөн Sheet дэх **Идэвхтэй** заруудыг харуулна; үнэ, мэдээллийг зохиохгүй.
- Товч, m.me линк, Зарын ID-аар бичсэн мессежид AI ашиглахгүй шууд хариулна (хурдан, үнэгүй).
- AI алдаа гарвал автоматаар дүрмийн горимд шилжинэ.

Тохиргоо: `AI_MODEL` (анхдагч `claude-opus-5-5`), `AI_EFFORT` (`low` — чатад хангалттай, хурдан). Зардлыг console.anthropic.com дээр хянаж, сарын хязгаар (spend limit) тавихыг зөвлөе.

---

## Өдөр тутмын хэрэглээ

- **Агент нэмэх**: `/admin` → **Хэрэглэгчид → Хэрэглэгч нэмэх** (зөвхөн админ). Эсвэл SSH-ээр:
  `docker compose exec -u node app npm run user -- add bat --name "Бат" --phone 99112233`
- **Нууц үгээ мартсан**: `docker compose exec -u node app npm run user -- passwd admin`
- **Зар зарагдсан**: устгахын оронд **Төлөв**-ийг "Зарагдсан" болгоход нийтийн сайт, chatbot-оос автоматаар алга болно.
- **Sheet дээр гараар засвал**: 60 секундын дотор сайтад тусна (админ дээр ⟳ дарвал шууд).
- **m.me линк**: зарын дэлгэрэнгүйд "m.me линк хуулах" → Facebook пост дээр тавибал дарсан хүнд bot шууд тэр зарыг илгээнэ.

## Нөөцлөлт ба шинэчлэл

- Нөөцлөх ёстой зүйл: зөвхөн **`data/`** хавтас (хэрэглэгчид, upload хийсэн зурагнууд, Google түлхүүр) ба `.env`. ASUSTOR **Backup Central**-д `~/jagsaalt`-г нэмнэ. Зарын өгөгдөл Google Sheet-д байгаа тул Google өөрөө нөөцөлнө.
- Код шинэчлэх: [DEPLOY_ASUSTOR.md → Шинэ хувилбар байршуулах](DEPLOY_ASUSTOR.md).

## Хөгжүүлэлт (локал компьютер дээр)

```bash
cd server
npm install
cp .env.example .env     # DATA_SOURCE=json болгож, ADMIN_PASSWORD тавина
npm run dev              # http://localhost:8080
npm test
```

`DATA_SOURCE=json` үед Google-гүйгээр `data/listings.json` файлаас уншина.

## Аюулгүй байдал

- Нууц үг scrypt-ээр hash хийгдэнэ; session нь HMAC гарын үсэгтэй httpOnly cookie; нууц үг солигдвол хуучин session хүчингүй.
- Нэвтрэх (15 мин/20 удаа), вэб форм (1 цаг/10 удаа), upload-д давтамжийн хязгаартай.
- Бүх өөрчлөлт хийх API CSRF header шаарддаг; Messenger webhook-ийн `X-Hub-Signature-256` шалгана.
- Нийтийн API-д **Лавлах дугаар** (кадастр/гэрчилгээ) гардаггүй; Sheet рүү бичихэд томьёо оруулах (`=...`) оролдлогыг хаана.
- Контейнер root биш `node` хэрэглэгчээр ажиллана.
