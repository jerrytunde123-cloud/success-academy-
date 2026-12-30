const { handle, json, method } = require('../../http');
const { ensureSchema } = require('../../schema');
const { listProducts } = require('../../result-products');
const { getJambTypeByProductId } = require('../../jamb-epin');
const { JAMB_EPIN_PARENT_ID } = require('../../constants');

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['GET'])) {
        return;
    }
    await ensureSchema();

    const all = await listProducts({ includeActiveOnly: true });
    const jambTypes = all.filter(function (product) {
        return Boolean(getJambTypeByProductId(product.id));
    });
    let jambPrice = null;
    let jambAvailable = 0;
    jambTypes.forEach(function (product) {
        jambAvailable += product.available;
        if (jambPrice === null || product.price < jambPrice) {
            jambPrice = product.price;
        }
    });

    const products = [];
    all.forEach(function (product) {
        if (getJambTypeByProductId(product.id)) {
            return;
        }
        if (product.id === JAMB_EPIN_PARENT_ID) {
            const price = jambPrice !== null ? jambPrice : product.price;
            products.push(Object.assign({}, product, {
                price: price,
                priceKobo: price * 100,
                available: jambAvailable,
                jambPortal: true
            }));
            return;
        }
        products.push(product);
    });

    json(res, 200, { success: true, products: products });
});
