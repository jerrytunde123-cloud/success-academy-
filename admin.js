// Success Academy — admin dashboard logic.
const API_URL = '/api';
const MAX_UPLOAD_MB = 4;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

var exams = [];
var activeExam = null;
var activeTutorialExam = null;
var activeSubject = null;
var allNews = [];
var allEnquiries = [];
var currentReplyData = null;
var emailjsConfig = null;
var editingNewsImages = [];
var currentDeleteResolve = null;
var currentDeleteRequiresPhrase = false;
var resultData = null;
var materialData = null;

function $(id) { return document.getElementById(id); }

/* eslint-disable-next-line no-unused-vars */
async function withButtonLoading(button, loadingText, action) {
    if (!button || button.disabled) {
        return;
    }
    var originalContent = button.innerHTML;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = loadingText;
    try {
        return await action();
    } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        if (button.textContent === loadingText) {
            button.innerHTML = originalContent;
        }
    }
}

function confirmDeletion(title, description, requirePhrase) {
    if (currentDeleteResolve) {
        currentDeleteResolve(false);
    }
    currentDeleteRequiresPhrase = Boolean(requirePhrase);
    setText('delete-title', title);
    setText('delete-description', description);
    $('delete-phrase-area').style.display = currentDeleteRequiresPhrase ? 'block' : 'none';
    $('delete-phrase').value = '';
    $('confirm-delete').disabled = currentDeleteRequiresPhrase;
    $('delete-modal').style.display = 'flex';
    if (currentDeleteRequiresPhrase) {
        $('delete-phrase').focus();
    } else {
        $('cancel-delete').focus();
    }

    return new Promise(function (resolve) {
        currentDeleteResolve = resolve;
    });
}

function finishDeletion(confirmed) {
    if (!currentDeleteResolve) {
        return;
    }
    if (confirmed && currentDeleteRequiresPhrase && $('delete-phrase').value !== 'DELETE') {
        return;
    }
    var resolve = currentDeleteResolve;
    currentDeleteResolve = null;
    currentDeleteRequiresPhrase = false;
    $('delete-modal').style.display = 'none';
    $('delete-phrase').value = '';
    $('confirm-delete').disabled = false;
    resolve(confirmed);
}

$('delete-phrase').addEventListener('input', function () {
    $('confirm-delete').disabled = currentDeleteRequiresPhrase && $('delete-phrase').value !== 'DELETE';
});
$('cancel-delete').addEventListener('click', function () { finishDeletion(false); });
$('confirm-delete').addEventListener('click', function () { finishDeletion(true); });
$('delete-modal').addEventListener('click', function (event) {
    if (event.target === $('delete-modal')) {
        finishDeletion(false);
    }
});
document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
        finishDeletion(false);
    }
});

function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Turn URLs, www addresses, bare domains and email addresses inside plain
// text into safe, clickable links. The input is escaped first, so any HTML
// in the source text is always shown literally.
function linkify(value) {
    var source = String(value === undefined || value === null ? '' : value);
    var pattern = /((?:https?:\/\/|www\.)[^\s<>"']+|(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)|(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:com|ng|org|net|edu|gov|mil|int|io|co|me|ly|gg|ai|app|dev|info|biz|xyz|site|online|store|shop|pro|tv|club|africa|tech|link|live|news|blog|cloud|page|website|space|world|today|life|academy|school|name|mobi|travel|email)(?::\d+)?(?:\/[^\s<>"']*)?)/gi;
    var output = '';
    var lastIndex = 0;
    var match;

    function trimUrl(raw) {
        var trimmed = raw;
        while (trimmed.length > 0) {
            var lastChar = trimmed.charAt(trimmed.length - 1);
            if (/[.,;:!?\]}]/.test(lastChar)) {
                trimmed = trimmed.slice(0, -1);
                continue;
            }
            if (lastChar === ')') {
                var opens = (trimmed.match(/\(/g) || []).length;
                var closes = (trimmed.match(/\)/g) || []).length;
                if (closes > opens) {
                    trimmed = trimmed.slice(0, -1);
                    continue;
                }
            }
            break;
        }
        return trimmed;
    }

    while ((match = pattern.exec(source)) !== null) {
        var raw = match[0];
        var start = match.index;
        var trimmed = trimUrl(raw);
        if (!trimmed) {
            continue;
        }
        var previousChar = start > 0 ? source.charAt(start - 1) : '';
        var isEmail = trimmed.indexOf('@') !== -1 && !/^(?:https?:\/\/|www\.)/i.test(trimmed);
        if (!isEmail && previousChar === '@') {
            continue;
        }

        output += escapeHtml(source.slice(lastIndex, start));
        var href = trimmed;
        if (isEmail) {
            href = 'mailto:' + trimmed;
        } else if (!/^https?:\/\//i.test(href)) {
            href = 'https://' + href;
        }
        output += '<a class="auto-link" href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(trimmed) + '</a>';
        lastIndex = start + trimmed.length;
        if (lastIndex < pattern.lastIndex) {
            pattern.lastIndex = lastIndex;
        }
    }

    return output + escapeHtml(source.slice(lastIndex));
}

async function api(path, options) {
    var opts = options || {};
    var config = { method: opts.method || 'GET', cache: 'no-store', credentials: 'same-origin', headers: {} };
    if (opts.body !== undefined) { config.headers['Content-Type'] = 'application/json'; config.body = JSON.stringify(opts.body); }
    var response = await fetch(API_URL + path, config);
    var data = {};
    try { data = await response.json(); } catch (_err) { data = {}; }
    if (!response.ok) {
        if (response.status === 401) { showLoginScreen(); }
        var error = new Error(data.error || 'Request failed. Please try again.');
        error.status = response.status;
        throw error;
    }
    return data;
}

async function loadEmailJSConfig() {
    emailjsConfig = null;
    try {
        var config = await api('/admin/emailjs');
        if (!config.enabled || !config.publicKey || !config.serviceId || !config.templateId) {
            return;
        }
        emailjsConfig = config;
        if (window.emailjs && typeof window.emailjs.init === 'function') {
            window.emailjs.init({
                publicKey: config.publicKey,
                // EmailJS allows one request per second; stay inside that limit.
                limitRate: { id: 'sa-admin-reply', throttle: 1000 }
            });
        }
    } catch (_err) {
        emailjsConfig = null;
    }
}

function showLoginScreen() {
    $('login-screen').style.display = 'block';
    $('dashboard').style.display = 'none';
    $('login-error').style.display = 'none';
    $('admin-password').value = '';
}

function showDashboard() {
    $('login-screen').style.display = 'none';
    $('dashboard').style.display = 'block';
}

function setText(id, value) { var el = $(id); if (el) {el.innerText = value;} }

function showCleanupWarning(result) {
    if (result && result.warning) {
        alert(result.warning);
    }
}

// ── JAMB novel prices ──────────────────────────────────────────────────────

function formatNaira(value) {
    var amount = Number(value);
    if (!Number.isFinite(amount)) {return '';}
    return '₦' + amount.toLocaleString('en-NG', { maximumFractionDigits: 2 });
}

function setMaterialsStatus(message, tone) {
    var status = $('materials-status');
    if (!status) {return;}
    status.textContent = message || '';
    status.className = 'status-msg' + (tone ? ' is-' + tone : '');
}

function materialFallbackCover(title) {
    var fallback = document.createElement('div');
    fallback.className = 'material-cover-fallback';
    fallback.textContent = String(title || 'J').trim().slice(0, 2).toUpperCase() || 'J';
    return fallback;
}

