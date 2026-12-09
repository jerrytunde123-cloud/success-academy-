// Success Academy — public site logic.
// Several functions are called from inline handlers in index.html.
/* eslint-disable no-unused-vars */
const API_URL = '/api';

var dbExams = [];
var currentExam = null;
var currentPackageType = null;
var currentPrice = 0;
var paystackPublicKey = null;
var paystackPublicKeyPromise = null;
var selectedTutorialExam = null;
var resultProducts = [];
var resultEmailConfig = null;
var currentResultDelivery = null;

const FALLBACK_PAYSTACK_PUBLIC_KEY = 'pk_live_456f9eef46c22ffa9c1f16d000f008926ca5c043';
const PLACEHOLDER_SELECT = 'https://placehold.co/300x150/001f5b/ffffff?text=Select+a+Subject';
const PLACEHOLDER_NO_IMAGE = 'https://placehold.co/300x150/001f5b/ffffff?text=No+Photo+Yet';

// Every section has a real URL so links can be bookmarked and shared.
// Vercel rewrites these paths to index.html (see vercel.json).
const PAGE_ROUTES = {
    home: '/',
    updates: '/updates',
    tutorials: '/tutorials',
    results: '/result-pins',
    packages: '/packages',
    history: '/my-pins',
    verify: '/view-content',
    novels: '/jamb-novels',
    'novel-study': '/wounds-to-wings-study'
};
const ROUTE_PAGES = {
    '/': 'home',
    '/updates': 'updates',
    '/tutorials': 'tutorials',
    '/result-pins': 'results',
    '/packages': 'packages',
    '/my-pins': 'history',
    '/view-content': 'verify',
    '/jamb-novels': 'novels',
    '/wounds-to-wings-study': 'novel-study'
};

function currentPath() {
    return window.location.pathname.replace(/\/+$/, '') || '/';
}

function pageForCurrentPath() {
    return ROUTE_PAGES[currentPath()] || 'home';
}

// Accepts both the new ?news=<id> share links and the old /#news-<id> links
// produced by the admin dashboard's Copy Link button.
function getSharedNewsId() {
    var raw = new URLSearchParams(window.location.search).get('news');
    if (!raw && window.location.hash.indexOf('#news-') === 0) {
        raw = window.location.hash.replace('#news-', '');
    }
    var id = parseInt(raw, 10);
    return Number.isFinite(id) && id > 0 ? id : null;
}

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

fetch(API_URL + '/visitors', { method: 'POST' }).catch(function (error) {
    console.warn('Visitor tracking failed:', error);
});

function isPaystackReady() {
    return typeof PaystackPop === 'function' && PaystackPop.prototype && typeof PaystackPop.prototype.resumeTransaction === 'function';
}

function whenPaystackReady(timeoutMs) {
    var limit = timeoutMs || 20000;
    if (isPaystackReady()) {return Promise.resolve(true);}
    return new Promise(function (resolve) {
        var started = Date.now();
        var timer = setInterval(function () {
            if (isPaystackReady()) { clearInterval(timer); resolve(true); return; }
            if (Date.now() - started > limit) { clearInterval(timer); resolve(false); }
        }, 200);
    });
}

function getPaystackPublicKey() {
    if (paystackPublicKey) {return Promise.resolve(paystackPublicKey);}
    if (paystackPublicKeyPromise) {return paystackPublicKeyPromise;}
    paystackPublicKeyPromise = fetch(API_URL + '/config')
        .then(function (response) { return response.json().catch(function () { return {}; }).then(function (data) { if (!response.ok) {throw new Error(data.error);} return data; }); })
        .then(function (data) { paystackPublicKey = (data && data.paystackPublicKey) || FALLBACK_PAYSTACK_PUBLIC_KEY; return paystackPublicKey; })
        .catch(function () { paystackPublicKey = FALLBACK_PAYSTACK_PUBLIC_KEY; return paystackPublicKey; })
        .then(function (key) { paystackPublicKeyPromise = null; return key; });
    return paystackPublicKeyPromise;
}

function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getDeviceId() {
    var deviceId = null;
    try { deviceId = localStorage.getItem('sa_device_id'); } catch (_err) { deviceId = null; }
    if (!deviceId || !/^DEV-[A-Z0-9_-]{4,60}$/.test(deviceId)) {
        deviceId = 'DEV-' + Math.random().toString(36).substr(2, 9).toUpperCase();
        try {
            localStorage.setItem('sa_device_id', deviceId);
        } catch (_err) {
            // The device ID still works for this page session.
        }
    }
    return deviceId;
}

function setVerifiedLocalStorage(key, value) {
    try {
        localStorage.setItem(key, value);
        if (localStorage.getItem(key) !== value) {
            throw new Error('The saved value could not be confirmed.');
        }
    } catch (error) {
        throw new Error('This browser could not save payment recovery data. Enable browser storage and try again. ' +
            (error.message || ''));
    }
}

function displayDeviceId() {
    var display = document.getElementById('user-device-id-display');
    if (display) {display.innerText = getDeviceId();}
}

async function copyDeviceId() {
    try {
        await navigator.clipboard.writeText(getDeviceId());
        alert('Device ID Copied!');
    } catch (error) {
        alert('Could not copy the device ID. ' + (error.message || ''));
    }
}

function savePinLocally(pinData) {
    var stored = localStorage.getItem('sa_my_pins');
    var history = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(history)) {
        throw new Error('Saved PIN history is invalid. Your payment is verified, but the PIN could not be saved.');
    }
    if (!history.some(function (pin) { return pin.pin === pinData.pin; })) {
        history.push(pinData);
    }
    var serialized = JSON.stringify(history);
    localStorage.setItem('sa_my_pins', serialized);
    if (localStorage.getItem('sa_my_pins') !== serialized) {
        throw new Error('Your PIN could not be confirmed in this browser’s storage. Please retry from My PINs.');
    }
}

function readPendingPayments() {
    var pending = [];
    var stored = localStorage.getItem('sa_pending_payments');
    if (stored) {
        pending = JSON.parse(stored);
        if (!Array.isArray(pending)) {
            throw new Error('Saved payment recovery details are invalid.');
        }
    }

    var legacyStored = localStorage.getItem('sa_pending_payment');
    if (legacyStored) {
        var legacyPending = JSON.parse(legacyStored);
        if (legacyPending && !pending.some(function (item) { return item.reference === legacyPending.reference; })) {
            pending.push(legacyPending);
        }
    }
    if (pending.some(function (item) {
        return !item || typeof item.reference !== 'string' || !/^(SA|MAT|RES|TUT)_[A-F0-9]{16,64}$/i.test(item.reference);
    })) {
        throw new Error('Saved payment recovery details are invalid.');
    }
    return pending;
}

function addPendingPayment(payment) {
    var pending = readPendingPayments().filter(function (item) {
        return item.reference !== payment.reference;
    });
    pending.push(payment);
    setVerifiedLocalStorage('sa_pending_payments', JSON.stringify(pending));
}

function removePendingPayment(reference) {
    var pending = readPendingPayments().filter(function (item) {
        return item.reference !== reference;
    });
    if (pending.length) {
        setVerifiedLocalStorage('sa_pending_payments', JSON.stringify(pending));
    } else {
        localStorage.removeItem('sa_pending_payments');
    }
    var legacyStored = localStorage.getItem('sa_pending_payment');
    if (legacyStored && JSON.parse(legacyStored).reference === reference) {
        localStorage.removeItem('sa_pending_payment');
    }
}

