const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const {
    createSqliteAdapter,
    createReq,
    createRes,
    jsonResponse,
    extractCookie
} = require('./helpers');

process.env.ADMIN_PASSWORD = 'test-admin-password';
process.env.ADMIN_SESSION_SECRET = 'test-session-secret';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_integration';
process.env.R2_ENDPOINT = 'https://example-account.r2.cloudflarestorage.com';
process.env.R2_ACCESS_KEY_ID = 'test-access-key';
process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.R2_BUCKET_NAME = 'success-academy-test';
process.env.R2_PUBLIC_URL = 'https://cdn.example.com';
process.env.EMAILJS_PUBLIC_KEY = 'test-emailjs-public-key';
process.env.EMAILJS_SERVICE_ID = 'service_test';
process.env.EMAILJS_TEMPLATE_ID = 'template_test';
process.env.UTMELAB_MATERIALS_URL = 'https://utmelab.test/api/materials';

const SOURCE_MATERIALS = [
    {
        id: 'mat_test_novel',
        title: 'Test JAMB Novel',
        collection: 'jamb',
        category: 'Literature',
        subject: 'Literature-in-English',
        preview: 'A novel for JAMB candidates.',
        cover_image: 'https://cdn.example.com/novel-cover.jpg',
        price_amount: 250000,
        currency: 'NGN',
        active: true,
        status: 'published',
        assets: [{
            id: 'asset-1',
            label: 'Novel PDF',
            ref: 'https://cdn.example.com/novel.pdf',
            filename: 'novel.pdf',
            mime_type: 'application/pdf',
            size_bytes: 1024,
            is_primary: true
        }]
    },
    {
        id: 'mat_other',
        title: 'Science Text',
        collection: 'waec',
        price_amount: 0,
        currency: 'NGN',
        active: true,
        status: 'published'
    }
];

const db = require('../lib/db');
const { ensureSchema, __resetSchemaForTests } = require('../lib/schema');
const { updateExamSubject, getExam } = require('../lib/exams');
const { getOrder } = require('../lib/orders');
const { getTutorialOrder } = require('../lib/tutorial-orders');
const r2 = require('../lib/r2');
const deletedR2Keys = [];

// R2 uploads are mocked so the tests never contact the real bucket.
r2.__setTestClient({
    send: async function (command) {
        if (command.constructor.name === 'DeleteObjectCommand') {
            deletedR2Keys.push(command.input.Key);
        }
        return { ETag: 'fake-etag' };
    }
});

const adapter = createSqliteAdapter();
db.__setTestDb(adapter);
__resetSchemaForTests();

const examsApi = require('../api/exams');
const checkoutApi = require('../api/checkout');
const tutorialsApi = require('../api/tutorials');
const claimApi = require('../lib/handlers/pins/claim');
const verifyApi = require('../lib/handlers/pins/verify');
const enquiriesApi = require('../api/enquiries');

const adminLoginApi = require('../lib/handlers/admin/login');
const adminLogoutApi = require('../lib/handlers/admin/logout');
const adminSessionApi = require('../lib/handlers/admin/session');
const adminStatsApi = require('../lib/handlers/admin/stats');
const adminExamsApi = require('../lib/handlers/admin/exams');
const adminSubjectsApi = require('../lib/handlers/admin/subjects');
const adminPinsApi = require('../lib/handlers/admin/pins');
const adminOrdersApi = require('../lib/handlers/admin/orders');
const adminNewsApi = require('../lib/handlers/admin/news');
const adminEnquiriesApi = require('../lib/handlers/admin/enquiries');
const adminEmailjsApi = require('../lib/handlers/admin/emailjs');
const adminUploadApi = require('../lib/handlers/admin/upload');
const adminResultPinsApi = require('../lib/handlers/admin/result-pins');

const resultCatalogApi = require('../lib/handlers/result-pins/catalog');
const resultCheckoutApi = require('../lib/handlers/result-pins/checkout');
const resultClaimApi = require('../lib/handlers/result-pins/claim');
const resultVoucherApi = require('../lib/handlers/result-pins/voucher');
const resultEmailjsApi = require('../lib/handlers/result-pins/emailjs');
const resultEmailedApi = require('../lib/handlers/result-pins/emailed');
const jambConfigApi = require('../lib/handlers/result-pins/jamb');
const jambStatusApi = require('../lib/handlers/result-pins/jamb-status');
const materialsApi = require('../api/materials/[[...route]]');
const adminMaterialsApi = require('../lib/handlers/admin/materials');

let verifyAmount = 100000;
let verifyCurrency = 'NGN';
let verifyStatus = 'success';

const originalFetch = global.fetch;
global.fetch = async function (url, options) {
    const value = String(url);

    if (value === 'https://utmelab.test/api/materials') {
        return jsonResponse(SOURCE_MATERIALS);
    }

    if (value.indexOf('https://utmelab.test/api/materials/') === 0) {
        const materialId = decodeURIComponent(value.slice('https://utmelab.test/api/materials/'.length));
        const material = SOURCE_MATERIALS.find(function (item) { return item.id === materialId; });
        return material ? jsonResponse(material) : jsonResponse({ error: 'Not found' }, 404);
    }

    if (value.indexOf('/transaction/initialize') !== -1) {
        const body = options && options.body ? JSON.parse(options.body) : {};
        return jsonResponse({
            status: true,
            message: 'Authorization URL created',
            data: {
                authorization_url: 'https://checkout.paystack.com/test',
                access_code: 'test_access_code',
                reference: body.reference
            }
        });
    }

    if (value.indexOf('/transaction/verify/') !== -1) {
        const reference = decodeURIComponent(value.split('/transaction/verify/')[1]);
        return jsonResponse({
            status: true,
            message: 'Verification successful',
            data: {
                status: verifyStatus,
                reference: reference,
                amount: verifyAmount,
                currency: verifyCurrency
            }
        });
    }

    throw new Error('Unexpected fetch call in test: ' + value);
};

after(function () {
    global.fetch = originalFetch;
    adapter.close();
});

async function call(handler, options) {
    const res = createRes();
    await handler(createReq(options), res);
    return res;
}

function postOptions(body, headers) {
    return {
        method: 'POST',
        headers: Object.assign({
            host: 'localhost:3000',
            'x-forwarded-proto': 'http'
        }, headers || {}),
        body: body
    };
}