function renderMaterials(data) {
    materialData = data || { materials: [] };
    var list = $('materials-list');
    if (!list) {return;}
    list.innerHTML = '';
    setMaterialsStatus('');

    if (materialData.sourceAvailable === false) {
        setMaterialsStatus(
            'The live materials catalogue could not be reached' +
            (materialData.sourceError ? ' (' + materialData.sourceError + ')' : '') +
            '. Saved price overrides are still shown below.',
            'warning'
        );
    }

    var materials = Array.isArray(materialData.materials) ? materialData.materials : [];
    if (materials.length === 0) {
        var empty = document.createElement('div');
        empty.className = 'materials-empty';
        empty.textContent = 'No JAMB novels found yet. Add or publish novels in the materials catalogue, then refresh.';
        list.appendChild(empty);
        return;
    }

    materials.forEach(function (material) {
        var row = document.createElement('article');
        row.className = 'material-row';

        var head = document.createElement('div');
        head.className = 'material-head';

        var title = material.title || 'Untitled material';
        if (material.coverImage) {
            var cover = document.createElement('img');
            cover.className = 'material-cover';
            cover.src = material.coverImage;
            cover.alt = title + ' cover';
            cover.loading = 'lazy';
            cover.onerror = function () {
                this.onerror = null;
                if (this.parentNode) {this.parentNode.replaceChild(materialFallbackCover(title), this);}
            };
            head.appendChild(cover);
        } else {
            head.appendChild(materialFallbackCover(title));
        }

        var info = document.createElement('div');
        info.className = 'material-info';

        var titleEl = document.createElement('div');
        titleEl.className = 'material-title';
        titleEl.textContent = title;
        info.appendChild(titleEl);

        var metaParts = [];
        if (material.category) {metaParts.push(material.category);}
        if (material.subject) {metaParts.push(material.subject);}
        if (material.sourcePrice !== null && material.sourcePrice !== undefined) {
            metaParts.push('Source ' + formatNaira(material.sourcePrice));
        }
        var meta = document.createElement('div');
        meta.className = 'material-meta';
        meta.textContent = metaParts.join(' • ') || 'JAMB collection';
        info.appendChild(meta);

        var badges = document.createElement('div');
        badges.className = 'material-badges';
        var badge = document.createElement('span');
        badge.className = 'badge ' + (material.hasOverride ? 'badge-custom' : 'badge-source');
        badge.textContent = material.hasOverride ? 'Custom price' : 'Source price';
        badges.appendChild(badge);
        if (material.active === false) {
            var inactive = document.createElement('span');
            inactive.className = 'badge badge-warn';
            inactive.textContent = 'Inactive';
            badges.appendChild(inactive);
        }
        info.appendChild(badges);

        head.appendChild(info);
        row.appendChild(head);

        var controls = document.createElement('div');
        controls.className = 'material-controls';

        var field = document.createElement('div');
        field.className = 'material-price-field';
        var inputId = 'material-price-' + resultKey(material.id);
        var label = document.createElement('label');
        label.setAttribute('for', inputId);
        label.textContent = 'Price (₦)';
        var input = document.createElement('input');
        input.type = 'number';
        input.id = inputId;
        input.min = '0';
        input.step = '1';
        input.inputMode = 'decimal';
        input.value = String(Number(material.price) || 0);
        input.setAttribute('aria-label', 'Price in naira for ' + title);
        field.appendChild(label);
        field.appendChild(input);
        controls.appendChild(field);

        var actions = document.createElement('div');
        actions.className = 'material-actions';

        var saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'save-btn small';
        saveBtn.textContent = 'Save';
        saveBtn.addEventListener('click', function () {
            withButtonLoading(saveBtn, 'Saving...', function () {
                return saveMaterialPrice(material, input.value);
            });
        });
        actions.appendChild(saveBtn);

        if (material.hasOverride) {
            var resetBtn = document.createElement('button');
            resetBtn.type = 'button';
            resetBtn.className = 'save-btn small ghost';
            resetBtn.textContent = 'Use source';
            resetBtn.addEventListener('click', function () {
                withButtonLoading(resetBtn, 'Resetting...', function () {
                    return resetMaterialPrice(material);
                });
            });
            actions.appendChild(resetBtn);
        }

        controls.appendChild(actions);
        row.appendChild(controls);
        list.appendChild(row);
    });
}

async function loadMaterialsData() {
    var list = $('materials-list');
    if (!list) {return;}
    if (!list.children.length) {setMaterialsStatus('Loading novels...');}
    try {
        var data = await api('/admin/materials');
        renderMaterials(data);
    } catch (err) {
        setMaterialsStatus(err.message || 'Could not load JAMB novels.', 'error');
    }
}
window.loadMaterialsData = loadMaterialsData;

async function saveMaterialPrice(material, rawValue) {
    var price = Number(rawValue);
    if (!Number.isFinite(price) || !Number.isInteger(price) || price < 0) {
        setMaterialsStatus('Enter a whole naira amount of 0 or more.', 'error');
        return;
    }
    try {
        await api('/admin/materials', {
            method: 'POST',
            body: { prices: [{ id: material.id, title: String(material.title || '').slice(0, 300), price: price }] }
        });
        await loadMaterialsData();
        setMaterialsStatus('Saved. "' + (material.title || 'Novel') + '" now sells for ' + formatNaira(price) + '.', 'success');
    } catch (err) {
        setMaterialsStatus(err.message || 'Could not save the price.', 'error');
    }
}

async function resetMaterialPrice(material) {
    try {
        await api('/admin/materials', {
            method: 'POST',
            body: { action: 'resetPrice', id: material.id }
        });
        await loadMaterialsData();
        setMaterialsStatus('Reset "' + (material.title || 'Novel') + '" to the source catalogue price.', 'success');
    } catch (err) {
        setMaterialsStatus(err.message || 'Could not reset the price.', 'error');
    }
}

// ── Result PIN products, stock and orders ──────────────────────────────────

function resultKey(id) {
    return String(id).replace(/[^A-Za-z0-9_-]/g, '_');
}

function setResultSettingsStatus(message, tone) {
    var el = $('result-settings-status');
    if (!el) {return;}
    el.textContent = message || '';
    el.className = 'status-msg' + (tone ? ' is-' + tone : '');
}

function setResultImageStatus(product, message, tone) {
    var el = $('result-image-status-' + resultKey(product.id));
    if (!el) {return;}
    el.textContent = message || '';
    el.className = 'status-msg result-image-status' + (tone ? ' is-' + tone : '');
}

function resultProductUpdate(product, overrides) {
    var key = resultKey(product.id);
    var priceEl = $('result-price-' + key);
    var activeEl = $('result-active-' + key);
    var update = {
        id: product.id,
        price: priceEl ? Number(priceEl.value) : Number(product.price),
        active: activeEl ? activeEl.checked : Boolean(product.active),
        // Kept from the loaded product so saving this screen never erases
        // settings that are hidden from the simplified form.
        cost: product.cost,
        portalUrl: product.portalUrl,
        instructions: product.instructions,
        imageUrl: product.imageUrl || ''
    };
    if (overrides) {
        Object.keys(overrides).forEach(function (name) { update[name] = overrides[name]; });
    }
    return update;
}

function renderResultSettings(products) {
    var container = $('result-products-form');
    if (!container) {return;}
    container.innerHTML = '';

    (products || []).forEach(function (product) {
        var key = resultKey(product.id);
        var box = document.createElement('div');
        box.className = 'upload-box';
        box.setAttribute('data-product-id', product.id);

        var heading = document.createElement('h4');
        heading.textContent = product.name + ' — ' + Number(product.available) + ' available, ' + Number(product.sold) + ' sold';
        box.appendChild(heading);

        var row = document.createElement('div');
        row.className = 'row';
        row.innerHTML =
            '<label style="width:120px;" for="result-price-' + key + '">Price (₦):</label>' +
            '<input type="number" min="0" step="1" style="width:auto;" id="result-price-' + key + '" value="' + Number(product.price) + '">' +
            '<label><input type="checkbox" id="result-active-' + key + '"' + (product.active ? ' checked' : '') + '> Enabled</label>';
        box.appendChild(row);

        var imageBox = document.createElement('div');
        imageBox.className = 'result-image-box';

        var imageTitle = document.createElement('h5');
        imageTitle.innerHTML = '<i class="fas fa-image"></i> PIN Image (optional)';
        imageBox.appendChild(imageTitle);

        var preview = document.createElement('div');
        preview.className = 'result-image-preview';
        if (product.imageUrl) {
            var img = document.createElement('img');
            img.src = product.imageUrl;
            img.alt = product.name + ' PIN image';
            preview.appendChild(img);
        } else {
            var empty = document.createElement('span');
            empty.textContent = 'No image uploaded';
            preview.appendChild(empty);
        }
        imageBox.appendChild(preview);

        var controls = document.createElement('div');
        controls.className = 'result-image-controls';

        var fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*';
        fileInput.id = 'result-image-file-' + key;
        fileInput.setAttribute('aria-label', 'Choose PIN image for ' + product.name);
        controls.appendChild(fileInput);

        var uploadBtn = document.createElement('button');
        uploadBtn.type = 'button';
        uploadBtn.className = 'save-btn small';
        uploadBtn.innerHTML = '<i class="fas fa-upload"></i> ' + (product.imageUrl ? 'Replace Image' : 'Upload Image');
        uploadBtn.addEventListener('click', function () {
            withButtonLoading(uploadBtn, 'Uploading...', function () {
                return uploadResultProductImage(product, fileInput);
            });
        });
        controls.appendChild(uploadBtn);

        if (product.imageUrl) {
            var removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'save-btn small ghost';
            removeBtn.textContent = 'Remove Image';
            removeBtn.addEventListener('click', function () {
                withButtonLoading(removeBtn, 'Removing...', function () {
                    return removeResultProductImage(product);
                });
            });
            controls.appendChild(removeBtn);
        }

        imageBox.appendChild(controls);

        var hint = document.createElement('p');
        hint.className = 'result-image-hint';
        hint.textContent = 'Shown with the PIN after purchase and in the receipt email. JPG, PNG, WebP or GIF, max ' + MAX_UPLOAD_MB + ' MB.';
        imageBox.appendChild(hint);

        var imageStatus = document.createElement('p');
        imageStatus.id = 'result-image-status-' + key;
        imageStatus.className = 'status-msg result-image-status';
        imageStatus.setAttribute('role', 'status');
        imageStatus.setAttribute('aria-live', 'polite');
        imageBox.appendChild(imageStatus);

        box.appendChild(imageBox);
        container.appendChild(box);
    });
}

