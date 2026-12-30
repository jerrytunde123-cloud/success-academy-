const { handle, json, method, readJson, getClientIp, HttpError } = require('../../http');
const { ensureSchema } = require('../../schema');
const { text } = require('../../validate');
const { queryOne } = require('../../db');
const { parseOrder } = require('../../result-orders');
const { getJambTypeByProductId } = require('../../jamb-epin');
const { getProduct } = require('../../result-products');
const { enforceRateLimit } = require('../../rate-limit');
const { RATE_LIMITS, JAMB_EPIN_TYPES } = require('../../constants');

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['POST'])) {
        return;
    }

    await ensureSchema();
    await enforceRateLimit(
        'jamb-status:' + getClientIp(req),
        RATE_LIMITS.jambStatus.limit,
        RATE_LIMITS.jambStatus.windowSeconds
    );

    const payload = await readJson(req, 8 * 1024);
    const identifier = text(payload.identifier, 'identifier', { required: true, max: 64 });
    const normalized = identifier.toUpperCase();
    const placeholders = JAMB_EPIN_TYPES.map(function () { return '?'; }).join(', ');
    const row = await queryOne(
        'SELECT * FROM result_orders WHERE (reference = ? OR UPPER(profileCode) = ?) AND productId IN (' + placeholders + ") ORDER BY CASE WHEN status = 'paid' THEN 0 ELSE 1 END, createdAt DESC LIMIT 1",
        [normalized, normalized].concat(JAMB_EPIN_TYPES.map(function (type) { return type.productId; }))
    );
    if (!row) {
        throw new HttpError(404, 'Order not found. Check your Order ID or Profile Code.');
    }

    const order = parseOrder(row);
    const product = await getProduct(order.productId);
    const type = getJambTypeByProductId(order.productId);
    const awaitingPin = order.status === 'paid' && !order.pin;
    const result = {
        reference: order.reference,
        productId: order.productId,
        typeKey: type ? type.key : '',
        typeName: type ? type.typeName : (product ? product.name : 'JAMB ePIN'),
        amount: order.amount / 100,
        status: order.status,
        profileCode: order.profileCode || '',
        awaitingPin: awaitingPin
    };
    if (order.status === 'paid') {
        result.paidAt = order.paidAt;
        if (order.pin) {
            result.pin = order.pin;
            result.portalUrl = product ? product.portalUrl : '';
            result.instructions = product ? product.instructions : '';
            result.imageUrl = order.imageUrl || (product ? product.imageUrl : '');
        }
    }

    json(res, 200, { success: true, order: result });
});