function loadMyPinHistory() {
    var container = document.getElementById('pin-history-container');
    if (!container) {return;}
    container.innerHTML = '';
    var history = [];
    var pending = [];
    try {
        var stored = localStorage.getItem('sa_my_pins');
        history = stored ? JSON.parse(stored) : [];
        if (!Array.isArray(history)) {
            throw new Error('Saved PIN history is invalid.');
        }
        pending = readPendingPayments();
    } catch (error) {
        container.innerHTML = '<p role="alert" style="color:#b42318; text-align:center;">Could not read saved PINs from this browser: ' +
            escapeHtml(error.message || 'Storage is unavailable.') + '</p>';
        return;
    }
    pending.forEach(function (payment) {
        var isMaterial = /^MAT_/i.test(String(payment.reference || ''));
        var recovery = document.createElement('div');
        recovery.style.cssText = 'background:#fff4e5;border:1px solid #f0ad4e;padding:15px;margin-bottom:15px;border-radius:8px;';
        var recoveryText = document.createElement('p');
        recoveryText.textContent = isMaterial
            ? 'Payment ' + payment.reference + ' may need confirmation. Retry safely to unlock your material.'
            : 'Payment ' + payment.reference + ' may need PIN confirmation. Retry safely; completed payments return the same PIN.';
        var recoveryButton = document.createElement('button');
        recoveryButton.type = 'button';
        recoveryButton.className = 'btn-buy';
        recoveryButton.textContent = isMaterial ? 'Recover Access' : 'Recover PIN';
        recoveryButton.onclick = function () {
            withButtonLoading(recoveryButton, 'Checking payment...', function () {
                var claim = isMaterial ? claimMaterialPayment(payment.reference, 0) : claimPayment(payment.reference, 0);
                return Promise.resolve(claim).then(loadMyPinHistory);
            });
        };
        recovery.appendChild(recoveryText);
        recovery.appendChild(recoveryButton);
        container.appendChild(recovery);
    });
    var materials = [];
    try {
        var matRaw = localStorage.getItem('sa_my_materials');
        materials = matRaw ? JSON.parse(matRaw) : [];
        if (!Array.isArray(materials)) {materials = [];}
    } catch (_err) {
        materials = [];
    }

    if (history.length === 0 && materials.length === 0) {
        var empty = document.createElement('p');
        empty.style.textAlign = 'center';
        empty.style.color = '#666';
        empty.textContent = pending.length
            ? 'Your purchases will appear here after payment is confirmed.'
            : 'You have not purchased any PINs or materials on this device yet.';
        container.appendChild(empty);
        return;
    }

    if (history.length > 0) {
        var pinsHeader = document.createElement('h3');
        pinsHeader.style.cssText = 'color:var(--primary-blue); margin:20px 0 10px;';
        pinsHeader.textContent = 'Exam PINs';
        container.appendChild(pinsHeader);

        history.slice().reverse().forEach(function (item) {
            var date = new Date(item.date).toLocaleDateString();
            var subjects = Array.isArray(item.subjects) ? item.subjects.join(', ') : '';
            var examName = item.examName || 'Unknown Exam';
            var card = document.createElement('div');
            card.style.cssText = 'background:white; border:1px solid #ddd; padding:15px; margin-bottom:10px; border-radius:8px; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;';
            card.innerHTML = '<div><h4 style="color:var(--primary-blue); margin-bottom:5px;">' + escapeHtml(examName) + ' <span style="font-size:12px; color:#666;">(' + escapeHtml(date) + ')</span></h4>' +
                '<p style="font-size:14px; color:#444;"><strong>Subjects:</strong> ' + escapeHtml(subjects) + '</p></div>' +
                '<div style="text-align:center;"><h3 style="color:green; letter-spacing:2px; margin-bottom:5px;">' + escapeHtml(item.pin) + '</h3>' +
                '<button style="background:#25D366; color:white; border:none; padding:5px 10px; border-radius:3px; cursor:pointer; font-size:12px;">Copy PIN</button></div>';
            var copyBtn = card.querySelector('button');
            copyBtn.onclick = function () { withButtonLoading(copyBtn, 'Copying...', function () { return copyToClipboard(String(item.pin)); }); };
            container.appendChild(card);
        });
    }

    if (materials.length > 0) {
        var matHeader = document.createElement('h3');
        matHeader.style.cssText = 'color:var(--primary-blue); margin:20px 0 10px;';
        matHeader.textContent = 'My Materials';
        container.appendChild(matHeader);

        materials.slice().reverse().forEach(function (item) {
            var date = item.date ? new Date(item.date).toLocaleDateString() : '';
            var card = document.createElement('div');
            card.style.cssText = 'background:white; border:1px solid #ddd; padding:15px; margin-bottom:10px; border-radius:8px;';
            var title = document.createElement('h4');
            title.style.cssText = 'color:var(--primary-blue); margin-bottom:5px;';
            title.textContent = (item.materialTitle || 'Material') + (date ? ' (' + date + ')' : '');
            card.appendChild(title);

            var assets = Array.isArray(item.assets) ? item.assets : [];
            if (assets.length === 0) {
                var noFile = document.createElement('p');
                noFile.style.cssText = 'font-size:13px; color:#666;';
                noFile.textContent = 'No download link saved. Please contact support with reference: ' + (item.reference || '');
                card.appendChild(noFile);
            } else {
                var links = document.createElement('div');
                links.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px; margin-top:8px;';
                assets.forEach(function (asset) {
                    if (!asset || !asset.ref) {return;}
                    var a = document.createElement('a');
                    a.href = asset.ref;
                    a.rel = 'noopener noreferrer';
                    a.className = 'btn-buy';
                    a.style.cssText = 'display:inline-block; text-decoration:none; width:auto; padding:8px 12px; font-size:13px;';
                    a.textContent = 'Download: ' + (asset.label || asset.filename || 'File');
                    a.onclick = function (e) { e.preventDefault(); forceDownload(asset.ref, asset.filename || asset.label || 'material.pdf'); };
                    links.appendChild(a);
                });
                card.appendChild(links);
            }
            container.appendChild(card);
        });
    }
}

async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        alert('PIN Copied: ' + text);
    } catch (error) {
        alert('Could not copy the PIN. ' + (error.message || ''));
    }
}

function linkify(value) {
    return escapeHtml(value).replace(/(https?:\/\/[^\s<]+)/g, function (url) {
        return '<a href="' + url + '" target="_blank" rel="noopener noreferrer" style="color:#0088cc; text-decoration:underline; word-break:break-all;">' + url + '</a>';
    });
}

function fetchNews() {
    var container = document.getElementById('news-container');
    if (!container) {return;}
    container.innerHTML = 'Loading updates...';

    var targetNewsId = getSharedNewsId();

    fetch(API_URL + '/news', { cache: 'no-store' })
        .then(function (response) {
            if (!response.ok) {throw new Error('Could not load updates.');}
            return response.json();
        })
        .then(function (data) {
            container.innerHTML = '';
            if (!Array.isArray(data) || data.length === 0) {
                container.innerHTML = '<p style="text-align:center; color:#666;">No updates yet. Check back later!</p>';
                return;
            }

            data.forEach(function (item) {
                var date = item.date ? new Date(item.date).toLocaleDateString() : '';
                var content = typeof item.content === 'string' ? item.content : '';
                var linkedContent = linkify(content);
                var shortContent = escapeHtml(content.substring(0, 80)) + (content.length > 80 ? '...' : '');
                var imagesHtml = '';
                if (Array.isArray(item.images) && item.images.length > 0) {
                    imagesHtml = '<div style="display:flex; flex-wrap:wrap; gap:10px; margin:15px 0;">';
                    item.images.forEach(function (image) {
                        if (/^https?:\/\//i.test(String(image))) {
                            imagesHtml += '<img src="' + escapeHtml(image) + '" alt="News image" style="max-width:100%; max-height:300px; border-radius:8px; border:1px solid #ddd;">';
                        }
                    });
                    imagesHtml += '</div>';
                }

                var isTarget = targetNewsId === item.id;
                container.innerHTML +=
                    '<div id="news-' + Number(item.id) + '" style="background:white; padding:20px; border-radius:10px; margin-bottom:20px; box-shadow:0 4px 10px rgba(0,0,0,0.05); border-left:5px solid var(--accent-yellow);">' +
                        '<h3 style="color:var(--primary-blue); margin-bottom:5px;">' + escapeHtml(item.title) + '</h3>' +
                        '<div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:15px;">' +
                            '<p style="font-size:12px; color:#888; margin:0;">' + escapeHtml(date) + '</p>' +
                            '<button type="button" class="btn-buy" onclick="withButtonLoading(this, \'Copying...\', () => copyNewsShareLink(' + Number(item.id) + '))" style="width:auto; padding:6px 10px; background:#0088cc; font-size:12px;"><i class="fas fa-link"></i> Copy Share Link</button>' +
                        '</div>' +
                        '<div id="short-' + Number(item.id) + '" style="display:' + (isTarget ? 'none' : 'block') + ';">' +
                            '<p style="white-space:pre-wrap; color:#333; line-height:1.6;">' + shortContent + '</p>' +
                            '<button type="button" onclick="expandNews(' + Number(item.id) + ')" style="background:none; border:none; color:var(--primary-blue); font-weight:bold; cursor:pointer; padding:0; margin-top:10px;">Read More &rarr;</button>' +
                        '</div>' +
                        '<div id="full-' + Number(item.id) + '" style="display:' + (isTarget ? 'block' : 'none') + ';">' +
                            imagesHtml +
                            '<p style="white-space:pre-wrap; color:#333; line-height:1.6;">' + linkedContent + '</p>' +
                            '<button type="button" onclick="collapseNews(' + Number(item.id) + ')" style="background:none; border:none; color:red; font-weight:bold; cursor:pointer; padding:0; margin-top:10px;">Show Less &uarr;</button>' +
                        '</div>' +
                    '</div>';
            });

            if (targetNewsId !== null) {
                var targetEl = document.getElementById('news-' + targetNewsId);
                if (targetEl) {targetEl.scrollIntoView({ block: 'center' });}
            }
        })
        .catch(function () {
            container.innerHTML = '<p style="color:red; text-align:center;">Failed to load updates.</p>';
        });
}

window.expandNews = function (id) {
    var shortEl = document.getElementById('short-' + id);
    var fullEl = document.getElementById('full-' + id);
    if (shortEl) {shortEl.style.display = 'none';}
    if (fullEl) {fullEl.style.display = 'block';}
};

window.collapseNews = function (id) {
    var shortEl = document.getElementById('short-' + id);
    var fullEl = document.getElementById('full-' + id);
    if (fullEl) {fullEl.style.display = 'none';}
    if (shortEl) {shortEl.style.display = 'block';}
};

window.copyNewsShareLink = async function (id) {
    var url = window.location.origin + PAGE_ROUTES.updates + '?news=' + encodeURIComponent(id);
    try {
        await navigator.clipboard.writeText(url);
        alert('Shareable link copied: ' + url);
    } catch (error) {
        alert('Could not copy the shareable link. ' + (error.message || ''));
    }
};

function showPage(pageId, options) {
    options = options || {};
    var mains = document.querySelectorAll('main');
    for (var i = 0; i < mains.length; i++) {mains[i].style.display = 'none';}
    var target = document.getElementById('page-' + pageId);
    if (target) {target.style.display = 'block';}
    if (pageId === 'verify') {displayDeviceId();}
    if (pageId === 'updates') {fetchNews();}
    if (pageId === 'history') {loadMyPinHistory();}
    if (pageId === 'tutorials') {openTutorialsPage();} // Load tutorials
    if (pageId === 'results') {loadResultProducts(options.resultProduct);}
    if (pageId === 'novels') {loadJambNovels();}
    if (pageId === 'novel-study') {loadNovelStudy();}

    var links = document.querySelectorAll('nav a[data-page]');
    for (var j = 0; j < links.length; j++) {
        if (links[j].getAttribute('data-page') === pageId) {
            links[j].setAttribute('aria-current', 'page');
        } else {
            links[j].removeAttribute('aria-current');
        }
    }

    if (!options.skipHistory) {
        var url = PAGE_ROUTES[pageId] || '/';
        if (options.search) {url += options.search;}
        if (options.replace) {
            window.history.replaceState({ page: pageId }, '', url);
        } else {
            window.history.pushState({ page: pageId }, '', url);
        }
    }
}

function fetchExams() {
    return fetch(API_URL + '/exams', { cache: 'no-store' })
        .then(function (response) { if (!response.ok) {throw new Error('Could not load exams.');} return response.json(); })
        .then(function (data) { dbExams = Array.isArray(data) ? data : []; renderExams(); })
        .catch(function (error) { console.error('Error fetching exams:', error); });
}