test('checkout, claim, verify and admin flows work end to end', async function (t) {
    await ensureSchema();

    await updateExamSubject('1', 'English Language', {
        content: 'SECRET ANSWER CONTENT',
        thumbnail: 'https://cdn.example.com/thumb.png',
        qaImages: ['https://cdn.example.com/qa-1.png']
    });

    let reference = null;
    let pin = null;
    const deviceId = 'DEV-INTEGRATION1';
    let adminCookie = '';

    await t.test('public exams do not expose answer content', async function () {
        const res = await call(examsApi, { url: '/api/exams' });
        assert.equal(res.statusCode, 200);
        assert.equal(Array.isArray(res.body), true);
        assert.equal(res.body.length, 9);

        const waec = res.body.find(function (exam) { return exam.id === '1'; });
        assert.equal(waec.name, 'WAEC');
        const english = waec.subjects.find(function (subject) { return subject.name === 'English Language'; });
        assert.deepEqual(Object.keys(english).sort(), ['name', 'thumbnail']);
        assert.equal(Object.prototype.hasOwnProperty.call(english, 'content'), false);
        assert.equal(Object.prototype.hasOwnProperty.call(english, 'qaImages'), false);
    });

    await t.test('checkout creates a pending order and a locked PIN', async function () {
        const res = await call(checkoutApi, postOptions({
            examId: '1',
            packageType: 'per_subject',
            subjects: ['English Language'],
            email: 'student@example.com',
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.0.1' }));

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.success, true);
        assert.match(res.body.reference, /^SA_[A-F0-9]{16}$/);
        assert.equal(res.body.authorizationUrl, 'https://checkout.paystack.com/test');
        assert.equal(res.body.amount, 1000);

        reference = res.body.reference;
        const order = await getOrder(reference);
        assert.equal(order.status, 'pending');
        assert.equal(order.amount, 100000);
        assert.equal(order.currency, 'NGN');

        const lockedPin = await db.queryOne('SELECT * FROM pins WHERE orderRef = ?', [reference]);
        assert.equal(Number(lockedPin.active), 0);
        assert.match(lockedPin.pin, /^[A-Z0-9]{6}$/);
        pin = lockedPin.pin;
    });

    await t.test('a payment cannot be claimed from another device', async function () {
        const res = await call(claimApi, postOptions({
            reference: reference,
            deviceId: 'DEV-WRONGDEVICE'
        }, { 'x-forwarded-for': '10.2.0.2' }));

        assert.equal(res.statusCode, 403);
        assert.match(res.body.error, /different device/i);
    });

    await t.test('a mismatched payment amount does not unlock the PIN', async function () {
        verifyAmount = 1;
        const res = await call(claimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.0.3' }));

        assert.equal(res.statusCode, 400);
        assert.match(res.body.error, /amount/i);

        const order = await getOrder(reference);
        assert.equal(order.status, 'pending');
        verifyAmount = 100000;
    });

    await t.test('a verified payment issues and activates the PIN', async function () {
        const res = await call(claimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.0.4' }));

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.pin, pin);
        assert.equal(res.body.examName, 'WAEC');
        assert.deepEqual(res.body.subjects, ['English Language']);

        const order = await getOrder(reference);
        assert.equal(order.status, 'paid');
        assert.notEqual(order.paidAt, null);

        const activePin = await db.queryOne('SELECT * FROM pins WHERE pin = ?', [pin]);
        assert.equal(Number(activePin.active), 1);
    });

    await t.test('claiming the same payment again is idempotent', async function () {
        const first = await call(claimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.0.5' }));

        const second = await call(claimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.0.6' }));

        assert.equal(first.statusCode, 200);
        assert.equal(second.statusCode, 200);
        assert.equal(first.body.pin, pin);
        assert.equal(second.body.pin, pin);

        const rows = await db.query('SELECT * FROM pins WHERE orderRef = ?', [reference]);
        assert.equal(rows.length, 1);
    });

    await t.test('PIN verification returns only the purchased subject content', async function () {
        const res = await call(verifyApi, postOptions({
            pin: pin,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.1.1' }));

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.exam.name, 'WAEC');
        assert.equal(res.body.subjects.length, 1);
        assert.equal(res.body.subjects[0].name, 'English Language');
        assert.equal(res.body.subjects[0].content, 'SECRET ANSWER CONTENT');
        assert.deepEqual(res.body.subjects[0].qaImages, ['https://cdn.example.com/qa-1.png']);

        const wrongDevice = await call(verifyApi, postOptions({
            pin: pin,
            deviceId: 'DEV-SOMEONEELSE'
        }, { 'x-forwarded-for': '10.2.1.2' }));
        assert.equal(wrongDevice.statusCode, 403);

        const invalid = await call(verifyApi, postOptions({
            pin: 'NOPE1234',
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.2.1.3' }));
        assert.equal(invalid.statusCode, 404);
    });

    await t.test('admin endpoints require a session', async function () {
        const stats = await call(adminStatsApi, { url: '/api/admin/stats' });
        assert.equal(stats.statusCode, 401);

        const exams = await call(adminExamsApi, { url: '/api/admin/exams' });
        assert.equal(exams.statusCode, 401);

        const orders = await call(adminOrdersApi, { url: '/api/admin/orders' });
        assert.equal(orders.statusCode, 401);

        const emailjs = await call(adminEmailjsApi, { url: '/api/admin/emailjs' });
        assert.equal(emailjs.statusCode, 401);
    });

    await t.test('admin login rejects a wrong password', async function () {
        const res = await call(adminLoginApi, postOptions(
            { password: 'wrong-password' },
            { 'x-forwarded-for': '10.3.0.1' }
        ));
        assert.equal(res.statusCode, 401);
    });

    await t.test('admin login sets a signed HttpOnly session cookie', async function () {
        const res = await call(adminLoginApi, postOptions(
            { password: 'test-admin-password' },
            { 'x-forwarded-for': '10.3.0.2' }
        ));

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.authenticated, true);
        assert.match(res.headers['set-cookie'], /HttpOnly/);
        assert.match(res.headers['set-cookie'], /SameSite=Strict/);

        adminCookie = extractCookie(res);
        assert.match(adminCookie, /^sa_admin=.+/);

        const session = await call(adminSessionApi, {
            url: '/api/admin/session',
            headers: { cookie: adminCookie }
        });
        assert.equal(session.statusCode, 200);
        assert.equal(session.body.authenticated, true);
    });

    await t.test('EmailJS config is available only to admins and never hardcoded', async function () {
        const configured = await call(adminEmailjsApi, {
            url: '/api/admin/emailjs',
            headers: { cookie: adminCookie }
        });
        assert.equal(configured.statusCode, 200);
        assert.deepEqual(configured.body, {
            enabled: true,
            publicKey: 'test-emailjs-public-key',
            serviceId: 'service_test',
            templateId: 'template_test'
        });

        const saved = {
            publicKey: process.env.EMAILJS_PUBLIC_KEY,
            serviceId: process.env.EMAILJS_SERVICE_ID,
            templateId: process.env.EMAILJS_TEMPLATE_ID
        };
        delete process.env.EMAILJS_PUBLIC_KEY;
        try {
            const missing = await call(adminEmailjsApi, {
                url: '/api/admin/emailjs',
                headers: { cookie: adminCookie }
            });
            assert.equal(missing.body.enabled, false);
            assert.equal(missing.body.publicKey, '');
        } finally {
            process.env.EMAILJS_PUBLIC_KEY = saved.publicKey;
            process.env.EMAILJS_SERVICE_ID = saved.serviceId;
            process.env.EMAILJS_TEMPLATE_ID = saved.templateId;
        }
    });

    await t.test('admin stats show sold PINs and revenue', async function () {
        const res = await call(adminStatsApi, {
            url: '/api/admin/stats',
            headers: { cookie: adminCookie }
        });

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.totalPinsSold >= 1, true);
        assert.equal(res.body.paidOrders >= 1, true);
        assert.equal(res.body.revenue >= 1000, true);
        assert.equal(res.body.totalOrders >= 1, true);
    });

    await t.test('admin cannot delete an order with payment still pending', async function () {
        const checkout = await call(checkoutApi, postOptions({
            examId: '1',
            packageType: 'per_subject',
            subjects: ['Mathematics'],
            email: 'pending@example.com',
            deviceId: 'DEV-PENDING123'
        }, { 'x-forwarded-for': '10.2.0.20' }));
        assert.equal(checkout.statusCode, 200);

        const deletion = await call(adminOrdersApi, {
            method: 'DELETE',
            url: '/api/admin/orders?reference=' + encodeURIComponent(checkout.body.reference),
            headers: { cookie: adminCookie }
        });
        assert.equal(deletion.statusCode, 409);
        const pendingOrder = await getOrder(checkout.body.reference);
        assert.ok(pendingOrder);
        const pendingPinDeletion = await call(adminPinsApi, {
            method: 'DELETE',
            url: '/api/admin/pins?pin=' + encodeURIComponent(pendingOrder.pin),
            headers: { cookie: adminCookie }
        });
        assert.equal(pendingPinDeletion.statusCode, 409);
        assert.ok(await db.queryOne('SELECT pin FROM pins WHERE pin = ?', [pendingOrder.pin]));
    });

    await t.test('admin order history lists recorded orders', async function () {
        const res = await call(adminOrdersApi, {
            url: '/api/admin/orders',
            headers: { cookie: adminCookie }
        });
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.some(function (order) { return order.reference === reference; }), true);
    });

    await t.test('admin can read and update exam content', async function () {
        const list = await call(adminExamsApi, {
            url: '/api/admin/exams',
            headers: { cookie: adminCookie }
        });
        assert.equal(list.statusCode, 200);
        assert.equal(list.body.length, 9);

        const full = await call(adminExamsApi, {
            url: '/api/admin/exams?id=1',
            headers: { cookie: adminCookie }
        });
        assert.equal(full.statusCode, 200);
        assert.equal(full.body.subjects.length, 26);
        assert.equal(full.body.subjects[0].content, 'SECRET ANSWER CONTENT');

        const update = await call(adminSubjectsApi, {
            method: 'PUT',
            url: '/api/admin/subjects?examId=1&name=English%20Language',
            headers: { cookie: adminCookie },
            body: {
                content: 'UPDATED CONTENT',
                thumbnail: 'https://cdn.example.com/uploads/test/thumbnail.png',
                qaImages: ['https://cdn.example.com/uploads/test/shared-qa.png']
            }
        });
        assert.equal(update.statusCode, 200);
        assert.equal(update.body.subject.content, 'UPDATED CONTENT');

        const sharedImage = await call(adminSubjectsApi, {
            method: 'PUT',
            url: '/api/admin/subjects?examId=1&name=Mathematics',
            headers: { cookie: adminCookie },
            body: {
                content: '',
                thumbnail: '',
                qaImages: ['https://cdn.example.com/uploads/test/shared-qa.png']
            }
        });
        assert.equal(sharedImage.statusCode, 200);

        const removedImages = await call(adminSubjectsApi, {
            method: 'PUT',
            url: '/api/admin/subjects?examId=1&name=English%20Language',
            headers: { cookie: adminCookie },
            body: { content: 'UPDATED CONTENT', thumbnail: '', qaImages: [] }
        });
        assert.equal(removedImages.statusCode, 200);
        assert.equal(removedImages.body.subject.thumbnail, '');
        assert.deepEqual(removedImages.body.subject.qaImages, []);
        assert.deepEqual(deletedR2Keys, ['uploads/test/thumbnail.png']);

        const removedSharedImage = await call(adminSubjectsApi, {
            method: 'PUT',
            url: '/api/admin/subjects?examId=1&name=Mathematics',
            headers: { cookie: adminCookie },
            body: { content: '', thumbnail: '', qaImages: [] }
        });
        assert.equal(removedSharedImage.statusCode, 200);
        assert.deepEqual(deletedR2Keys, ['uploads/test/thumbnail.png', 'uploads/test/shared-qa.png']);

        const refreshed = await getExam('1');
        const english = refreshed.subjects.find(function (subject) { return subject.name === 'English Language'; });
        assert.equal(english.content, 'UPDATED CONTENT');
        assert.equal(english.thumbnail, '');
        assert.deepEqual(english.qaImages, []);
    });

    await t.test('admin can configure public tutorial details safely', async function () {
        const updated = await call(adminExamsApi, {
            method: 'PUT',
            url: '/api/admin/exams',
            headers: { cookie: adminCookie },
            body: {
                id: '1',
                tutorialPrice: 1500,
                tutorialLink: 'https://chat.whatsapp.com/example',
                tutorialBenefits: 'Live lessons and revision notes.'
            }
        });
        assert.equal(updated.statusCode, 200);
        assert.equal(updated.body.exam.tutorialPrice, 1500);
        assert.equal(updated.body.exam.tutorialLink, 'https://chat.whatsapp.com/example');

        const publicList = await call(examsApi, { url: '/api/exams' });
        const waec = publicList.body.find(function (exam) { return exam.id === '1'; });
        assert.equal(waec.tutorialPrice, 1500);
        assert.equal(waec.tutorialBenefits, 'Live lessons and revision notes.');
        assert.equal(waec.tutorialAvailable, true);
        assert.equal(Object.prototype.hasOwnProperty.call(waec, 'tutorialLink'), false);

        const invalid = await call(adminExamsApi, {
            method: 'PUT',
            url: '/api/admin/exams',
            headers: { cookie: adminCookie },
            body: { id: '1', tutorialPrice: -1 }
        });
        assert.equal(invalid.statusCode, 400);

        const missingLink = await call(adminExamsApi, {
            method: 'PUT',
            url: '/api/admin/exams',
            headers: { cookie: adminCookie },
            body: { id: '2', tutorialPrice: 1500 }
        });
        assert.equal(missingLink.statusCode, 400);
    });

    await t.test('tutorial checkout verifies stored amount and exam before revealing class link', async function () {
        const initialized = await call(tutorialsApi, postOptions({
            action: 'initialize',
            examId: '1',
            email: 'tutorial@example.com'
        }, { 'x-forwarded-for': '10.5.0.1' }));
        assert.equal(initialized.statusCode, 200);
        assert.match(initialized.body.reference, /^TUT_[A-F0-9]{16}$/);
        assert.equal(initialized.body.accessCode, 'test_access_code');

        const order = await getTutorialOrder(initialized.body.reference);
        assert.equal(order.examId, '1');
        assert.equal(order.tutorialLink, 'https://chat.whatsapp.com/example');
        assert.equal(order.amount, 150000);
        assert.equal(order.status, 'pending');

        const wrongExam = await call(tutorialsApi, postOptions({
            action: 'verify',
            examId: '2',
            reference: initialized.body.reference
        }, { 'x-forwarded-for': '10.5.0.2' }));
        assert.equal(wrongExam.statusCode, 404);

        verifyAmount = 100000;
        const wrongAmount = await call(tutorialsApi, postOptions({
            action: 'verify',
            examId: '1',
            reference: initialized.body.reference
        }, { 'x-forwarded-for': '10.5.0.3' }));
        assert.equal(wrongAmount.statusCode, 400);
        assert.equal((await getTutorialOrder(initialized.body.reference)).status, 'pending');

        verifyAmount = 150000;
        const verified = await call(tutorialsApi, postOptions({
            action: 'verify',
            reference: initialized.body.reference
        }, { 'x-forwarded-for': '10.5.0.4' }));
        assert.equal(verified.statusCode, 200);
        assert.equal(verified.body.examId, '1');
        assert.equal(verified.body.examName, 'WAEC');
        assert.equal(verified.body.link, 'https://chat.whatsapp.com/example');
        assert.equal((await getTutorialOrder(initialized.body.reference)).status, 'paid');

        await call(adminExamsApi, {
            method: 'PUT',
            url: '/api/admin/exams',
            headers: { cookie: adminCookie },
            body: { id: '1', tutorialPrice: 0, tutorialLink: '', tutorialBenefits: '' }
        });
        const verifiedAfterTutorialWasDisabled = await call(tutorialsApi, postOptions({
            action: 'verify',
            reference: initialized.body.reference
        }, { 'x-forwarded-for': '10.5.0.5' }));
        assert.equal(verifiedAfterTutorialWasDisabled.statusCode, 200);
        assert.equal(verifiedAfterTutorialWasDisabled.body.link, 'https://chat.whatsapp.com/example');
        verifyAmount = 100000;
    });

    await t.test('admin PIN history includes active and pending PINs', async function () {
        const res = await call(adminPinsApi, {
            url: '/api/admin/pins',
            headers: { cookie: adminCookie }
        });
        assert.equal(res.statusCode, 200);
        const paid = res.body.find(function (item) { return item.pin === pin; });
        assert.ok(paid);
        assert.equal(paid.active, true);
        assert.equal(paid.examName, 'WAEC');
    });

    await t.test('admin can create a manual PIN', async function () {
        const res = await call(adminPinsApi, {
            method: 'POST',
            url: '/api/admin/pins',
            headers: { cookie: adminCookie },
            body: {
                examId: '1',
                subjects: ['Mathematics'],
                deviceId: 'DEV-MANUAL123',
                manualPin: 'MANUAL1'
            }
        });

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.pin, 'MANUAL1');

        const row = await db.queryOne('SELECT * FROM pins WHERE pin = ?', ['MANUAL1']);
        assert.equal(Number(row.active), 1);
        assert.deepEqual(JSON.parse(row.subjects), ['Mathematics']);
    });

    await t.test('admin can permanently delete a manual PIN', async function () {
        const deleted = await call(adminPinsApi, {
            method: 'DELETE',
            url: '/api/admin/pins?pin=MANUAL1',
            headers: { cookie: adminCookie }
        });
        assert.equal(deleted.statusCode, 200);
        assert.equal(await db.queryOne('SELECT pin FROM pins WHERE pin = ?', ['MANUAL1']), null);
    });

    let newsId = null;

    await t.test('admin can create, update and delete news', async function () {
        const created = await call(adminNewsApi, {
            method: 'POST',
            url: '/api/admin/news',
            headers: { cookie: adminCookie },
            body: {
                title: 'Exam timetable released',
                content: 'Check the timetable now.',
                images: ['https://cdn.example.com/news.png']
            }
        });
        assert.equal(created.statusCode, 200);
        newsId = created.body.id;

        const list = await call(adminNewsApi, {
            url: '/api/admin/news',
            headers: { cookie: adminCookie }
        });
        assert.equal(list.statusCode, 200);
        assert.equal(list.body.some(function (item) { return item.id === newsId; }), true);

        const updated = await call(adminNewsApi, {
            method: 'PUT',
            url: '/api/admin/news?id=' + newsId,
            headers: { cookie: adminCookie },
            body: {
                id: newsId,
                title: 'Updated timetable',
                content: 'The timetable changed.',
                images: []
            }
        });
        assert.equal(updated.statusCode, 200);

        const afterUpdate = await call(adminNewsApi, {
            url: '/api/admin/news',
            headers: { cookie: adminCookie }
        });
        const item = afterUpdate.body.find(function (entry) { return entry.id === newsId; });
        assert.equal(item.title, 'Updated timetable');
        assert.deepEqual(item.images, []);
    });

    await t.test('public enquiries can be listed and marked replied', async function () {
        const created = await call(enquiriesApi, postOptions({
            name: 'Ada Student',
            email: 'ada@example.com',
            phone: '+2348000000000',
            exam: 'WAEC',
            message: 'Please help with my PIN.'
        }, { 'x-forwarded-for': '10.4.0.1' }));
        assert.equal(created.statusCode, 200);

        const list = await call(adminEnquiriesApi, {
            url: '/api/admin/enquiries',
            headers: { cookie: adminCookie }
        });
        assert.equal(list.statusCode, 200);
        const enquiry = list.body.find(function (entry) { return entry.email === 'ada@example.com'; });
        assert.ok(enquiry);

        const attemptedServerSend = await call(adminEnquiriesApi, {
            method: 'POST',
            url: '/api/admin/enquiries',
            headers: { cookie: adminCookie },
            body: { id: enquiry.id, message: 'We have sent your PIN.' }
        });
        assert.equal(attemptedServerSend.statusCode, 400);

        const replied = await call(adminEnquiriesApi, {
            method: 'POST',
            url: '/api/admin/enquiries',
            headers: { cookie: adminCookie },
            body: { id: enquiry.id, message: 'We have sent your PIN.', recordOnly: true }
        });
        assert.equal(replied.statusCode, 200);
        assert.equal(replied.body.recorded, true);
        assert.equal(replied.body.channel, 'emailjs');

        const afterReply = await call(adminEnquiriesApi, {
            url: '/api/admin/enquiries',
            headers: { cookie: adminCookie }
        });
        const updated = afterReply.body.find(function (entry) { return entry.id === enquiry.id; });
        assert.notEqual(updated.repliedAt, null);

        const deleted = await call(adminEnquiriesApi, {
            method: 'DELETE',
            url: '/api/admin/enquiries?id=' + enquiry.id,
            headers: { cookie: adminCookie }
        });
        assert.equal(deleted.statusCode, 200);
        assert.equal(await db.queryOne('SELECT id FROM enquiries WHERE id = ?', [enquiry.id]), null);
    });

    await t.test('admin can upload an image to R2', async function () {
        const res = await call(adminUploadApi, {
            method: 'POST',
            url: '/api/admin/upload',
            headers: {
                cookie: adminCookie,
                'content-type': 'image/png',
                'x-file-name': 'answer.png'
            },
            body: Buffer.from('fake-png-bytes')
        });

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.success, true);
        assert.match(res.body.publicUrl, /^https:\/\/cdn\.example\.com\/uploads\//);
        assert.match(res.body.publicUrl, /\.png$/);
        assert.equal(res.body.maxSizeMb, 4);
    });

    await t.test('logout clears the session cookie', async function () {
        const res = await call(adminLogoutApi, {
            method: 'POST',
            url: '/api/admin/logout',
            headers: { cookie: adminCookie }
        });

        assert.equal(res.statusCode, 200);
        assert.match(res.headers['set-cookie'], /Max-Age=0/);
    });

    await t.test('rate limiting blocks repeated attempts', async function () {
        const { enforceRateLimit } = require('../lib/rate-limit');
        await enforceRateLimit('test:integration:limit', 2, 60);
        await enforceRateLimit('test:integration:limit', 2, 60);

        await assert.rejects(
            function () {
                return enforceRateLimit('test:integration:limit', 2, 60);
            },
            function (err) {
                return err && err.status === 429;
            }
        );
    });

    await t.test('deleting the news item removes it', async function () {
        const res = await call(adminNewsApi, {
            method: 'DELETE',
            url: '/api/admin/news?id=' + newsId,
            headers: { cookie: adminCookie }
        });
        assert.equal(res.statusCode, 200);

        const list = await call(adminNewsApi, {
            url: '/api/admin/news',
            headers: { cookie: adminCookie }
        });
        assert.equal(list.body.some(function (item) { return item.id === newsId; }), false);
    });

    await t.test('deleting a paid order also revokes its linked PIN', async function () {
        const res = await call(adminOrdersApi, {
            method: 'DELETE',
            url: '/api/admin/orders?reference=' + encodeURIComponent(reference),
            headers: { cookie: adminCookie }
        });
        assert.equal(res.statusCode, 200);
        assert.equal(await getOrder(reference), null);
        assert.equal(await db.queryOne('SELECT pin FROM pins WHERE pin = ?', [pin]), null);
    });
});

test('result checker PIN stock, checkout, claim and voucher work end to end', async function (t) {
    await ensureSchema();

    const deviceId = 'DEV-RESULTPIN1';
    let adminCookie = '';
    let reference = '';
    let claimToken = '';

    await t.test('the catalog is public and seeded with default products', async function () {
        const res = await call(resultCatalogApi, { url: '/api/result-pins/catalog' });
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.products.length, 4);

        const waec = res.body.products.find(function (product) { return product.id === 'waec'; });
        assert.equal(waec.price, 5250);
        assert.equal(waec.serialRequired, true);
        const neco = res.body.products.find(function (product) { return product.id === 'neco'; });
        assert.equal(neco.price, 2400);
        assert.equal(neco.serialRequired, false);
    });

    await t.test('result admin endpoints require a session', async function () {
        const res = await call(adminResultPinsApi, { url: '/api/admin/result-pins' });
        assert.equal(res.statusCode, 401);
    });

    await t.test('admin login allows result PIN management', async function () {
        const res = await call(adminLoginApi, postOptions(
            { password: 'test-admin-password' },
            { 'x-forwarded-for': '10.9.0.1' }
        ));
        assert.equal(res.statusCode, 200);
        adminCookie = extractCookie(res);
        assert.match(adminCookie, /^sa_admin=.+/);
    });

    await t.test('admin adds WAEC and NECO stock and rejects invalid lines', async function () {
        const bad = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'waec',
            lines: '123\n'
        }, { cookie: adminCookie }));
        assert.equal(bad.statusCode, 400);

        const waec = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'waec',
            lines: '1234567890, ABC12345\n1234567890, ABC12345\n987654321098, XYZ12345',
            batch: 'NOV2026'
        }, { cookie: adminCookie }));
        assert.equal(waec.statusCode, 200);
        assert.equal(waec.body.added, 2);
        assert.equal(waec.body.skipped, 1);

        const neco = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'neco',
            lines: '000000000001\n000000000002'
        }, { cookie: adminCookie }));
        assert.equal(neco.statusCode, 200);
        assert.equal(neco.body.added, 2);
    });

    await t.test('checkout reserves one PIN and creates a pending order', async function () {
        const catalog = await call(resultCatalogApi, { url: '/api/result-pins/catalog' });
        const waec = catalog.body.products.find(function (product) { return product.id === 'waec'; });
        assert.equal(waec.available, 2);

        const res = await call(resultCheckoutApi, postOptions({
            productId: 'waec',
            email: 'buyer@example.com',
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.9.0.2' }));
        assert.equal(res.statusCode, 200);
        assert.match(res.body.reference, /^RES_[A-F0-9]{16}$/);
        assert.equal(res.body.amount, 5250);
        reference = res.body.reference;

        const order = await db.queryOne('SELECT * FROM result_orders WHERE reference = ?', [reference]);
        assert.equal(order.status, 'pending');
        assert.equal(Number(order.amountKobo), 525000);

        const reserved = await db.queryOne('SELECT * FROM result_pins WHERE orderRef = ?', [reference]);
        assert.equal(reserved.status, 'reserved');
        assert.equal(reserved.serial, 'ABC12345');
    });

    await t.test('claim rejects another device and a wrong amount', async function () {
        const wrongDevice = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: 'DEV-SOMEONEELSE'
        }, { 'x-forwarded-for': '10.9.0.3' }));
        assert.equal(wrongDevice.statusCode, 403);

        verifyAmount = 1;
        const wrongAmount = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.9.0.4' }));
        assert.equal(wrongAmount.statusCode, 400);
        verifyAmount = 525000;

        const order = await db.queryOne('SELECT status FROM result_orders WHERE reference = ?', [reference]);
        assert.equal(order.status, 'pending');
    });

    await t.test('verified payment returns the PIN and a voucher token', async function () {
        const res = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.9.0.5' }));
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.pin, '1234567890');
        assert.equal(res.body.serial, 'ABC12345');
        assert.equal(res.body.email, 'buyer@example.com');
        assert.match(res.body.claimToken, /^[a-f0-9]{32}$/);
        claimToken = res.body.claimToken;

        const order = await db.queryOne('SELECT * FROM result_orders WHERE reference = ?', [reference]);
        assert.equal(order.status, 'paid');
        const sold = await db.queryOne('SELECT * FROM result_pins WHERE orderRef = ?', [reference]);
        assert.equal(sold.status, 'sold');
    });

    await t.test('a second claim is idempotent', async function () {
        const res = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.9.0.6' }));
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.claimToken, claimToken);
    });

    await t.test('the PDF voucher requires a valid claim token', async function () {
        const invalid = await call(resultVoucherApi, {
            url: '/api/result-pins/voucher?reference=' + reference + '&token=wrong'
        });
        assert.equal(invalid.statusCode, 404);

        const valid = await call(resultVoucherApi, {
            url: '/api/result-pins/voucher?reference=' + reference + '&token=' + claimToken
        });
        assert.equal(valid.statusCode, 200);
        assert.equal(valid.headers['content-type'], 'application/pdf');
        assert.equal(String(valid.body).slice(0, 4), '%PDF');
        assert.equal(String(valid.body).includes('1234567890'), true);
    });

    await t.test('receipt config is public and send outcomes are recorded', async function () {
        const config = await call(resultEmailjsApi, { url: '/api/result-pins/emailjs' });
        assert.equal(config.statusCode, 200);
        assert.equal(config.body.enabled, true);
        assert.equal(config.body.templateId, 'template_test');
        assert.equal(Object.prototype.hasOwnProperty.call(config.body, 'privateKey'), false);

        const recorded = await call(resultEmailedApi, postOptions({
            reference: reference,
            token: claimToken
        }, { 'x-forwarded-for': '10.9.0.7' }));
        assert.equal(recorded.statusCode, 200);
        const order = await db.queryOne('SELECT emailedAt FROM result_orders WHERE reference = ?', [reference]);
        assert.notEqual(order.emailedAt, null);
    });

    await t.test('admin can edit prices and PIN images but cannot delete a sold PIN', async function () {
        const imageUrl = 'https://cdn.example.com/uploads/2026-12-29/waec-pin-guide.png';
        const save = await call(adminResultPinsApi, postOptions({
            action: 'saveProducts',
            products: [{
                id: 'waec',
                price: 5250,
                cost: 2400,
                portalUrl: 'https://www.waecdirect.org/',
                instructions: 'Use your PIN on waecdirect.org.',
                imageUrl: imageUrl,
                active: true
            }]
        }, { cookie: adminCookie }));
        assert.equal(save.statusCode, 200);
        assert.equal(save.body.products[0].cost, 2400);
        assert.equal(save.body.products[0].imageUrl, imageUrl);

        const catalog = await call(resultCatalogApi, { url: '/api/result-pins/catalog' });
        const waec = catalog.body.products.find(function (product) { return product.id === 'waec'; });
        assert.equal(waec.imageUrl, imageUrl);

        const claimed = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.9.0.8' }));
        assert.equal(claimed.statusCode, 200);
        assert.equal(claimed.body.imageUrl, imageUrl);

        const badImage = await call(adminResultPinsApi, postOptions({
            action: 'saveProducts',
            products: [{
                id: 'waec',
                price: 5250,
                cost: 2400,
                portalUrl: 'https://www.waecdirect.org/',
                instructions: 'Use your PIN on waecdirect.org.',
                imageUrl: 'javascript:alert(1)',
                active: true
            }]
        }, { cookie: adminCookie }));
        assert.equal(badImage.statusCode, 400);

        const cleared = await call(adminResultPinsApi, postOptions({
            action: 'saveProducts',
            products: [{
                id: 'waec',
                price: 5250,
                cost: 2400,
                portalUrl: 'https://www.waecdirect.org/',
                instructions: 'Use your PIN on waecdirect.org.',
                imageUrl: '',
                active: true
            }]
        }, { cookie: adminCookie }));
        assert.equal(cleared.statusCode, 200);
        assert.equal(cleared.body.products[0].imageUrl, '');
        assert.equal(deletedR2Keys.includes('uploads/2026-12-29/waec-pin-guide.png'), true);

        const sold = await db.queryOne('SELECT id FROM result_pins WHERE orderRef = ?', [reference]);
        const del = await call(adminResultPinsApi, postOptions({
            action: 'deletePin',
            id: Number(sold.id)
        }, { cookie: adminCookie }));
        assert.equal(del.statusCode, 409);
    });
});

