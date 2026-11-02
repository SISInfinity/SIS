import { LEGAL_ENTITIES } from './registry';
import { fmtDate } from './format';
import { Row } from './models';

/** Company (legal entity) data and rules, shared by the app and the API. Plain TypeScript: no Angular imports. */

export interface CompanyAddress { id: string; name: string; street: string; city: string; country: string; purpose: string; primary: boolean; }
export interface CompanyContact { id: string; description: string; type: string; value: string; primary: boolean; }
export interface CompanyBankAccount { id: string; bank: string; accountName: string; accountNumber: string; iban: string; swift: string; currency: string; primary: boolean; }
export interface CompanyNumberSequence { id: string; document: string; format: string; next: string; }
/** Logo and banner are image data URLs; with a backend, store the files and keep their URLs here. */
export interface CompanyBranding { logo: string; banner: string; color: string; documentName: string; footer: string; }

/** Everything held on a company (legal entity) record. */
export interface CompanyDetail {
  /* General */
  id: string;
  name: string;
  companyType: string;
  country: string;
  parent: string;
  searchName: string;
  status: string;
  currency: string;
  language: string;
  timeZone: string;
  fiscalCalendar: string;
  /* Legal address and contact details */
  addresses: CompanyAddress[];
  contacts: CompanyContact[];
  /* Company registration numbers */
  tradeLicense: string;
  licenseExpiry: string;
  licenseAuthority: string;
  chamberNumber: string;
  establishmentCard: string;
  /* Tax registration */
  vatGroup: string;
  trn: string;
  taxAuthority: string;
  taxRegisteredOn: string;
  taxPeriod: string;
  /* Bank accounts */
  bankAccounts: CompanyBankAccount[];
  /* Foreign trade and logistics */
  customsCode: string;
  portOfEntry: string;
  incoterms: string;
  /* Number sequences */
  numberSequences: CompanyNumberSequence[];
  /* Branding */
  branding: CompanyBranding;
}

export const COUNTRY_OPTIONS = ['United Arab Emirates', 'Saudi Arabia', 'Oman', 'Qatar', 'Bahrain', 'Kuwait'];
export const CURRENCY_OPTIONS = ['AED', 'SAR', 'OMR', 'QAR', 'BHD', 'KWD', 'USD', 'EUR'];
export const LANGUAGE_OPTIONS = ['English (UAE)', 'Arabic (UAE)', 'English (Saudi Arabia)', 'Arabic (Saudi Arabia)'];
export const TIMEZONE_OPTIONS = ['Asia/Dubai (UTC+04:00)', 'Asia/Riyadh (UTC+03:00)', 'Asia/Muscat (UTC+04:00)', 'Asia/Qatar (UTC+03:00)', 'Asia/Bahrain (UTC+03:00)', 'Asia/Kuwait (UTC+03:00)'];
export const COMPANY_TYPES = [
  'Limited liability company (LLC)', 'Free zone establishment (FZE)', 'Free zone company (FZCO)', 'With limited liability (WLL)',
  'Branch of a foreign company', 'Sole establishment', 'Public joint stock company (PJSC)',
];
export const PURPOSE_OPTIONS = ['Legal', 'Business', 'Invoice', 'Delivery', 'Remit-to'];
export const CONTACT_TYPES = ['Phone', 'Email', 'Website', 'Fax'];
export const VAT_TYPES = ['Not registered', 'Standard', 'Group registration'];
export const SEQUENCE_DOCUMENTS = ['Sales orders', 'Purchase orders', 'Customer invoices', 'Vendor invoices', 'General journals', 'Payments', 'Receipts'];

/** Defaults that follow the country choice on a new company. */
export const COUNTRY_DEFAULTS: Record<string, { currency: string; timeZone: string; language: string; taxAuthority: string; taxPeriod: string }> = {
  'United Arab Emirates': { currency: 'AED', timeZone: 'Asia/Dubai (UTC+04:00)', language: 'English (UAE)', taxAuthority: 'Federal Tax Authority', taxPeriod: 'Quarterly' },
  'Saudi Arabia': { currency: 'SAR', timeZone: 'Asia/Riyadh (UTC+03:00)', language: 'English (Saudi Arabia)', taxAuthority: 'Zakat, Tax and Customs Authority', taxPeriod: 'Monthly' },
  Oman: { currency: 'OMR', timeZone: 'Asia/Muscat (UTC+04:00)', language: 'English (UAE)', taxAuthority: 'Tax Authority', taxPeriod: 'Quarterly' },
  Qatar: { currency: 'QAR', timeZone: 'Asia/Qatar (UTC+03:00)', language: 'English (UAE)', taxAuthority: 'General Tax Authority', taxPeriod: 'Quarterly' },
  Bahrain: { currency: 'BHD', timeZone: 'Asia/Bahrain (UTC+03:00)', language: 'English (UAE)', taxAuthority: 'National Bureau for Revenue', taxPeriod: 'Quarterly' },
  Kuwait: { currency: 'KWD', timeZone: 'Asia/Kuwait (UTC+03:00)', language: 'English (UAE)', taxAuthority: 'Ministry of Finance', taxPeriod: 'Quarterly' },
};