function renderExams() {
    var grid = document.getElementById('home-exam-grid');
    if (!grid) {return;}
    grid.innerHTML = '';
    dbExams.forEach(function (exam) {
        var card = document.createElement('div');
        card.className = 'exam-card';
        card.onclick = function () { openExamPackages(exam.id); };
        var fallbackImg = 'https://placehold.co/60x60/001f5b/ffcc00?text=' + encodeURIComponent(exam.name.substring(0, 2));
        var img = document.createElement('img'); img.src = exam.logo || fallbackImg; img.alt = exam.name;
        img.onerror = function () { this.onerror = null; this.src = fallbackImg; };
        var title = document.createElement('h3'); title.style.marginTop = '10px'; title.style.color = 'var(--primary-blue)'; title.style.fontSize = '16px'; title.textContent = exam.name;
        card.appendChild(img); card.appendChild(title); grid.appendChild(card);
    });

    // JAMB Novels - materials served from the utmelab proxy API.
    (function () {
        var card = document.createElement('div');
        card.className = 'exam-card';
        card.onclick = function () { showPage('novels'); };

        var fallbackImg = 'https://placehold.co/60x60/001f5b/ffcc00?text=JN';
        var img = document.createElement('img');
        img.src = '/assets/wounds-to-wings-cover.svg';
        img.alt = 'JAMB Novels';
        img.onerror = function () { this.onerror = null; this.src = fallbackImg; };

        var title = document.createElement('h3');
        title.style.cssText = 'margin-top:10px; color:var(--primary-blue); font-size:16px;';
        title.textContent = 'JAMB Novels';

        var note = document.createElement('p');
        note.style.cssText = 'font-size:12px; color:#666; margin:5px 0 0;';
        note.textContent = 'Novel study guides and practice questions';

        card.appendChild(img);
        card.appendChild(title);
        card.appendChild(note);
        grid.appendChild(card);
    }());

    // Result-checker PINs are a separate product from answer packages; use a
    // single entry point so the results page can list every available exam PIN.
    (function () {
        var card = document.createElement('div');
        card.className = 'exam-card';
        card.onclick = function () { showPage('results'); };

        var fallbackImg = 'https://placehold.co/60x60/001f5b/ffcc00?text=' + encodeURIComponent('EP');
        var img = document.createElement('img');
        img.src = '/assets/logo.png';
        img.alt = 'Exam PINs';
        img.onerror = function () { this.onerror = null; this.src = fallbackImg; };

        var title = document.createElement('h3');
        title.style.cssText = 'margin-top:10px; color:var(--primary-blue); font-size:16px;';
        title.textContent = 'Exam PINs';

        var note = document.createElement('p');
        note.style.cssText = 'font-size:12px; color:#666; margin:5px 0 0;';
        note.textContent = 'Buy result checker PINs';

        card.appendChild(img);
        card.appendChild(title);
        card.appendChild(note);
        grid.appendChild(card);
    }());

    // ⚠️ ADD TUTORIAL CARD
    var tutCard = document.createElement('div');
    tutCard.className = 'exam-card';
    tutCard.onclick = function () { showPage('tutorials'); };
    tutCard.innerHTML = '<img src="/assets/tutor-logo.jpg" alt="Tutorials"><h3 style="margin-top:10px; color:var(--primary-blue); font-size:16px;">Tutorials & Classes</h3>';
    grid.appendChild(tutCard);
}

// JAMB Novels - fetched from utmelab materials proxy via our serverless API.
var jambNovelsCache = null;

function forceDownload(url, filename) {
    var name = String(filename || 'download').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'download';
    fetch(url, { mode: 'cors' })
        .then(function (res) {
            if (!res.ok) {throw new Error('Download failed');}
            return res.blob();
        })
        .then(function (blob) {
            var blobUrl = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = blobUrl;
            a.download = name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { URL.revokeObjectURL(blobUrl); }, 1000);
        })
        .catch(function () {
            // Fallback: open in new tab if blob download fails (CORS etc.)
            window.open(url, '_blank', 'noopener');
        });
}

function renderJambNovels(materials) {
    var grid = document.getElementById('novels-grid');
    if (!grid) {return;}
    grid.innerHTML = '';
    grid.appendChild(createWoundsToWingsCard());

    if (!materials || materials.length === 0) {
        var empty = document.createElement('p');
        empty.style.cssText = 'text-align:center; color:#666; grid-column:1/-1;';
        empty.textContent = 'No additional novels are available right now.';
        grid.appendChild(empty);
        return;
    }

    materials.forEach(function (material) {
        var card = document.createElement('div');
        card.className = 'exam-card';
        card.style.cursor = 'default';

        var cover = material.cover_image || '';
        var fallbackImg = 'https://placehold.co/120x160/001f5b/ffcc00?text=' + encodeURIComponent((material.title || 'Novel').substring(0, 2));
        var img = document.createElement('img');
        img.src = cover || fallbackImg;
        img.alt = material.title || 'Novel cover';
        img.style.cssText = 'width:100%; max-width:140px; height:190px; object-fit:cover; border-radius:6px; margin:0 auto 10px; display:block;';
        img.onerror = function () { this.onerror = null; this.src = fallbackImg; };

        var title = document.createElement('h3');
        title.style.cssText = 'margin:0 0 6px; color:var(--primary-blue); font-size:15px; line-height:1.3;';
        title.textContent = material.title || 'Untitled';

        var meta = document.createElement('p');
        meta.style.cssText = 'font-size:12px; color:#666; margin:0 0 8px;';
        var metaParts = [];
        if (material.category) {metaParts.push(material.category);}
        if (material.subject) {metaParts.push(material.subject);}
        meta.textContent = metaParts.join(' • ') || 'JAMB Material';

        var desc = document.createElement('p');
        desc.style.cssText = 'font-size:13px; color:#444; margin:0 0 12px; line-height:1.4;';
        var preview = material.preview || material.description || '';
        desc.textContent = preview.length > 140 ? preview.slice(0, 137) + '...' : preview;

        card.appendChild(img);
        card.appendChild(title);
        card.appendChild(meta);
        if (preview) {card.appendChild(desc);}

        var assets = Array.isArray(material.assets) ? material.assets : [];
        var primary = assets.find(function (a) { return a && a.is_primary && a.ref; }) || assets.find(function (a) { return a && a.ref; });
        var priceAmount = Number(material.price_amount || 0);
        var isFree = !Number.isFinite(priceAmount) || priceAmount <= 0;

        if (isFree) {
            if (primary && primary.ref) {
                var link = document.createElement('a');
                link.href = primary.ref;
                link.rel = 'noopener noreferrer';
                link.className = 'btn-buy';
                link.style.cssText = 'display:inline-block; text-decoration:none; width:auto; padding:10px 16px; font-size:14px;';
                link.textContent = 'Download';
                link.onclick = function (e) { e.preventDefault(); forceDownload(primary.ref, primary.filename || primary.label || 'material.pdf'); };
                card.appendChild(link);
            } else {
                var unavailable = document.createElement('p');
                unavailable.style.cssText = 'font-size:12px; color:#888; margin:0;';
                unavailable.textContent = 'File not available yet.';
                card.appendChild(unavailable);
            }
        } else {
            var owned = getOwnedMaterial(material.id);
            if (owned && Array.isArray(owned.assets) && owned.assets.length > 0) {
                var ownedLabel = document.createElement('p');
                ownedLabel.style.cssText = 'font-size:12px; color:green; font-weight:600; margin:0 0 8px;';
                ownedLabel.textContent = 'Purchased';
                card.appendChild(ownedLabel);
                owned.assets.forEach(function (asset) {
                    if (!asset || !asset.ref) {return;}
                    var ownedLink = document.createElement('a');
                    ownedLink.href = asset.ref;
                    ownedLink.rel = 'noopener noreferrer';
                    ownedLink.className = 'btn-buy';
                    ownedLink.style.cssText = 'display:inline-block; text-decoration:none; width:auto; padding:10px 16px; font-size:14px; margin:2px 0;';
                    ownedLink.textContent = 'Download: ' + (asset.label || asset.filename || 'File');
                    ownedLink.onclick = function (e) { e.preventDefault(); forceDownload(asset.ref, asset.filename || asset.label || 'material.pdf'); };
                    card.appendChild(ownedLink);
                });
            } else {
                var price = document.createElement('p');
                price.style.cssText = 'font-weight:bold; color:#001f5b; margin:0 0 10px;';
                var currency = String(material.currency || 'NGN').toUpperCase();
                var displayAmount = currency === 'NGN' ? (priceAmount / 100) : priceAmount;
                price.textContent = currency + ' ' + Number(displayAmount).toLocaleString();
                card.appendChild(price);

                var buyBtn = document.createElement('button');
                buyBtn.type = 'button';
                buyBtn.className = 'btn-buy';
                buyBtn.style.cssText = 'width:auto; padding:10px 16px; font-size:14px;';
                buyBtn.textContent = 'Buy Now';
                buyBtn.onclick = function () {
                    withButtonLoading(buyBtn, 'Starting...', function () { return buyMaterial(material.id); });
                };
                card.appendChild(buyBtn);
            }
        }

        grid.appendChild(card);
    });
}

function createWoundsToWingsCard() {
    var card = document.createElement('article');
    card.className = 'exam-card novel-study-card';
    card.style.cursor = 'default';

    var cover = document.createElement('img');
    cover.src = '/assets/wounds-to-wings-cover.svg';
    cover.alt = 'Wounds to Wings study guide cover';
    cover.className = 'novel-study-cover';

    var title = document.createElement('h3');
    title.textContent = 'Wounds to Wings: A Journey of Reclamation and Rise';

    var author = document.createElement('p');
    author.className = 'novel-study-card-author';
    author.textContent = 'Samuel Adekoya';

    var description = document.createElement('p');
    description.className = 'novel-study-card-description';
    description.textContent = 'Chapter summaries, major themes and 500 practice questions.';

    var studyLink = document.createElement('a');
    studyLink.href = PAGE_ROUTES['novel-study'];
    studyLink.className = 'btn-buy';
    studyLink.textContent = 'Study guide & quiz';
    studyLink.onclick = function (event) {
        event.preventDefault();
        showPage('novel-study');
    };

    var downloadLink = document.createElement('a');
    downloadLink.href = '/assets/wounds-to-wings-500-practice-questions.pdf';
    downloadLink.download = 'Wounds-to-Wings-500-Practice-Questions.pdf';
    downloadLink.className = 'novel-study-download-link';
    downloadLink.textContent = 'Download question PDF';

    card.appendChild(cover);
    card.appendChild(title);
    card.appendChild(author);
    card.appendChild(description);
    card.appendChild(studyLink);
    card.appendChild(downloadLink);
    return card;
}

var novelStudyData = null;
var novelStudyLoadPromise = null;
var novelQuizQuestions = [];
var novelQuizIndex = 0;
var novelQuizScore = 0;
var novelQuizAnswered = false;

