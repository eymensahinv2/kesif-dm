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
const HESAP = { lgs: { id: "17841460914032222", kullanici: "kesifcocukakademisi", sayfa: "102860019581015" } };
const TOKEN = (process.env.IG_TOKEN || "").trim();
const gonder = process.argv.includes("--gonder");
const tek = process.argv.includes("--tek");
const DKAYIT = path.join(DIR, "dm_kaydi.txt");
const TUR_ARASI = 2 * 60 * 1000;
const TOPLAM_SURE = (350) * 60 * 1000; // 5 sa 50 dk (GitHub iş sınırı 6 sa)
const MAX_TUR = 60; // bir turda en çok mesaj
// Meta'nın yazılı sınırı saatte 750 özel yanıt; 5,2 saniyede bir gönderim bunun altında kalır, aynı anda en çok 6 gönderim açık olur.
// Ölçülen gerçek fren daha düşük: son 60 dakikada ~130 DM'de kod 613/2534040 geliyor (29 Aralık 2026, 9 durmanın 9'unda 125-138).
const GONDERIM_ARASI = Number(process.env.DM_ARA || 5200);
const AYNI_ANDA = 6;
const GUN6 = 6 * 24 * 3600 * 1000;

if (!TOKEN) { console.error("IG_TOKEN yok"); process.exit(1); }
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const ozet = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 24);
const sade = (s) => (s || "").toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/ğ/g, "g").replace(/ı/g, "i").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ö/g, "o").replace(/ü/g, "u");
// Her kaydın kendi anahtar kelimeleri olabilir (kagit.json "kelime"); yazılmazsa yalnız "kagit".
const uyuyorMu = (t, kelimeler) => { const m = sade(t).replace(/[^a-z]/g, ""); return kelimeler.some((k) => m.includes(k)); };
// "siniflar" alanı olan kayıtta yorumdaki sınıf numaraları okunur: "8", "8/A", "5 ve 7", "altıncı sınıf"...
// Saat (20.00), tarih (5 Ocak), adet (8 soru) ve @kullanici adındaki rakamlar sınıf sayılmaz.
const YAZIYLA = { 5: /\bbes(inci)?\b/, 6: /\balti(nci)?\b/, 7: /\byedi(nci)?\b/, 8: /\bsekiz(inci)?\b/ };
function sinifOku(t, izinli) {
  const m = sade((t || "").normalize("NFKC")).replace(/@[\w.]+/g, " ").replace(/\b\d{1,2}[.:]\d{2}\b/g, " ")
    .replace(/\b\d+\s*(ocak|aralik|subat|soru|puan|net|dk|dakika|saat|tane|adet|gun|hafta|kere|kez|kisi|yas)[a-z]*/g, " ");
  const sayilar = m.match(/\d+/g) || [];
  return izinli.filter((s) => sayilar.includes(s) || (YAZIYLA[s] && YAZIYLA[s].test(m)));
}
// Şablondaki {sinif} {kagit} {link} yerlerini doldurur; birden çok sınıf varsa hepsinin linki alt alta yazılır.
function sinifMetni(sablon, sinifLar, linkler) {
  const n = sinifLar.length;
  const ad = n > 1 ? sinifLar.slice(0, -1).join(", ") + " ve " + sinifLar[n - 1] : sinifLar[0];
  return sablon.replace("{sinif}", ad + ".").replace("{kagit}", n > 1 ? "kâğıtları" : "kâğıdın")
    .replace("{link}", n > 1 ? sinifLar.map((s) => `${s}. sınıf: ${linkler[s]}`).join("\n\n") : linkler[sinifLar[0]]);
}
// "Gelmedi" yazana açık yanıt, takip edip yeniden yazana ikinci DM (kullanıcı kuralı, 29 Aralık 2026).
// Yalnız DM'i gerçekten gitmiş kişiye yazılır; DM'i sırada bekleyene "takip et" denmez. Eski yorumlara dönülmez.
const OLUMSUZ_BAS = Date.parse("2026-12-28T17:00:00Z");
const olumsuzMu = (t) => /\b(gelm[ae](d|mis)|gelmiyo|ulasma|ulasmiyo|dusme(d|mis)|gonderme(d|mis)|atma(d|mis)|alamad|goremed|goremiyo|bulamad|gorunmu|gozukmu)|\byok\b(?!\s*mu)|\b(hani|nerde|nerede)\b/.test(sade(t));
const takipMi = (t) => /\bett?im\b|\btakip(teyi[mz]| ediyo| ettik|ledi[mk])|\btakibe aldi|\b(tekrar|yeniden|bir daha|bi daha) (at|gonder|yolla)/.test(sade(t));
const yonlendirmeMi = (t) => /istek kutu|iletil|takip etme/.test(sade(t));
// Her açık yanıt artık "bizi takip et" diyor (kullanıcı kuralı, 30 Aralık 2026). Ondan sonra "ettim" yazan da DM'i yeniden alır.
const takipDendiMi = (t) => /bizi takip e(t|d)/.test(sade(t));
const istTarih = (iso) => new Date(new Date(iso).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);

