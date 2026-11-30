/**
 * Lightweight English / বাংলা (Bengali) UI labels for the Patient Portal.
 * Translates headings and UI labels only; medicine names and doctor notes stay as entered.
 */

const LANG_STORAGE_KEY = 'onehealth_lang';

const TRANSLATIONS = {
  en: {
    yourHealthId: 'YOUR HEALTH ID',
    yourHealthRecord: 'Your Health Record',
    onehealthId: 'OneHealth ID',
    copyId: 'Copy',
    copied: 'Copied!',
    bloodGroup: 'Blood Group',
    age: 'Age',
    sex: 'Sex',
    male: 'Male',
    female: 'Female',
    emergencyContact: 'Emergency Contact',
    yearsShort: '{n} yrs',
    notSet: 'Not set',
    morning: 'Morning',
    noon: 'Noon',
    night: 'Night',
    take: 'Take',
    skip: 'Skip',
    daysLeft: '{n} days left',
    dayLeft: '1 day left',
    ended: 'Course ended',
    showDoctor: 'Show doctor',
    showDoctorHint: 'Show this screen to your doctor or clinic for fast scanning',
    close: 'Close',
    currentMedicines: 'Current Prescription',
    myNumbers: 'My Numbers',
    myNumbersSub: 'Simple look at your latest checkups',
    myNumbersEmpty: 'No checkup numbers recorded yet. Blood pressure, blood sugar, and blood tests will show here.',
    myHealthCard: 'My Health Card',
    showAtClinic: 'Show at clinic',
    downloadCard: 'Download image',
    printCard: 'Print card',
    myHealthHistory: 'My Health History',
    newestFirst: 'Newest First',
    myReports: 'My Reports',
    myReportsEmpty: 'No scans or lab reports uploaded yet. When your lab adds a report, you can open it here.',
    viewImage: 'View Image',
    playVideo: 'Play Video',
    viewReport: 'View Report',
    digitalHeartData: 'Digital Heart Data',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    reset: 'Reset',
    tryAgain: 'Try Again',
    loadingRecord: 'Loading your health record...',
    noResults: 'Could not load',
    trendNormal: 'Your {test} is normal.',
    trendGoodNormal: 'Your {test} is normal. Good!',
    trendComingDown: 'Your {test} is coming down. Good!',
    trendGoingUpGood: 'Your {test} is going up. Good!',
    trendHigherWarning: 'Your {test} is higher than before. Show your doctor.',
    trendLowerWarning: 'Your {test} is low. Show your doctor.',
    trendHighStable: 'Your {test} is high. Show your doctor.',
    trendFirstReading: 'Latest {test} recorded.',
    tabPrescription: 'Prescription',
    tabHealthCard: 'Health Card & Info',
    tabHistory: 'History',
    tabNumbers: 'My Numbers',
    tabReports: 'Reports',
    downloadRxPng: 'Download PNG',
    downloadRxPdf: 'Download PDF',
    preparingPdf: 'Preparing PDF...',
    rxPngDownloaded: 'Prescription image downloaded.',
    rxPdfDownloaded: 'Prescription PDF downloaded.',
    rxDownloadError: 'Could not download prescription.',
  },
  bn: {
    yourHealthId: 'আপনার স্বাস্থ্য আইডি',
    yourHealthRecord: 'আপনার স্বাস্থ্য নথি',
    onehealthId: 'ওয়ানহেলথ আইডি',
    copyId: 'কপি',
    copied: 'কপি হয়েছে!',
    bloodGroup: 'রক্তের গ্রুপ',
    age: 'বয়স',
    sex: 'লিঙ্গ',
    male: 'পুরুষ',
    female: 'নারী',
    emergencyContact: 'জরুরি যোগাযোগ',
    yearsShort: '{n} বছর',
    notSet: 'দেওয়া নেই',
    morning: 'সকাল',
    noon: 'দুপুর',
    night: 'রাত',
    take: 'খাবেন',
    skip: 'নয়',
    daysLeft: '{n} দিন বাকি',
    dayLeft: '১ দিন বাকি',
    ended: 'মেয়াদ শেষ',
    showDoctor: 'ডাক্তারকে দেখান',
    showDoctorHint: 'দ্রুত স্ক্যান করার জন্য এই স্ক্রিনটি ডাক্তার বা ক্লিনিকে দেখান',
    close: 'বন্ধ করুন',
    currentMedicines: 'বর্তমান প্রেসক্রিপশন',
    myNumbers: 'আমার পরীক্ষার ফলাফল',
    myNumbersSub: 'আপনার সাম্প্রতিক পরীক্ষার সহজ তথ্য',
    myNumbersEmpty: 'এখনো কোনো পরীক্ষার সংখ্যা যোগ হয়নি। রক্তচাপ, ব্লাড সুগার বা রক্তের রিপোর্ট এখানে দেখাবে।',
    myHealthCard: 'আমার হেলথ কার্ড',
    showAtClinic: 'ক্লিনিকে দেখান',
    downloadCard: 'ছবি ডাউনলোড',
    printCard: 'কার্ড প্রিন্ট',
    myHealthHistory: 'আমার চিকিৎসার ইতিহাস',
    newestFirst: 'নতুন থেকে পুরোনো',
    myReports: 'আমার রিপোর্টসমূহ',
    myReportsEmpty: 'এখনো কোনো স্ক্যান বা ল্যাব রিপোর্ট নেই। ল্যাব থেকে রিপোর্ট দিলে এখানে দেখতে পারবেন।',
    viewImage: 'ছবি দেখুন',
    playVideo: 'ভিডিও দেখুন',
    viewReport: 'রিপোর্ট দেখুন',
    digitalHeartData: 'ডিজিটাল হার্ট ডেটা',
    zoomIn: 'বড় করুন',
    zoomOut: 'ছোট করুন',
    reset: 'রিসেট',
    tryAgain: 'আবার চেষ্টা করুন',
    loadingRecord: 'আপনার স্বাস্থ্য তথ্য লোড হচ্ছে...',
    noResults: 'লোড করা যায়নি',
    trendNormal: 'আপনার {test} স্বাভাবিক আছে।',
    trendGoodNormal: 'আপনার {test} স্বাভাবিক আছে। ভালো!',
    trendComingDown: 'আপনার {test} কমছে। ভালো!',
    trendGoingUpGood: 'আপনার {test} বাড়ছে। ভালো!',
    trendHigherWarning: 'আপনার {test} আগের চেয়ে বেশি। ডাক্তারকে দেখান।',
    trendLowerWarning: 'আপনার {test} কম আছে। ডাক্তারকে দেখান।',
    trendHighStable: 'আপনার {test} বেশি আছে। ডাক্তারকে দেখান।',
    trendFirstReading: 'আপনার {test} রেকর্ড করা হয়েছে।',
    tabPrescription: 'প্রেসক্রিপশন',
    tabHealthCard: 'হেলথ কার্ড ও তথ্য',
    tabHistory: 'ইতিহাস',
    tabNumbers: 'পরীক্ষার ফলাফল',
    tabReports: 'রিপোর্ট',
    downloadRxPng: 'PNG ডাউনলোড',
    downloadRxPdf: 'PDF ডাউনলোড',
    preparingPdf: 'PDF তৈরি হচ্ছে...',
    rxPngDownloaded: 'প্রেসক্রিপশন ছবি ডাউনলোড হয়েছে।',
    rxPdfDownloaded: 'প্রেসক্রিপশন PDF ডাউনলোড হয়েছে।',
    rxDownloadError: 'প্রেসক্রিপশন ডাউনলোড করা যায়নি।',
  },
};

