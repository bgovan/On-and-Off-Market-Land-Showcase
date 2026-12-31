// Florida Department of Revenue land use codes and how we group them.
const NAMES = {
  0: 'Vacant residential', 1: 'Single family', 2: 'Mobile home', 3: 'Multifamily, 10+ units', 4: 'Condominium',
  5: 'Cooperative', 6: 'Retirement home', 7: 'Miscellaneous residential', 8: 'Multifamily, under 10 units', 9: 'Residential common area',
  10: 'Vacant commercial', 11: 'Store', 12: 'Mixed store and office or residential', 13: 'Department store', 14: 'Supermarket',
  15: 'Regional shopping center', 16: 'Community shopping center', 17: 'Office, one story', 18: 'Office, multi-story', 19: 'Professional services building',
  20: 'Airport, marina or terminal', 21: 'Restaurant', 22: 'Drive-in restaurant', 23: 'Bank or financial', 24: 'Insurance office',
  25: 'Repair service shop', 26: 'Service station', 27: 'Auto sales or service', 28: 'Parking or mobile home park', 29: 'Wholesale outlet',
  30: 'Florist or greenhouse', 31: 'Drive-in theater or open stadium', 32: 'Enclosed theater or auditorium', 33: 'Nightclub or bar', 34: 'Bowling, skating or arena',
  35: 'Tourist attraction', 36: 'Camp', 37: 'Race track', 38: 'Golf course', 39: 'Hotel or motel',
  40: 'Vacant industrial', 41: 'Light manufacturing', 42: 'Heavy industrial', 43: 'Lumber yard or sawmill', 44: 'Packing plant',
  45: 'Cannery or bottler', 46: 'Other food processing', 47: 'Mineral processing', 48: 'Warehouse or distribution', 49: 'Open storage',
  66: 'Orchard or grove', 67: 'Poultry, bees or fish', 68: 'Dairy or feed lot', 69: 'Ornamentals', 50: 'Improved agricultural',
  70: 'Vacant institutional', 71: 'Church', 72: 'Private school', 73: 'Private hospital', 74: 'Home for the aged', 75: 'Non-profit service',
  76: 'Mortuary or cemetery', 77: 'Club or lodge', 78: 'Sanitarium or rest home', 79: 'Cultural organization',
  80: 'Vacant governmental', 81: 'Military', 82: 'Forest, park or recreation', 83: 'Public school', 84: 'College', 85: 'Public hospital',
  86: 'County property', 87: 'State property', 88: 'Federal property', 89: 'Municipal property', 90: 'Leased government property',
  91: 'Utility', 92: 'Mining or petroleum land', 93: 'Subsurface rights', 94: 'Right-of-way', 95: 'River, lake or submerged land',
  96: 'Sewage, waste or marsh land', 97: 'Outdoor recreation or park land', 98: 'Centrally assessed', 99: 'Acreage not zoned agricultural',
};

export function useName(code) {
  if (code === null || code === undefined || String(code).trim() === '') return '';
  const n = Number(code);
  if (NAMES[n]) return NAMES[n];
  if (n >= 51 && n <= 53) return 'Cropland';
  if (n >= 54 && n <= 59) return 'Timberland';
  if (n >= 60 && n <= 65) return 'Grazing land';
  return `Use code ${code}`;
}

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// `codes` are the DEVELOPED uses to look for near a site in that category.
export const CATEGORIES = {
  residential: { label: 'New home communities', codes: [1, 2, 4], cluster: true },
  multifamily: { label: 'Multifamily', codes: [3, 8] },
  retail: { label: 'Retail and commercial', codes: [...range(11, 16), ...range(20, 38)] },
  office: { label: 'Office', codes: [17, 18, 19, 23, 24] },
  hospitality: { label: 'Hotels and motels', codes: [39] },
  industrial: { label: 'Industrial and warehouse', codes: range(41, 49) },
  institutional: { label: 'Institutional and civic', codes: [...range(71, 79), ...range(83, 85)] },
  agriculture: { label: 'Agriculture', codes: range(50, 69) },
};

// Order matters: the specific phrases must be tried before the general ones.
const FLU_RULES = [
  ['multifamily', /multi-?\s?family|high.density|medium.density|\b(HDR|MDR|RM|RMF|MFR?)\b/i],
  ['hospitality', /hotel|motel|resort|tourist|lodging|hospitality/i],
  ['office', /\boffice\b|professional/i],
  ['industrial', /industr|warehouse|logistics|distribution|manufactur|\b(IND|LI|HI|IL|IG)\b/i],
  ['retail', /commerc|retail|mixed.?use|town center|activity center|\b(COM|MU|NC|GC|CG|MXD)\b/i],
  ['residential', /resid|single.?family|estate|suburban|subdivision|planned (unit )?develop|homes?\b|\b(LDR|RES|SFR?|PUD|PD|RR)\b/i],
  ['institutional', /institution|public|civic|school|medical|hospital|government/i],
  ['agriculture', /agri|rural|farm|ranch|grove|timber|pasture|\b(AG|AGR|A-1)\b/i],
];

export function categoryFromText(text) {
  if (!text) return null;
  const hit = FLU_RULES.find(([, re]) => re.test(text));
  return hit ? hit[0] : null;
}

export function categoryFromCode(code) {
  if (code === null || code === undefined || String(code).trim() === '') return null;
  const n = Number(code);
  if (n === 3 || n === 8) return 'multifamily';
  if (n <= 9) return 'residential';
  if ([17, 18, 19, 23, 24].includes(n)) return 'office';
  if (n === 39) return 'hospitality';
  if (n <= 38) return 'retail';
  if (n <= 49) return 'industrial';
  if (n <= 69) return 'agriculture';
  if (n <= 89) return 'institutional';
  return n === 99 ? 'residential' : null;
}
