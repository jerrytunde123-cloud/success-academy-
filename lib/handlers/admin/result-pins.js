const { handle, json, method, readJson, getQuery, HttpError } = require('../../http');
const { ensureSchema } = require('../../schema');
const { requireAdmin } = require('../../auth');
const { normalizeId, normalizeNumericId, normalizeLimit, normalizeImageUrl, text } = require('../../validate');
const { deleteUnusedImages } = require('../../media');
const {
    listProducts,
    getProduct,
    normalizeProductUpdate,
    updateProduct
} = require('../../result-products');
const { addPins, listStock, setPinImage, deletePin } = require('../../result-pins');
const {
    listResultOrders,
    listAwaitingResultOrders,
    deleteResultOrder,
    assignResultOrderPin,
    fulfillPaidResultOrders,
    markResultOrderEmailed,
    normalizeResultReference
} = require('../../result-orders');
const { getJambConfig, getJambTypeByProductId, isJambEpinProductId } = require('../../jamb-epin');

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['GET', 'POST'])) {
        return;
    }
    if (!requireAdmin(req, res)) {
        return;
    }
    await ensureSchema();

    if (req.method === 'GET') {
        const queryParams = getQuery(req);
        if (queryParams.get('alerts') === '1') {
            const alerts = await listAwaitingResultOrders();
            json(res, 200, {
                success: true,
                alerts: alerts,
                counts: {
                    total: alerts.length,
                    jamb: alerts.filter(function (order) { return order.isJamb; }).length,
                    results: alerts.filter(function (order) { return !order.isJamb; }).length
                }
            });
            return;
        }
        const limit = normalizeLimit(queryParams.get('limit'), 500, 2000);
        const products = await listProducts();
        const stock = await listStock({ limit: limit });
        const orders = await listResultOrders(limit);
        const alerts = await listAwaitingResultOrders();
        const jambTypes = products.filter(function (product) {
            return Boolean(getJambTypeByProductId(product.id));
        });
        const jambTypeIds = new Set(jambTypes.map(function (product) { return product.id; }));
        const jamb = Object.assign({}, await getJambConfig({ includeInactive: true, admin: true, products: products }), {
            stock: stock.filter(function (item) { return jambTypeIds.has(item.productId); }),
            orders: orders.filter(function (order) { return jambTypeIds.has(order.productId); })
        });
        json(res, 200, {
            success: true,
            products: products.filter(function (product) { return !isJambEpinProductId(product.id); }),
            stock: stock.filter(function (item) { return !isJambEpinProductId(item.productId); }),
            orders: orders.filter(function (order) { return !isJambEpinProductId(order.productId); }),
            jamb: jamb,
            alerts: alerts
        });
        return;
    }

    const payload = await readJson(req, 128 * 1024);
    const action = text(payload.action, 'action', { required: true, max: 50 });

    if (action === 'saveProducts') {
        const updates = payload.products;
        if (!Array.isArray(updates) || updates.length === 0 || updates.length > 20) {
            throw new HttpError(400, 'Provide between 1 and 20 products.');
        }
        const removedImages = [];
        const products = [];
        for (const update of updates) {
            const normalized = normalizeProductUpdate(update);
            const previous = await getProduct(normalized.id);
            if (previous && previous.imageUrl && previous.imageUrl !== normalized.imageUrl) {
                removedImages.push(previous.imageUrl);
            }
            products.push(await updateProduct(normalized));
        }
        const warning = removedImages.length > 0 ? await deleteUnusedImages(removedImages) : '';
        json(res, 200, { success: true, products: products, warning: warning });
        return;
    }

    if (action === 'addPins') {
        const productId = normalizeId(payload.productId, 'productId');
        const product = await getProduct(productId);
        if (!product) {
            throw new HttpError(404, 'Result product not found.');
        }
        const result = await addPins({
            product: product,
            lines: text(payload.lines, 'lines', { required: true, max: 20000 }),
            batch: text(payload.batch, 'batch', { max: 100, defaultValue: '' }),
            imageUrl: normalizeImageUrl(payload.imageUrl, 'imageUrl', false)
        });
        const fulfilledOrders = await fulfillPaidResultOrders(product.id);
        fulfilledOrders.forEach(function (order) {
            order.productName = product.name;
        });
        json(res, 200, Object.assign({ success: true, fulfilledOrders: fulfilledOrders }, result));
        return;
    }

    if (action === 'updatePinImage') {
        const id = normalizeNumericId(payload.id, 'id');
        const imageUrl = normalizeImageUrl(payload.imageUrl, 'imageUrl', false);
        const pin = await setPinImage(id, imageUrl);
        json(res, 200, { success: true, pin: pin });
        return;
    }

    if (action === 'deletePin') {
        const id = normalizeNumericId(payload.id, 'id');
        if (!await deletePin(id)) {
            throw new HttpError(404, 'PIN not found.');
        }
        json(res, 200, { success: true });
        return;
    }

    if (action === 'deleteOrder') {
        const reference = normalizeResultReference(payload.reference);
        if (!await deleteResultOrder(reference)) {
            throw new HttpError(404, 'Order not found.');
        }
        json(res, 200, { success: true });
        return;
    }

    if (action === 'assignPin') {
        const reference = normalizeResultReference(payload.reference);
        let pinId = null;
        if (payload.pinId !== undefined && payload.pinId !== null && payload.pinId !== '') {
            pinId = normalizeNumericId(payload.pinId, 'pinId');
        }
        const manualPin = text(payload.pin, 'pin', { max: 100, defaultValue: '' });
        const manualSerial = text(payload.serial, 'serial', { max: 100, defaultValue: '' });
        const manualImageUrl = normalizeImageUrl(payload.imageUrl, 'imageUrl', false);
        const order = await assignResultOrderPin(reference, pinId, manualPin, manualSerial, manualImageUrl);
        json(res, 200, { success: true, order: order });
        return;
    }

    if (action === 'markEmailed') {
        const reference = normalizeResultReference(payload.reference);
        const order = await markResultOrderEmailed(reference);
        json(res, 200, { success: true, order: order });
        return;
    }

    throw new HttpError(400, 'Unknown action.');
});