function loadNovelStudy() {
    if (novelStudyData) {
        return Promise.resolve(novelStudyData);
    }
    if (novelStudyLoadPromise) {return novelStudyLoadPromise;}

    var status = document.getElementById('novel-study-status');
    if (status) {status.textContent = 'Loading study guide...';}
    novelStudyLoadPromise = fetch('/assets/wounds-to-wings-study.json', { cache: 'force-cache' })
        .then(function (response) {
            if (!response.ok) {throw new Error('Could not load the study guide.');}
            return response.json();
        })
        .then(function (data) {
            if (!data || !Array.isArray(data.chapters) || !Array.isArray(data.themes) || !Array.isArray(data.questions)) {
                throw new Error('The study guide data is incomplete.');
            }
            novelStudyData = data;
            renderNovelStudy(data);
            return data;
        })
        .catch(function (error) {
            novelStudyLoadPromise = null;
            if (status) {status.textContent = error.message || 'Could not load the study guide.';}
            return null;
        });
    return novelStudyLoadPromise;
}

function renderNovelStudy(data) {
    var status = document.getElementById('novel-study-status');
    var content = document.getElementById('novel-study-content');
    var overview = document.getElementById('novel-study-overview');
    var chapters = document.getElementById('novel-study-chapters');
    var themes = document.getElementById('novel-study-themes');
    var sectionSelect = document.getElementById('novel-quiz-section');
    if (!content || !overview || !chapters || !themes || !sectionSelect) {return;}

    overview.textContent = data.overview;
    chapters.innerHTML = '';
    data.chapters.forEach(function (chapter, index) {
        var details = document.createElement('details');
        details.className = 'novel-study-chapter';
        details.open = index === 0;
        var heading = document.createElement('summary');
        heading.textContent = 'Chapter ' + chapter.number + ': ' + chapter.title;
        details.appendChild(heading);
        chapter.summary.forEach(function (paragraph) {
            var p = document.createElement('p');
            p.textContent = paragraph;
            details.appendChild(p);
        });
        chapters.appendChild(details);
    });

    themes.innerHTML = '';
    data.themes.forEach(function (theme) {
        var item = document.createElement('li');
        var title = document.createElement('strong');
        title.textContent = theme.title + ': ';
        item.appendChild(title);
        item.appendChild(document.createTextNode(theme.description));
        themes.appendChild(item);
    });

    sectionSelect.innerHTML = '';
    var allOption = document.createElement('option');
    allOption.value = 'all';
    allOption.textContent = 'All 500 questions';
    sectionSelect.appendChild(allOption);
    data.questionSections.forEach(function (section) {
        var option = document.createElement('option');
        option.value = section.id;
        option.textContent = section.title + ' (' + (section.last - section.first + 1) + ')';
        sectionSelect.appendChild(option);
    });

    var startButton = document.getElementById('novel-quiz-start');
    var quiz = document.getElementById('novel-quiz');
    if (startButton) {
        startButton.onclick = startNovelQuiz;
        startButton.disabled = false;
    }
    if (quiz) {quiz.hidden = true;}
    content.hidden = false;
    if (status) {status.textContent = '';}
}

function startNovelQuiz() {
    if (!novelStudyData) {return;}
    var sectionId = document.getElementById('novel-quiz-section').value;
    novelQuizQuestions = novelStudyData.questions.filter(function (question) {
        return sectionId === 'all' || question.sectionId === sectionId;
    });
    novelQuizIndex = 0;
    novelQuizScore = 0;
    novelQuizAnswered = false;
    var quiz = document.getElementById('novel-quiz');
    var startButton = document.getElementById('novel-quiz-start');
    var checkButton = document.getElementById('novel-quiz-check');
    var nextButton = document.getElementById('novel-quiz-next');
    quiz.hidden = false;
    startButton.textContent = 'Restart practice';
    checkButton.hidden = false;
    nextButton.onclick = advanceNovelQuiz;
    checkButton.onclick = checkNovelQuizAnswer;
    renderNovelQuizQuestion();
}

function renderNovelQuizQuestion() {
    var question = novelQuizQuestions[novelQuizIndex];
    var fieldset = document.getElementById('novel-quiz-options');
    var counter = document.getElementById('novel-quiz-counter');
    var score = document.getElementById('novel-quiz-score');
    var prompt = document.getElementById('novel-quiz-prompt');
    var feedback = document.getElementById('novel-quiz-feedback');
    var checkButton = document.getElementById('novel-quiz-check');
    var nextButton = document.getElementById('novel-quiz-next');

    if (!question) {
        counter.textContent = 'Practice complete';
        score.textContent = 'Your score: ' + novelQuizScore + ' out of ' + novelQuizQuestions.length + '.';
        prompt.textContent = '';
        fieldset.innerHTML = '';
        fieldset.hidden = true;
        feedback.textContent = '';
        checkButton.hidden = true;
        nextButton.hidden = true;
        return;
    }

    counter.textContent = 'Question ' + (novelQuizIndex + 1) + ' of ' + novelQuizQuestions.length;
    score.textContent = 'Score: ' + novelQuizScore;
    prompt.textContent = question.number + '. ' + question.prompt;
    feedback.textContent = '';
    feedback.className = 'novel-quiz-feedback';
    fieldset.disabled = false;
    fieldset.hidden = false;
    fieldset.innerHTML = '';
    var legend = document.createElement('legend');
    legend.textContent = 'Choose one answer';
    fieldset.appendChild(legend);
    question.options.forEach(function (option) {
        var label = document.createElement('label');
        label.className = 'novel-quiz-option';
        var input = document.createElement('input');
        input.type = 'radio';
        input.name = 'novel-practice-answer';
        input.value = option.letter;
        label.appendChild(input);
        label.appendChild(document.createTextNode(' ' + option.letter + '. ' + option.text));
        fieldset.appendChild(label);
    });
    novelQuizAnswered = false;
    checkButton.disabled = false;
    checkButton.hidden = false;
    nextButton.hidden = true;
    nextButton.textContent = novelQuizIndex === novelQuizQuestions.length - 1 ? 'Finish practice' : 'Next question';
}

function checkNovelQuizAnswer() {
    if (novelQuizAnswered) {return;}
    var selected = document.querySelector('input[name="novel-practice-answer"]:checked');
    var feedback = document.getElementById('novel-quiz-feedback');
    if (!selected) {
        feedback.className = 'novel-quiz-feedback';
        feedback.textContent = 'Choose an answer before checking.';
        return;
    }

    var question = novelQuizQuestions[novelQuizIndex];
    var correctOption = question.options.find(function (option) { return option.letter === question.answer; });
    if (selected.value === question.answer) {
        novelQuizScore += 1;
        feedback.textContent = 'Correct.';
        feedback.className = 'novel-quiz-feedback is-correct';
    } else {
        feedback.textContent = 'Not quite. The answer is ' + question.answer + '. ' + (correctOption ? correctOption.text : '');
        feedback.className = 'novel-quiz-feedback is-incorrect';
    }
    novelQuizAnswered = true;
    document.getElementById('novel-quiz-options').disabled = true;
    document.getElementById('novel-quiz-check').disabled = true;
    document.getElementById('novel-quiz-score').textContent = 'Score: ' + novelQuizScore;
    document.getElementById('novel-quiz-next').hidden = false;
}

function advanceNovelQuiz() {
    if (!novelQuizAnswered) {return;}
    novelQuizIndex += 1;
    renderNovelQuizQuestion();
}

function loadJambNovels() {
    var grid = document.getElementById('novels-grid');
    var status = document.getElementById('novels-status');
    if (!grid) {return;}

    if (jambNovelsCache) {
        if (status) {status.textContent = '';}
        renderJambNovels(jambNovelsCache);
        return;
    }

    grid.innerHTML = '';
    grid.appendChild(createWoundsToWingsCard());
    if (status) {status.textContent = 'Loading novels...';}

    fetch(API_URL + '/materials', { cache: 'no-store' })
        .then(function (response) {
            return response.json().catch(function () { return []; }).then(function (data) {
                if (!response.ok) {
                    var msg = (data && data.error) ? data.error : 'Could not load novels.';
                    throw new Error(msg);
                }
                return data;
            });
        })
        .then(function (data) {
            var materials = Array.isArray(data) ? data : [];
            // Show JAMB collection materials (novels, literature texts, etc.)
            jambNovelsCache = materials.filter(function (m) {
                if (!m) {return false;}
                if (m.active === false) {return false;}
                var collection = String(m.collection || '').toLowerCase();
                return collection === 'jamb';
            });
            if (status) {status.textContent = '';}
            renderJambNovels(jambNovelsCache);
        })
        .catch(function (error) {
            if (status) {status.textContent = error.message || 'Could not load additional novels.';}
            renderJambNovels([]);
        });
}

// ⚠️ TUTORIAL PAGE LOGIC
function openTutorialsPage() {
    document.getElementById('tutorial-details').style.display = 'none';
    var grid = document.getElementById('tutorial-exam-grid');
    grid.innerHTML = 'Loading...';

    fetch(API_URL + '/exams', { cache: 'no-store' })
        .then(function (res) {
            if (!res.ok) {throw new Error('Could not load exams.');}
            return res.json();
        })
        .then(function(data) {
            dbExams = Array.isArray(data) ? data : [];
            renderTutorialGrid();
        })
        .catch(function() { grid.innerHTML = '<p style="color:red;">Failed to load tutorials. Please try again later.</p>'; });
}

function renderTutorialGrid() {
    var grid = document.getElementById('tutorial-exam-grid');
    grid.innerHTML = '';
    var hasTutorials = false;

    dbExams.forEach(function (exam) {
        // Check if tutorialPrice is greater than 0
        if (exam.tutorialAvailable) {
            hasTutorials = true;
            var card = document.createElement('div');
            card.className = 'exam-card';
            card.onclick = function () { showTutorialDetails(exam); };
            var fallbackImg = 'https://placehold.co/60x60/001f5b/ffcc00?text=' + exam.name.substring(0, 2);
            
            var img = document.createElement('img');
            img.src = exam.logo || fallbackImg;
            img.alt = exam.name;
            img.onerror = function() { this.onerror = null; this.src = fallbackImg; };
            
            var title = document.createElement('h3');
            title.style.marginTop = '10px';
            title.style.color = 'var(--primary-blue)';
            title.style.fontSize = '16px';
            title.textContent = exam.name;
            
            card.appendChild(img);
            card.appendChild(title);
            grid.appendChild(card);
        }
    });

    if (!hasTutorials) {
        grid.innerHTML = '<p style="text-align:center; color:#666; grid-column: 1 / -1;">No tutorials are currently available. Check back later!</p>';
    }
}