async function saveResultProduct(product, overrides) {
    var data = await api('/admin/result-pins', {
        method: 'POST',
        body: { action: 'saveProducts', products: [resultProductUpdate(product, overrides)] }
    });
    var saved = (data.products && data.products[0]) || product;
    resultData.products = (resultData.products || []).map(function (item) {
        return item.id === product.id ? saved : item;
    });
    renderResultSettings(resultData.products);
    showCleanupWarning(data);
    return saved;
}

async function uploadResultProductImage(product, input) {
    var file = input && input.files && input.files[0];
    if (!file) {
        setResultImageStatus(product, 'Select an image for ' + product.name + ' first.', 'error');
        return;
    }
    try {
        var imageUrl = await uploadFileToR2(file);
        await saveResultProduct(product, { imageUrl: imageUrl });
        setResultImageStatus(product, 'PIN image uploaded. Buyers will see it with their PIN.', 'success');
    } catch (err) {
        setResultImageStatus(product, err.message || 'Could not upload the PIN image.', 'error');
    }
}

async function removeResultProductImage(product) {
    var confirmed = await confirmDeletion(
        'Remove PIN image for ' + product.name + '?',
        'Buyers will see only the PIN text after purchase until you upload another image.',
        false
    );
    if (!confirmed) {
        return;
    }
    try {
        await saveResultProduct(product, { imageUrl: '' });
        setResultImageStatus(product, 'PIN image removed.', 'success');
    } catch (err) {
        setResultImageStatus(product, err.message || 'Could not remove the PIN image.', 'error');
    }
}

function renderResultOrders(orders) {
    var body = $('result-orders-body');
    if (!body) {return;}
    body.innerHTML = '';
    if (!orders || orders.length === 0) {
        body.innerHTML = '<tr><td colspan="7">No result PIN orders yet.</td></tr>';
        return;
    }
    orders.forEach(function (order) {
        var row = document.createElement('tr');
        var pending = order.status === 'pending';
        row.innerHTML =
            '<td>' + escapeHtml(String(order.createdAt).slice(0, 10)) + '</td>' +
            '<td>' + escapeHtml(order.reference) + '</td>' +
            '<td>' + escapeHtml(order.productName || order.productId) + '</td>' +
            '<td>₦' + Number(order.amount / 100).toLocaleString() + '</td>' +
            '<td>' + escapeHtml(order.status) + '</td>' +
            '<td>' + escapeHtml(order.email) + '</td>' +
            '<td>' + (pending
                ? '<button type="button" class="danger-btn" disabled title="Pending orders cannot be deleted">Delete</button>'
                : '<button type="button" class="danger-btn" onclick="withButtonLoading(this, \'Deleting...\', () => deleteResultOrder(\'' + escapeHtml(order.reference) + '\'))">Delete</button>') + '</td>';
        body.appendChild(row);
    });
}

function setJambStatus(message, tone) {
    var el = $('jamb-status');
    if (!el) {return;}
    el.textContent = message || '';
    el.className = 'status-msg' + (tone ? ' is-' + tone : '');
}

function renderJambPrices(types) {
    var container = $('jamb-prices-form');
    if (!container) {return;}
    container.innerHTML = '';
    (types || []).forEach(function (type) {
        var key = resultKey(type.key);
        var box = document.createElement('div');
        box.className = 'upload-box';

        var row = document.createElement('div');
        row.className = 'jamb-price-row';
        row.innerHTML =
            '<label for="jamb-price-' + key + '">' + escapeHtml(type.typeName) + '</label>' +
            '<input type="number" min="0" step="1" id="jamb-price-' + key + '" value="' + Number(type.price) + '">' +
            '<label class="jamb-active-label"><input type="checkbox" id="jamb-active-' + key + '"' + (type.active ? ' checked' : '') + '> Enabled</label>';
        box.appendChild(row);

        var imageBox = document.createElement('div');
        imageBox.className = 'result-image-box';
        var imageTitle = document.createElement('h5');
        imageTitle.innerHTML = '<i class="fas fa-image"></i> PIN Image for ' + escapeHtml(type.typeName) + ' (optional)';
        imageBox.appendChild(imageTitle);

        var preview = document.createElement('div');
        preview.className = 'result-image-preview';
        if (type.imageUrl) {
            var img = document.createElement('img');
            img.src = type.imageUrl;
            img.alt = type.typeName + ' PIN image';
            preview.appendChild(img);
        } else {
            var empty = document.createElement('span');
            empty.textContent = 'No image uploaded';
            preview.appendChild(empty);
        }
        imageBox.appendChild(preview);

        var controls = document.createElement('div');
        controls.className = 'result-image-controls';
        var fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*';
        fileInput.id = 'jamb-image-file-' + key;
        fileInput.setAttribute('aria-label', 'Choose PIN image for ' + type.typeName);
        controls.appendChild(fileInput);

        var uploadBtn = document.createElement('button');
        uploadBtn.type = 'button';
        uploadBtn.className = 'save-btn small';
        uploadBtn.innerHTML = '<i class="fas fa-upload"></i> ' + (type.imageUrl ? 'Replace Image' : 'Upload Image');
        uploadBtn.addEventListener('click', function () {
            withButtonLoading(uploadBtn, 'Uploading...', function () {
                return uploadJambTypeImage(type, fileInput);
            });
        });
        controls.appendChild(uploadBtn);

        if (type.imageUrl) {
            var removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'save-btn small ghost';
            removeBtn.textContent = 'Remove Image';
            removeBtn.addEventListener('click', function () {
                withButtonLoading(removeBtn, 'Removing...', function () {
                    return removeJambTypeImage(type);
                });
            });
            controls.appendChild(removeBtn);
        }
        imageBox.appendChild(controls);

        var hint = document.createElement('p');
        hint.className = 'result-image-hint';
        hint.textContent = 'Shown with the JAMB PIN after purchase and included in the automatic receipt email. JPG, PNG, WebP or GIF, max ' + MAX_UPLOAD_MB + ' MB.';
        imageBox.appendChild(hint);

        var imageStatus = document.createElement('p');
        imageStatus.id = 'jamb-image-status-' + key;
        imageStatus.className = 'status-msg result-image-status';
        imageStatus.setAttribute('role', 'status');
        imageStatus.setAttribute('aria-live', 'polite');
        imageBox.appendChild(imageStatus);

        box.appendChild(imageBox);
        container.appendChild(box);
    });
}

function jambProductUpdates(overrides) {
    var types = (resultData && resultData.jamb && resultData.jamb.types) || [];
    return types.map(function (type) {
        var key = resultKey(type.key);
        var priceEl = $('jamb-price-' + key);
        var activeEl = $('jamb-active-' + key);
        var price = priceEl ? Number(priceEl.value) : Number(type.price);
        if (!Number.isInteger(price) || price < 0) {
            throw new Error('Enter a whole naira price of 0 or more for ' + type.typeName + '.');
        }
        var update = {
            id: type.productId,
            price: price,
            cost: type.cost,
            portalUrl: type.portalUrl,
            instructions: type.instructions,
            imageUrl: type.imageUrl || '',
            active: activeEl ? activeEl.checked : Boolean(type.active)
        };
        if (overrides && overrides[type.productId]) {
            update = Object.assign(update, overrides[type.productId]);
        }
        return update;
    });
}

