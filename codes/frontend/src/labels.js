// 画面に出す名前。台帳と API は ID（S01・C01・W01 など）だけを持つので、デモの見た目の名前をここで当てる。
// 名前はデザイン（design/dashboard/shelter-demo-data.js）の値（避難所だけは ID の形）。被害区分・倍率は API（/world・/rates）の値を使う。

// 避難所は ID で出す（Shelter-1 など）
export const SHELTER_NAMES = { S01: "Shelter-1", S02: "Shelter-2", S03: "Shelter-3" };
export const DISTRICT_NAMES = { Z01: "南部地区", Z02: "中央地区", Z03: "北部地区" };
export const SUPPLIER_NAMES = { W01: "事業者X", W02: "事業者Y" };
export const CITIZENS = {
  C01: { name: "鈴木 ひかり", birth: "19900510", how: "phone" },
  C02: { name: "佐藤 一郎", birth: "19450120", how: "card" },
  C03: { name: "高橋 さち", birth: "19870803", how: "phone" },
  C04: { name: "田中 まさる", birth: "19501112", how: "card" },
  C05: { name: "伊藤 みのり", birth: "20010214", how: "phone" },
  C06: { name: "渡辺 けん", birth: "19620630", how: "card" },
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

/** 名前と生年月日から市民の ID を探す（受付で入力した人を、setup が作った市民 C01〜C06 に当てる） */
export function findCitizen(name, birth) {
  const norm = (s) => String(s ?? "").replace(/\s|　/g, "");
  return Object.entries(CITIZENS).find(([, c]) => norm(c.name) === norm(name) && (!birth || c.birth === birth))?.[0];
}
