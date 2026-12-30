const { handle, json, method } = require('../../http');
const { ensureSchema } = require('../../schema');
const { getJambConfig } = require('../../jamb-epin');

module.exports = handle(async function (req, res) {
    if (!method(req, res, ['GET'])) {
        return;
    }
    await ensureSchema();
    const config = await getJambConfig();
    json(res, 200, Object.assign({ success: true }, config));
});
