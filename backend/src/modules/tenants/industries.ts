// Industry presets (PRD SET-5): picking an industry at signup pre-fills the lead sources, the
// lost reasons and the name of the amount recorded on Won leads. Admins can change all of them
// in Settings afterwards.
export const INDUSTRIES = ['real_estate', 'education', 'insurance', 'finance', 'other'] as const;
export type Industry = (typeof INDUSTRIES)[number];

export interface IndustryPreset {
  label: string;
  leadSources: string[];
  lostReasons: string[];
  dealValueLabel: string;
}

const COMMON_LOST = ['No response', 'Wrong number', 'Not interested', 'Chose competitor'];

export const INDUSTRY_PRESETS: Record<Industry, IndustryPreset> = {
  real_estate: {
    label: 'Real estate',
    leadSources: ['99acres', 'MagicBricks', 'Housing.com', 'Website', 'Walk-in', 'Referral'],
    lostReasons: [
      'Price',
      'Location',
      'Bought elsewhere',
      'Loan not approved',
      ...COMMON_LOST,
      'Other',
    ],
    dealValueLabel: 'Deal value',
  },
  education: {
    label: 'Education',
    leadSources: ['Website', 'Google Ads', 'Facebook Ads', 'Shiksha', 'Walk-in', 'Referral'],
    lostReasons: [
      'Fees too high',
      'Joined another institute',
      'Course not suitable',
      'Timing',
      ...COMMON_LOST,
      'Other',
    ],
    dealValueLabel: 'Course fee',
  },
  insurance: {
    label: 'Insurance',
    leadSources: ['PolicyBazaar', 'Website', 'Facebook Ads', 'Referral', 'Existing customer'],
    lostReasons: [
      'Premium too high',
      'Already insured',
      'Medical reasons',
      ...COMMON_LOST,
      'Other',
    ],
    dealValueLabel: 'Premium',
  },
  finance: {
    label: 'Finance',
    leadSources: ['Website', 'Google Ads', 'Facebook Ads', 'BankBazaar', 'Referral', 'Walk-in'],
    lostReasons: [
      'Rate too high',
      'Not eligible',
      'Documents pending',
      'Got loan elsewhere',
      ...COMMON_LOST,
      'Other',
    ],
    dealValueLabel: 'Loan amount',
  },
  other: {
    label: 'Other',
    leadSources: ['Website', 'Facebook Ads', 'Google Ads', 'Walk-in', 'Referral'],
    lostReasons: ['Price', ...COMMON_LOST, 'Other'],
    dealValueLabel: 'Deal value',
  },
};