async function api(url, opts = {}) {
  opts.headers = Object.assign({ Authorization: "Bearer " + TOKEN }, opts.headers || {});
  // 29 Aralık 2026: yanıt vermeyen istek döngüyü dakikalarca kilitliyordu; 45 saniyede bırak, sonraki tur yeniden dener.
  const r = await fetch(url, { signal: AbortSignal.timeout(45000), ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = new Error((j.error && j.error.message) || ("HTTP " + r.status));
    // Sınır hatasında Meta'nın kendi ölçümü kayda geçsin (uzun kimlik numaraları gizlenir).
    const olcum = ["x-app-usage", "x-business-use-case-usage"].map((h) => (r.headers && r.headers.get(h)) ? h + " " + r.headers.get(h) : "").filter(Boolean).join(" | ");
    e.kod = (j.error && j.error.code) || r.status;
    e.olcum = `kod ${(j.error && j.error.code) || r.status}/${(j.error && j.error.error_subcode) || "-"} ${olcum}`.replace(/\d{10,}/g, "…");
    throw e;
  }
  if (opts.olcumAl && r.headers) opts.olcumAl(["x-app-usage", "x-business-use-case-usage"].map((h) => r.headers.get(h) ? h + " " + r.headers.get(h) : "").filter(Boolean).join(" | ").replace(/\d{10,}/g, "…"));
  return j;
}

// Yol durumu ve sınır anları olcum.txt'ye yazılır (kimlik, kullanıcı adı yok): iş sürerken GitHub kaydı okunamıyor, bu dosya okunuyor.
const OLCUM = path.join(DIR, "olcum.txt");
let olcumKirli = false, sonSinirKaydi = 0;
function olcumYaz(m) {
  console.log("  ölçüm: " + m);
  try { fs.appendFileSync(OLCUM, `${new Date().toISOString()}\t${m}\n`); olcumKirli = true; } catch (e) { console.log("Uyarı: ölçüm yazılamadı: " + e.message); }
}
const son60 = () => Object.values(gidis).filter((t) => Date.now() - t < 3600 * 1000).length;

// DM iki belgeli yoldan gidebilir, ikisi de sayfa anahtarıyla:
//  1) /{ig-id}/messages: Meta'nın Instagram özel yanıt belgesindeki yol. 30 Aralık 2026'dan beri önce bu denenir; tavanı ölçülüyor.
//  2) /{sayfa-id}/messages: 29 Aralık'ta kullanılan yol, ölçülen fren saatte ~130 DM.
// 1. yol, 2. yolun tavanına varmadan kısılırsa ya da reddederse bu iş boyunca 2. yola dönülür (bugünkünden yavaş olamaz).
// Tavana varılmışken gelen sınırda öbür yola geçilmez, Meta'nın istediği gibi beklenir. İki yol aynı DM için arka arkaya
// yalnız Meta kesin reddettiyse denenir; zaman aşımında denenmez (mesaj gitmiş olabilir).
// Sistem anahtarıyla /{ig-id}/messages uygulama kotasına giriyor, saatte ~20 DM'de tıkanıyordu; o yalnız son çare.
// Sayfa anahtarı yalnız bellekte durur, kayda yazılmaz.
const ESKI_TAVAN = 120;
const sayfaAnahtari = {};
const igYolu = { acik: true, hata: 0, ilk: false };
const kesinRet = (e) => [3, 10, 100].includes(e.kod) || (e.kod >= 200 && e.kod < 300);
async function dmYolla(hesap, yorumId, text) {
  let baslik = "";
  const istek = (yol, anahtar) => api(`${API}/${yol}/messages`, {
    method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, anahtar ? { Authorization: "Bearer " + anahtar } : {}),
    body: JSON.stringify({ recipient: { comment_id: yorumId }, message: { text } }), olcumAl: (o) => { baslik = o; },
  });
  if (!sayfaAnahtari[hesap.sayfa]) {
    try { sayfaAnahtari[hesap.sayfa] = (await api(`${API}/${hesap.sayfa}?fields=access_token`)).access_token; }
    catch (e) { console.log("Uyarı: sayfa anahtarı alınamadı, eski yol kullanılıyor: " + e.message); }
  }
  const anahtar = sayfaAnahtari[hesap.sayfa];
  if (!anahtar) return istek(hesap.id);
  if (igYolu.acik) {
    try {
      const j = await istek(hesap.id, anahtar);
      igYolu.hata = 0;
      if (!igYolu.ilk) { igYolu.ilk = true; olcumYaz(`ig yolu: ilk DM gitti, son 60 dk ${son60()} DM | ${baslik}`); }
      return j;
    } catch (e) {
      const n = son60();
      if (sinirDoldu(e)) {
        if (n >= ESKI_TAVAN && igYolu.acik) {
          if (Date.now() - sonSinirKaydi > 10 * 60 * 1000) { sonSinirKaydi = Date.now(); olcumYaz(`ig yolu: sınır, son 60 dk ${n} DM | ${e.olcum}`); }
          throw e;
        }
        if (igYolu.acik) { igYolu.acik = false; olcumYaz(`ig yolu: ${n} DM'de kısıldı, sayfa yoluna dönüldü | ${e.olcum}`); }
      } else if (kesinRet(e)) {
        igYolu.hata++;
        if (igYolu.acik && (e.kod !== 100 || igYolu.hata >= 8)) { igYolu.acik = false; olcumYaz(`ig yolu: kapandı, sayfa yoluna dönüldü | ${e.olcum}`); }
      } else if (e.kod !== 190) throw e;
    }
  }
  try { return await istek(hesap.sayfa, anahtar); }
  catch (e) {
    if (sinirDoldu(e) && Date.now() - sonSinirKaydi > 10 * 60 * 1000) { sonSinirKaydi = Date.now(); olcumYaz(`sayfa yolu: sınır, son 60 dk ${son60()} DM | ${e.olcum}`); }
    if (![10, 190, 200].includes(e.kod)) throw e;
    if (e.kod === 190) delete sayfaAnahtari[hesap.sayfa];
    console.log("Uyarı: sayfa yolu yetki hatası verdi, eski yol deneniyor: " + e.message);
    return istek(hesap.id);
  }
}