test('admin can override JAMB novel prices and checkout uses them', async function (t) {
    await ensureSchema();

    const login = await call(adminLoginApi, postOptions(
        { password: 'test-admin-password' },
        { 'x-forwarded-for': '10.11.0.1' }
    ));
    assert.equal(login.statusCode, 200);
    const adminCookie = extractCookie(login);

    await t.test('the novel price endpoint requires an admin session', async function () {
        const res = await call(adminMaterialsApi, { url: '/api/admin/materials' });
        assert.equal(res.statusCode, 401);
    });

    await t.test('admin lists JAMB novels with their source prices', async function () {
        const res = await call(adminMaterialsApi, {
            url: '/api/admin/materials',
            headers: { cookie: adminCookie }
        });
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.sourceAvailable, true);
        const novel = res.body.materials.find(function (item) { return item.id === 'mat_test_novel'; });
        assert.ok(novel);
        assert.equal(novel.sourcePrice, 2500);
        assert.equal(novel.price, 2500);
        assert.equal(novel.hasOverride, false);
        assert.equal(res.body.materials.some(function (item) { return item.id === 'mat_other'; }), false);
    });

    await t.test('saving a custom price updates the public materials list', async function () {
        const save = await call(adminMaterialsApi, postOptions({
            prices: [{ id: 'mat_test_novel', title: 'Test JAMB Novel', price: 4125 }]
        }, { cookie: adminCookie }));
        assert.equal(save.statusCode, 200);
        assert.equal(save.body.prices.length, 1);
        assert.equal(save.body.prices[0].priceKobo, 412500);

        const list = await call(materialsApi, { url: '/api/materials' });
        assert.equal(list.statusCode, 200);
        const novel = list.body.find(function (item) { return item.id === 'mat_test_novel'; });
        const other = list.body.find(function (item) { return item.id === 'mat_other'; });
        assert.equal(novel.price_amount, 412500);
        assert.equal(other.price_amount, 0);

        const adminList = await call(adminMaterialsApi, {
            url: '/api/admin/materials',
            headers: { cookie: adminCookie }
        });
        const updated = adminList.body.materials.find(function (item) { return item.id === 'mat_test_novel'; });
        assert.equal(updated.hasOverride, true);
        assert.equal(updated.price, 4125);
        assert.equal(updated.sourcePrice, 2500);
    });

    await t.test('material checkout charges the admin price and claims the asset', async function () {
        const deviceId = 'DEV-MATNOVEL1';
        verifyAmount = 412500;
        try {
            const checkout = await call(materialsApi, Object.assign(postOptions({
                materialId: 'mat_test_novel',
                email: 'reader@example.com',
                deviceId: deviceId
            }, { 'x-forwarded-for': '10.11.0.2' }), { url: '/api/materials/checkout' }));
            assert.equal(checkout.statusCode, 200);
            assert.match(checkout.body.reference, /^MAT_[A-F0-9]{16}$/);
            assert.equal(checkout.body.amount, 4125);

            const order = await db.queryOne('SELECT * FROM material_orders WHERE reference = ?', [checkout.body.reference]);
            assert.equal(Number(order.amountKobo), 412500);

            const claim = await call(materialsApi, Object.assign(postOptions({
                reference: checkout.body.reference,
                deviceId: deviceId
            }, { 'x-forwarded-for': '10.11.0.3' }), { url: '/api/materials/claim' }));
            assert.equal(claim.statusCode, 200);
            assert.equal(claim.body.assets.length, 1);
            assert.equal(claim.body.materialTitle, 'Test JAMB Novel');
        } finally {
            verifyAmount = 100000;
        }
    });

    await t.test('resetting a price falls back to the source price', async function () {
        const reset = await call(adminMaterialsApi, postOptions({
            action: 'resetPrice',
            id: 'mat_test_novel'
        }, { cookie: adminCookie }));
        assert.equal(reset.statusCode, 200);
        assert.equal(reset.body.prices.length, 0);

        const list = await call(materialsApi, { url: '/api/materials' });
        const novel = list.body.find(function (item) { return item.id === 'mat_test_novel'; });
        assert.equal(novel.price_amount, 250000);
    });

    await t.test('invalid novel prices are rejected', async function () {
        const res = await call(adminMaterialsApi, postOptions({
            prices: [{ id: 'mat_test_novel', price: -50 }]
        }, { cookie: adminCookie }));
        assert.equal(res.statusCode, 400);
    });
});