const SEQ_PREFIX: Record<string, string> = {
  'Sales orders': 'SO', 'Purchase orders': 'PO', 'Customer invoices': 'CINV', 'Vendor invoices': 'VINV', 'General journals': 'JRN', Payments: 'PAY', Receipts: 'RCPT',
};
/** Standard number sequences for a company code, e.g. SO-AE01-######. */
export function standardSequences(code: string): CompanyNumberSequence[] {
  return SEQUENCE_DOCUMENTS.map((doc, i) => ({ id: `${code || 'NEW'}-N${i}`, document: doc, format: `${SEQ_PREFIX[doc]}-${code || 'XXXX'}-######`, next: '000001' }));
}

const TYPES = ['Limited liability company (LLC)', 'Free zone establishment (FZE)', 'Limited liability company (LLC)', 'Limited liability company (LLC)', 'With limited liability (WLL)', 'With limited liability (WLL)'];
const STREETS: Record<string, [string, string, string]> = {
  Fujairah: ['Office 1204, Fujairah Trade Centre, Hamad Bin Abdullah Road', 'Plot 18, Fujairah Free Zone, Port Road', 'Warehouse 6, Fujairah Port Logistics Park'],
  Dubai: ['Office 2301, Jumeirah Business Tower, Sheikh Zayed Road', 'Building 4, Jebel Ali Free Zone South', 'Unit 12, Dubai Logistics City'],
  Riyadh: ['Floor 9, King Fahd Road Business Center', 'Building 22, Second Industrial City', 'Warehouse 3, Riyadh Dry Port'],
  Muscat: ['Office 501, Al Khuwair Commercial Complex', 'Plot 44, Rusayl Industrial Estate', 'Unit 7, Sohar Port Logistics'],
  Doha: ['Floor 14, West Bay Tower 3', 'Building 9, Doha Industrial Area Street 24', 'Warehouse 2, Hamad Port Logistics Zone'],
  Manama: ['Office 802, Bahrain Financial Harbour West Tower', 'Building 1, Bahrain International Investment Park', 'Unit 5, Khalifa Bin Salman Port'],
};
const DIAL: Record<string, string> = { 'United Arab Emirates': '+971', 'Saudi Arabia': '+966', Oman: '+968', Qatar: '+974', Bahrain: '+973' };
const AREA: Record<string, string> = { Fujairah: '9', Dubai: '4', Riyadh: '11', Muscat: '24', Doha: '44', Manama: '17' };
const BANKS = ['Gulf National Bank', 'Union Trust Bank', 'Coastal Bank', 'Fujairah Commercial Bank'];
const SWIFT = ['GNBKAEAD', 'UTBKAEAD', 'CSBKAEAD', 'FCBKAEAF'];

/** A new company starts Inactive: it can be saved with only the required fields and activated later. */
export function blankCompany(): CompanyDetail {
  const c = COUNTRY_DEFAULTS['United Arab Emirates'];
  return {
    id: '', name: '', companyType: '', country: 'United Arab Emirates', parent: 'AE01', searchName: '', status: 'Inactive',
    currency: c.currency, language: c.language, timeZone: c.timeZone, fiscalCalendar: 'Calendar year',
    addresses: [], contacts: [],
    tradeLicense: '', licenseExpiry: '', licenseAuthority: '', chamberNumber: '', establishmentCard: '',
    vatGroup: 'Not registered', trn: '', taxAuthority: c.taxAuthority, taxRegisteredOn: '', taxPeriod: c.taxPeriod,
    bankAccounts: [], customsCode: '', portOfEntry: '', incoterms: '', numberSequences: [],
    branding: { logo: '', banner: '', color: '#2f6bff', documentName: '', footer: '' },
  };
}