const gidis = {}; // "c:" anahtarı -> DM'in gittiği an
function kayitOku() {
  const s = new Set();
  if (fs.existsSync(DKAYIT)) for (const l of fs.readFileSync(DKAYIT, "utf8").split(/\r?\n/)) { const [k, , an] = l.split("\t"); if (k) s.add(k); if (an && Date.parse(an)) gidis[k] = Date.parse(an); }
  return s;
}

function kaydet() {
  if (!process.env.GITHUB_ACTIONS) return;
  olcumKirli = false;
  try {
    execFileSync("git", ["add", "dm_kaydi.txt", "olcum.txt"], { cwd: DIR, timeout: 60000 });
    execFileSync("git", ["commit", "-q", "-m", "dm kaydi"], { cwd: DIR, timeout: 60000 });
    for (let i = 0; i < 4; i++) {
      try { execFileSync("git", ["pull", "-q", "--rebase", "origin", "main"], { cwd: DIR, timeout: 60000 }); execFileSync("git", ["push", "-q"], { cwd: DIR, timeout: 60000 }); return; }
      catch (e) { execFileSync("sleep", ["4"]); }
    }
  } catch (e) { console.log("Uyarı: kayıt gönderilemedi: " + e.message.split("\n")[0]); }
}

// Boşuna istek atılmasın (29 Aralık 2026'da Meta, DM gönderimini "#4 request limit reached" ile kıstı):
// hesabın gönderi listesi turda bir kez okunur, yorumlar yalnız yorum sayısı değişince ya da 10 dakikada bir okunur.
// "Gelmedi" yazana: önce istek kutusu, orada da yoksa takip. a: yeniden yazacağı şey ("sınıfını", "7", "KÂĞIT").
async function olumsuzYanit(ustId, kullanici, a, k, ad) {
  const kalip = k.siz ? [
    `İstek kutunuzu kontrol edin 📩 Orada da yoksa bizi takip etmeniz gerekli, o zaman size ulaşacaktır! Takip edince yoruma yeniden ${a} yazın, tekrar gönderelim.`,
    `Önce istek kutunuza bakın 📩 Orada da yoksa bizi takip etmeniz gerekli. Takip edip yoruma yeniden ${a} yazın, size ulaşacaktır!`,
  ] : [
    `İstek kutunu kontrol et 📩 Orada da yoksa bizi takip etmen gerekli, o zaman sana ulaşacaktır! Takip edince yoruma yeniden ${a} yaz, tekrar gönderelim.`,
    `Önce istek kutuna bak 📩 Orada da yoksa bizi takip etmen gerekli. Takip edip yoruma yeniden ${a} yaz, sana ulaşacaktır!`,
  ];
  const message = (kullanici ? `@${kullanici} ` : "") + kalip[parseInt(ozet(ustId + kullanici).slice(0, 6), 16) % kalip.length];
  await api(`${API}/${ustId}/replies`, { method: "POST", body: new URLSearchParams({ message }) });
  console.log(`  ${ad}: "gelmedi" yanıtı yazıldı`);
}