test('JAMB UTME/DE ePIN portal, checkout, status lookup and admin controls work end to end', async function (t) {
    await ensureSchema();

    const deviceId = 'DEV-JAMBEPIN1';
    let adminCookie = '';
    let reference = '';
    let profileCode = '5500123456789';

    await t.test('the JAMB config lists the three types and the public catalog keeps four cards', async function () {
        const config = await call(jambConfigApi, { url: '/api/result-pins/jamb' });
        assert.equal(config.statusCode, 200);
        assert.equal(config.body.types.length, 3);
        const prices = config.body.types.map(function (type) { return type.price; });
        assert.deepEqual(prices, [5700, 7200, 8700]);
        assert.equal(config.body.portalUrl, 'https://efacility.jamb.gov.ng/');

        const catalog = await call(resultCatalogApi, { url: '/api/result-pins/catalog' });
        assert.equal(catalog.statusCode, 200);
        assert.equal(catalog.body.products.length, 4);
        const jamb = catalog.body.products.find(function (product) { return product.id === 'jamb-epin'; });
        assert.equal(jamb.jambPortal, true);
        assert.equal(jamb.price, 5700);
        assert.equal(jamb.available, 0);
    });

    await t.test('admin login and adding JAMB ePIN stock', async function () {
        const login = await call(adminLoginApi, postOptions(
            { password: 'test-admin-password' },
            { 'x-forwarded-for': '10.12.0.1' }
        ));
        assert.equal(login.statusCode, 200);
        adminCookie = extractCookie(login);

        const add = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'jamb-epin-de',
            lines: 'JAM-DE-001\nJAM-DE-002\nJAM-DE-001'
        }, { cookie: adminCookie }));
        assert.equal(add.statusCode, 200);
        assert.equal(add.body.added, 2);
        assert.equal(add.body.skipped, 1);

        const wrongType = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'jamb-epin-utme-no-mock',
            lines: 'JAM-UTME-001'
        }, { cookie: adminCookie }));
        assert.equal(wrongType.statusCode, 200);
        assert.equal(wrongType.body.added, 1);

        const admin = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins',
            headers: { cookie: adminCookie }
        });
        assert.equal(admin.statusCode, 200);
        assert.equal(admin.body.products.some(function (product) { return product.id === 'jamb-epin'; }), false);
        assert.equal(admin.body.products.some(function (product) { return product.id === 'waec'; }), true);
        assert.equal(admin.body.jamb.types.length, 3);
        assert.equal(admin.body.jamb.stock.length, 3);
        assert.equal(admin.body.jamb.stock.every(function (item) { return item.productId.indexOf('jamb-epin-') === 0; }), true);
    });

    await t.test('checkout requires phone and profile code and creates a JAM order', async function () {
        const parent = await call(resultCheckoutApi, postOptions({
            productId: 'jamb-epin',
            email: 'jamb@example.com',
            phone: '08012345678',
            profileCode: profileCode,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.12.0.2' }));
        assert.equal(parent.statusCode, 400);

        const missingPhone = await call(resultCheckoutApi, postOptions({
            productId: 'jamb-epin-de',
            email: 'jamb@example.com',
            profileCode: profileCode,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.12.0.3' }));
        assert.equal(missingPhone.statusCode, 400);

        const res = await call(resultCheckoutApi, postOptions({
            productId: 'jamb-epin-de',
            email: 'jamb@example.com',
            phone: '08012345678',
            profileCode: profileCode,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.12.0.4' }));
        assert.equal(res.statusCode, 200);
        assert.match(res.body.reference, /^JAM_[A-F0-9]{16}$/);
        assert.equal(res.body.amount, 5700);
        assert.equal(res.body.portal, 'jamb');
        reference = res.body.reference;

        const order = await db.queryOne('SELECT * FROM result_orders WHERE reference = ?', [reference]);
        assert.equal(order.status, 'pending');
        assert.equal(order.phone, '08012345678');
        assert.equal(order.profileCode, profileCode);
        assert.equal(order.productId, 'jamb-epin-de');
    });

    await t.test('paid JAMB order awaits manual ePIN and admin fulfils it by Profile Code', async function () {
        const pending = await call(jambStatusApi, postOptions({
            identifier: profileCode
        }, { 'x-forwarded-for': '10.12.0.5' }));
        assert.equal(pending.statusCode, 200);
        assert.equal(pending.body.order.status, 'pending');
        assert.equal(pending.body.order.reference, reference);
        assert.equal(Object.prototype.hasOwnProperty.call(pending.body.order, 'pin'), false);

        verifyAmount = 570000;
        const claimed = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.12.0.6' }));
        assert.equal(claimed.statusCode, 200);
        assert.equal(claimed.body.pin, '');
        assert.equal(claimed.body.awaitingPin, true);
        assert.equal(claimed.body.isJambEpin, true);
        assert.equal(claimed.body.jambTypeKey, 'de');
        assert.equal(claimed.body.portal, 'jamb');
        assert.equal(claimed.body.phone, '08012345678');
        assert.equal(claimed.body.profileCode, profileCode);

        const awaitingOrder = await db.queryOne('SELECT * FROM result_orders WHERE reference = ?', [reference]);
        assert.equal(awaitingOrder.status, 'paid');
        assert.equal(awaitingOrder.pin, '');
        assert.equal(awaitingOrder.pinId, null);
        const reserved = await db.queryOne('SELECT * FROM result_pins WHERE orderRef = ?', [reference]);
        assert.equal(reserved, null);

        const paid = await call(jambStatusApi, postOptions({
            identifier: reference
        }, { 'x-forwarded-for': '10.12.0.7' }));
        assert.equal(paid.statusCode, 200);
        assert.equal(paid.body.order.status, 'paid');
        assert.equal(paid.body.order.awaitingPin, true);
        assert.equal(paid.body.order.profileCode, profileCode);
        assert.equal(Object.prototype.hasOwnProperty.call(paid.body.order, 'pin'), false);

        const alerts = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins?alerts=1',
            headers: { cookie: adminCookie }
        });
        assert.equal(alerts.statusCode, 200);
        assert.equal(alerts.body.counts.jamb >= 1, true);
        const alert = alerts.body.alerts.find(function (order) { return order.reference === reference; });
        assert.ok(alert);
        assert.equal(alert.isJamb, true);
        assert.equal(alert.profileCode, profileCode);

        const assign = await call(adminResultPinsApi, postOptions({
            action: 'assignPin',
            reference: reference,
            pin: 'jam-de-001'
        }, { cookie: adminCookie }));
        assert.equal(assign.statusCode, 200);
        assert.equal(assign.body.order.status, 'paid');
        assert.equal(assign.body.order.pin, 'JAM-DE-001');
        const stock = await db.queryOne('SELECT * FROM result_pins WHERE pin = ?', ['JAM-DE-001']);
        assert.equal(stock.status, 'sold');
        assert.equal(stock.orderRef, reference);

        const paidWithPin = await call(jambStatusApi, postOptions({
            identifier: profileCode
        }, { 'x-forwarded-for': '10.12.0.8' }));
        assert.equal(paidWithPin.statusCode, 200);
        assert.equal(paidWithPin.body.order.status, 'paid');
        assert.equal(paidWithPin.body.order.awaitingPin, false);
        assert.equal(paidWithPin.body.order.pin, 'JAM-DE-001');

        const afterAssign = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins?alerts=1',
            headers: { cookie: adminCookie }
        });
        assert.equal(afterAssign.body.alerts.some(function (order) { return order.reference === reference; }), false);

        const missing = await call(jambStatusApi, postOptions({
            identifier: 'UNKNOWN-CODE'
        }, { 'x-forwarded-for': '10.12.0.9' }));
        assert.equal(missing.statusCode, 404);
    });

    await t.test('admin can enter a generated ePIN, complete a pending JAMB order and edit prices', async function () {
        const manual = await call(resultCheckoutApi, postOptions({
            productId: 'jamb-epin-de',
            email: 'manual@example.com',
            phone: '08098765432',
            profileCode: '5500999888777',
            deviceId: 'DEV-JAMBEPIN2'
        }, { 'x-forwarded-for': '10.12.0.10' }));
        assert.equal(manual.statusCode, 200);
        const manualRef = manual.body.reference;
        const manualClaim = await call(resultClaimApi, postOptions({
            reference: manualRef,
            deviceId: 'DEV-JAMBEPIN2'
        }, { 'x-forwarded-for': '10.12.0.11' }));
        assert.equal(manualClaim.statusCode, 200);
        assert.equal(manualClaim.body.awaitingPin, true);

        const manualImage = 'https://cdn.example.com/uploads/2026-12-30/jamb-manual-pin.png';
        const manualAssign = await call(adminResultPinsApi, postOptions({
            action: 'assignPin',
            reference: manualRef,
            pin: 'JAM-GENERATED-777',
            imageUrl: manualImage
        }, { cookie: adminCookie }));
        assert.equal(manualAssign.statusCode, 200);
        assert.equal(manualAssign.body.order.pin, 'JAM-GENERATED-777');
        assert.equal(manualAssign.body.order.pinId, null);
        assert.equal(manualAssign.body.order.imageUrl, manualImage);

        const manualStatus = await call(jambStatusApi, postOptions({
            identifier: manualRef
        }, { 'x-forwarded-for': '10.12.0.13' }));
        assert.equal(manualStatus.statusCode, 200);
        assert.equal(manualStatus.body.order.pin, 'JAM-GENERATED-777');
        assert.equal(manualStatus.body.order.imageUrl, manualImage);

        const second = await call(resultCheckoutApi, postOptions({
            productId: 'jamb-epin-de',
            email: 'prepaid@example.com',
            phone: '08098765433',
            profileCode: '5500999888778',
            deviceId: 'DEV-JAMBEPIN3'
        }, { 'x-forwarded-for': '10.12.0.12' }));
        assert.equal(second.statusCode, 200);
        const secondRef = second.body.reference;

        const assign = await call(adminResultPinsApi, postOptions({
            action: 'assignPin',
            reference: secondRef
        }, { cookie: adminCookie }));
        assert.equal(assign.statusCode, 200);
        assert.equal(assign.body.order.status, 'paid');
        assert.equal(assign.body.order.pin, 'JAM-DE-002');

        const save = await call(adminResultPinsApi, postOptions({
            action: 'saveProducts',
            products: [{
                id: 'jamb-epin-de',
                price: 6000,
                cost: 0,
                portalUrl: 'https://efacility.jamb.gov.ng/',
                instructions: 'Use on the JAMB portal.',
                imageUrl: '',
                active: true
            }]
        }, { cookie: adminCookie }));
        assert.equal(save.statusCode, 200);

        const config = await call(jambConfigApi, { url: '/api/result-pins/jamb' });
        const de = config.body.types.find(function (type) { return type.key === 'de'; });
        assert.equal(de.price, 6000);

        const admin = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins',
            headers: { cookie: adminCookie }
        });
        assert.equal(admin.body.jamb.orders.length >= 2, true);
        assert.equal(admin.body.orders.some(function (order) { return order.productId.indexOf('jamb-epin') === 0; }), false);
    });
});

test('out-of-stock result PIN payment notifies admin and is fulfilled automatically when stock is added', async function (t) {
    await ensureSchema();
    verifyAmount = 240000;
    let adminCookie = '';
    let reference = '';
    const deviceId = 'DEV-NECO-WAIT-1';

    await t.test('admin login and draining NECO stock', async function () {
        const login = await call(adminLoginApi, postOptions(
            { password: 'test-admin-password' },
            { 'x-forwarded-for': '10.13.0.1' }
        ));
        assert.equal(login.statusCode, 200);
        adminCookie = extractCookie(login);

        for (let i = 1; i <= 2; i += 1) {
            const checkout = await call(resultCheckoutApi, postOptions({
                productId: 'neco',
                email: 'neco' + i + '@example.com',
                deviceId: 'DEV-NECO-DRAIN-' + i
            }, { 'x-forwarded-for': '10.13.0.' + (i + 1) }));
            assert.equal(checkout.statusCode, 200);
            const claim = await call(resultClaimApi, postOptions({
                reference: checkout.body.reference,
                deviceId: 'DEV-NECO-DRAIN-' + i
            }, { 'x-forwarded-for': '10.13.0.' + (i + 10) }));
            assert.equal(claim.statusCode, 200);
            assert.match(claim.body.pin, /^[0-9]{12}$/);
        }
        const remaining = await db.queryOne("SELECT COUNT(*) AS count FROM result_pins WHERE productId = 'neco' AND status = 'available'");
        assert.equal(Number(remaining.count), 0);
    });

    await t.test('checkout and claim still succeed while out of stock', async function () {
        const checkout = await call(resultCheckoutApi, postOptions({
            productId: 'neco',
            email: 'waiting@example.com',
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.13.0.20' }));
        assert.equal(checkout.statusCode, 200);
        assert.match(checkout.body.reference, /^RES_[A-F0-9]{16}$/);
        reference = checkout.body.reference;

        const pending = await db.queryOne('SELECT * FROM result_orders WHERE reference = ?', [reference]);
        assert.equal(pending.status, 'pending');
        assert.equal(pending.pinId, null);
        assert.equal(pending.pin, '');

        const claim = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.13.0.21' }));
        assert.equal(claim.statusCode, 200);
        assert.equal(claim.body.awaitingPin, true);
        assert.equal(claim.body.pin, '');
        assert.equal(claim.body.portal, 'results');

        const pendingVoucher = await call(resultVoucherApi, {
            url: '/api/result-pins/voucher?reference=' + reference + '&token=' + claim.body.claimToken
        });
        assert.equal(pendingVoucher.statusCode, 409);

        const repeat = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.13.0.22' }));
        assert.equal(repeat.statusCode, 200);
        assert.equal(repeat.body.awaitingPin, true);
        assert.equal(repeat.body.pin, '');
    });

    await t.test('admin alerts include the paid out-of-stock order and restocking fulfils it', async function () {
        const alerts = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins?alerts=1',
            headers: { cookie: adminCookie }
        });
        assert.equal(alerts.statusCode, 200);
        assert.equal(alerts.body.counts.results >= 1, true);
        const alert = alerts.body.alerts.find(function (order) { return order.reference === reference; });
        assert.ok(alert);
        assert.equal(alert.isJamb, false);
        assert.equal(alert.productId, 'neco');

        const restock = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'neco',
            lines: '000000000099'
        }, { cookie: adminCookie }));
        assert.equal(restock.statusCode, 200);
        assert.equal(restock.body.added, 1);
        assert.equal(restock.body.fulfilledOrders.length, 1);
        assert.equal(restock.body.fulfilledOrders[0].reference, reference);
        assert.equal(restock.body.fulfilledOrders[0].pin, '000000000099');

        const claimed = await call(resultClaimApi, postOptions({
            reference: reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.13.0.23' }));
        assert.equal(claimed.statusCode, 200);
        assert.equal(claimed.body.awaitingPin, false);
        assert.equal(claimed.body.pin, '000000000099');

        const sold = await db.queryOne('SELECT * FROM result_pins WHERE pin = ?', ['000000000099']);
        assert.equal(sold.status, 'sold');
        assert.equal(sold.orderRef, reference);

        const emailed = await call(adminResultPinsApi, postOptions({
            action: 'markEmailed',
            reference: reference
        }, { cookie: adminCookie }));
        assert.equal(emailed.statusCode, 200);
        assert.notEqual(emailed.body.order.emailedAt, null);

        const after = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins?alerts=1',
            headers: { cookie: adminCookie }
        });
        assert.equal(after.body.alerts.some(function (order) { return order.reference === reference; }), false);
    });
});