/** Sample details for one of the seeded legal entities (index into LEGAL_ENTITIES). */
export function generateCompany(i: number, row?: Row): CompanyDetail {
  const [id, name, country, currency, city] = LEGAL_ENTITIES[i];
  const streets = STREETS[city] ?? STREETS['Dubai'];
  const domain = name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 3).join('') + '.com';
  const dial = DIAL[country] ?? '+971';
  const n = (k: number) => String((i * 7919 + k * 104729) % 10 ** 7).padStart(7, '0');
  const def = COUNTRY_DEFAULTS[country] ?? COUNTRY_DEFAULTS['United Arab Emirates'];
  const registered = country !== 'Qatar'; // Qatar has no VAT yet
  const ibanCc = country === 'Saudi Arabia' ? 'SA' : country === 'Bahrain' ? 'BH' : country === 'Oman' ? 'OM' : country === 'Qatar' ? 'QA' : 'AE';
  const iban = (k: number) => `${ibanCc}${n(k).slice(0, 2)} 0${n(k).slice(2, 5)} ${n(k + 1).slice(0, 4)} ${n(k + 1).slice(4)}${n(k + 2).slice(0, 1)} ${n(k + 2).slice(1, 5)} ${n(k + 2).slice(5)}`;
  return {
    id, name, companyType: TYPES[i] ?? COMPANY_TYPES[0], country, parent: i === 0 ? '' : 'AE01',
    searchName: name.split(' ').slice(0, 2).join(' '), status: String(row?.['status'] ?? 'Active'),
    currency, language: def.language, timeZone: def.timeZone, fiscalCalendar: 'Calendar year',
    addresses: [
      { id: `${id}-A1`, name: 'Registered office', street: streets[0], city, country, purpose: 'Legal', primary: true },
      { id: `${id}-A2`, name: 'Accounts', street: streets[0], city, country, purpose: 'Invoice', primary: false },
      { id: `${id}-A3`, name: 'Main warehouse', street: streets[2], city, country, purpose: 'Delivery', primary: false },
    ],
    contacts: [
      { id: `${id}-C1`, description: 'Reception', type: 'Phone', value: `${dial} ${AREA[city] ?? '4'} ${String(200 + (i * 37) % 700)} ${n(1).slice(-4)}`, primary: true },
      { id: `${id}-C2`, description: 'Finance', type: 'Email', value: `finance@${domain}`, primary: false },
      { id: `${id}-C3`, description: 'General enquiries', type: 'Email', value: `info@${domain}`, primary: true },
      { id: `${id}-C4`, description: 'Website', type: 'Website', value: `www.${domain}`, primary: true },
    ],
    tradeLicense: `${['FJ', 'DX', 'RY', 'MS', 'DH', 'MN'][i] ?? 'XX'}-${n(4).slice(0, 6)}`,
    licenseExpiry: ['2027-03-31', '2026-11-14', '2027-06-30', '2026-12-31', '2027-02-28', '2027-01-15'][i] ?? '2027-01-01',
    licenseAuthority: ['Fujairah Municipality', 'Dubai Economy and Tourism', 'Ministry of Commerce', 'Ministry of Commerce, Industry and Investment Promotion', 'Ministry of Commerce and Industry', 'Ministry of Industry and Commerce'][i] ?? '',
    chamberNumber: n(5).slice(0, 6), establishmentCard: `${n(6).slice(0, 2)}/${n(6).slice(2, 4)}/${n(6).slice(4)}`,
    vatGroup: registered ? 'Standard' : 'Not registered',
    trn: registered ? (country === 'Oman' ? `OM${n(2)}${n(3).slice(0, 3)}` : String(row?.['trn'] ?? `100${n(2)}${n(3).slice(0, 4)}3`).slice(0, 15)) : '',
    taxAuthority: def.taxAuthority, taxRegisteredOn: registered ? (['2018-01-01', '2019-03-01', '2018-01-01', '2021-04-16', '', '2019-01-01'][i] ?? '') : '', taxPeriod: def.taxPeriod,
    bankAccounts: [
      { id: `${id}-B1`, bank: BANKS[i % BANKS.length], accountName: 'Operating', accountNumber: `${n(7)}${n(8).slice(0, 5)}`, iban: iban(9), swift: SWIFT[i % 4], currency, primary: true },
      ...(i < 3 ? [{ id: `${id}-B2`, bank: BANKS[(i + 1) % BANKS.length], accountName: 'USD collections', accountNumber: `${n(12)}${n(13).slice(0, 5)}`, iban: iban(14), swift: SWIFT[(i + 1) % 4], currency: 'USD', primary: false }] : []),
    ],
    customsCode: `${n(17).slice(0, 2)}-${n(17).slice(2)}`,
    portOfEntry: ['Fujairah Port', 'Jebel Ali Port', 'King Abdulaziz Port', 'Port of Sohar', 'Hamad Port', 'Khalifa Bin Salman Port'][i] ?? '', incoterms: 'FOB',
    numberSequences: standardSequences(id).map((s, k) => ({ ...s, next: String(1000 + ((i + 3) * (k + 7) * 37) % 9000).padStart(6, '0') })),
    branding: { logo: '', banner: '', color: ['#2f6bff', '#0e8f6a', '#7c5cff', '#d2691e', '#1d6fd1', '#cf2f3d'][i] ?? '#2f6bff', documentName: name, footer: `${name}, registered in ${city}` },
  };
}


