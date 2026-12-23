// Yoruma "KÂĞIT" yazana özel yanıt (Instagram Private Replies), 2 dakikada bir.
// GitHub Actions'ta tek iş olarak ~5 saat 50 dk döner; her iş 10. dakikada yerine geçeceği sıraya koyar, bekci.yml de 5 dk'da bir denetler.
// Her kayıt (kagit.json) yalnız kendi gününün Reels'ine bağlı. Meta kuralı: yorum başına tek mesaj, 7 gün.
// Kayıt dosyası (dm_kaydi.txt) herkese açık depoda: kullanıcı adı yazılmaz, yalnız SHA-256 özet.
// Kullanım: node dm_dongu.js [--gonder] [--tek]   (--gonder yoksa yalnız listeler; --tek bir tur yapıp çıkar)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const DIR = __dirname;
const API = "https://graph.facebook.com/v21.0";
const HESAP = { lgs: { id: "17841460914032222", kullanici: "kesifcocukakademisi" } };
const TOKEN = (process.env.IG_TOKEN || "").trim();
const gonder = process.argv.includes("--gonder");
const tek = process.argv.includes("--tek");
const DKAYIT = path.join(DIR, "dm_kaydi.txt");
const TUR_ARASI = 2 * 60 * 1000;
const TOPLAM_SURE = (350) * 60 * 1000; // 5 sa 50 dk (GitHub iş sınırı 6 sa)
const MAX_TUR = 60; // bir turda en çok mesaj
const GUN6 = 6 * 24 * 3600 * 1000;

if (!TOKEN) { console.error("IG_TOKEN yok"); process.exit(1); }
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const ozet = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 24);
const sade = (s) => (s || "").toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/ğ/g, "g").replace(/ı/g, "i").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ö/g, "o").replace(/ü/g, "u");
// Her kaydın kendi anahtar kelimeleri olabilir (kagit.json "kelime"); yazılmazsa yalnız "kagit".
const uyuyorMu = (t, kelimeler) => { const m = sade(t).replace(/[^a-z]/g, ""); return kelimeler.some((k) => m.includes(k)); };
const istTarih = (iso) => new Date(new Date(iso).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);

async function api(url, opts = {}) {
  opts.headers = Object.assign({ Authorization: "Bearer " + TOKEN }, opts.headers || {});
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error((j.error && j.error.message) || ("HTTP " + r.status));
  return j;
}

function kayitOku() {
  const s = new Set();
  if (fs.existsSync(DKAYIT)) for (const l of fs.readFileSync(DKAYIT, "utf8").split(/\r?\n/)) { const k = l.split("\t")[0]; if (k) s.add(k); }
  return s;
}

function kaydet() {
  if (!process.env.GITHUB_ACTIONS) return;
  try {
    execFileSync("git", ["add", "dm_kaydi.txt"], { cwd: DIR });
    execFileSync("git", ["commit", "-q", "-m", "dm kaydi"], { cwd: DIR });
    for (let i = 0; i < 4; i++) {
      try { execFileSync("git", ["pull", "-q", "--rebase", "origin", "main"], { cwd: DIR }); execFileSync("git", ["push", "-q"], { cwd: DIR }); return; }
      catch (e) { execFileSync("sleep", ["4"]); }
    }
  } catch (e) { console.log("Uyarı: kayıt gönderilemedi: " + e.message.split("\n")[0]); }
}

const medyaOnbellek = {};
// tur: "gorsel" ise o günün fotoğraf/kaydırmalı gönderisi, yoksa Reels.
async function gununMedyasi(hesapId, tarih, tur) {
  const istenen = tur === "gorsel" ? "FEED" : "REELS";
  const k = hesapId + tarih + istenen;
  if (medyaOnbellek[k] && medyaOnbellek[k].length) return medyaOnbellek[k];
  const j = await api(`${API}/${hesapId}/media?fields=id,timestamp,media_product_type&limit=25`);
  const liste = (j.data || []).filter((m) => m.media_product_type === istenen && istTarih(m.timestamp) === tarih).map((m) => m.id);
  medyaOnbellek[k] = liste;
  return liste;
}

async function yorumlar(medyaId) {
  const hepsi = [];
  let url = `${API}/${medyaId}/comments?fields=id,text,timestamp,username&limit=50`;
  while (url) { const j = await api(url); hepsi.push(...(j.data || [])); url = j.paging && j.paging.next; }
  return hepsi;
}