test('each result PIN can carry its own image that follows the buyer', async function (t) {
    await ensureSchema();
    let adminCookie = '';
    let product = null;
    let pinId = 0;
    const pin = '333333333333';
    const deviceId = 'DEV-PIN-IMG-1';

    await t.test('admin can upload a PIN with an image and reject unsafe image URLs', async function () {
        const login = await call(adminLoginApi, postOptions(
            { password: 'test-admin-password' },
            { 'x-forwarded-for': '10.14.0.1' }
        ));
        assert.equal(login.statusCode, 200);
        adminCookie = extractCookie(login);

        const before = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins',
            headers: { cookie: adminCookie }
        });
        product = before.body.products.find(function (item) { return item.id === 'neco'; });
        assert.ok(product);

        const unsafe = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'neco',
            lines: '444444444444',
            imageUrl: 'javascript:alert(1)'
        }, { cookie: adminCookie }));
        assert.equal(unsafe.statusCode, 400);

        const pinImage = 'https://cdn.example.com/uploads/2026-12-30/neco-pin-333.png';
        const add = await call(adminResultPinsApi, postOptions({
            action: 'addPins',
            productId: 'neco',
            lines: pin,
            imageUrl: pinImage
        }, { cookie: adminCookie }));
        assert.equal(add.statusCode, 200);
        assert.equal(add.body.added, 1);

        const admin = await call(adminResultPinsApi, {
            url: '/api/admin/result-pins',
            headers: { cookie: adminCookie }
        });
        const stock = admin.body.stock.find(function (item) { return item.pin === pin; });
        assert.ok(stock);
        assert.equal(stock.imageUrl, pinImage);
        pinId = Number(stock.id);
    });

    await t.test('the buyer receives the PIN image before the product default', async function () {
        const productDefault = 'https://cdn.example.com/uploads/2026-12-30/neco-default.png';
        const save = await call(adminResultPinsApi, postOptions({
            action: 'saveProducts',
            products: [{
                id: product.id,
                price: product.price,
                cost: product.cost,
                portalUrl: product.portalUrl,
                instructions: product.instructions,
                imageUrl: productDefault,
                active: true
            }]
        }, { cookie: adminCookie }));
        assert.equal(save.statusCode, 200);

        verifyAmount = 240000;
        const checkout = await call(resultCheckoutApi, postOptions({
            productId: 'neco',
            email: 'pinimage@example.com',
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.14.0.2' }));
        assert.equal(checkout.statusCode, 200);
        assert.equal(checkout.body.reference.length > 0, true);

        const claim = await call(resultClaimApi, postOptions({
            reference: checkout.body.reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.14.0.3' }));
        assert.equal(claim.statusCode, 200);
        assert.equal(claim.body.pin, pin);
        assert.equal(claim.body.imageUrl, 'https://cdn.example.com/uploads/2026-12-30/neco-pin-333.png');

        const changed = 'https://cdn.example.com/uploads/2026-12-30/neco-pin-333-updated.png';
        const update = await call(adminResultPinsApi, postOptions({
            action: 'updatePinImage',
            id: pinId,
            imageUrl: changed
        }, { cookie: adminCookie }));
        assert.equal(update.statusCode, 200);
        assert.equal(update.body.pin.imageUrl, changed);

        const claimUpdated = await call(resultClaimApi, postOptions({
            reference: checkout.body.reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.14.0.4' }));
        assert.equal(claimUpdated.statusCode, 200);
        assert.equal(claimUpdated.body.imageUrl, changed);

        const order = await db.queryOne('SELECT imageUrl FROM result_orders WHERE reference = ?', [checkout.body.reference]);
        assert.equal(order.imageUrl, changed);

        const badUpdate = await call(adminResultPinsApi, postOptions({
            action: 'updatePinImage',
            id: pinId,
            imageUrl: 'data:image/png;base64,abc'
        }, { cookie: adminCookie }));
        assert.equal(badUpdate.statusCode, 400);

        const cleared = await call(adminResultPinsApi, postOptions({
            action: 'updatePinImage',
            id: pinId,
            imageUrl: ''
        }, { cookie: adminCookie }));
        assert.equal(cleared.statusCode, 200);
        assert.equal(cleared.body.pin.imageUrl, '');

        const claimFallback = await call(resultClaimApi, postOptions({
            reference: checkout.body.reference,
            deviceId: deviceId
        }, { 'x-forwarded-for': '10.14.0.5' }));
        assert.equal(claimFallback.statusCode, 200);
        assert.equal(claimFallback.body.imageUrl, productDefault);

        await call(adminResultPinsApi, postOptions({
            action: 'saveProducts',
            products: [{
                id: product.id,
                price: product.price,
                cost: product.cost,
                portalUrl: product.portalUrl,
                instructions: product.instructions,
                imageUrl: '',
                active: true
            }]
        }, { cookie: adminCookie }));
    });
});