const TEST_NAME_BN = {
  'systolic bp': 'রক্তচাপ (উপরের)',
  'diastolic bp': 'রক্তচাপ (নিচের)',
  'fasting glucose': 'ব্লাড সুগার',
  glucose: 'ব্লাড সুগার',
  'blood sugar': 'ব্লাড সুগার',
  hemoglobin: 'হিমোগ্লোবিন',
  'heart rate': 'হৃদস্পন্দন',
  spo2: 'অক্সিজেন (SpO2)',
  cholesterol: 'কোলেস্টেরল',
  temperature: 'তাপমাত্রা',
  weight: 'ওজন',
};

/**
 * Get the active UI language ('en' or 'bn') persisted in localStorage.
 * @returns {'en'|'bn'}
 */
export function getLang() {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'bn' ? 'bn' : 'en';
  } catch {
    return 'en';
  }
}

/**
 * Persist the selected UI language ('en' or 'bn') in localStorage.
 * @param {'en'|'bn'} lang
 * @returns {'en'|'bn'}
 */
export function setLang(lang) {
  const next = lang === 'bn' ? 'bn' : 'en';
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors
  }
  return next;
}

/**
 * Translate a UI label key with optional `{placeholder}` interpolation.
 * @param {string} key
 * @param {Record<string, string>} [vars]
 * @returns {string}
 */
export function t(key, vars = {}) {
  const lang = getLang();
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  let str = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v));
  }
  return str;
}

/**
 * Return a plain-language test display name for the active language.
 * @param {string} testName
 * @returns {string}
 */
export function translateTestLabel(testName) {
  if (getLang() !== 'bn' || !testName) return testName;
  return TEST_NAME_BN[testName.trim().toLowerCase()] || testName;
}