// DM gerçekten gittikten sonra yorumun altına herkese açık yanıt: "dosyan DM kutunda".
// Metin kagit.json'daki "dosya" adından kurulur; hep aynı cümle olmasın diye üç kalıp döner.
async function yorumaYanit(c, k, ad) {
  const d = k.dosya || "Dosyan";
  // "siz": true olan kayıt veliye yazılmıştır, yanıt da siz diliyle gider.
  const kalip = k.siz ? [
    `${d} DM kutunuzda 📩 Göremezseniz mesaj isteklerine de bakın.`,
    `${d} DM kutunuzda 📩 Görünmüyorsa istekler bölümüne bakın.`,
    `Gönderdik! ${d} DM kutunuzda 📩 İstekler bölümüne de bakın.`,
  ] : [
    `${d} DM kutunda 📩 Göremezsen mesaj isteklerine de bak.`,
    `${d} DM kutunda 📩 Görünmüyorsa istekler bölümüne bak.`,
    `Gönderdik! ${d} DM kutunda 📩 İstekler bölümüne de bak.`,
  ];
  const message = (c.username ? `@${c.username} ` : "") + kalip[parseInt(ozet(c.id).slice(0, 6), 16) % kalip.length];
  for (let i = 1; i <= 3; i++) {
    try {
      await api(`${API}/${c.id}/replies`, { method: "POST", body: new URLSearchParams({ message }) });
      console.log(`  ${ad}: yoruma yanıt yazıldı`);
      return;
    } catch (e) { console.log(`  ${ad}: yorum yanıtı HATA (${i}/3) ${e.message}`); await bekle(4000); }
  }
}

async function tur() {
  // Uzun iş sürerken kagit.json ya da mesaj metni değişirse her tur en güncel hali al.
  if (process.env.GITHUB_ACTIONS) {
    try { execFileSync("git", ["pull", "-q", "--rebase", "origin", "main"], { cwd: DIR }); }
    catch (e) { console.log("Uyarı: güncelleme alınamadı: " + e.message.split("\n")[0]); }
  }
  const KAGIT = JSON.parse(fs.readFileSync(path.join(DIR, "kagit.json"), "utf8"));
  const sent = kayitOku();
  let sayi = 0, yeni = 0, hata = 0;
  for (const [ad, k] of Object.entries(KAGIT)) {
    if (ad.startsWith("_") || !k.aktif) continue;
    const gunFark = (Date.now() - new Date(k.tarih + "T00:00:00+03:00")) / 86400000;
    if (gunFark < 0 || gunFark > 8) continue; // gün gelmedi ya da 8 günü geçti
    const hesap = HESAP[k.hesap];
    const metin = fs.readFileSync(path.join(DIR, k.mesaj), "utf8").trim();
    let medyalar;
    try { medyalar = await gununMedyasi(hesap.id, k.tarih, k.tur); } catch (e) { hata++; console.log(`${ad}: medya okunamadı: ${e.message}`); continue; }
    if (!medyalar.length) { console.log(`${ad}: ${k.tarih} ${k.tur === "gorsel" ? "gönderisi" : "Reels'i"} henüz yok`); continue; }
    for (const mid of medyalar) {
      let liste;
      try { liste = await yorumlar(mid); } catch (e) { hata++; console.log(`${ad}: yorumlar okunamadı: ${e.message}`); continue; }
      const uygun = liste.filter((c) => uyuyorMu(c.text, k.kelime || ["kagit"]) && c.username !== hesap.kullanici && Date.now() - new Date(c.timestamp) < GUN6).reverse();
      for (const c of uygun) {
        const kc = "c:" + ozet(c.id), ku = "u:" + ozet(ad + ":" + (c.username || c.id));
        if (sent.has(kc) || sent.has(ku)) continue;
        if (sayi >= MAX_TUR) break;
        sayi++;
        if (!gonder) { console.log(`  [deneme] ${ad}: bir yorum bekliyor`); continue; }
        try {
          await api(`${API}/${hesap.id}/messages`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ recipient: { comment_id: c.id }, message: { text: metin } }),
          });
          fs.appendFileSync(DKAYIT, `${kc}\t${ad}\t${new Date().toISOString()}\n${ku}\t${ad}\n`);
          sent.add(kc); sent.add(ku); yeni++;
          console.log(`  ${ad}: mesaj gönderildi`);
          await yorumaYanit(c, k, ad);
          await bekle(1500);
        } catch (e) {
          console.log(`  ${ad}: HATA ${e.message}`);
          if (/already|replied|expired|7 days|outside|bulunam/i.test(e.message)) { fs.appendFileSync(DKAYIT, `${kc}\t${ad}\tATLANDI\n`); sent.add(kc); yeni++; }
          else hata++;
        }
      }
    }
  }
  if (yeni) kaydet();
  console.log(`${new Date().toISOString()} tur bitti, ${gonder ? "gönderilen" : "bekleyen"}: ${sayi}`);
  return hata;
}

(async () => {
  const bas = Date.now();
  let ustUste = 0; // 30 tur (1 saat) üst üste hata olursa iş kırmızı biter, GitHub e-posta atar
  do {
    let h = 1;
    try { h = await tur(); } catch (e) { console.log("Tur hatası: " + e.message); }
    ustUste = h ? ustUste + 1 : 0;
    if (ustUste >= 30) { console.error("1 saattir DM işi hata veriyor, kontrol gerekli."); process.exit(1); }
    if (tek) break;
    if (Date.now() - bas + TUR_ARASI > TOPLAM_SURE) break;
    await bekle(TUR_ARASI);
  } while (true);
})();
