export const BUSINESS_TYPES = [
  'general',
  'sales',
  'real_estate',
  'clinic',
  'hospital',
  'call_center',
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
