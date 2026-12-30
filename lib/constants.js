// Shared constants used by both the serverless API and the static frontend.
// Keep this file dependency-free.

const FULL_SUBJECT_LIST = [
    'English Language',
    'Mathematics',
    'Biology',
    'Chemistry',
    'Physics',
    'Economics',
    'Commerce',
    'Principles of Accounts',
    'Literature-in-English',
    'Government',
    'Geography',
    'History',
    'Christian Religious Studies',
    'Islamic Religious Studies',
    'Computer Studies',
    'Agricultural Science',
    'Hausa',
    'Igbo',
    'Yoruba',
    'French',
    'Arabic',
    'Home Economics',
    'Physical and Health Education',
    'Art',
    'Music',
    'Civic Education'
];

const DEFAULT_PRICES = {
    per_subject: 1000,
    per_dept: 5000,
    all_subjects: 8000
};

const DEFAULT_ALLOW = {
    per_subject: true,
    per_dept: true,
    all_subjects: true
};

const DEFAULT_EXAMS = [
    { id: '1', name: 'WAEC', slug: 'waec', logo: 'assets/waec-logo.png' },
    { id: '2', name: 'WAEC GCE', slug: 'waecgce', logo: 'assets/waec-logo.png' },
    { id: '3', name: 'NECO', slug: 'neco', logo: 'assets/neco-logo.png' },
    { id: '4', name: 'NECO GCE', slug: 'necogce', logo: 'assets/neco-logo.png' },
    { id: '5', name: 'JAMB', slug: 'jamb', logo: 'assets/jamb-logo.png' },
    { id: '6', name: 'POST UTME', slug: 'postutme', logo: 'assets/putme-logo.png' },
    { id: '7', name: 'JUPEB', slug: 'jupeb', logo: 'assets/jupeb-logo.png' },
    { id: '8', name: 'IJMB', slug: 'ijmb', logo: 'assets/ijmb-logo.png' },
    { id: '9', name: 'NABTEB', slug: 'nabteb', logo: 'assets/nabteb-logo.png' }
];

const PACKAGE_TYPES = ['per_subject', 'per_dept', 'all_subjects'];

const JAMB_EPIN_PARENT_ID = 'jamb-epin';
const JAMB_EPIN_PORTAL_URL = 'https://efacility.jamb.gov.ng/';
const JAMB_EPIN_INSTRUCTIONS = 'This is a JAMB UTME/Direct Entry registration ePIN. Use it for JAMB registration as instructed by JAMB and keep it safe. For official registration steps and services, visit the JAMB e-facility portal.';
const JAMB_EPIN_TYPES = [
    { key: 'de', productId: 'jamb-epin-de', typeName: 'DE Candidate', optionName: 'DE Candidate', priceNaira: 5700 },
    { key: 'utmeNoMock', productId: 'jamb-epin-utme-no-mock', typeName: 'UTME Only', optionName: 'UTME Only (No Mock)', priceNaira: 7200 },
    { key: 'utmeWithMock', productId: 'jamb-epin-utme-with-mock', typeName: 'UTME with Mock', optionName: 'UTME with Mock', priceNaira: 8700 }
];