async function uploadJambTypeImage(type, input) {
    var file = input && input.files && input.files[0];
    if (!file) {
        setJambStatus('Select an image for ' + type.typeName + ' first.', 'error');
        return;
    }
    try {
        var imageUrl = await uploadFileToR2(file);
        var overrides = {};
        overrides[type.productId] = { imageUrl: imageUrl };
        var updates = jambProductUpdates(overrides);
        await api('/admin/result-pins', { method: 'POST', body: { action: 'saveProducts', products: updates } });
        await loadResultData();
        setJambStatus('PIN image uploaded for ' + type.typeName + '. Buyers will see it on screen and in their email.', 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not upload the PIN image.', 'error');
    }
}

async function removeJambTypeImage(type) {
    var confirmed = await confirmDeletion(
        'Remove PIN image for ' + type.typeName + '?',
        'Buyers will only see the PIN text until you upload another image.',
        false
    );
    if (!confirmed) {return;}
    try {
        var overrides = {};
        overrides[type.productId] = { imageUrl: '' };
        var updates = jambProductUpdates(overrides);
        await api('/admin/result-pins', { method: 'POST', body: { action: 'saveProducts', products: updates } });
        await loadResultData();
        setJambStatus('PIN image removed for ' + type.typeName + '.', 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not remove the PIN image.', 'error');
    }
}

function renderJambInventory(stock, types) {
    var body = $('jamb-inventory-body');
    if (!body) {return;}
    body.innerHTML = '';
    if (!stock || stock.length === 0) {
        body.innerHTML = '<tr><td colspan="4">No JAMB ePINs in stock yet.</td></tr>';
        return;
    }
    var typeNames = {};
    (types || []).forEach(function (type) { typeNames[type.productId] = type.typeName; });
    stock.forEach(function (item) {
        var status = item.status === 'available' ? 'Available'
            : item.status === 'sold' ? 'Used'
                : item.status === 'reserved' ? 'Reserved' : item.status;
        var row = document.createElement('tr');
        var action = item.status === 'available'
            ? '<button type="button" class="danger-btn" onclick="withButtonLoading(this, \'Deleting...\', () => deleteJambPin(' + Number(item.id) + '))">Delete</button>'
            : '';
        row.innerHTML =
            '<td><strong>' + escapeHtml(item.pin) + '</strong></td>' +
            '<td>' + escapeHtml(typeNames[item.productId] || item.productName || item.productId) + '</td>' +
            '<td>' + escapeHtml(status) + '</td>' +
            '<td>' + action + '</td>';
        body.appendChild(row);
    });
}

function renderJambOrders(orders, types, stock) {
    var body = $('jamb-orders-body');
    if (!body) {return;}
    body.innerHTML = '';
    if (!orders || orders.length === 0) {
        body.innerHTML = '<tr><td colspan="8">No JAMB ePIN orders yet.</td></tr>';
        return;
    }
    var typeNames = {};
    (types || []).forEach(function (type) { typeNames[type.productId] = type.typeName; });
    orders.forEach(function (order) {
        var row = document.createElement('tr');
        var typeName = typeNames[order.productId] || order.productName || order.productId;
        var customer = [order.email, order.phone].filter(Boolean).join(' • ');
        var actionHtml = '';
        if (order.status === 'pending') {
            var available = (stock || []).filter(function (item) {
                return item.productId === order.productId && item.status === 'available';
            });
            var options = '<option value="">Reserved PIN' + (order.pin ? ' (' + escapeHtml(order.pin) + ')' : ' (auto)') + '</option>';
            available.forEach(function (item) {
                options += '<option value="' + Number(item.id) + '">' + escapeHtml(item.pin) + '</option>';
            });
            actionHtml =
                '<div class="jamb-assign-box">' +
                '<select id="jamb-assign-' + escapeHtml(order.reference) + '" aria-label="PIN for ' + escapeHtml(order.reference) + '">' + options + '</select>' +
                '<button type="button" class="save-btn small" onclick="withButtonLoading(this, \'Assigning...\', () => assignJambOrderPin(\'' + escapeHtml(order.reference) + '\'))">Assign PIN</button>' +
                '</div>';
        } else {
            var deleteButton = '<button type="button" class="danger-btn" onclick="withButtonLoading(this, \'Deleting...\', () => deleteJambOrder(\'' + escapeHtml(order.reference) + '\'))">Delete</button>';
            if (order.status === 'paid') {
                actionHtml = '<strong style="color:green;">' + escapeHtml(order.pin || '') + '</strong> ' + deleteButton;
            } else {
                actionHtml = escapeHtml(order.status) + ' ' + deleteButton;
            }
        }
        row.innerHTML =
            '<td>' + escapeHtml(String(order.createdAt || '').replace('T', ' ').slice(0, 16)) + '</td>' +
            '<td>' + escapeHtml(order.reference) + '</td>' +
            '<td>' + escapeHtml(typeName) + '</td>' +
            '<td>' + escapeHtml(customer) + '</td>' +
            '<td>' + escapeHtml(order.profileCode || '') + '</td>' +
            '<td>₦' + Number((Number(order.amount) || 0) / 100).toLocaleString() + '</td>' +
            '<td>' + escapeHtml(order.status) + '</td>' +
            '<td>' + actionHtml + '</td>';
        body.appendChild(row);
    });
}

function renderJambEpin(jamb) {
    var data = jamb || { types: [], stock: [], orders: [] };
    var types = Array.isArray(data.types) ? data.types : [];
    var stock = Array.isArray(data.stock) ? data.stock : [];
    var orders = Array.isArray(data.orders) ? data.orders : [];
    renderJambPrices(types);
    renderJambInventory(stock, types);
    renderJambOrders(orders, types, stock);

    var select = $('jamb-inv-product');
    if (select) {
        var previous = select.value;
        select.innerHTML = '<option value="">-- Select PIN Type --</option>';
        types.forEach(function (type) {
            var option = document.createElement('option');
            option.value = type.productId;
            option.textContent = type.typeName + ' (' + Number(type.available) + ' available)';
            select.appendChild(option);
        });
        if (previous) {select.value = previous;}
    }
}

window.saveJambEpinPrices = async function () {
    try {
        var updates = jambProductUpdates();
        if (updates.length === 0) {return;}
        await api('/admin/result-pins', { method: 'POST', body: { action: 'saveProducts', products: updates } });
        await loadResultData();
        setJambStatus('JAMB ePIN prices and availability saved.', 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not save JAMB ePIN prices.', 'error');
    }
};

window.addJambEpinPins = async function () {
    var productId = $('jamb-inv-product').value;
    var lines = $('jamb-inv-lines').value;
    if (!productId) {alert('Select a PIN type first.'); return;}
    if (!lines.trim()) {alert('Enter at least one PIN.'); return;}
    try {
        var data = await api('/admin/result-pins', {
            method: 'POST',
            body: { action: 'addPins', productId: productId, lines: lines }
        });
        var message = 'Added ' + data.added + ' PIN(s).';
        if (data.skipped) {message += ' Skipped ' + data.skipped + ' duplicate(s).';}
        $('jamb-inv-lines').value = '';
        await loadResultData();
        setJambStatus(message, 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not add PINs.', 'error');
    }
};

window.assignJambOrderPin = async function (reference) {
    var select = $('jamb-assign-' + reference);
    var pinId = select && select.value ? Number(select.value) : null;
    try {
        await api('/admin/result-pins', {
            method: 'POST',
            body: { action: 'assignPin', reference: reference, pinId: pinId }
        });
        await loadResultData();
        setJambStatus('PIN assigned to order ' + reference + '.', 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not assign a PIN.', 'error');
    }
};

window.deleteJambOrder = async function (reference) {
    var confirmed = await confirmDeletion('Delete this order?', 'The sold PIN record stays in stock history.', false);
    if (!confirmed) {return;}
    try {
        await api('/admin/result-pins', { method: 'POST', body: { action: 'deleteOrder', reference: reference } });
        await loadResultData();
        setJambStatus('Order deleted.', 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not delete the order.', 'error');
    }
};

window.deleteJambPin = async function (id) {
    var confirmed = await confirmDeletion('Delete this PIN?', 'Only unused PINs can be deleted.', false);
    if (!confirmed) {return;}
    try {
        await api('/admin/result-pins', { method: 'POST', body: { action: 'deletePin', id: id } });
        await loadResultData();
        setJambStatus('PIN deleted.', 'success');
    } catch (err) {
        setJambStatus(err.message || 'Could not delete the PIN.', 'error');
    }
};

async function loadResultData() {
    try {
        resultData = await api('/admin/result-pins');
        renderResultSettings(resultData.products);
        renderResultOrders(resultData.orders);
        renderJambEpin(resultData.jamb);

        var select = $('result-stock-product');
        if (select) {
            var previous = select.value;
            select.innerHTML = '<option value="">-- Select Product --</option>';
            (resultData.products || []).forEach(function (product) {
                select.innerHTML += '<option value="' + escapeHtml(product.id) + '">' + escapeHtml(product.name) + '</option>';
            });
            if (previous) {select.value = previous;}
        }
        setResultSettingsStatus('');
    } catch (err) {
        setResultSettingsStatus(err.message, 'error');
        setJambStatus(err.message, 'error');
    }
}

window.saveResultProducts = async function () {
    var products = (resultData && resultData.products) || [];
    var updates = products.map(function (product) {
        return resultProductUpdate(product);
    });
    if (updates.length === 0) {return;}
    try {
        var data = await api('/admin/result-pins', { method: 'POST', body: { action: 'saveProducts', products: updates } });
        resultData.products = data.products;
        renderResultSettings(data.products);
        showCleanupWarning(data);
        setResultSettingsStatus('Prices and settings saved.', 'success');
    } catch (err) {
        setResultSettingsStatus(err.message, 'error');
    }
};

window.addResultPins = async function () {
    var productId = $('result-stock-product').value;
    var lines = $('result-stock-lines').value;
    if (!productId) {return alert('Select a product first.');}
    if (!lines.trim()) {return alert('Enter at least one PIN or token.');}
    try {
        var data = await api('/admin/result-pins', {
            method: 'POST',
            body: { action: 'addPins', productId: productId, lines: lines }
        });
        var message = 'Added ' + data.added + ' PIN(s).';
        if (data.skipped) {message += ' Skipped ' + data.skipped + ' duplicate(s).';}
        $('result-stock-lines').value = '';
        setText('result-add-status', message);
        await loadResultData();
    } catch (err) {
        setText('result-add-status', err.message);
    }
};

window.deleteResultOrder = async function (reference) {
    var confirmed = await confirmDeletion('Delete this order?', 'The sold PIN record stays in stock history.', false);
    if (!confirmed) {return;}
    try {
        await api('/admin/result-pins', { method: 'POST', body: { action: 'deleteOrder', reference: reference } });
        await loadResultData();
    } catch (err) {
        alert(err.message);
    }
};

window.checkPassword = async function () {
    var password = $('admin-password').value;
    var errorEl = $('login-error');
    var button = document.querySelector('#login-screen .save-btn');
    if (!password) { errorEl.innerText = 'Enter your admin password.'; errorEl.style.display = 'block'; return; }
    errorEl.style.display = 'none';
    button.disabled = true; button.setAttribute('aria-busy', 'true'); button.innerText = 'Logging in...';
    try {
        await api('/admin/login', { method: 'POST', body: { password: password } });
        showDashboard();
        await initDashboard();
    } catch (err) {
        errorEl.innerText = err.message || 'Incorrect Password!';
        errorEl.style.display = 'block';
    } finally {
        button.disabled = false; button.removeAttribute('aria-busy'); button.innerText = 'Login';
    }
};

window.logout = async function () {
    try {
        await api('/admin/logout', { method: 'POST' });
    } catch (_err) {
        // The local session is discarded even if the server session already expired.
    }
    activeExam = null; activeSubject = null; exams = [];
    showLoginScreen();
};

window.switchTab = async function (tabId, event) {
    document.querySelectorAll('.tab').forEach(function (tab) { tab.classList.remove('active'); });
    document.querySelectorAll('.section').forEach(function (section) { section.classList.remove('active'); });
    if (event && event.target) {event.target.classList.add('active');}
    var target = $('tab-' + tabId);
    if (target) {
        target.classList.add('active');
    }

    if (tabId === 'enquiries') { await loadEnquiries(); }
    if (tabId === 'materials') { await loadMaterialsData(); }
    if (tabId === 'results') { await loadResultData(); }
    if (tabId === 'jamb-epin') { await loadResultData(); }
    if (tabId === 'pins') { await loadPinHistory(); }
    if (tabId === 'orders') { await loadOrders(); }
    if (tabId === 'news') { await loadNews(); }
};

async function initDashboard() {
    await loadEmailJSConfig();
    await initDashboardStats();

    var select = $('exam-select');
    select.innerHTML = '<option value="">-- Select Exam --</option>';
    try {
        exams = await api('/admin/exams');
        exams.forEach(function (exam) { select.innerHTML += '<option value="' + escapeHtml(exam.id) + '">' + escapeHtml(exam.name) + '</option>'; });
        var tutorialSelect = $('tutorial-exam-select');
        tutorialSelect.innerHTML = '<option value="">-- Select Exam --</option>';
        exams.forEach(function (exam) { tutorialSelect.innerHTML += '<option value="' + escapeHtml(exam.id) + '">' + escapeHtml(exam.name) + '</option>'; });
        var manualSelect = $('manual-exam-select');
        manualSelect.innerHTML = '';
        exams.forEach(function (exam) { manualSelect.innerHTML += '<option value="' + escapeHtml(exam.id) + '">' + escapeHtml(exam.name) + '</option>'; });
        window.loadManualSubjects();
    } catch (err) { select.innerHTML = '<option value="">-- Could not load exams --</option>'; alert(err.message); }
}

async function initDashboardStats() {
    try {
        var stats = await api('/admin/stats');
        setText('stat-today', stats.todayVisitors);
        setText('stat-total', stats.totalVisitors);
        setText('stat-pins', stats.totalPinsSold);
        setText('stats-error', '');
    } catch (err) {
        setText('stat-today', 'N/A');
        setText('stat-total', 'N/A');
        setText('stat-pins', 'N/A');
        setText('stats-error', 'Statistics could not be loaded: ' + err.message);
    }
}

window.loadExamConfig = async function () {
    var id = $('exam-select').value;
    if (!id) { $('config-area').style.display = 'none'; $('content-area').style.display = 'none'; return; }
    try { activeExam = await api('/admin/exams?id=' + encodeURIComponent(id)); } catch (err) { alert(err.message); return; }
    activeSubject = null;
    $('config-area').style.display = 'block';
    $('content-area').style.display = 'block';
    setText('config-name', activeExam.name);
    $('price-per-subject').value = activeExam.prices.per_subject;
    $('allow-per-subject').checked = activeExam.allow.per_subject;
    $('price-per-dept').value = activeExam.prices.per_dept;
    $('allow-per-dept').checked = activeExam.allow.per_dept;
    $('price-all-subjects').value = activeExam.prices.all_subjects;
    $('allow-all').checked = activeExam.allow.all_subjects;

    var subSelect = $('subject-select');
    subSelect.innerHTML = '';
    activeExam.subjects.forEach(function (sub) { subSelect.innerHTML += '<option value="' + escapeHtml(sub.name) + '">' + escapeHtml(sub.name) + '</option>'; });
    if (activeExam.subjects.length > 0) {window.loadSubjectData();}
};

window.loadTutorialConfig = async function () {
    var id = $('tutorial-exam-select').value;
    if (!id) {
        activeTutorialExam = null;
        $('tutorial-config-area').style.display = 'none';
        return;
    }

    try {
        activeTutorialExam = await api('/admin/exams?id=' + encodeURIComponent(id));
    } catch (err) {
        activeTutorialExam = null;
        $('tutorial-config-area').style.display = 'none';
        alert(err.message);
        return;
    }

    setText('tutorial-config-name', activeTutorialExam.name);
    $('tutorial-price').value = activeTutorialExam.tutorialPrice || 0;
    $('tutorial-link').value = activeTutorialExam.tutorialLink || '';
    $('tutorial-benefits').value = activeTutorialExam.tutorialBenefits || '';
    $('tutorial-config-area').style.display = 'block';
};

window.loadSubjectData = function () {
    if (!activeExam) {return;}
    var subName = $('subject-select').value;
    activeSubject = activeExam.subjects.find(function (subject) { return subject.name === subName; });
    if (!activeSubject) {return;}
    $('content-input').value = activeSubject.content || '';
    var thumbPreview = $('thumbnail-preview');
    if (activeSubject.thumbnail) {
        thumbPreview.innerHTML = '<img src="' + escapeHtml(activeSubject.thumbnail) + '" alt="Thumbnail" style="width:100px; height:100px; object-fit:cover; border-radius:5px;"> <button type="button" class="danger-btn" onclick="withButtonLoading(this, \'Deleting...\', removeThumbnail)">Delete thumbnail</button>';
    } else {
        thumbPreview.innerHTML = '<p style="font-size:12px; color:#666;">No thumbnail.</p>';
    }

    var gallery = $('qa-gallery');
    gallery.innerHTML = '';
    var images = Array.isArray(activeSubject.qaImages) ? activeSubject.qaImages : [];
    if (images.length === 0) {
        gallery.innerHTML = '<p style="font-size:12px; color:#666;">No Q&A images.</p>';
    } else {
        images.forEach(function (imgUrl, index) {
            gallery.innerHTML += '<div class="image-thumbnail"><img src="' + escapeHtml(imgUrl) + '" alt="Q&A image"><button class="delete-img-btn" type="button" aria-label="Delete Q&A image ' + (index + 1) + '" onclick="withButtonLoading(this, \'Deleting...\', () => removeQAImage(' + index + '))">&times;</button></div>';
        });
    }
};

async function saveActiveSubjectToDB(subject) {
    var target = subject || activeSubject;
    if (!activeExam || !target) {
        return;
    }

    return api(
        '/admin/subjects?examId=' + encodeURIComponent(activeExam.id) + '&name=' + encodeURIComponent(target.name),
        {
            method: 'PUT',
            body: {
                content: target.content,
                thumbnail: target.thumbnail,
                qaImages: target.qaImages
            }
        }
    );
}

window.removeQAImage = async function (index) {
    if (!activeSubject) {
        return;
    }

    var imageUrl = activeSubject.qaImages[index];
    if (!imageUrl || !await confirmDeletion(
        'Are you sure you want to delete this Q&A image?',
        'This permanently removes the image from this subject. If no other content uses it, its stored file will also be deleted.'
    )) {
        return;
    }

    var updatedSubject = Object.assign({}, activeSubject, {
        qaImages: activeSubject.qaImages.filter(function (_url, imageIndex) {
            return imageIndex !== index;
        })
    });
    try {
        var result = await saveActiveSubjectToDB(updatedSubject);
        activeSubject.qaImages = updatedSubject.qaImages;
        window.loadSubjectData();
        showCleanupWarning(result);
    } catch (err) {
        alert('Failed to save: ' + err.message);
    }
};

window.removeThumbnail = async function () {
    if (!activeSubject || !activeSubject.thumbnail) {
        return;
    }
    if (!await confirmDeletion(
        'Are you sure you want to delete this thumbnail?',
        'The thumbnail will be removed from the public subject page. If no other content uses it, its stored file will also be deleted.'
    )) {
        return;
    }
    var updatedSubject = Object.assign({}, activeSubject, { thumbnail: '' });
    try {
        var result = await saveActiveSubjectToDB(updatedSubject);
        activeSubject.thumbnail = '';
        window.loadSubjectData();
        showCleanupWarning(result);
    } catch (err) {
        alert('Failed to save: ' + err.message);
    }
};

window.saveConfig = async function () {
    if (!activeExam) {return;}
    var prices = { per_subject: Number($('price-per-subject').value), per_dept: Number($('price-per-dept').value), all_subjects: Number($('price-all-subjects').value) };
    var allow = { per_subject: $('allow-per-subject').checked, per_dept: $('allow-per-dept').checked, all_subjects: $('allow-all').checked };

    try {
        var result = await api('/admin/exams', { method: 'PUT', body: { id: activeExam.id, prices: prices, allow: allow } });
        activeExam = result.exam;
        alert('Prices Updated!');
    } catch (err) { alert('Failed to save: ' + err.message); }
};

window.saveTutorialConfig = async function () {
    if (!activeTutorialExam) {return;}
    var tutorialData = {
        id: activeTutorialExam.id,
        tutorialPrice: Number($('tutorial-price').value),
        tutorialLink: $('tutorial-link').value.trim(),
        tutorialBenefits: $('tutorial-benefits').value.trim()
    };

    try {
        var result = await api('/admin/exams', { method: 'PUT', body: tutorialData });
        activeTutorialExam = result.exam;
        alert('Tutorial updated!');
    } catch (err) { alert('Failed to save tutorial: ' + err.message); }
};

async function uploadFileToR2(file) {
    if (!file) {
        throw new Error('Select an image first.');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
        throw new Error('Images must be smaller than ' + MAX_UPLOAD_MB + ' MB (this file is ' +
            (file.size / 1024 / 1024).toFixed(1) + ' MB).');
    }

    var contentType = file.type || 'image/jpeg';
    var response = await fetch(API_URL + '/admin/upload', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Type': contentType,
            'X-File-Name': file.name || 'upload'
        },
        body: file
    });

    var data = {};
    try {
        data = await response.json();
    } catch (_err) {
        data = {};
    }

    if (!response.ok) {
        throw new Error(data.error || 'The image could not be uploaded. Please try again.');
    }

    return data.publicUrl;
}

window.uploadThumbnail = async function () {
    var fileInput = $('thumbnail-upload');
    if (!fileInput.files || fileInput.files.length === 0) {
        return alert('Select an image first.');
    }
    if (!activeSubject) {
        return alert('Select a subject first.');
    }

    try {
        var imageUrl = await uploadFileToR2(fileInput.files[0]);
        var updatedSubject = Object.assign({}, activeSubject, { thumbnail: imageUrl });
        var result = await saveActiveSubjectToDB(updatedSubject);
        activeSubject.thumbnail = imageUrl;
        showCleanupWarning(result);
        alert('Thumbnail Uploaded!');
        fileInput.value = '';
        window.loadSubjectData();
    } catch (err) {
        alert('Failed: ' + err.message);
    }
};

window.uploadQAImages = async function () {
    var fileInput = $('qa-upload');
    if (!fileInput.files || fileInput.files.length === 0) {
        return alert('Select images first.');
    }
    if (!activeSubject) {
        return alert('Select a subject first.');
    }

    var currentQA = Array.isArray(activeSubject.qaImages) ? activeSubject.qaImages : [];
    if (currentQA.length + fileInput.files.length > 25) {
        return alert('Max 25 images.');
    }
    if (fileInput.files.length > 5) {
        return alert('Upload at most 5 images at once.');
    }

    try {
        var newUrls = [];
        for (var index = 0; index < fileInput.files.length; index++) {
            newUrls.push(await uploadFileToR2(fileInput.files[index]));
        }
        var updatedSubject = Object.assign({}, activeSubject, { qaImages: currentQA.concat(newUrls) });
        await saveActiveSubjectToDB(updatedSubject);
        activeSubject.qaImages = updatedSubject.qaImages;
        alert('Q&A Images Uploaded!');
        fileInput.value = '';
        window.loadSubjectData();
    } catch (err) {
        alert('Failed: ' + err.message);
    }
};

window.saveTextContent = async function () {
    if (!activeSubject) {
        return alert('Select a subject first.');
    }

    var updatedSubject = Object.assign({}, activeSubject, { content: $('content-input').value });
    try {
        await saveActiveSubjectToDB(updatedSubject);
        activeSubject.content = updatedSubject.content;
        alert('Text Answers Saved!');
    } catch (err) {
        alert('Failed to save: ' + err.message);
    }
};

window.loadManualSubjects = function () {
    var examId = $('manual-exam-select').value;
    var exam = exams.find(function (item) { return item.id === examId; });
    var area = $('manual-subjects-area');
    area.innerHTML = '';

    if (!exam) {
        return;
    }

    exam.subjects.forEach(function (sub) {
        area.innerHTML += '<label style="display:block; margin-bottom:5px;"><input type="checkbox" name="manual-sub" value="' + escapeHtml(sub.name) + '"> ' + escapeHtml(sub.name) + '</label>';
    });
};

window.generateManualPin = async function () {
    var examId = $('manual-exam-select').value;
    var deviceId = $('manual-device-id').value.trim().toUpperCase();
    var customPin = $('manual-pin-input').value.trim();
    var checked = document.querySelectorAll('input[name="manual-sub"]:checked');
    var subjects = Array.from(checked).map(function (cb) { return cb.value; });

    if (!deviceId) {
        return alert('Device ID is required.');
    }
    if (subjects.length === 0) {
        return alert('Select at least one subject.');
    }
    if (!customPin) {
        return alert('Enter a custom PIN.');
    }

    try {
        var result = await api('/admin/pins', {
            method: 'POST',
            body: {
                examId: examId,
                subjects: subjects,
                deviceId: deviceId,
                manualPin: customPin
            }
        });
        alert('PIN Generated: ' + result.pin);
        await loadPinHistory();
    } catch (err) {
        alert(err.message);
    }
};

async function loadPinHistory() {
    var tbody = $('pins-table-body');
    tbody.innerHTML = '';

    try {
        var pins = await api('/admin/pins');
        if (!Array.isArray(pins) || pins.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#666;">No PINs yet.</td></tr>';
            return;
        }

        pins.forEach(function (pin) {
            var status = pin.active ? '' : ' <span style="color:#d9534f; font-size:12px;">(pending)</span>';
            var subjects = Array.isArray(pin.subjects) ? pin.subjects.join(', ') : '';
            var date = pin.date ? new Date(pin.date).toLocaleDateString() : '';
            tbody.innerHTML +=
                '<tr>' +
                    '<td>' + escapeHtml(date) + '</td>' +
                    '<td>' + escapeHtml(pin.examName || 'Deleted Exam') + '</td>' +
                    '<td style="font-weight:bold; color:green;">' + escapeHtml(pin.pin) + status + '</td>' +
                    '<td><code>' + escapeHtml(pin.deviceId) + '</code></td>' +
                    '<td>' + escapeHtml(subjects) + '</td>' +
                    '<td><button type="button" class="danger-btn" onclick="withButtonLoading(this, \'Deleting...\', () => deletePin(\'' + escapeHtml(pin.pin) + '\'))">Delete</button></td>' +
                '</tr>';
        });
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="6" style="color:red;">' + escapeHtml(err.message) + '</td></tr>';
    }
}

window.deletePin = async function (pin) {
    if (!await confirmDeletion(
        'Are you sure you want to delete PIN ' + pin + '?',
        'This permanently removes the PIN and revokes access. Its order/payment history, if any, remains. This cannot be undone.',
        true
    )) {
        return;
    }
    try {
        await api('/admin/pins?pin=' + encodeURIComponent(pin), { method: 'DELETE' });
        await loadPinHistory();
        await initDashboardStats();
    } catch (err) {
        alert(err.message);
    }
};

async function loadOrders() {
    var tbody = $('orders-table-body');
    tbody.innerHTML = '';
    try {
        var orders = await api('/admin/orders');
        if (!Array.isArray(orders) || orders.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#666;">No orders yet.</td></tr>';
            return;
        }
        orders.forEach(function (order) {
            var date = order.createdAt ? new Date(order.createdAt).toLocaleString() : '';
            var amount = Number(order.amount) / 100;
            var formattedAmount = new Intl.NumberFormat('en-NG', {
                style: 'currency',
                currency: order.currency || 'NGN'
            }).format(amount);
            var pending = order.status === 'pending';
            tbody.innerHTML +=
                '<tr>' +
                    '<td>' + escapeHtml(date) + '</td>' +
                    '<td><code>' + escapeHtml(order.reference) + '</code></td>' +
                    '<td>' + escapeHtml(order.email) + '</td>' +
                    '<td>' + escapeHtml(formattedAmount) + '</td>' +
                    '<td>' + escapeHtml(order.status) + '</td>' +
                    '<td><code>' + escapeHtml(order.pin) + '</code></td>' +
                    '<td><button type="button" class="danger-btn" ' + (pending ? 'disabled title="Pending orders cannot be deleted"' : 'onclick="withButtonLoading(this, \'Deleting...\', () => deleteOrder(\'' + escapeHtml(order.reference) + '\'))"') + '>Delete</button></td>' +
                '</tr>';
        });
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="7" style="color:red;">' + escapeHtml(err.message) + '</td></tr>';
    }
}

window.deleteOrder = async function (reference) {
    if (!await confirmDeletion(
        'Are you sure you want to delete order ' + reference + '?',
        'This permanently removes the order and payment history. If paid, its linked PIN is also deleted and access is revoked. This cannot be undone.',
        true
    )) {
        return;
    }
    try {
        await api('/admin/orders?reference=' + encodeURIComponent(reference), { method: 'DELETE' });
        await loadOrders();
        await loadPinHistory();
        await initDashboardStats();
    } catch (err) {
        alert(err.message);
    }
};

window.saveNews = async function () {
    var id = $('edit-news-id').value;
    var title = $('news-title').value.trim();
    var content = $('news-content').value.trim();
    var fileInput = $('news-image-upload');
    var button = $('news-submit-btn');

    if (!title || !content) {
        return alert('Title and Content are required.');
    }

    var imageUrls = id ? editingNewsImages.slice() : [];

    if (fileInput.files && fileInput.files.length > 0) {
        if (imageUrls.length + fileInput.files.length > 5) {
            return alert('You can only have up to 5 images per update.');
        }

        try {
            button.innerText = 'Uploading Images...';
            for (var index = 0; index < fileInput.files.length; index++) {
                imageUrls.push(await uploadFileToR2(fileInput.files[index]));
            }
        } catch (err) {
            button.innerText = id ? 'Update News' : 'Publish Update';
            return alert('Image upload failed: ' + err.message);
        }
    }

    button.innerText = id ? 'Updating...' : 'Publishing...';

    try {
        var body = { title: title, content: content, images: imageUrls };
        var result;
        if (id) {
            body.id = Number(id);
            result = await api('/admin/news?id=' + encodeURIComponent(id), { method: 'PUT', body: body });
        } else {
            result = await api('/admin/news', { method: 'POST', body: body });
        }

        alert(id ? 'News Updated!' : 'News Published!');
        showCleanupWarning(result);
        window.resetNewsForm();
        await loadNews();
    } catch (err) {
        alert(err.message);
        button.innerText = id ? 'Update News' : 'Publish Update';
    }
};

window.editNews = function (id) {
    var item = allNews.find(function (news) { return news.id === id; });
    if (!item) {
        return;
    }

    editingNewsImages = Array.isArray(item.images) ? item.images.slice() : [];
    $('edit-news-id').value = id;
    $('news-title').value = item.title;
    $('news-content').value = item.content;
    $('news-form-title').innerText = 'Edit Update';
    $('news-submit-btn').innerText = 'Update News';
    $('news-cancel-btn').style.display = 'inline-block';
    window.scrollTo(0, 0);
};

window.copyNewsLink = async function (id) {
    var url = window.location.origin + '/#news-' + id;
    try {
        await navigator.clipboard.writeText(url);
        alert('Direct link copied: ' + url);
    } catch (error) {
        alert('Could not copy the update link. ' + (error.message || ''));
    }
};

window.resetNewsForm = function () {
    editingNewsImages = [];
    $('edit-news-id').value = '';
    $('news-title').value = '';
    $('news-content').value = '';
    $('news-image-upload').value = '';
    $('news-form-title').innerText = 'Publish New Update';
    $('news-submit-btn').innerText = 'Publish Update';
    $('news-cancel-btn').style.display = 'none';
};

async function loadNews() {
    var list = $('news-list');
    list.innerHTML = 'Loading updates...';

    try {
        allNews = await api('/admin/news');
        list.innerHTML = '';

        if (!Array.isArray(allNews) || allNews.length === 0) {
            list.innerHTML = '<p>No news yet.</p>';
            return;
        }

        allNews.forEach(function (item) {
            var date = item.date ? new Date(item.date).toLocaleDateString() : '';
            var imagesHtml = '';
            if (Array.isArray(item.images) && item.images.length > 0) {
                imagesHtml = '<div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:10px;">';
                item.images.forEach(function (img) {
                    imagesHtml += '<img src="' + escapeHtml(img) + '" alt="News image" style="max-height:100px; border-radius:5px; border:1px solid #ddd;">';
                });
                imagesHtml += '</div>';
            }

            list.innerHTML +=
                '<div style="background:white; border:1px solid #ddd; padding:15px; border-radius:8px; margin-bottom:10px; display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap;">' +
                    '<div style="width: 85%; min-width: 220px;">' +
                        '<h4 style="margin:0 0 5px 0; color:#001f5b;">' + escapeHtml(item.title) + '</h4>' +
                        '<p style="font-size:12px; color:#888; margin:0 0 10px 0;">' + escapeHtml(date) + '</p>' +
                        '<p style="margin:0; white-space:pre-wrap;">' + linkify(item.content) + '</p>' +
                        imagesHtml +
                    '</div>' +
                    '<div style="display:flex; flex-direction:column; gap:5px;">' +
                        '<button type="button" onclick="withButtonLoading(this, \'Opening...\', () => editNews(' + Number(item.id) + '))" style="background:#ffcc00; color:#001f5b; border:none; padding:5px 10px; border-radius:3px; cursor:pointer; font-weight:bold;">Edit</button>' +
                        '<button type="button" onclick="withButtonLoading(this, \'Copying...\', () => copyNewsLink(' + Number(item.id) + '))" style="background:#0088cc; color:white; border:none; padding:5px 10px; border-radius:3px; cursor:pointer;">Copy Link</button>' +
                        '<button type="button" onclick="withButtonLoading(this, \'Deleting...\', () => deleteNews(' + Number(item.id) + '))" style="background:red; color:white; border:none; padding:5px 10px; border-radius:3px; cursor:pointer;">Delete</button>' +
                    '</div>' +
                '</div>';
        });
    } catch (err) {
        list.innerHTML = '<p style="color:red;">' + escapeHtml(err.message) + '</p>';
    }
}

window.deleteNews = async function (id) {
    var item = allNews.find(function (news) { return news.id === id; });
    var title = item ? item.title : 'this update';
    if (!await confirmDeletion(
        'Are you sure you want to delete "' + title + '"?',
        'This permanently deletes the update and its images (unless an image is still used elsewhere).'
    )) {
        return;
    }

    try {
        var result = await api('/admin/news?id=' + encodeURIComponent(id), { method: 'DELETE' });
        if ($('edit-news-id').value === String(id)) {
            window.resetNewsForm();
        }
        await loadNews();
        showCleanupWarning(result);
    } catch (err) {
        alert(err.message);
    }
};

async function loadEnquiries() {
    var tbody = $('enquiry-table-body');
    tbody.innerHTML = '';

    try {
        allEnquiries = await api('/admin/enquiries');
        if (!Array.isArray(allEnquiries) || allEnquiries.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#666;">No enquiries yet.</td></tr>';
            return;
        }

        allEnquiries.forEach(function (enq) {
            var date = enq.date ? new Date(enq.date).toLocaleDateString() : '';
            var cleanPhone = String(enq.phone || '').replace(/[^0-9]/g, '');
            var waMessage = 'Hello ' + (enq.name || '') + ', this is Success Academy. I received your enquiry regarding ' + (enq.exam || 'your exam') + '. How can I help you today?';
            var waLink = 'https://wa.me/' + cleanPhone + '?text=' + encodeURIComponent(waMessage);
            var replied = enq.repliedAt ? ' <span style="color:#25D366; font-size:11px;">(replied)</span>' : '';

            tbody.innerHTML +=
                '<tr>' +
                    '<td>' + escapeHtml(date) + replied + '</td>' +
                    '<td>' + escapeHtml(enq.name) + '</td>' +
                    '<td>' + escapeHtml(enq.phone) + '</td>' +
                    '<td>' + escapeHtml(enq.email) + '</td>' +
                    '<td>' + escapeHtml(enq.exam) + '</td>' +
                    '<td>' + linkify(enq.message) + '</td>' +
                    '<td style="display: flex; gap: 5px; flex-wrap: wrap;">' +
                        '<button type="button" onclick="withButtonLoading(this, \'Opening...\', () => openReply(' + Number(enq.id) + '))" style="background: #0088cc; color: white; border: none; padding: 5px 10px; border-radius: 3px; cursor: pointer; font-size: 12px;">Email</button>' +
                        '<a href="' + escapeHtml(waLink) + '" target="_blank" rel="noopener" style="background: #25D366; color: white; border: none; padding: 5px 10px; border-radius: 3px; font-size: 12px; text-decoration: none; display: inline-block;">WhatsApp</a>' +
                        '<button type="button" class="danger-btn" onclick="withButtonLoading(this, \'Deleting...\', () => deleteEnquiry(' + Number(enq.id) + '))">Delete</button>' +
                    '</td>' +
                '</tr>';
        });
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="7" style="color:red;">' + escapeHtml(err.message) + '</td></tr>';
    }
}

window.deleteEnquiry = async function (id) {
    var enquiry = allEnquiries.find(function (item) { return item.id === id; });
    var identity = enquiry ? (enquiry.name || enquiry.email || ('enquiry #' + id)) : ('enquiry #' + id);
    if (!await confirmDeletion(
        'Are you sure you want to delete the enquiry from ' + identity + '?',
        'This permanently deletes the customer enquiry and its reply status. This cannot be undone.',
        true
    )) {
        return;
    }
    try {
        await api('/admin/enquiries?id=' + encodeURIComponent(id), { method: 'DELETE' });
        await loadEnquiries();
        await initDashboardStats();
    } catch (err) {
        alert(err.message);
    }
};

window.openReply = function (id) {
    var enquiry = allEnquiries.find(function (item) { return item.id === id; });
    if (!enquiry) {
        return;
    }

    currentReplyData = enquiry;
    setText('reply-name', enquiry.name);
    $('reply-message').value = '';
    var status = $('email-status');
    status.style.color = emailjsConfig ? 'green' : 'red';
    status.innerText = emailjsConfig ? '' : 'Email replies are not configured. Use WhatsApp instead.';
    $('reply-modal').style.display = 'flex';
};

window.closeModal = function () {
    $('reply-modal').style.display = 'none';
};

function buildReplyEmailHtml(name, message) {
    var greeting = String(name || '').trim();
    return [
        '<div style="font-family:Arial,Helvetica,sans-serif;color:#222;line-height:1.5;">',
        '<h2 style="color:#001f5b;margin:0 0 12px;">Success Academy</h2>',
        '<p style="margin:0 0 12px;">Hello' + (greeting ? ' ' + escapeHtml(greeting) : '') + ',</p>',
        '<div style="padding:14px;border:1px solid #ddd;border-radius:6px;background:#f8f9fa;">' +
            escapeHtml(message).replace(/\r?\n/g, '<br>') + '</div>',
        '<p style="margin:12px 0 0;color:#666;font-size:12px;">If you did not contact us, you can ignore this message.</p>',
        '</div>'
    ].join('');
}

window.sendEmailReply = async function () {
    if (!currentReplyData) {
        return;
    }

    var message = $('reply-message').value.trim();
    var status = $('email-status');
    if (!message) {
        return alert('Type a message');
    }
    if (!emailjsConfig) {
        status.style.color = 'red';
        status.innerText = 'Email replies are not configured. Use WhatsApp instead.';
        return;
    }
    if (!window.emailjs || typeof window.emailjs.send !== 'function') {
        status.style.color = 'red';
        status.innerText = 'EmailJS could not load. Check your connection or use WhatsApp.';
        return;
    }

    status.style.color = 'blue';
    status.innerText = 'Sending...';

    // The SDK runs in the browser; the backend never sees the EmailJS keys
    // used for sending and only records the outcome afterwards.
    try {
        await window.emailjs.send(
            emailjsConfig.serviceId,
            emailjsConfig.templateId,
            {
                to_email: currentReplyData.email || '',
                html: buildReplyEmailHtml(currentReplyData.name, message)
            },
            {
                publicKey: emailjsConfig.publicKey,
                limitRate: { id: 'sa-admin-reply', throttle: 1000 }
            }
        );
    } catch (err) {
        status.style.color = 'red';
        status.innerText = String((err && (err.text || err.message)) || 'Failed to send email. Use WhatsApp instead.');
        return;
    }

    try {
        await api('/admin/enquiries', {
            method: 'POST',
            body: { id: currentReplyData.id, message: message, recordOnly: true }
        });
    } catch (err) {
        status.style.color = 'red';
        status.innerText = 'Email sent, but the reply status could not be saved: ' + err.message;
        return;
    }

    status.style.color = 'green';
    status.innerText = 'Email Sent Successfully!';
    setTimeout(function () {
        window.closeModal();
        loadEnquiries();
    }, 1500);
};

$('admin-password').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
        window.checkPassword();
    }
});

window.onload = async function () {
    try {
        await api('/admin/session');
        showDashboard();
        await initDashboard();
    } catch (_err) {
        showLoginScreen();
    }
};