/** Tax registration number format by country. */
export function trnRule(country: string): { test: (v: string) => boolean; message: string; max: number } {
  if (country === 'Oman') return { test: (v) => /^OM\d{10}$/.test(v), message: 'Oman VAT numbers are OM followed by 10 digits.', max: 12 };
  if (['United Arab Emirates', 'Saudi Arabia', 'Bahrain'].includes(country)) return { test: (v) => /^\d{15}$/.test(v), message: 'Tax registration numbers have 15 digits.', max: 15 };
  return { test: (v) => v.length >= 6, message: 'Enter the tax number issued by the tax authority.', max: 20 };
}

/**
 * Company rules, keyed by field (rows are numbered, e.g. addr0, bank1):
 * required fields, registration numbers once Active, TRN once VAT registered,
 * and checks on optional rows that have been entered. Used by the Company page and the API.
 */
export function companyErrors(d: CompanyDetail, today: Date): Record<string, string> {
  const e: Record<string, string> = {};
  // Required
  if (!d.id) e['id'] = 'Company code is required.';
  else if (!/^[A-Z0-9]{1,5}$/.test(d.id)) e['id'] = 'Use up to 5 capital letters or digits, for example AE03.';
  if (!d.name.trim()) e['name'] = 'Name is required.';
  if (!d.companyType) e['companyType'] = 'Choose the company type.';
  if (!d.country) e['country'] = 'Country is required.';
  // Conditional: registration numbers for an Active company
  if (d.status === 'Active') {
    if (!d.tradeLicense.trim()) e['tradeLicense'] = 'Add the trade license number before setting the company to Active.';
    if (!d.licenseExpiry) e['licenseExpiry'] = 'Add the license expiry date before setting the company to Active.';
    else if (new Date(d.licenseExpiry + 'T00:00:00') < today) e['licenseExpiry'] = `The license expired on ${fmtDate(d.licenseExpiry)}. Renew it before setting the company to Active.`;
  }
  // Conditional: TRN when VAT registered
  if (d.vatGroup !== 'Not registered') {
    const r = trnRule(d.country);
    const v = d.trn.replace(/\s/g, '');
    if (!v) e['trn'] = 'Tax registration number is required when the company is registered for VAT.';
    else if (!r.test(v)) e['trn'] = r.message;
  }
  // Optional sections: only check what has been entered
  d.addresses.forEach((a, i) => { if (!a.street.trim()) e[`addr${i}`] = 'Enter the street address or remove this row.'; });
  d.contacts.forEach((c, i) => {
    if (!c.value.trim()) e[`contact${i}`] = 'Enter the contact detail or remove this row.';
    else if (c.type === 'Email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.value)) e[`contact${i}`] = 'This email address isn’t valid.';
  });
  d.bankAccounts.forEach((b, i) => {
    if (!b.bank.trim()) e[`bank${i}`] = 'Enter the bank name or remove this row.';
    else if (!b.iban.trim() && !b.accountNumber.trim()) e[`bank${i}`] = 'Enter an account number or IBAN.';
    else if (b.iban && b.iban.replace(/\s/g, '').length < 15) e[`bank${i}`] = 'This IBAN looks too short.';
    else if (b.swift && ![8, 11].includes(b.swift.length)) e[`bank${i}`] = 'SWIFT codes have 8 or 11 characters.';
  });
  const seen = new Set<string>();
  d.numberSequences.forEach((s, i) => {
    if (!s.format.includes('#')) e[`seq${i}`] = 'Include # for the running number, for example SO-AE03-######.';
    else if (seen.has(s.document)) e[`seq${i}`] = `${s.document} already has a sequence.`;
    seen.add(s.document);
  });
  return e;
}
