const { handle, json, method, readJson, getClientIp, getBaseUrl, HttpError } = require('../../http');
const { ensureSchema } = require('../../schema');
const { normalizeId } = require('../../validate');
const { normalizeDeviceId, normalizeEmail } = require('../../domain');
const { getProduct } = require('../../result-products');
const { createPendingResultOrder, markResultOrderFailed } = require('../../result-orders');
const { getJambTypeByProductId } = require('../../jamb-epin');
const { isPaystackConfigured, initializeTransaction } = require('../../paystack');
const { enforceRateLimit } = require('../../rate-limit');
const { RATE_LIMITS, JAMB_EPIN_PARENT_ID } = require('../../constants');

function normalizePhone(raw) {
    const value = String(raw || '').trim().replace(/[\s-]+/g, '');
    if (!/^\+?\d{10,15}$/.test(value)) {
        throw new HttpError(400, 'Enter a valid phone number (for example 08012345678).');
    }
    return value;
}

function normalizeProfileCode(raw) {
    const value = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{6,30}$/.test(value)) {
        throw new HttpError(400, 'Enter a valid JAMB profile code.');
    }
    return value;
}

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['POST'])) {
        return;
    }

    await ensureSchema();
    await enforceRateLimit(
        'result-checkout:' + getClientIp(req),
        RATE_LIMITS.resultCheckout.limit,
        RATE_LIMITS.resultCheckout.windowSeconds
    );

    if (!isPaystackConfigured()) {
        throw new HttpError(503, 'Payments are not available yet. Please contact support.');
    }

    const payload = await readJson(req, 16 * 1024);
    const productId = normalizeId(payload.productId, 'productId');
    const deviceId = normalizeDeviceId(payload.deviceId);
    const email = normalizeEmail(payload.email);

    if (productId === JAMB_EPIN_PARENT_ID) {
        throw new HttpError(400, 'Choose a JAMB ePIN type to continue.');
    }
    const jambType = getJambTypeByProductId(productId);
    const phone = jambType ? normalizePhone(payload.phone) : '';
    const profileCode = jambType ? normalizeProfileCode(payload.profileCode) : '';

    const product = await getProduct(productId, { availableOnly: true });
    if (!product) {
        throw new HttpError(404, 'This result PIN product is not available.');
    }
    // Out-of-stock products stay purchasable: the order is created without a
    // reserved PIN, paid normally, and the admin is notified to restock.

    const order = await createPendingResultOrder({
        product: product,
        deviceId: deviceId,
        email: email,
        phone: phone,
        profileCode: profileCode
    });

    try {
        const transaction = await initializeTransaction({
            email: email,
            amountKobo: order.amount,
            reference: order.reference,
            callbackUrl: getBaseUrl(req) + (jambType ? '/jamb-epin' : '/result-pins'),
            metadata: {
                orderReference: order.reference,
                productId: product.id,
                phone: phone,
                profileCode: profileCode
            }
        });
        if (!transaction || !transaction.authorization_url) {
            throw new HttpError(502, 'Paystack did not return a checkout URL.');
        }
        json(res, 200, {
            success: true,
            reference: order.reference,
            authorizationUrl: transaction.authorization_url,
            accessCode: transaction.access_code || null,
            amount: product.price,
            currency: order.currency,
            portal: jambType ? 'jamb' : 'results'
        });
    } catch (err) {
        try {
            await markResultOrderFailed(order.reference);
        } catch (markErr) {
            console.error('[result-checkout] Could not mark order as failed:', markErr.message);
        }
        throw err;
    }
});