function showTutorialDetails(exam) {
    selectedTutorialExam = exam;
    document.getElementById('tut-exam-name').innerText = exam.name + ' Tutorials & Classes';
    document.getElementById('tut-benefits').innerText = exam.tutorialBenefits || 'No details provided.';
    document.getElementById('tut-price').innerText = exam.tutorialPrice;
    document.getElementById('tutorial-details').style.display = 'block';
    document.getElementById('tutorial-checkout-form').style.display = 'block';
    var previousSuccess = document.getElementById('tutorial-payment-success');
    if (previousSuccess) {previousSuccess.remove();}
    var previousError = document.getElementById('tutorial-payment-error');
    if (previousError) {previousError.remove();}
    try {
        document.getElementById('tutorial-email').value = localStorage.getItem('sa_email') || '';
    } catch (_err) {
        document.getElementById('tutorial-email').value = '';
    }
    window.scrollTo(0, 0);
}

async function payForTutorial() {
    if (!selectedTutorialExam) {return;}
    var emailInput = document.getElementById('tutorial-email');
    var email = emailInput.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        emailInput.focus();
        alert('Enter a valid email address for your receipt.');
        return;
    }

    var examId = selectedTutorialExam.id;
    var button = document.querySelector('#tutorial-details .btn-buy');
    var originalText = button.innerText;
    var resetButton = function () {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.innerText = originalText;
    };
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.innerText = 'Starting payment...';

    try {
        var ready = await whenPaystackReady();
        if (!ready) {throw new Error('Payment library could not load.');}
        try {
            localStorage.setItem('sa_email', email);
        } catch (_err) {
            // Checkout can continue without remembering the email.
        }

        var response = await fetch(API_URL + '/tutorials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'initialize', examId: examId, email: email })
        });
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) {throw new Error(data.error || 'Could not start tutorial checkout.');}

        var popup = new PaystackPop();
        popup.resumeTransaction(data.accessCode, {
            onSuccess: function (transaction) {
                button.disabled = true;
                button.setAttribute('aria-busy', 'true');
                button.innerText = 'Verifying payment...';
                verifyTutorialPayment(examId, transaction.reference || data.reference).finally(resetButton);
            },
            onCancel: resetButton,
            onError: function (error) {
                resetButton();
                alert((error && error.message) || 'Payment could not load.');
            }
        });
    } catch (error) {
        resetButton();
        alert(error.message || 'Could not start tutorial checkout.');
    }
}

