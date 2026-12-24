// Türkçe çeviri. {} dəyişən hissədir; oyunçunun yazdığı mətn tərcümə olunmur.
const PAIRS = `Say/məbləğ düzgün deyil.|Sayı/miktar geçersiz.
Pul çatmır.|Para yetmiyor.
Profil tapılmadı.|Profil bulunamadı.
Bu vəziyyətdə mümkün deyil.|Bu durumda mümkün değil.
Oyunçu onlayn deyil.|Oyuncu çevrimiçi değil.
Oyunçu yaxında deyil (4 m).|Oyuncu yakında değil (4 m).
Mətn boşdur, uzundur və ya qaydalara uyğun deyil.|Metin boş, uzun veya kurallara aykırı.
Susdurulmusan.|Susturuldun.
Əşyalar: {}|Eşyalar: {}
Bu oyunçu səni bloklayıb.|Bu oyuncu seni engelledi.
Növbəti iş üçün 1 dəqiqə gözlə.|Sonraki iş için 1 dakika bekle.
Başqa yerə get (ən az 30 m).|Başka yere git (en az 30 m).
Gündəlik iş limiti doldu (40).|Günlük iş sınırı doldu (40).
{}: +{} ₼ (səviyyə {})|{}: +{} ₼ (seviye {})
Gündəlik tapşırıq: bu gün 5 iş gör, sonra /quest (+200 ₼).|Günlük görev: bugün 5 iş yap, sonra /quest (+200 ₼).
Bugünkü mükafat alınıb.|Bugünkü ödül alındı.
Tapşırıq tamamlandı: +200 ₼|Görev tamamlandı: +200 ₼
Nağd: {} ₼ · Bank: {} ₼|Nakit: {} ₼ · Banka: {} ₼
Banka get (/gps bank).|Bankaya git (/gps bank).
{} ₼ köçürüldü.|{} ₼ aktarıldı.
Özünə olmaz.|Kendine olmaz.
Bankda pul çatmır.|Bankada para yetmiyor.
{} ₼ göndərildi.|{} ₼ gönderildi.
Marketə get (/gps market).|Markete git (/gps market).
Maksimum 50.|En fazla 50.
Kifayət qədər yoxdur.|Yeterli yok.
Alındı: {} x{}|Alındı: {} x{}
Satıldı: {} x{}|Satıldı: {} x{}
Çanta boşdur.|Çanta boş.
Çantada yoxdur.|Çantada yok.
İstifadə edildi: {}|Kullanıldı: {}
Verilə bilməz.|Verilemez.
Verildi.|Verildi.
Bio saxlanıldı.|Biyografi kaydedildi.
{}: {} · {} iş|{}: {} · {} iş
Kontakt əlavə edildi.|Kişi eklendi.
Kontakt yoxdur.|Kişi yok.
Kontakt silindi.|Kişi silindi.
Ad yaz.|Ad yaz.
Bloklandı.|Engellendi.
Blokdan çıxarıldı.|Engel kaldırıldı.
Qeyd saxlanıldı.|Not kaydedildi.
Qeyd yoxdur.|Not yok.
Qeydlər silindi.|Notlar silindi.
Siyahı boşdur.|Liste boş.
Çağırış göndərildi.|Çağrı gönderildi.
Hazırda növbədə heç kim yoxdur.|Şu an görevde kimse yok.
Ratsiya yalnız növbədə.|Telsiz yalnızca görevde.
Dəqiqədə 1 elan.|Dakikada 1 ilan.
Elan verildi (50 ₼).|İlan verildi (50 ₼).
Onlayn ({}): {}|Çevrimiçi ({}): {}
Yaxında heç kim yoxdur.|Yakında kimse yok.
Yerlər: {}|Yerler: {}
Mövqe: {}, {}|Konum: {}, {}
🤝 {} səninlə salamlaşdı.|🤝 {} seninle selamlaştı.
🪪 Şəxsiyyət: {} ({})|🪪 Kimlik: {} ({})
Edildi.|Yapıldı.
🪙 Üz|🪙 Yazı
🪙 Arxa|🪙 Tura
Hələ yoxdur.|Henüz yok.
30 saniyə gözlə.|30 saniye bekle.
📞 {} taksi çağırır: ({}, {})|📞 {} taksi çağırıyor: ({}, {})
📞 {} mexanik çağırır: ({}, {})|📞 {} tamirci çağırıyor: ({}, {})`.split('\n').map((line) => {
  const [az, tr] = line.split('|');
  const esc = az.split('{}').map((s) => s.replace(/[.*+?^$()[\]\\{}|]/g, '\\$&'));
  return [new RegExp(`^${esc.join('(.*?)')}$`, 's'), tr];
});
const WORDS = [['Balıqçı', 'Balıkçı'], ['Mədənçi', 'Madenci'], ['Odunçu', 'Oduncu'], ['Fermer', 'Çiftçi'], ['Avtobus', 'Otobüs'], ['Tır', 'Tır'], ['Jurnalist', 'Gazeteci'], ['Təmizlik', 'Temizlik'], ['İlk iş', 'İlk iş'], ['Ustad (səviyyə 5)', 'Usta (seviye 5)']];

export function toTr(message, cmd) {
  let out = message;
  for (const [re, tr] of PAIRS) {
    const m = out.match(re);
    if (m) { let i = 1; out = tr.replace(/\{\}/g, () => m[i++]); break; }
  }
  // İş adları yalnız sistem siyahılarında əvəz olunur.
  if (['skills', 'achievements', 'fish', 'mine', 'wood', 'farm', 'bus', 'news', 'clean'].includes(cmd)) for (const [az, tr] of WORDS) out = out.replace(az, tr);
  return out;
}
