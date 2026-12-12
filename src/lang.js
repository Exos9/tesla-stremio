// Language code helpers (ISO 639-1/639-2).

export function langName(code) {
  if (!code || code === 'und') return 'Unknown';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
  } catch { return code; }
}

const LANG_ALIASES = { eng: 'en', en: 'en', ger: 'de', deu: 'de', de: 'de', fre: 'fr', fra: 'fr', fr: 'fr',
  spa: 'es', es: 'es', ita: 'it', it: 'it', dut: 'nl', nld: 'nl', nl: 'nl', por: 'pt', pt: 'pt',
  jpn: 'ja', ja: 'ja', rus: 'ru', ru: 'ru', pol: 'pl', pl: 'pl', swe: 'sv', sv: 'sv', nor: 'no', no: 'no',
  nob: 'no', dan: 'da', da: 'da', fin: 'fi', fi: 'fi', kor: 'ko', ko: 'ko', chi: 'zh', zho: 'zh', zh: 'zh',
  tur: 'tr', tr: 'tr', ara: 'ar', ar: 'ar', hin: 'hi', hi: 'hi', cze: 'cs', ces: 'cs', cs: 'cs', hun: 'hu', hu: 'hu' };
export function normLang(c) { c = (c || '').toLowerCase().split('-')[0]; return LANG_ALIASES[c] || c; }