async function verifyTutorialPayment(examId, reference) {
    try {
        var payload = { action: 'verify', reference: reference };
        if (examId) {payload.examId = examId;}
        var response = await fetch(API_URL + '/tutorials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) {throw new Error(data.error || 'Payment could not be verified.');}

        var details = document.getElementById('tutorial-details');
        details.style.display = 'block';
        var checkoutForm = document.getElementById('tutorial-checkout-form');
        if (checkoutForm) {checkoutForm.style.display = 'none';}
        var previousSuccess = document.getElementById('tutorial-payment-success');
        if (previousSuccess) {previousSuccess.remove();}
        var success = document.createElement('div');
        success.id = 'tutorial-payment-success';
        success.style.cssText = 'background:#e8f5e9;border:2px solid #4caf50;padding:20px;border-radius:10px;text-align:center;';
        var heading = document.createElement('h3');
        heading.textContent = 'Payment Successful' + (data.examName ? ' — ' + data.examName : '') + '!';
        heading.style.color = '#2e7d32';
        var message = document.createElement('p');
        message.textContent = 'Click below to join your tutorial class.';
        var link = document.createElement('a');
        link.href = data.link;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Join Class Now';
        link.style.cssText = 'background:#25D366;color:white;padding:15px 30px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;margin-top:15px;';
        success.appendChild(heading);
        success.appendChild(message);
        success.appendChild(link);
        details.appendChild(success);
        if (window.location.search) {
            try {
                window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
            } catch (_err) {
                // Payment verification is complete even if the URL cannot be cleaned.
            }
        }
    } catch (error) {
        var failureDetails = document.getElementById('tutorial-details');
        failureDetails.style.display = 'block';
        var failurePreviousError = document.getElementById('tutorial-payment-error');
        if (failurePreviousError) {failurePreviousError.remove();}
        var failure = document.createElement('div');
        failure.id = 'tutorial-payment-error';
        failure.style.cssText = 'background:#fff4e5;border:1px solid #f0ad4e;padding:15px;border-radius:8px;margin-top:15px;text-align:center;';
        var failureMessage = document.createElement('p');
        failureMessage.textContent = error.message || 'Payment verification could not complete. Please try again.';
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn-buy';
        retry.textContent = 'Retry Payment Verification';
        retry.onclick = function () {
            withButtonLoading(retry, 'Verifying...', function () {
                return verifyTutorialPayment(examId, reference);
            });
        };
        failure.appendChild(failureMessage);
        failure.appendChild(retry);
        failureDetails.appendChild(failure);
    }
}

// -------------------------

function openExamPackages(examId, options) {
    options = options || {};
    currentExam = dbExams.find(function (e) { return e.id === examId; });
    if (!currentExam) {return;}
    var titleEl = document.getElementById('pkg-exam-title');
    if (titleEl) {titleEl.innerText = currentExam.name + ' Packages';}
    var noteEl = document.getElementById('exam-note');
    if (noteEl) {noteEl.innerText = 'All ' + currentExam.name + ' questions and answers drop a day before the exam. Subscribe now to secure your PIN!';}
    var shareBtn = document.getElementById('share-link-btn');
    if (shareBtn) {
        shareBtn.onclick = function () {
            return withButtonLoading(shareBtn, 'Copying...', async function () {
                var url = window.location.origin + PAGE_ROUTES.packages + '?exam=' + encodeURIComponent(currentExam.slug);
                try {
                    await navigator.clipboard.writeText(url);
                    alert('Shareable link copied: ' + url);
                } catch (error) {
                    alert('Could not copy the shareable link. ' + (error.message || ''));
                }
            });
        };
    }
    var prices = currentExam.prices || {};
    document.getElementById('price-per-subject').innerText = prices.per_subject || 0;
    document.getElementById('price-per-dept').innerText = prices.per_dept || 0;
    document.getElementById('price-all-subjects').innerText = prices.all_subjects || 0;
    var allow = currentExam.allow || {};
    document.getElementById('pkg-per-subject').style.display = allow.per_subject ? 'block' : 'none';
    document.getElementById('pkg-per-dept').style.display = allow.per_dept ? 'block' : 'none';
    document.getElementById('pkg-all-subjects').style.display = allow.all_subjects ? 'block' : 'none';
    showPage('packages', {
        search: '?exam=' + encodeURIComponent(currentExam.slug),
        replace: options.replace === true
    });
}

function openCheckout(packageType) {
    if (!currentExam) {return;}
    currentPackageType = packageType;
    var previewArea = document.getElementById('preview-image-area');
    var previewImg = document.getElementById('subject-preview-img');
    var subjectArea = document.getElementById('subject-selection-area');
    var subjectCheckboxes = document.getElementById('subject-checkboxes');
    var instructionText = document.getElementById('subject-instruction');
    var emailInput = document.getElementById('checkout-email');
    var titleEl = document.getElementById('checkout-title');
    if (titleEl) {titleEl.innerText = currentExam.name + ' — ' + packageType.replace('_', ' ');}
    if (emailInput && !emailInput.value) {
        try {
            emailInput.value = localStorage.getItem('sa_email') || '';
        } catch (_err) {
            // The email can still be entered manually.
        }
    }
    if (packageType === 'per_subject') {
        currentPrice = currentExam.prices.per_subject;
        subjectArea.style.display = 'block';
        previewArea.style.display = 'block';
        previewImg.src = PLACEHOLDER_SELECT;
        if (instructionText) {instructionText.style.display = 'none';}
        var html = '';
        currentExam.subjects.forEach(function (sub) { html += '<label style="display:block; padding:5px;"><input type="checkbox" name="subject" value="' + escapeHtml(sub.name) + '"> ' + escapeHtml(sub.name) + '</label>'; });
        subjectCheckboxes.innerHTML = html;
        subjectCheckboxes.querySelectorAll('input[name="subject"]').forEach(function (cb) { cb.addEventListener('change', function () { updatePreviewAndLimit(cb, 1); }); });
    } else if (packageType === 'per_dept') {
        currentPrice = currentExam.prices.per_dept;
        subjectArea.style.display = 'block';
        previewArea.style.display = 'none';
        var examNameUpper = currentExam.name.toUpperCase();
        var maxSubs = (examNameUpper.indexOf('JAMB') !== -1 || examNameUpper.indexOf('JUPEB') !== -1 || examNameUpper.indexOf('IJMB') !== -1 || examNameUpper.indexOf('POST UTME') !== -1) ? 4 : 9;
        if (instructionText) { instructionText.style.display = 'block'; instructionText.innerText = 'Please select the ' + maxSubs + ' subjects for your department.'; }
        var deptHtml = '';
        currentExam.subjects.forEach(function (sub) { deptHtml += '<label style="display:block; padding:5px;"><input type="checkbox" name="subject" value="' + escapeHtml(sub.name) + '"> ' + escapeHtml(sub.name) + '</label>'; });
        subjectCheckboxes.innerHTML = deptHtml;
        subjectCheckboxes.querySelectorAll('input[name="subject"]').forEach(function (cb) { cb.addEventListener('change', function () { limitSubjects(cb, maxSubs); }); });
    } else {
        currentPrice = currentExam.prices.all_subjects;
        subjectArea.style.display = 'none';
        previewArea.style.display = 'none';
        if (instructionText) {instructionText.style.display = 'none';}
    }
    document.getElementById('checkout-amount').innerText = '₦' + currentPrice;
    document.getElementById('checkout-modal').style.display = 'flex';
}

function updatePreviewAndLimit(checkbox, max) {
    var checked = document.querySelectorAll('input[name="subject"]:checked');
    if (max === 1) { checked.forEach(function (cb) { if (cb !== checkbox) {cb.checked = false;} }); }
    else if (checked.length > max) { checkbox.checked = false; alert('Max ' + max + ' subjects allowed.'); return; }
    if (checkbox.checked) {
        var subData = currentExam.subjects.find(function (s) { return s.name === checkbox.value; });
        document.getElementById('subject-preview-img').src = (subData && subData.thumbnail) || PLACEHOLDER_NO_IMAGE;
    } else {
        document.getElementById('subject-preview-img').src = PLACEHOLDER_SELECT;
    }
}

function limitSubjects(checkbox, max) {
    var checked = document.querySelectorAll('input[name="subject"]:checked');
    if (checked.length > max) { checkbox.checked = false; alert('Max ' + max + ' subjects allowed.'); }
}

function closeModal(id) { var modal = document.getElementById(id); if (modal) {modal.style.display = 'none';} }

function payWithPaystack() {
    if (!currentExam) {return;}
    var selectedSubjects = [];
    if (currentPackageType !== 'all_subjects') {
        var checked = document.querySelectorAll('input[name="subject"]:checked');
        checked.forEach(function (cb) { selectedSubjects.push(cb.value); });
        if (selectedSubjects.length === 0) {return alert('Select at least one subject.');}
        if (currentPackageType === 'per_subject' && selectedSubjects.length !== 1) {return alert('Select exactly one subject.');}
    }
    var emailInput = document.getElementById('checkout-email');
    var email = emailInput ? emailInput.value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { if (emailInput) {emailInput.focus();} return alert('Enter a valid email address.'); }
    var subjects = currentPackageType === 'all_subjects' ? currentExam.subjects.map(function (s) { return s.name; }) : selectedSubjects;
    var payButton = document.querySelector('.btn-paystack');
    var originalText = payButton ? payButton.innerText : 'Pay with Paystack';
    var deviceId = getDeviceId();
    try {
        setVerifiedLocalStorage('sa_device_id', deviceId);
    } catch (error) {
        alert(error.message || 'Enable browser storage before starting checkout.');
        return;
    }
    if (payButton) {
        payButton.disabled = true;
        payButton.setAttribute('aria-busy', 'true');
        payButton.innerText = 'Starting payment...';
    }
    if (!isPaystackReady()) {
        whenPaystackReady().then(function (ready) {
            if (payButton) { payButton.disabled = false; payButton.removeAttribute('aria-busy'); payButton.innerText = originalText; }
            if (!ready) { alert('Payment library could not load.'); } else { payWithPaystack(); }
        });
        return;
    }
    Promise.all([ getPaystackPublicKey(), fetch(API_URL + '/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ examId: currentExam.id, packageType: currentPackageType, subjects: subjects, email: email, deviceId: deviceId }) }).then(function (response) { return response.json().catch(function () { return {}; }).then(function (data) { if (!response.ok) {throw new Error(data.error || 'Checkout failed.');} return data; }); }) ])
        .then(function (results) {
            var publicKey = results[0]; var data = results[1];
            try {
                localStorage.setItem('sa_email', email);
            } catch (error) {
                console.warn('Could not remember checkout email:', error.message);
            }
            addPendingPayment({
                reference: data.reference,
                examId: currentExam.id,
                examName: currentExam.name,
                packageType: currentPackageType,
                subjects: subjects,
                date: new Date().toISOString()
            });
            closeModal('checkout-modal');
            var amountKobo = Math.round(Number(data.amount || currentPrice) * 100);
            var popup = new PaystackPop();
            var resetPayButton = function () { if (payButton) { payButton.disabled = false; payButton.removeAttribute('aria-busy'); payButton.innerText = originalText; } };
            var callbacks = {
                onSuccess: function (transaction) {
                    if (payButton) {payButton.innerText = 'Verifying payment...';}
                    var reference = transaction && transaction.reference ? transaction.reference : data.reference;
                    claimPayment(reference).finally(resetPayButton);
                },
                onCancel: resetPayButton,
                onError: function (error) { resetPayButton(); alert((error && error.message) || 'Payment could not load.'); }
            };
            if (data.accessCode) { popup.resumeTransaction(data.accessCode, callbacks); }
            else { popup.newTransaction({ key: publicKey, email: email, amount: amountKobo, currency: data.currency || 'NGN', reference: data.reference, onSuccess: callbacks.onSuccess, onCancel: callbacks.onCancel, onError: callbacks.onError }); }
        })
        .catch(function (error) {
            if (payButton) {
                payButton.disabled = false;
                payButton.removeAttribute('aria-busy');
                payButton.innerText = originalText;
            }
            alert(error.message || 'Checkout failed.');
        });
}

function claimPayment(reference, attempt) {
    var tries = typeof attempt === 'number' ? attempt : 0;
    reference = String(reference || '').trim().toUpperCase();
    return fetch(API_URL + '/pins/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: reference, deviceId: getDeviceId() }) })
        .then(function (response) { return response.json().catch(function () { return {}; }).then(function (data) { if (!response.ok) { var error = new Error(data.error || 'Could not verify payment.'); error.status = response.status; throw error; } return data; }); })
        .then(function (data) {
            savePinLocally({ pin: data.pin, examId: data.examId, examName: data.examName, subjects: data.subjects, date: data.date, reference: data.reference });
            try {
                removePendingPayment(reference);
            } catch (error) {
                console.warn('Could not clear the recovered payment reference:', error.message);
            }
            clearReturnedPayment(reference);
            showSuccessPin(data);
            return data;
        })
        .catch(function (error) { if (error.status === 402 && tries < 3) { return new Promise(function (resolve) { setTimeout(resolve, 2500); }).then(function () { return claimPayment(reference, tries + 1); }); } alert(error.message || 'Could not verify payment. Your recovery details are still available under My PINs.'); });
}

function showSuccessPin(data) {
    var pinEl = document.getElementById('generated-pin'); if (pinEl) {pinEl.innerText = data.pin;}
    var verifyInput = document.getElementById('user-pin-input'); if (verifyInput) {verifyInput.value = data.pin;}
    var modal = document.getElementById('success-modal'); if (modal) {modal.style.display = 'flex';}
}

// ── WAEC / NECO result-checker PIN products ────────────────────────────────

function setResultText(id, value) {
    var el = document.getElementById(id);
    if (el) {el.textContent = value;}
}

function resultVoucherUrl(data) {
    return API_URL + '/result-pins/voucher?reference=' + encodeURIComponent(data.reference) +
        '&token=' + encodeURIComponent(data.claimToken || '');
}

// The receipt template uses {{{html}}}, so EmailJS inserts this body as raw
// HTML. Every dynamic value is escaped here before it reaches the template.
function buildResultEmailHtml(data) {
    var label = data.serial ? 'PIN and serial' : 'token';
    var portalUrl = /^https?:\/\//i.test(String(data.portalUrl || '')) ? String(data.portalUrl) : '';
    var downloadUrl = window.location.origin + resultVoucherUrl(data);
    var amount = 'NGN ' + Number(data.amount || 0).toLocaleString();

    return [
        '<div style="font-family:Arial,Helvetica,sans-serif;color:#222;line-height:1.5;">',
        '<h2 style="color:#001f5b;margin:0 0 12px;">Success Academy</h2>',
        '<p style="margin:0 0 12px;">Your ' + escapeHtml(label) + ' is below.</p>',
        '<div style="padding:14px;border:1px solid #ddd;border-radius:6px;background:#f8f9fa;margin-bottom:12px;">',
        '<div style="font-size:12px;color:#666;">' + escapeHtml(label.toUpperCase()) + '</div>',
        '<div style="font-size:20px;font-weight:bold;letter-spacing:2px;color:#001f5b;word-break:break-all;">' + escapeHtml(data.pin || '') + '</div>',
        data.serial ? '<div style="margin-top:6px;">Serial: <strong>' + escapeHtml(data.serial) + '</strong></div>' : '',
        '</div>',
        '<p style="margin:0 0 6px;">Reference: ' + escapeHtml(data.reference || '') + '</p>',
        '<p style="margin:0 0 6px;">Amount: ' + escapeHtml(amount) + '</p>',
        '<p style="margin:0 0 12px;"><a href="' + escapeHtml(downloadUrl) + '">Download voucher</a></p>',
        portalUrl ? '<p style="margin:0 0 12px;"><a href="' + escapeHtml(portalUrl) + '">Check your result</a></p>' : '',
        '<p style="margin:0;color:#666;font-size:12px;">Keep this email safe. One ' + escapeHtml(label) + ' is for one candidate.</p>',
        '</div>'
    ].join('');
}

function renderResultProducts(products) {
    var grid = document.getElementById('result-product-grid');
    if (!grid) {return;}
    grid.innerHTML = '';

    if (!products || products.length === 0) {
        grid.innerHTML = '<p style="text-align:center; color:#666;">No result PIN products are available right now.</p>';
        return;
    }

    products.forEach(function (product) {
        var card = document.createElement('div');
        card.className = 'exam-card';
        card.setAttribute('data-result-product', product.id);

        var logo = String(product.logo || '');
        var src = /^https?:\/\//i.test(logo) ? logo : '/' + logo.replace(/^\/+/, '');
        var img = document.createElement('img');
        img.src = logo ? src : '/assets/logo.png';
        img.alt = product.name;

        var title = document.createElement('h3');
        title.style.cssText = 'margin-top:10px; color:var(--primary-blue); font-size:16px;';
        title.textContent = product.name;

        var price = document.createElement('p');
        price.style.cssText = 'font-weight:bold; color:#001f5b; margin:6px 0;';
        price.textContent = '₦' + Number(product.price).toLocaleString();

        var stock = document.createElement('p');
        stock.style.cssText = 'font-size:12px; color:#666; margin:0 0 10px;';
        stock.textContent = product.available + ' available';

        var button = document.createElement('button');
        button.className = 'btn-buy';
        button.textContent = product.available > 0 ? 'Buy Now' : 'Out of Stock';
        button.disabled = product.available === 0;
        button.onclick = function () {
            withButtonLoading(this, 'Starting...', function () { return payForResultProduct(product.id); });
        };

        card.appendChild(img);
        card.appendChild(title);
        card.appendChild(price);
        card.appendChild(stock);
        card.appendChild(button);
        grid.appendChild(card);
    });
}

function focusResultProduct(productId) {
    if (!productId) {return;}
    var grid = document.getElementById('result-product-grid');
    if (!grid) {return;}
    var cards = Array.prototype.slice.call(grid.querySelectorAll('[data-result-product]'));
    cards.forEach(function (card) { card.classList.remove('result-focus'); });
    var target = cards.find(function (card) { return card.getAttribute('data-result-product') === productId; });
    if (!target) {return;}
    target.classList.add('result-focus');
    if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
}

function loadResultProducts(focusProductId) {
    var grid = document.getElementById('result-product-grid');
    if (!grid) {return Promise.resolve();}
    grid.innerHTML = 'Loading...';
    return fetch(API_URL + '/result-pins/catalog', { cache: 'no-store' })
        .then(function (response) { return response.json().catch(function () { return {}; }).then(function (data) { if (!response.ok) {throw new Error(data.error || 'Could not load result PINs.');} return data; }); })
        .then(function (data) {
            resultProducts = Array.isArray(data.products) ? data.products : [];
            renderResultProducts(resultProducts);
            focusResultProduct(focusProductId);
        })
        .catch(function (error) {
            grid.innerHTML = '';
            setResultText('result-status', error.message || 'Could not load result PINs.');
        });
}

function payForResultProduct(productId) {
    var product = resultProducts.find(function (item) { return item.id === productId; });
    if (!product) {return Promise.resolve();}

    var emailInput = document.getElementById('result-email');
    var email = emailInput ? emailInput.value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        if (emailInput) {emailInput.focus();}
        alert('Enter a valid email address for your PIN and receipt.');
        return Promise.resolve();
    }
    try { localStorage.setItem('sa_email', email); } catch (_err) { /* optional */ }

    var deviceId = getDeviceId();
    try {
        setVerifiedLocalStorage('sa_device_id', deviceId);
    } catch (error) {
        alert(error.message || 'Enable browser storage before starting checkout.');
        return Promise.resolve();
    }

    var startCheckout = function () {
        return Promise.all([
            getPaystackPublicKey(),
            fetch(API_URL + '/result-pins/checkout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ productId: productId, email: email, deviceId: deviceId })
            }).then(function (response) {
                return response.json().catch(function () { return {}; }).then(function (data) {
                    if (!response.ok) {throw new Error(data.error || 'Checkout failed.');}
                    return data;
                });
            })
        ]).then(function (results) {
            var publicKey = results[0];
            var data = results[1];
            return new Promise(function (resolve, reject) {
                var popup = new PaystackPop();
                var callbacks = {
                    onSuccess: function (transaction) {
                        var reference = (transaction && transaction.reference) || data.reference;
                        resolve(claimResultPayment(reference, 0));
                    },
                    onCancel: function () { resolve(null); },
                    onError: function (error) { reject(new Error((error && error.message) || 'Payment could not load.')); }
                };
                if (data.accessCode) {
                    popup.resumeTransaction(data.accessCode, callbacks);
                } else {
                    popup.newTransaction({
                        key: publicKey,
                        email: email,
                        amount: Math.round(Number(data.amount) * 100),
                        currency: data.currency || 'NGN',
                        reference: data.reference,
                        onSuccess: callbacks.onSuccess,
                        onCancel: callbacks.onCancel,
                        onError: callbacks.onError
                    });
                }
            });
        });
    };

    if (!isPaystackReady()) {
        return whenPaystackReady().then(function (ready) {
            if (!ready) {alert('Payment library could not load.'); return null;}
            return startCheckout();
        });
    }
    return startCheckout();
}

function claimResultPayment(reference, attempt) {
    var tries = Number(attempt) || 0;
    reference = String(reference || '').trim().toUpperCase();
    return fetch(API_URL + '/result-pins/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: reference, deviceId: getDeviceId() })
    })
        .then(function (response) {
            return response.json().catch(function () { return {}; }).then(function (data) {
                if (!response.ok) {var error = new Error(data.error || 'Could not verify payment.'); error.status = response.status; throw error;}
                return data;
            });
        })
        .then(function (data) {
            setResultText('result-status', '');
            clearReturnedPayment(reference);
            showResultSuccess(data);
            return data;
        })
        .catch(function (error) {
            if (error.status === 402 && tries < 3) {
                return new Promise(function (resolve) { setTimeout(resolve, 2500); })
                    .then(function () { return claimResultPayment(reference, tries + 1); });
            }
            setResultText('result-status', error.message || 'Could not verify payment.');
            return null;
        });
}

function waitForEmailJS() {
    if (window.emailjs && typeof window.emailjs.send === 'function') {return Promise.resolve(true);}
    var waited = 0;
    return new Promise(function (resolve) {
        var timer = setInterval(function () {
            waited += 100;
            if (window.emailjs && typeof window.emailjs.send === 'function') {
                clearInterval(timer);
                resolve(true);
            } else if (waited >= 5000) {
                clearInterval(timer);
                resolve(false);
            }
        }, 100);
    });
}

function loadResultEmailConfig() {
    if (resultEmailConfig) {return Promise.resolve(resultEmailConfig);}
    return fetch(API_URL + '/result-pins/emailjs', { cache: 'no-store' })
        .then(function (response) { return response.json().catch(function () { return {}; }); })
        .then(function (config) {
            resultEmailConfig = config && config.enabled ? config : null;
            return resultEmailConfig;
        })
        .catch(function () { resultEmailConfig = null; return null; });
}

async function sendResultEmail(data) {
    var status = document.getElementById('result-email-status');
    var retry = document.getElementById('result-email-retry');
    if (!data || !data.claimToken) {return;}
    var setStatus = function (message, color) {
        if (status) {status.textContent = message; status.style.color = color || '#666';}
    };

    var config = await loadResultEmailConfig();
    if (!config) {
        setStatus('Email is not available. Use the download button.', '#b42318');
        return;
    }
    if (!await waitForEmailJS()) {
        setStatus('Email could not load. Use the download button.', '#b42318');
        return;
    }

    setStatus('Sending email...', '#0066cc');
    try {
        await window.emailjs.send(
            config.serviceId,
            config.templateId,
            {
                to_email: data.email || '',
                html: buildResultEmailHtml(data)
            },
            {
                publicKey: config.publicKey,
                limitRate: { id: 'sa-result-receipt', throttle: 1000 }
            }
        );
    } catch (error) {
        setStatus('Email failed. Retry or use the download button.', '#b42318');
        if (retry) {retry.style.display = 'inline-block';}
        return;
    }

    try {
        await fetch(API_URL + '/result-pins/emailed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reference: data.reference, token: data.claimToken })
        });
    } catch (_err) {
        // The receipt was sent; recording the outcome is best-effort.
    }
    setStatus('Sent to ' + (data.email || 'your email') + '. Check your inbox.', 'green');
    if (retry) {retry.style.display = 'none';}
}

function showResultSuccess(data) {
    currentResultDelivery = data;
    var panel = document.getElementById('result-success');
    if (!panel) {return;}

    setResultText('result-pin', data.pin);
    setResultText('result-serial', data.serial || '');
    setResultText('result-reference-line', 'Reference: ' + data.reference);
    setResultText('result-credential-label', data.serial ? 'PIN and serial' : 'token');

    var serialLine = document.getElementById('result-serial-line');
    if (serialLine) {serialLine.style.display = data.serial ? 'block' : 'none';}

    var portalLink = document.getElementById('result-portal-link');
    if (portalLink) {
        portalLink.href = data.portalUrl || '#';
        portalLink.style.display = data.portalUrl ? 'inline' : 'none';
    }

    var downloadButton = document.getElementById('result-download-btn');
    if (downloadButton) {
        downloadButton.onclick = function () {
            window.location.href = resultVoucherUrl(data);
        };
    }

    var retryButton = document.getElementById('result-email-retry');
    if (retryButton) {
        retryButton.style.display = 'none';
        retryButton.onclick = function () {
            withButtonLoading(this, 'Sending...', function () { return sendResultEmail(currentResultDelivery); });
        };
    }

    setResultText('result-email-status', 'Sending email...');
    panel.style.display = 'block';
    panel.scrollIntoView({ block: 'center' });
    sendResultEmail(data);
}

function saveMaterialLocally(data) {
    var entry = {
        reference: String(data.reference || ''),
        materialId: String(data.materialId || ''),
        materialTitle: String(data.materialTitle || 'Material'),
        assets: Array.isArray(data.assets) ? data.assets : [],
        coverImage: data.coverImage || null,
        date: data.date || new Date().toISOString()
    };
    var stored = [];
    try {
        var raw = localStorage.getItem('sa_my_materials');
        stored = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(stored)) {stored = [];}
    } catch (_err) {
        stored = [];
    }
    if (!stored.some(function (item) { return item.reference === entry.reference; })) {
        stored.push(entry);
        try { localStorage.setItem('sa_my_materials', JSON.stringify(stored)); } catch (_err) { /* optional */ }
    }
    return entry;
}