const TAM_TARAMA = 10 * 60 * 1000;
const medyaListesi = {}; // hesap -> { an, veri }
const sonTarama = {};    // kayıt + gönderi -> { sayi, an }
const sinirDoldu = (e) => [4, 17, 32, 613, 80001, 80002, 80006].includes(e.kod) || /\(#4\)|request limit|too many calls/i.test(e.message);
const zamanAsimi = (e) => e.name === "TimeoutError" || e.name === "AbortError";
async function hesapListesi(hesapId) {
  const l = medyaListesi[hesapId] || (medyaListesi[hesapId] = { an: 0, veri: null });
  if (Date.now() - l.an < TUR_ARASI / 2) return l.veri || [];
  l.an = Date.now();
  try { l.veri = (await api(`${API}/${hesapId}/media?fields=id,timestamp,media_product_type,caption,comments_count&limit=50`)).data || []; }
  catch (e) { if (!l.veri) { l.an = 0; throw e; } console.log("Uyarı: gönderi listesi yenilenemedi, eskisi kullanılıyor: " + e.message); for (const m of l.veri) m.comments_count = null; }
  return l.veri;
}
// tur: "gorsel" ise o günün fotoğraf/kaydırmalı gönderisi, yoksa Reels.
// aciklamada: aynı gün birden çok gönderi varsa yalnız açıklamasında bu söz geçen gönderi.
async function gununMedyasi(hesapId, tarih, tur, aciklamada) {
  const istenen = tur === "gorsel" ? "FEED" : "REELS";
  return (await hesapListesi(hesapId)).filter((m) => m.media_product_type === istenen && istTarih(m.timestamp) === tarih && (!aciklamada || (m.caption || "").includes(aciklamada)));
}

async function yorumlar(medyaId) {
  const hepsi = [];
  let url = `${API}/${medyaId}/comments?fields=id,text,timestamp,username,replies.limit(50){id,text,timestamp,username}&limit=50`;
  while (url) { const j = await api(url); hepsi.push(...(j.data || [])); url = j.paging && j.paging.next; }
  return hepsi;
}

// DM gerçekten gittikten sonra yorumun altına herkese açık yanıt: "dosyan DM kutunda".
// Metin kagit.json'daki "dosya" adından kurulur; hep aynı cümle olmasın diye üç kalıp döner.
let yanitDurak = 0; // Meta açık yanıtları kısarsa bu ana kadar yalnız DM gider
// 30 Aralık 2026 (kullanıcı): yanıt "bizi takip et, yoksa mesaj DM kutuna düşmez" der. Takip ettiğini yazana bu denmez (takipte: true).
async function yorumaYanit(c, k, ad, takipte) {
  if (Date.now() < yanitDurak) return;
  const d = k.dosya || "Dosyan";
  // "siz": true olan kayıt veliye yazılmıştır, yanıt da siz diliyle gider.
  const kalip = takipte ? (k.siz ? [
    `${d} DM kutunuzda 📩 Göremezseniz mesaj isteklerine de bakın.`,
  ] : [
    `${d} DM kutunda 📩 Göremezsen mesaj isteklerine de bak.`,
  ]) : k.siz ? [
    `${d} gönderildi 📩 Bizi takip edin, yoksa mesaj DM kutunuza düşmez. Göremezseniz mesaj isteklerine de bakın.`,
    `Gönderdik! 📩 Takip etmiyorsanız bizi takip edin, yoksa mesaj DM kutunuza düşmez. Göremezseniz istekler bölümüne bakın.`,
    `${d} gönderildi 📩 Bizi takip etmiyorsanız mesaj DM kutunuza düşmez, önce takip edin. Sonra istekler bölümüne de bakın.`,
  ] : [
    `${d} gönderildi 📩 Bizi takip et, yoksa mesaj DM kutuna düşmez. Göremezsen mesaj isteklerine de bak.`,
    `Gönderdik! 📩 Takip etmiyorsan bizi takip et, yoksa mesaj DM kutuna düşmez. Göremezsen istekler bölümüne bak.`,
    `${d} gönderildi 📩 Bizi takip etmiyorsan mesaj DM kutuna düşmez, hemen takip et. Sonra istekler bölümüne de bak.`,
  ];
  const message = (c.username ? `@${c.username} ` : "") + kalip[parseInt(ozet(c.id).slice(0, 6), 16) % kalip.length];
  for (let i = 1; i <= 3; i++) {
    try {
      await api(`${API}/${c.id}/replies`, { method: "POST", body: new URLSearchParams({ message }) });
      console.log(`  ${ad}: yoruma yanıt yazıldı`);
      return;
    } catch (e) {
      console.log(`  ${ad}: yorum yanıtı HATA (${i}/3) ${e.message}`);
      if (e.kod === 368 || sinirDoldu(e)) { yanitDurak = Date.now() + 30 * 60 * 1000; console.log(`  açık yanıtlara 30 dk ara, DM sürüyor. ölçüm: ${e.olcum}`); return; }
      await bekle(4000);
    }
  }
}

// Sınıfını yazmayana herkese açık hatırlatma (DM gitmez). Kişi başına bir kez yazılır.
async function sinifHatirlat(c, tumu, ad) {
  const l = tumu.slice(0, -1).join(", ") + " ya da " + tumu[tumu.length - 1];
  const kalip = [
    `Sınıfını belirtmeyi unutmuşsun 🙂 Bizi takip et, yoruma ${l} yaz, kâğıdın DM kutuna gelsin.`,
    `Sınıfını yazmayı unutmuşsun 🙂 Bizi takip et, yoruma ${l} yaz, kâğıdını gönderelim.`,
    `Hangi sınıfta olduğunu yazmamışsın 🙂 Bizi takip et, yoruma ${l} yaz, kâğıdın gelsin.`,
  ];
  const message = (c.username ? `@${c.username} ` : "") + kalip[parseInt(ozet(c.id).slice(0, 6), 16) % kalip.length];
  await api(`${API}/${c.id}/replies`, { method: "POST", body: new URLSearchParams({ message }) });
  console.log(`  ${ad}: sınıf hatırlatması yazıldı`);
}

let ilkKayit = 0, turDoldu = false, sonGonderim = 0;
async function tur() {
  turDoldu = false;
  // Uzun iş sürerken kagit.json ya da mesaj metni değişirse her tur en güncel hali al.
  if (process.env.GITHUB_ACTIONS) {
    try { execFileSync("git", ["pull", "-q", "--rebase", "origin", "main"], { cwd: DIR, timeout: 60000 }); }
    catch (e) { console.log("Uyarı: güncelleme alınamadı: " + e.message.split("\n")[0]); }
  }
  const KAGIT = JSON.parse(fs.readFileSync(path.join(DIR, "kagit.json"), "utf8"));
  const sent = kayitOku();
  let sayi = 0, yeni = 0, hata = 0, dolu = false;
  // Bir gönderide yığılma olursa öbürleri beklemesin: sınır dolan turdan sonra sıra bir sonraki kayıttan başlar.
  const kayitlar = Object.entries(KAGIT), n = kayitlar.length;
  dis: for (let i = 0; i < n; i++) {
    const [ad, k] = kayitlar[(ilkKayit + i) % n];
    if (ad.startsWith("_") || !k.aktif) continue;
    const gunFark = (Date.now() - new Date(k.tarih + "T00:00:00+03:00")) / 86400000;
    if (gunFark < 0 || gunFark > 8) continue; // gün gelmedi ya da 8 günü geçti
    const hesap = HESAP[k.hesap];
    const metin = fs.readFileSync(path.join(DIR, k.mesaj), "utf8").trim();
    let medyalar;
    try { medyalar = await gununMedyasi(hesap.id, k.tarih, k.tur, k.aciklamada); } catch (e) { hata++; console.log(`${ad}: medya okunamadı: ${e.message}`); continue; }
    if (!medyalar.length) { console.log(`${ad}: ${k.tarih} ${k.tur === "gorsel" ? "gönderisi" : "Reels'i"} henüz yok`); continue; }
    for (const { id: mid, comments_count: adet } of medyalar) {
      const tk = ad + ":" + mid, onceki = sonTarama[tk], hataOnce = hata;
      if (onceki && adet != null && onceki.sayi === adet && Date.now() - onceki.an < TAM_TARAMA) continue;
      delete sonTarama[tk];
      const taramaAni = Date.now();
      let liste;
      try { liste = await yorumlar(mid); } catch (e) { hata++; console.log(`${ad}: yorumlar okunamadı: ${e.message}`); continue; }
      // Sınıflı kayıt: yalnız sınıf numarası yazana kendi kâğıdı gider (28 Aralık 2026 kuralı).
      // Birden çok sınıf varsa numarasız her yoruma "sınıfını belirtmeyi unutmuşsun" yanıtı yazılır, DM gitmez.
      // Tek sınıflı kayıtta numarasız "KÂĞIT" o sınıf sayılır.
      const tumu = k.siniflar ? Object.keys(k.siniflar) : [];
      const taze = (c) => c.username !== hesap.kullanici && Date.now() - new Date(c.timestamp) < GUN6;
      const kelimeli = (c) => uyuyorMu(c.text, k.kelime || ["kagit"]);
      const sinifi = (c) => { const s = sinifOku(c.text, tumu); return s.length ? s : tumu.length === 1 && kelimeli(c) ? tumu : []; };
      // Hatırlatmanın altına yazılan "7" de sayılsın: sınıflı kayıtta yanıtlar da okunur (ust: ana yorum).
      const altlar = k.siniflar ? liste.flatMap((c) => ((c.replies && c.replies.data) || []).map((y) => ({ ...y, ust: c }))) : [];
      const uygun = [...liste, ...altlar].filter((c) => taze(c) && (k.siniflar ? sinifi(c).length : kelimeli(c))).reverse();
      if (tumu.length > 1) {
        const kisi = (c) => c.username || c.id;
        const sinifYazan = new Set(uygun.map(kisi));
        for (const c of liste.filter((c) => taze(c) && !sinifi(c).length).reverse()) {
          const kh = "h:" + ozet(ad + ":" + kisi(c));
          if (sent.has(kh) || sinifYazan.has(kisi(c))) continue;
          if (sayi >= MAX_TUR) break;
          sayi++;
          if (!gonder) { console.log(`  [deneme] ${ad}: bir yoruma sınıf hatırlatması yazılacak`); continue; }
          try {
            await sinifHatirlat(c, tumu, ad);
            fs.appendFileSync(DKAYIT, `${kh}\t${ad}\tHATIRLATMA\n`); sent.add(kh); yeni++;
            await bekle(1500);
          } catch (e) {
            console.log(`  ${ad}: hatırlatma HATA ${e.message}`);
            if (sinirDoldu(e)) { dolu = true; console.log(`  ölçüm: ${e.olcum}`); if (!yeni) hata++; ilkKayit = (ilkKayit + i + 1) % n; break dis; }
            hata++;
          }
        }
      }
      // "Gelmedi" yazanlar: DM'i gitmiş mi, kime ne zaman yön gösterilmiş?
      const hepsi = [...liste, ...liste.flatMap((c) => ((c.replies && c.replies.data) || []).map((y) => ({ ...y, ust: c })))];
      const an = (c) => Date.parse(c.timestamp);
      const yeniYazan = hepsi.filter((c) => taze(c) && c.username && an(c) >= OLUMSUZ_BAS).sort((x, y) => an(x) - an(y));
      const giden = (u) => hepsi.filter((c) => c.username === u && gidis["c:" + ozet(c.id)]);
      const dmAni = (u) => Math.min(...giden(u).map((c) => gidis["c:" + ozet(c.id)]));
      const yonAni = (u) => Math.min(...hepsi.filter((c) => (c.username === hesap.kullanici && c.ust && (yonlendirmeMi(c.text) ? c.ust.username === u : takipDendiMi(c.text) && c.text.split(/\s/)[0] === "@" + u)) || (c.username === u && olumsuzMu(c.text) && an(c) > dmAni(u))).map(an));
      const anahtar = !k.siniflar ? (k.kelime ? k.kelime[0].toLocaleUpperCase("tr") : "KÂĞIT") : tumu.length > 1 ? "sınıfını" : tumu[0];
      for (const c of yeniYazan) {
        const ko = "o:" + ozet(ad + ":" + c.username), ustId = c.ust ? c.ust.id : c.id;
        if (sent.has(ko) || !olumsuzMu(c.text) || takipMi(c.text) || !giden(c.username).length || an(c) < dmAni(c.username)) continue;
        if (hepsi.some((y) => y.username === hesap.kullanici && (y.ust || {}).id === ustId && an(y) >= an(c) && yonlendirmeMi(y.text))) continue; // elle yanıtlanmış
        if (!gonder) { console.log(`  [deneme] ${ad}: "gelmedi" yazan birine yanıt yazılacak`); continue; }
        try {
          await olumsuzYanit(ustId, c.username, anahtar, k, ad);
          fs.appendFileSync(DKAYIT, `${ko}\t${ad}\tOLUMSUZ\n`); sent.add(ko); yeni++;
          await bekle(1500);
        } catch (e) { hata++; console.log(`  ${ad}: "gelmedi" yanıtı HATA ${e.message}`); }
      }
      // Birkaç gönderim aynı anda yürür. Yorum ve kişi, gönderim başlamadan "sent"e yazılır ki aynı kişiye iki DM açılmasın;
      // gönderim başarısız olursa geri alınır, sonraki tur yeniden dener.
      const yolda = new Set();
      let kisildi = false;
      const birGonderim = async (c, kc, ku) => {
        try {
          const yolla = (id) => dmYolla(hesap, id, k.siniflar ? sinifMetni(metin, sinifi(c), k.siniflar) : metin);
          // Yanıt olarak yazılan yoruma DM açılmazsa, aynı kişinin ana yorumu üzerinden gönder.
          try { await yolla(c.id); }
          catch (e) { if (!sinirDoldu(e) && !zamanAsimi(e) && c.ust && c.ust.username === c.username && !sent.has("c:" + ozet(c.ust.id))) await yolla(c.ust.id); else throw e; }
          fs.appendFileSync(DKAYIT, `${kc}\t${ad}\t${new Date().toISOString()}\n${ku}\t${ad}\n`);
          yeni++; gidis[kc] = Date.now();
          console.log(`  ${ad}: mesaj gönderildi`);
          if (yeni % 10 === 0) kaydet(); // uzun turda iş kesilirse kayıt kaybolmasın
          await yorumaYanit(c.ust ? { id: c.ust.id, username: c.username } : c, k, ad, takipMi(c.text));
        } catch (e) {
          console.log(`  ${ad}: HATA ${e.message}`);
          sent.delete(ku);
          // Meta gönderimi kıstı: bu turda ısrar etme, sonraki turda en eski bekleyenden sür.
          if (sinirDoldu(e)) { sent.delete(kc); if (!kisildi) console.log(`  ölçüm: ${e.olcum}`); kisildi = true; return; }
          if (/already|replied|expired|7 days|outside|bulunam/i.test(e.message)) { fs.appendFileSync(DKAYIT, `${kc}\t${ad}\tATLANDI\n`); yeni++; }
          else { sent.delete(kc); hata++; }
        }
      };
      for (const c of uygun) {
        const kc = "c:" + ozet(c.id), ku = "u:" + ozet(ad + ":" + (c.username || c.id) + (k.siniflar ? ":" + sinifi(c).join(",") : ""));
        if (sent.has(kc) || sent.has(ku)) continue;
        if (sayi >= MAX_TUR) break;
        if (!gonder) { sayi++; console.log(`  [deneme] ${ad}: bir yorum bekliyor`); continue; }
        while (yolda.size >= AYNI_ANDA) await Promise.race(yolda);
        const ara = sonGonderim + GONDERIM_ARASI - Date.now();
        if (ara > 0) await bekle(ara);
        if (kisildi) break;
        if (sent.has(kc) || sent.has(ku)) continue;
        sayi++; sonGonderim = Date.now();
        sent.add(kc); sent.add(ku);
        const is = birGonderim(c, kc, ku).finally(() => yolda.delete(is));
        yolda.add(is);
      }
      await Promise.all(yolda);
      if (kisildi) { dolu = true; if (!yeni) hata++; ilkKayit = (ilkKayit + i + 1) % n; break dis; }
      // Yön gösterildikten sonra "ettim", "tekrar atar mısınız" ya da yeniden sınıfını yazana DM bir kez daha gider.
      for (const c of yeniYazan) {
        const u = c.username, kc = "c:" + ozet(c.id), ky = "y:" + ozet(ad + ":" + u);
        if (sent.has(kc) || sent.has(ky) || !giden(u).length || an(c) < dmAni(u)) continue;
        const takip = takipMi(c.text), yazdi = k.siniflar ? sinifi(c).length > 0 : kelimeli(c), yon = yonAni(u);
        if (!(takip && olumsuzMu(c.text)) && !(an(c) > yon && (takip || (yazdi && !olumsuzMu(c.text))))) continue;
        if (sayi >= MAX_TUR) break;
        sayi++;
        if (!gonder) { console.log(`  [deneme] ${ad}: takip edip yeniden yazan birine DM yeniden gidecek`); continue; }
        const ust = c.ust || c;
        try {
          const sn = k.siniflar ? (sinifi(c).length ? sinifi(c) : sinifi(giden(u)[0])) : null;
          await dmYolla(hesap, c.id, sn ? sinifMetni(metin, sn, k.siniflar) : metin);
          fs.appendFileSync(DKAYIT, `${kc}\t${ad}\t${new Date().toISOString()}\n${ky}\t${ad}\tYENIDEN\n`);
          sent.add(kc); sent.add(ky); yeni++;
          console.log(`  ${ad}: mesaj yeniden gönderildi`);
          await yorumaYanit({ id: ust.id, username: u }, k, ad, true);
          await bekle(1500);
        } catch (e) {
          console.log(`  ${ad}: yeniden gönderim HATA ${e.message}`);
          if (sinirDoldu(e)) { dolu = true; console.log(`  ölçüm: ${e.olcum}`); if (!yeni) hata++; ilkKayit = (ilkKayit + i + 1) % n; break dis; }
          if (zamanAsimi(e)) { hata++; continue; }
          // Yanıtın altına DM açılmıyorsa yeni yorum istenir; o yorum yukarıdaki yoldan DM alır.
          fs.appendFileSync(DKAYIT, `${kc}\t${ad}\tATLANDI\n`); sent.add(kc); yeni++;
          if (c.ust) {
            const message = `@${u} ` + (k.siz ? `Teşekkürler! Yeni bir yorum olarak ${anahtar} yazın, tekrar gönderelim 📩` : `Süper! Yeni bir yorum olarak ${anahtar} yaz, tekrar gönderelim 📩`);
            await api(`${API}/${ust.id}/replies`, { method: "POST", body: new URLSearchParams({ message }) }).catch((h) => console.log(`  ${ad}: yanıt HATA ${h.message}`));
          }
        }
      }
      if (gonder && hata === hataOnce && sayi < MAX_TUR) sonTarama[tk] = { sayi: adet, an: taramaAni };
      // Tur doldu: beklemeden yeni tura geç, sıra bir sonraki kayıttan başlasın ki yığılan gönderi öbürlerini bekletmesin.
      if (gonder && sayi >= MAX_TUR) { turDoldu = true; ilkKayit = (ilkKayit + i + 1) % n; break dis; }
    }
  }
  if (yeni || olcumKirli) kaydet();
  console.log(`${new Date().toISOString()} tur bitti, ${gonder ? `gönderilen: ${yeni}` : `bekleyen: ${sayi}`}${dolu ? ", Meta gönderimi kıstı, sonraki turda sürecek" : ""}`);
  return hata;
}

(async () => {
  const bas = Date.now();
  let hataBasi = 0; // 1 saat boyunca her tur hata verirse iş kırmızı biter, GitHub e-posta atar
  do {
    let h = 1;
    try { h = await tur(); } catch (e) { console.log("Tur hatası: " + e.message); }
    hataBasi = h ? hataBasi || Date.now() : 0;
    if (hataBasi && Date.now() - hataBasi > 3600 * 1000) { console.error("1 saattir DM işi hata veriyor, kontrol gerekli."); process.exit(1); }
    if (tek) break;
    if (Date.now() - bas + TUR_ARASI > TOPLAM_SURE) break;
    await bekle(turDoldu ? 5000 : TUR_ARASI);
  } while (true);
})();