// Exam PIN products. WAEC/NECO are result-checker credentials; NABTEB is a
// result-checker PIN (PIN + serial) and JAMB is a UTME/DE registration ePIN.
// The JAMB ePIN portal sells three child products (DE, UTME no mock, UTME
// with mock) while the parent product is the public catalogue card.
// Prices are editable from the admin dashboard; INSERT OR IGNORE keeps edits.
const DEFAULT_RESULT_PRODUCTS = [
    {
        id: 'waec',
        name: 'WAEC Result Checker e-PIN',
        slug: 'waec',
        logo: 'assets/waec-logo.png',
        priceNaira: 5250,
        costNaira: 0,
        serialRequired: 1,
        portalUrl: 'https://www.waecdirect.org/',
        instructions: 'Visit waecdirect.org, enter your 10-digit WAEC examination number, select the exam year and type, then enter the PIN and serial number. One PIN checks one candidate result up to 5 times.',
        active: 1
    },
    {
        id: 'neco',
        name: 'NECO Result Checker Token',
        slug: 'neco',
        logo: 'assets/neco-logo.png',
        priceNaira: 2400,
        costNaira: 0,
        serialRequired: 0,
        portalUrl: 'https://results.neco.gov.ng/',
        instructions: 'Visit results.neco.gov.ng, select your exam year and type, then enter your registration number and the 12-digit token. One token checks one candidate result up to 5 times.',
        active: 1
    },
    {
        id: 'nabteb',
        name: 'NABTEB Result Checker PIN',
        slug: 'nabteb',
        logo: 'assets/nabteb-logo.png',
        priceNaira: 1500,
        costNaira: 0,
        serialRequired: 1,
        portalUrl: 'https://eworld.nabteb.gov.ng/',
        instructions: 'Visit eworld.nabteb.gov.ng, enter your candidate identification number, select the examination type and year, then enter the card serial number and 12-digit PIN from your scratch card. You can also check by SMS: NABTEB*ExamNo*PIN*ExamType*ExamYear to 32327 (no spaces). Keep your PIN and serial number safe.',
        active: 1
    },
    {
        id: JAMB_EPIN_PARENT_ID,
        name: 'JAMB UTME/DE ePIN',
        slug: JAMB_EPIN_PARENT_ID,
        logo: 'assets/jamb-logo.png',
        priceNaira: 7200,
        costNaira: 0,
        serialRequired: 0,
        portalUrl: JAMB_EPIN_PORTAL_URL,
        instructions: JAMB_EPIN_INSTRUCTIONS,
        active: 1
    }
].concat(JAMB_EPIN_TYPES.map(function (type) {
    return {
        id: type.productId,
        name: 'JAMB ePIN (' + type.optionName + ')',
        slug: type.productId,
        logo: 'assets/jamb-logo.png',
        priceNaira: type.priceNaira,
        costNaira: 0,
        serialRequired: 0,
        portalUrl: JAMB_EPIN_PORTAL_URL,
        instructions: JAMB_EPIN_INSTRUCTIONS,
        active: 1
    };
}));

const JAMB_LIKE_PATTERN = /JAMB|JUPEB|IJMB|POST UTME/i;
const SUBJECT_LIMIT_JAMB_LIKE = 4;
const SUBJECT_LIMIT_DEFAULT = 9;

const MAX_QA_IMAGES = 25;
// Images are uploaded through the Vercel function, which caps request bodies
// at 4.5 MB. Stay under that so uploads never fail with 413.
const MAX_IMAGE_MB = 4;
const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024;
const MAX_SUBJECT_CONTENT_LENGTH = 500000;
const MAX_NEWS_IMAGES = 5;

// Matches the existing UI copy ("Enter 6-digit PIN") and the old PIN format.
const PIN_LENGTH = 6;
// 32 unambiguous characters: no I, O, 0 or 1.
const PIN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ADMIN_COOKIE_NAME = 'sa_admin';
const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;

const RATE_LIMITS = {
    login: { limit: 5, windowSeconds: 15 * 60 },
    checkout: { limit: 20, windowSeconds: 60 * 60 },
    claim: { limit: 30, windowSeconds: 60 * 60 },
    verify: { limit: 20, windowSeconds: 10 * 60 },
    enquiry: { limit: 5, windowSeconds: 60 * 60 },
    visitor: { limit: 60, windowSeconds: 60 * 60 },
    upload: { limit: 100, windowSeconds: 60 * 60 },
    resultCheckout: { limit: 20, windowSeconds: 60 * 60 },
    resultClaim: { limit: 30, windowSeconds: 60 * 60 },
    resultEmail: { limit: 20, windowSeconds: 60 * 60 },
    jambStatus: { limit: 30, windowSeconds: 10 * 60 }
};

function buildDefaultSubjects() {
    return FULL_SUBJECT_LIST.map(function (name) {
        return { name: name, content: '', thumbnail: '', qaImages: [] };
    });
}

module.exports = {
    FULL_SUBJECT_LIST,
    DEFAULT_PRICES,
    DEFAULT_ALLOW,
    DEFAULT_EXAMS,
    DEFAULT_RESULT_PRODUCTS,
    JAMB_EPIN_PARENT_ID,
    JAMB_EPIN_PORTAL_URL,
    JAMB_EPIN_INSTRUCTIONS,
    JAMB_EPIN_TYPES,
    PACKAGE_TYPES,
    JAMB_LIKE_PATTERN,
    SUBJECT_LIMIT_JAMB_LIKE,
    SUBJECT_LIMIT_DEFAULT,
    MAX_QA_IMAGES,
    MAX_IMAGE_MB,
    MAX_IMAGE_BYTES,
    MAX_SUBJECT_CONTENT_LENGTH,
    MAX_NEWS_IMAGES,
    PIN_LENGTH,
    PIN_ALPHABET,
    ADMIN_COOKIE_NAME,
    ADMIN_SESSION_TTL_SECONDS,
    RATE_LIMITS,
    buildDefaultSubjects
};
