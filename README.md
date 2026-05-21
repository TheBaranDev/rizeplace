# RizePlace – Ortak Piksel Tuvali

Gerçek zamanlı, çok oyunculu bir collaborative pixel art uygulaması.

## Teknoloji Yığını

- **Backend:** Node.js + Express + Socket.io
- **Veritabanı:** SQLite (better-sqlite3) — disk tabanlı, ücretsiz
- **Frontend:** HTML5 Canvas + Vanilla CSS + Vanilla JavaScript

## Kurulum

```bash
npm install
```

## Çalıştırma

```bash
# Geliştirme modu (otomatik yeniden başlatma)
npm run dev

# Prodüksiyon modu
npm start
```

Tarayıcıda `http://localhost:3000` adresini açın.

## Klasör Yapısı

```
RizePlace/
├── server/
│   ├── index.js          # Ana Express + Socket.io sunucusu
│   ├── database.js       # SQLite veritabanı modülü
│   └── canvasState.js    # Tuval durum yöneticisi
├── public/
│   ├── index.html        # Ana HTML sayfası
│   ├── style.css         # Stiller
│   └── app.js            # Frontend Socket.io client
├── data/                 # SQLite veritabanı dosyası (otomatik oluşur)
├── package.json
└── README.md
```

## Özellikler

- 🎨 500×500 piksel interaktif tuval
- 🔄 Gerçek zamanlı çok kullanıcı desteği
- 💾 SQLite ile kalıcı kaydetme
- 🔍 Zoom (tekerlek) + Pan (sürükle) desteği
- 📱 Mobil dokunmatik ekran desteği
- 🌙 Dark mode tasarım
- ⚡ Bekleme süresi yok — özgürce boya!