function getOwnedMaterial(materialId) {
    try {
        var raw = localStorage.getItem('sa_my_materials');
        var stored = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(stored)) {return null;}
        return stored.find(function (item) { return String(item.materialId) === String(materialId); }) || null;
    } catch (_err) {
        return null;
    }
}

function showMaterialPurchaseSuccess(data) {
    var panel = document.getElementById('novel-purchase-success');
    var title = document.getElementById('novel-purchase-title');
    var downloads = document.getElementById('novel-purchase-downloads');
    var refLine = document.getElementById('novel-purchase-reference');
    if (!panel) {return;}
    if (title) {title.textContent = data.materialTitle || 'Material';}
    if (refLine) {refLine.textContent = 'Reference: ' + (data.reference || '');}
    if (downloads) {
        downloads.innerHTML = '';
        var assets = Array.isArray(data.assets) ? data.assets : [];
        if (assets.length === 0) {
            var empty = document.createElement('p');
            empty.style.cssText = 'color:#666; font-size:13px;';
            empty.textContent = 'No downloadable files found. Please contact support.';
            downloads.appendChild(empty);
        } else {
            assets.forEach(function (asset) {
                if (!asset || !asset.ref) {return;}
                var a = document.createElement('a');
                a.href = asset.ref;
                a.rel = 'noopener noreferrer';
                a.className = 'btn-buy';
                a.style.cssText = 'display:inline-block; text-decoration:none; width:auto; padding:10px 16px; font-size:14px;';
                a.textContent = 'Download: ' + (asset.label || asset.filename || 'File');
                a.onclick = function (e) { e.preventDefault(); forceDownload(asset.ref, asset.filename || asset.label || 'material.pdf'); };
                downloads.appendChild(a);
            });
        }
    }
    panel.style.display = 'block';
    panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function claimMaterialPayment(reference, attempt) {
    var tries = Number(attempt) || 0;
    reference = String(reference || '').trim().toUpperCase();
    setResultText('novels-status', 'Verifying payment...');
    return fetch(API_URL + '/materials/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: reference, deviceId: getDeviceId() })
    })
        .then(function (response) {
            return response.json().catch(function () { return {}; }).then(function (data) {
                if (!response.ok) {var error = new Error(data.error || 'Could not verify payment.'); error.status = response.status; throw error;}
                return data;
            });
        })
        .then(function (data) {
            saveMaterialLocally(data);
            try { removePendingPayment(reference); } catch (_err) { /* optional */ }
            clearReturnedPayment(reference);
            setResultText('novels-status', '');
            showMaterialPurchaseSuccess(data);
            return data;
        })
        .catch(function (error) {
            if (error.status === 402 && tries < 3) {
                return new Promise(function (resolve) { setTimeout(resolve, 2500); })
                    .then(function () { return claimMaterialPayment(reference, tries + 1); });
            }
            setResultText('novels-status', error.message || 'Could not verify payment.');
            return null;
        });
}

