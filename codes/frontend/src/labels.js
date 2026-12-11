// 画面に出す名前。台帳と API は ID（S01・C01・W01 など）だけを持つので、デモの見た目の名前をここで当てる。
// 名前はデザイン（design/dashboard/shelter-demo-data.js）の値（避難所だけは ID の形）。被害区分・倍率は API（/world・/rates）の値を使う。

// 避難所は ID で出す（Shelter-1 など）
export const SHELTER_NAMES = { S01: "Shelter-1", S02: "Shelter-2", S03: "Shelter-3" };
export const DISTRICT_NAMES = { Z01: "南部地区", Z02: "中央地区", Z03: "北部地区" };
export const SUPPLIER_NAMES = { W01: "事業者X", W02: "事業者Y" };
export const CITIZENS = {
  C01: { name: "鈴木 ひかり", en: "Hikari Suzuki", birth: "19900510", how: "phone" },
  C02: { name: "佐藤 一郎", en: "Ichiro Sato", birth: "19450120", how: "card" },
  C03: { name: "高橋 さち", en: "Sachi Takahashi", birth: "19870803", how: "phone" },
  C04: { name: "田中 まさる", en: "Masaru Tanaka", birth: "19501112", how: "card" },
  C05: { name: "伊藤 みのり", en: "Minori Ito", birth: "20010214", how: "phone" },
  C06: { name: "渡辺 けん", en: "Ken Watanabe", birth: "19620630", how: "card" },
};
export const ITEMS = {
  water: { name: "水", unit: "500mL 1本", icon: "water_full" },
  food: { name: "食料", unit: "1食分", icon: "lunch_dining" },
  diaper: { name: "おむつ", unit: "1パック", icon: "baby_changing_station" },
};
export const DAMAGE_CLASS = { small: "小", medium: "中", large: "大" };

export const shelterName = (id) => SHELTER_NAMES[id] ?? id;
export const districtName = (id) => DISTRICT_NAMES[id] ?? id;
export const supplierName = (id) => SUPPLIER_NAMES[id] ?? id;
export const citizenName = (id) => CITIZENS[id]?.name ?? id;
export const itemName = (code) => ITEMS[code]?.name ?? code;

/** API の受付できる人の一覧（GET /people。受付でその場で作った人を含む）を、名前の表に足す */
export function addPeople(list) {
  for (const p of list ?? []) CITIZENS[p.id] = { ...CITIZENS[p.id], name: p.name, birth: p.birth, how: p.how, ...(p.en ? { en: p.en } : {}) };
}

/**
 * 名前と生年月日から市民の ID を探す（受付で入力した人を、setup が作った市民 C01〜C06 に当てる）。
 * 英語の名前でも受け付ける（「Hikari Suzuki」「Suzuki Hikari」のどちらの順でも、大文字・小文字も問わない）
 */
export function findCitizen(name, birth) {
  const norm = (s) => String(s ?? "").replace(/\s|　/g, "").toLowerCase();
  const names = (c) => [c.name, c.en, c.en?.split(/\s+/).reverse().join(" ")].filter(Boolean).map(norm);
  return Object.entries(CITIZENS).find(([, c]) => names(c).includes(norm(name)) && (!birth || c.birth === birth))?.[0];
}
