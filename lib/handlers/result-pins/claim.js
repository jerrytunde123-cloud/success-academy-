const { handle, json, method, readJson, getClientIp, HttpError } = require('../../http');
const { ensureSchema } = require('../../schema');
const { normalizeDeviceId } = require('../../domain');
const {
    normalizeResultReference,
    getResultOrder,
    markResultOrderPaid
} = require('../../result-orders');
const { getProduct } = require('../../result-products');
const { getJambTypeByProductId } = require('../../jamb-epin');
const { isPaystackConfigured, verifyTransaction } = require('../../paystack');
const { enforceRateLimit } = require('../../rate-limit');
const { RATE_LIMITS } = require('../../constants');

async function responseForOrder(order) {
    const product = await getProduct(order.productId);
    const jambType = getJambTypeByProductId(order.productId);
    const awaitingPin = order.status === 'paid' && !order.pin;
    return {
        success: true,
        reference: order.reference,
        productId: order.productId,
        productName: product ? product.name : 'Result Checker PIN',
        email: order.email,
        phone: order.phone || '',
        profileCode: order.profileCode || '',
        pin: order.pin || '',
        serial: order.serial || '',
        portalUrl: product ? product.portalUrl : '',
        instructions: product ? product.instructions : '',
        imageUrl: order.imageUrl || (product ? product.imageUrl : ''),
        amount: order.amount / 100,
        date: order.createdAt,
        paidAt: order.paidAt || null,
        emailedAt: order.emailedAt || null,
        status: order.status,
        awaitingPin: awaitingPin,
        claimToken: order.claimToken,
        isJambEpin: Boolean(jambType),
        jambTypeKey: jambType ? jambType.key : null,
        jambTypeName: jambType ? jambType.typeName : '',
        portal: jambType ? 'jamb' : 'results'
    };
}

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['POST'])) {
        return;
    }

    await ensureSchema();
    await enforceRateLimit(
        'result-claim:' + getClientIp(req),
        RATE_LIMITS.resultClaim.limit,
        RATE_LIMITS.resultClaim.windowSeconds
    );

    const payload = await readJson(req, 16 * 1024);
    const reference = normalizeResultReference(payload.reference);
    const deviceId = normalizeDeviceId(payload.deviceId);

    const order = await getResultOrder(reference);
    if (!order) {
        throw new HttpError(404, 'Payment reference not found.');
    }
    if (order.deviceId !== deviceId) {
        throw new HttpError(403, 'This payment belongs to a different device.');
    }
    if (order.status === 'paid') {
        json(res, 200, await responseForOrder(order));
        return;
    }
    if (order.status !== 'pending') {
        throw new HttpError(409, 'This payment is no longer pending.');
    }
    if (!isPaystackConfigured()) {
        throw new HttpError(503, 'Payments are not configured.');
    }

    const transaction = await verifyTransaction(reference);
    if (!transaction || transaction.status !== 'success') {
        throw new HttpError(402, 'The payment has not been completed.');
    }
    if (String(transaction.reference || '').toUpperCase() !== reference) {
        throw new HttpError(400, 'Payment reference mismatch.');
    }
    if (Number(transaction.amount) !== order.amount) {
        throw new HttpError(400, 'Payment amount mismatch.');
    }
    if (String(transaction.currency || '').toUpperCase() !== order.currency) {
        throw new HttpError(400, 'Payment currency mismatch.');
    }

    const paidOrder = await markResultOrderPaid(reference);
    json(res, 200, await responseForOrder(paidOrder));
});