function buyMaterial(materialId) {
    var emailInput = document.getElementById('novel-email');
    var email = emailInput ? emailInput.value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        if (emailInput) {emailInput.focus();}
        alert('Enter a valid email address to continue.');
        return Promise.resolve();
    }
    try { localStorage.setItem('sa_email', email); } catch (_err) { /* optional */ }

    var deviceId = getDeviceId();
    try {
        setVerifiedLocalStorage('sa_device_id', deviceId);
    } catch (error) {
        alert(error.message || 'Enable browser storage before starting checkout.');
        return Promise.resolve();
    }

    var startCheckout = function () {
        return Promise.all([
            getPaystackPublicKey(),
            fetch(API_URL + '/materials/checkout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ materialId: materialId, email: email, deviceId: deviceId })
            }).then(function (response) {
                return response.json().catch(function () { return {}; }).then(function (data) {
                    if (!response.ok) {throw new Error(data.error || 'Checkout failed.');}
                    return data;
                });
            })
        ]).then(function (results) {
            var publicKey = results[0];
            var data = results[1];
            try {
                addPendingPayment({
                    reference: data.reference,
                    materialId: materialId,
                    productType: 'material',
                    date: new Date().toISOString()
                });
            } catch (_err) { /* optional */ }
            return new Promise(function (resolve, reject) {
                var popup = new PaystackPop();
                var callbacks = {
                    onSuccess: function (transaction) {
                        var reference = (transaction && transaction.reference) || data.reference;
                        resolve(claimMaterialPayment(reference, 0));
                    },
                    onCancel: function () { resolve(null); },
                    onError: function (error) { reject(new Error((error && error.message) || 'Payment could not load.')); }
                };
                if (data.accessCode) {
                    popup.resumeTransaction(data.accessCode, callbacks);
                } else {
                    popup.newTransaction({
                        key: publicKey,
                        email: email,
                        amount: Math.round(Number(data.amount) * 100),
                        currency: data.currency || 'NGN',
                        reference: data.reference,
                        onSuccess: callbacks.onSuccess,
                        onCancel: callbacks.onCancel,
                        onError: callbacks.onError
                    });
                }
            });
        });
    };

    if (!isPaystackReady()) {
        return whenPaystackReady().then(function (ready) {
            if (!ready) {alert('Payment library could not load.'); return null;}
            return startCheckout();
        });
    }
    return startCheckout().catch(function (error) {
        alert(error.message || 'Could not start payment.');
        return null;
    });
}

function handleReturnedPayment() {
    var params = new URLSearchParams(window.location.search);
    var reference = params.get('reference') || params.get('trxref');
    if (!reference) {return;}
    if (/^TUT_[A-F0-9]{16}$/.test(reference)) {
        showPage('tutorials');
        verifyTutorialPayment(null, reference);
        return;
    }
    if (/^RES_[A-F0-9]{16}$/i.test(reference)) {
        showPage('results', { skipHistory: true });
        claimResultPayment(reference, 0);
        return;
    }
    if (/^MAT_[A-F0-9]{16}$/i.test(reference)) {
        showPage('novels', { skipHistory: true });
        claimMaterialPayment(reference, 0);
        return;
    }
    if (!/^SA_[A-F0-9]{16,64}$/i.test(reference)) { alert('Invalid payment reference.'); return; }
    claimPayment(reference, 0);
}

function clearReturnedPayment(reference) {
    var params = new URLSearchParams(window.location.search);
    var returnedReference = params.get('reference') || params.get('trxref');
    if (returnedReference !== reference) {return;}
    try {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
    } catch (_err) {
        // The saved PIN and pending reference remain available if URL cleanup fails.
    }
}

function verifyAndShowContent() {
    var inputPin = document.getElementById('user-pin-input').value.trim().toUpperCase();
    var errorMsg = document.getElementById('pin-error');
    var contentDisplay = document.getElementById('content-display');
    var answersDiv = document.getElementById('actual-answers');
    errorMsg.style.display = 'none'; contentDisplay.style.display = 'none';
    if (!inputPin) {return alert('Please enter a PIN.');}
    return fetch(API_URL + '/pins/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ pin: inputPin, deviceId: getDeviceId() }) })
        .then(function (response) { return response.json().catch(function () { return {}; }).then(function (data) { return { status: response.status, ok: response.ok, data: data }; }); })
        .then(function (result) {
            if (!result.ok) { errorMsg.innerText = result.data.error || 'Invalid PIN'; errorMsg.style.display = 'block'; return; }
            var pinData = result.data; var subjects = Array.isArray(pinData.subjects) ? pinData.subjects : []; var contentText = '';
            subjects.forEach(function (subject) { if (subject.content && subject.content.trim() !== '') { contentText += '--- ' + subject.name.toUpperCase() + ' ---\n'; contentText += subject.content + '\n\n'; } });
            answersDiv.innerHTML = '<pre style="font-family:monospace; white-space:pre-wrap; margin-bottom:20px; color:black; font-size:16px;">' + escapeHtml(contentText) + '</pre>';
            var hasImages = false;
            subjects.forEach(function (subject) { var images = Array.isArray(subject.qaImages) ? subject.qaImages : []; if (images.length === 0) {return;} hasImages = true; answersDiv.innerHTML += '<h4 style="margin-top:15px; color:var(--primary-blue);">' + escapeHtml(subject.name) + ' Images:</h4><div style="display:flex; flex-wrap:wrap; gap:10px;">'; images.forEach(function (imgUrl) { if (/^https?:\/\//i.test(String(imgUrl))) { answersDiv.innerHTML += '<img src="' + escapeHtml(imgUrl) + '" alt="' + escapeHtml(subject.name) + '" style="max-width:100%; border-radius:5px; border:1px solid #ddd;">'; } }); answersDiv.innerHTML += '</div>'; });
            if (contentText.trim() === '' && !hasImages) { answersDiv.innerHTML = '<p style="color:red;">No content found. Please contact support.</p>'; }
            contentDisplay.style.display = 'block';
        })
        .catch(function (_error) { errorMsg.innerText = 'Connection error. Please try again later.'; errorMsg.style.display = 'block'; contentDisplay.style.display = 'none'; });
}

var enquiryForm = document.getElementById('enquiryForm');
if (enquiryForm) {
    enquiryForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var submitButton = enquiryForm.querySelector('button[type="submit"]');
        if (submitButton.disabled) {return;}
        var originalSubmitText = submitButton.textContent;
        submitButton.disabled = true;
        submitButton.setAttribute('aria-busy', 'true');
        submitButton.textContent = 'Sending...';
        var data = { name: document.getElementById('name').value, email: document.getElementById('email').value, phone: document.getElementById('phone').value, exam: document.getElementById('exam-select-enquiry').value, message: document.getElementById('message').value };
        fetch(API_URL + '/enquiries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
            .then(function (response) { return response.json().catch(function () { return {}; }).then(function (body) { if (!response.ok) {throw new Error(body.error || 'Failed to send message.');} return body; }); })
            .then(function () { alert('Message sent successfully!'); enquiryForm.reset(); })
            .catch(function (error) { alert(error.message || 'Failed to send message.'); })
            .finally(function () {
                submitButton.disabled = false;
                submitButton.removeAttribute('aria-busy');
                submitButton.textContent = originalSubmitText;
            });
    });
}

// Renders whichever section the current URL points at. Exam links need the
// exam list first; everything else can render immediately.
function renderCurrentUrl(force) {
    var urlParams = new URLSearchParams(window.location.search);
    var examSlug = urlParams.get('exam');
    if (examSlug) {
        var exam = dbExams.find(function (e) { return e.slug === examSlug; });
        if (exam) {openExamPackages(exam.id, { skipHistory: true }); return;}
        if (!force) {return;}
    }
    if (getSharedNewsId() !== null) {showPage('updates', { skipHistory: true }); return;}

    var pageId = pageForCurrentPath();
    var options = { skipHistory: true };
    if (pageId === 'results' && urlParams.get('product')) {
        options.resultProduct = urlParams.get('product');
    }
    showPage(pageId, options);
}

function initSite() {
    displayDeviceId();
    try {
        var savedEmail = localStorage.getItem('sa_email') || '';
        var savedResultEmail = document.getElementById('result-email');
        if (savedResultEmail && !savedResultEmail.value) {
            savedResultEmail.value = savedEmail;
        }
        var savedNovelEmail = document.getElementById('novel-email');
        if (savedNovelEmail && !savedNovelEmail.value) {
            savedNovelEmail.value = savedEmail;
        }
    } catch (_err) {
        // The email can still be typed manually.
    }

    var resultShareBtn = document.getElementById('result-share-link-btn');
    if (resultShareBtn) {
        resultShareBtn.onclick = function () {
            return withButtonLoading(resultShareBtn, 'Copying...', async function () {
                var url = window.location.origin + window.location.pathname + window.location.search;
                try {
                    await navigator.clipboard.writeText(url);
                    alert('Shareable link copied: ' + url);
                } catch (error) {
                    alert('Could not copy the shareable link. ' + (error.message || ''));
                }
            });
        };
    }
    var params = new URLSearchParams(window.location.search);
    if (params.get('reference') || params.get('trxref')) {
        handleReturnedPayment();
        return;
    }
    renderCurrentUrl(false);
    fetchExams().then(function () {
        if (new URLSearchParams(window.location.search).get('exam')) {renderCurrentUrl(true);}
    });
}

window.addEventListener('popstate', function () {
    renderCurrentUrl(true);
});

document.addEventListener('click', function (event) {
    var link = event.target.closest ? event.target.closest('nav a[data-page]') : null;
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
    }
    event.preventDefault();
    showPage(link.getAttribute('data-page'));
});

if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', initSite); } else { initSite(); }
