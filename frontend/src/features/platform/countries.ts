// Countries a business can be created in, with the currencies in use there: the main one first
// (ISO 3166-1 alpha-2 and ISO 4217). Keep in step with backend/src/modules/tenants/countries.ts
// (a backend test compares the two).
const TABLE = `
AD:EUR AE:AED AF:AFN AG:XCD AI:XCD AL:ALL AM:AMD AO:AOA AR:ARS AS:USD AT:EUR AU:AUD AW:AWG AX:EUR AZ:AZN
BA:BAM BB:BBD BD:BDT BE:EUR BF:XOF BG:EUR BH:BHD BI:BIF BJ:XOF BL:EUR BM:BMD/USD BN:BND/SGD BO:BOB BQ:USD
BR:BRL BS:BSD/USD BT:BTN/INR BW:BWP BY:BYN BZ:BZD CA:CAD CC:AUD CD:CDF/USD CF:XAF CG:XAF CH:CHF CI:XOF
CK:NZD CL:CLP CM:XAF CN:CNY CO:COP CR:CRC CU:CUP CV:CVE CW:XCG CX:AUD CY:EUR CZ:CZK DE:EUR DJ:DJF DK:DKK
DM:XCD DO:DOP DZ:DZD EC:USD EE:EUR EG:EGP EH:MAD ER:ERN ES:EUR ET:ETB FI:EUR FJ:FJD FK:FKP/GBP FM:USD
FO:DKK FR:EUR GA:XAF GB:GBP GD:XCD GE:GEL GF:EUR GG:GBP GH:GHS GI:GIP/GBP GL:DKK GM:GMD GN:GNF GP:EUR
GQ:XAF GR:EUR GT:GTQ GU:USD GW:XOF GY:GYD HK:HKD HN:HNL HR:EUR HT:HTG/USD HU:HUF ID:IDR IE:EUR IL:ILS
IM:GBP IN:INR IO:USD IQ:IQD IR:IRR IS:ISK IT:EUR JE:GBP JM:JMD JO:JOD JP:JPY KE:KES KG:KGS KH:KHR/USD
KI:AUD KM:KMF KN:XCD KP:KPW KR:KRW KW:KWD KY:KYD/USD KZ:KZT LA:LAK LB:LBP/USD LC:XCD LI:CHF LK:LKR
LR:LRD/USD LS:LSL/ZAR LT:EUR LU:EUR LV:EUR LY:LYD MA:MAD MC:EUR MD:MDL ME:EUR MF:EUR MG:MGA MH:USD MK:MKD
ML:XOF MM:MMK MN:MNT MO:MOP/HKD MP:USD MQ:EUR MR:MRU MS:XCD MT:EUR MU:MUR MV:MVR/USD MW:MWK MX:MXN MY:MYR
MZ:MZN NA:NAD/ZAR NC:XPF NE:XOF NF:AUD NG:NGN NI:NIO/USD NL:EUR NO:NOK NP:NPR NR:AUD NU:NZD NZ:NZD OM:OMR
PA:PAB/USD PE:PEN/USD PF:XPF PG:PGK PH:PHP PK:PKR PL:PLN PM:EUR PR:USD PS:ILS/JOD/USD PT:EUR PW:USD PY:PYG
QA:QAR RE:EUR RO:RON RS:RSD RU:RUB RW:RWF SA:SAR SB:SBD SC:SCR SD:SDG SE:SEK SG:SGD/BND SH:SHP/GBP SI:EUR
SJ:NOK SK:EUR SL:SLE SM:EUR SN:XOF SO:SOS/USD SR:SRD SS:SSP ST:STN SV:USD SX:XCG/USD SY:SYP SZ:SZL/ZAR
TC:USD TD:XAF TG:XOF TH:THB TJ:TJS TK:NZD TL:USD TM:TMT TN:TND TO:TOP TR:TRY TT:TTD TV:AUD TW:TWD TZ:TZS
UA:UAH UG:UGX US:USD UY:UYU UZ:UZS VA:EUR VC:XCD VE:VES/USD VG:USD VI:USD VN:VND VU:VUV WF:XPF WS:WST
XK:EUR YE:YER YT:EUR ZA:ZAR ZM:ZMW ZW:ZWG/USD
`;

const CURRENCIES = new Map(
  TABLE.trim()
    .split(/\s+/)
    .map((entry) => [entry.slice(0, 2), entry.slice(3).split('/')] as const),
);

/** The currencies in use in a country, main one first; empty for an unknown country. */
export function currenciesOf(country: string): readonly string[] {
  return CURRENCIES.get(country) ?? [];
}

export const COUNTRY_CODES: readonly string[] = [...CURRENCIES.keys()];

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' });

export const COUNTRY_OPTIONS = COUNTRY_CODES.map((code) => ({
  code,
  name: regionNames.of(code) ?? code,
})).sort((a, b) => a.name.localeCompare(b.name));

/** "INR · Indian Rupee"; just the code when this browser doesn't know the currency. */
export function currencyLabel(code: string): string {
  const name = currencyNames.of(code) ?? code;
  return name === code ? code : `${code} · ${name}`;
}
