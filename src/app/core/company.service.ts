import { Injectable, inject, signal } from '@angular/core';
import { DataService } from './data.service';
import { LEGAL_ENTITIES } from './registry';
import { Row } from './models';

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

/**
 * Company records: the list row lives in the data service like every other entity;
 * the extended details live here. Swap the in-memory store for an API to persist them.
 */
@Injectable({ providedIn: 'root' })
export class CompanyService {
  private data = inject(DataService);
  private store = new Map<string, CompanyDetail>();
  readonly version = signal(0);

  get(id: string, row?: Row): CompanyDetail | undefined {
    if (!this.store.has(id)) {
      const seed = LEGAL_ENTITIES.findIndex((e) => e[0] === id);
      if (seed < 0) return undefined;
      this.store.set(id, this.generate(seed, row));
    }
    return structuredClone(this.store.get(id)!);
  }

  /** A company's saved logo, for lists. Re-reads when any company is saved. */
  logoFor(id: string): string { this.version(); return this.store.get(id)?.branding.logo ?? ''; }

  /** A new company starts Inactive: it can be saved with only the required fields and activated later. */
  blank(): CompanyDetail {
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

  save(d: CompanyDetail): Promise<Row> {
    this.store.set(d.id, structuredClone(d));
    this.version.update((v) => v + 1);
    const city = d.addresses.find((a) => a.purpose === 'Legal')?.city ?? d.addresses.find((a) => a.primary)?.city ?? '';
    return this.data.save('system-administration', 'companies', {
      _id: d.id, id: d.id, name: d.name, country: d.country, currency: d.currency, trn: d.trn, city, status: d.status,
    });
  }

  remove(id: string): Promise<number> {
    this.store.delete(id);
    return this.data.remove('system-administration', 'companies', [id]);
  }

  restore(d: CompanyDetail): Promise<Row> { return this.save(d); }

  private generate(i: number, row?: Row): CompanyDetail {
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
}
