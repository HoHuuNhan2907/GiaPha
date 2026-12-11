console.log('Loaded: index_mobile_full.html (v4 - Verified Admin Auto-Push + Proposal PR)');
const IS_WEB_SERVER = window.location.protocol === 'http:' || window.location.protocol === 'https:';
const IS_IN_APP_WEBVIEW = /\b(FBAN|FBAV|FB_IAB|FB4A|Messenger|Zalo)\b|; wv\)/i.test(navigator.userAgent || '');
const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbzx0EVJ9pRRbYdbzLthrEBdMqqx2pV2tMcFmDZZtu57VvU_90imVnGXI1QHhj8pVXtB0g/exec';
const DEFAULT_GH_OWNER = 'HoHuuNhan2907';
const DEFAULT_GH_BRANCH = 'main';
const DEFAULT_GH_ADMIN_USER = 'HoHuuNhan2907';

function detectDefaultRepo() {
    try {
        if (window.location.hostname.endsWith('.github.io')) {
            const seg = window.location.pathname.split('/').filter(Boolean)[0];
            if (seg) return seg;
        }
    } catch (e) { }
    return 'GiaPha';
}

function getGitHubConfig() {
    return {
        owner: (localStorage.getItem('GH_OWNER') || DEFAULT_GH_OWNER).trim(),
        repo: (localStorage.getItem('GH_REPO') || detectDefaultRepo()).trim(),
        branch: (localStorage.getItem('GH_BRANCH') || DEFAULT_GH_BRANCH).trim(),
        adminUser: (localStorage.getItem('GH_ADMIN_USER') || DEFAULT_GH_ADMIN_USER).trim(),
        autoPush: localStorage.getItem('GH_AUTO_PUSH') !== 'false'
    };
}

/* ==========================================================================
   0. GITHUB SYNC ENGINE (VERIFIED ADMIN AUTO-PUSH & GUEST PROPOSAL PR)
   ========================================================================== */
let pendingProposalPayload = null;
let pushQueueMutex = Promise.resolve();
let isSyncingNow = false;
let lastSyncError = '';

const adminSession = {
    verified: false,
    login: '',
    avatarUrl: '',
    canPush: false,
    checking: false,
    lastError: ''
};

const pendingModalImages = new Map();

function getAdminToken() {
    return (localStorage.getItem('GH_ADMIN_TOKEN') || '').trim();
}

function getGasUrl() {
    return (localStorage.getItem('GH_GAS_URL') || DEFAULT_GAS_URL).trim();
}

function isAllowedAdminLogin(login, allowedSpec) {
    if (!login) return false;
    const normLogin = login.trim().toLowerCase();
    const list = String(allowedSpec || DEFAULT_GH_ADMIN_USER)
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
    return list.includes(normLogin);
}

function isAdminAuthorized() {
    const token = getAdminToken();
    if (!token) return false;
    const cfg = getGitHubConfig();
    if (adminSession.verified && adminSession.canPush && isAllowedAdminLogin(adminSession.login, cfg.adminUser)) {
        return true;
    }
    // Cho phép hiển thị tạm trước khi check online hoàn tất nếu đã từng xác thực cùng tài khoản
    const savedLogin = (localStorage.getItem('GH_ADMIN_VERIFIED_LOGIN') || '').trim();
    return !adminSession.lastError && Boolean(savedLogin) && isAllowedAdminLogin(savedLogin, cfg.adminUser);
}

function clearAdminSessionData() {
    localStorage.removeItem('GH_ADMIN_TOKEN');
    localStorage.removeItem('GH_ADMIN_VERIFIED_LOGIN');
    localStorage.removeItem('GH_ADMIN_VERIFIED_AVATAR');
    adminSession.verified = false;
    adminSession.login = '';
    adminSession.avatarUrl = '';
    adminSession.canPush = false;
    adminSession.checking = false;
    adminSession.lastError = '';
    lastSyncError = '';
}

function getPendingPushMap() {
    try {
        const raw = localStorage.getItem('GH_PENDING_QUEUE');
        const parsed = raw ? JSON.parse(raw) : {};
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
        return {};
    }
}

function savePendingPushMap(map) {
    try {
        localStorage.setItem('GH_PENDING_QUEUE', JSON.stringify(map || {}));
    } catch (e) { }
    updateSyncStatusUI();
}

function markFilePending(fileName, summary) {
    const map = getPendingPushMap();
    map[fileName] = {
        fileName,
        summary: summary || `Cập nhật ${fileName}`,
        updatedAt: new Date().toISOString()
    };
    savePendingPushMap(map);
}

function clearFilePending(fileName) {
    const map = getPendingPushMap();
    if (map[fileName]) {
        delete map[fileName];
        savePendingPushMap(map);
    }
}

function getSyncHistory() {
    try {
        const raw = localStorage.getItem('GH_SYNC_HISTORY');
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
    } catch (e) {
        return [];
    }
}

function addSyncHistory(fileName, summary, ok, detail = '') {
    const arr = getSyncHistory();
    arr.unshift({
        time: new Date().toLocaleString('vi-VN'),
        fileName,
        summary,
        ok: Boolean(ok),
        detail
    });
    try {
        localStorage.setItem('GH_SYNC_HISTORY', JSON.stringify(arr.slice(0, 15)));
    } catch (e) { }
    renderSyncManagerModal();
}

function updateAdminBadgeUI() {
    const badge = document.getElementById('admin-badge');
    const authorized = isAdminAuthorized();
    document.body.classList.toggle('is-admin', authorized);
    if (badge) {
        if (authorized) {
            const login = adminSession.login || localStorage.getItem('GH_ADMIN_VERIFIED_LOGIN') || '';
            badge.textContent = login ? `ADMIN @${login}` : 'ADMIN';
            badge.classList.add('active');
        } else {
            badge.textContent = 'ADMIN';
            badge.classList.remove('active');
        }
    }
    updateAdminVerifiedBanner();
    updateSyncStatusUI();
}

function updateAdminVerifiedBanner() {
    const banner = document.getElementById('admin-verified-banner');
    if (!banner) return;
    const cfg = getGitHubConfig();
    if (adminSession.checking) {
        banner.className = 'admin-verified-banner';
        banner.innerHTML = '<div>⏳ Đang xác thực quyền Admin với GitHub...</div>';
        return;
    }
    if (isAdminAuthorized()) {
        const login = adminSession.login || localStorage.getItem('GH_ADMIN_VERIFIED_LOGIN') || cfg.adminUser;
        const avatar = adminSession.avatarUrl || localStorage.getItem('GH_ADMIN_VERIFIED_AVATAR') || '';
        banner.className = 'admin-verified-banner verified';
        banner.innerHTML = `
            ${avatar ? `<img src="${escHtml(avatar)}" alt="Admin">` : '<span style="font-size:1.3rem;">🛡️</span>'}
            <div>
                <div style="color:#a3f7bf; font-weight:700;">✅ Đã xác thực Admin: @${escHtml(login)}</div>
                <div style="color:var(--text-muted); font-size:0.74rem;">Repo đích: <code>${escHtml(cfg.owner)}/${escHtml(cfg.repo)}</code> (${escHtml(cfg.branch)}) • ${cfg.autoPush ? 'Đang bật Tự động Push' : 'Đang tắt Tự động Push (lưu hàng đợi)'}</div>
            </div>
        `;
    } else {
        banner.className = 'admin-verified-banner';
        const errHtml = adminSession.lastError
            ? `<div style="color:#fca5a5; margin-top:4px;">⚠️ ${escHtml(adminSession.lastError)}</div>`
            : '';
        banner.innerHTML = `
            <span style="font-size:1.3rem;">👤</span>
            <div>
                <div><b>Chế độ Khách (Người thân):</b> Chỉ Admin (<code>@${escHtml(cfg.adminUser)}</code>) mới được phép push trực tiếp lên GitHub.</div>
                ${errHtml}
            </div>
        `;
    }
}

function updateSyncStatusUI() {
    const btn = document.getElementById('btn-sync-status');
    if (!btn) return;
    if (!isAdminAuthorized()) {
        btn.style.display = 'none';
        return;
    }
    btn.style.display = 'inline-flex';
    btn.classList.remove('pending', 'syncing', 'error');

    const pendingCount = Object.keys(getPendingPushMap()).length;
    if (isSyncingNow) {
        btn.classList.add('syncing');
        btn.textContent = '🔄 Đang push...';
    } else if (lastSyncError && pendingCount > 0) {
        btn.classList.add('error');
        btn.textContent = `⚠️ Lỗi (${pendingCount})`;
    } else if (pendingCount > 0) {
        btn.classList.add('pending');
        btn.textContent = `🚀 Push (${pendingCount})`;
    } else {
        btn.textContent = '☁️ Đã đồng bộ';
    }
}

async function verifyAdminTokenWithGitHub(token, customConfig = null, silent = false) {
    const cleanToken = (token || '').trim();
    const cfg = customConfig || getGitHubConfig();
    if (!cleanToken) {
        clearAdminSessionData();
        updateAdminBadgeUI();
        return { ok: false, error: 'Chưa nhập GitHub Token' };
    }

    adminSession.checking = true;
    adminSession.lastError = '';
    updateAdminVerifiedBanner();

    try {
        const headers = {
            'Authorization': `Bearer ${cleanToken}`,
            'Accept': 'application/vnd.github+json'
        };
        const userRes = await fetch('https://api.github.com/user', { headers, cache: 'no-store' });
        if (!userRes.ok) {
            const errJson = await userRes.json().catch(() => ({}));
            const msg = userRes.status === 401
                ? 'GitHub Token không hợp lệ hoặc đã hết hạn.'
                : `Không xác thực được tài khoản GitHub (${errJson.message || userRes.status}).`;
            throw Object.assign(new Error(msg), { revoke: userRes.status === 401 });
        }

        const userData = await userRes.json();
        const login = userData.login || '';
        if (!isAllowedAdminLogin(login, cfg.adminUser)) {
            throw Object.assign(
                new Error(`Tài khoản @${login} không phải Admin (@${cfg.adminUser}). Chỉ Admin mới được phép push lên GitHub!`),
                { revoke: true }
            );
        }

        const repoRes = await fetch(`https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`, {
            headers,
            cache: 'no-store'
        });
        if (!repoRes.ok) {
            const msg = repoRes.status === 404
                ? `Không tìm thấy repo ${cfg.owner}/${cfg.repo} hoặc Token chưa được cấp quyền truy cập repo này.`
                : `Không kiểm tra được quyền repo (${repoRes.status}).`;
            throw Object.assign(new Error(msg), { revoke: repoRes.status === 401 || repoRes.status === 403 });
        }

        const repoData = await repoRes.json();
        const canPush = Boolean(repoData.permissions && (repoData.permissions.push || repoData.permissions.admin));
        if (!canPush) {
            throw Object.assign(
                new Error(`Token của @${login} chỉ có quyền đọc, thiếu quyền ghi (Contents: Read and write) trên ${cfg.owner}/${cfg.repo}.`),
                { revoke: true }
            );
        }

        adminSession.verified = true;
        adminSession.login = login;
        adminSession.avatarUrl = userData.avatar_url || '';
        adminSession.canPush = true;
        adminSession.checking = false;
        adminSession.lastError = '';

        localStorage.setItem('GH_ADMIN_VERIFIED_LOGIN', login);
        if (adminSession.avatarUrl) localStorage.setItem('GH_ADMIN_VERIFIED_AVATAR', adminSession.avatarUrl);
        updateAdminBadgeUI();
        return { ok: true, login, avatarUrl: adminSession.avatarUrl };
    } catch (err) {
        adminSession.checking = false;
        const isNetworkErr = err.name === 'TypeError' || /network|failed to fetch/i.test(err.message || '');
        if (err.revoke) {
            clearAdminSessionData();
            adminSession.lastError = err.message;
        } else if (!isNetworkErr) {
            adminSession.verified = false;
            adminSession.canPush = false;
            adminSession.lastError = err.message;
        }
        updateAdminBadgeUI();
        if (!silent && !isNetworkErr) showToast('❌ ' + err.message);
        return { ok: false, error: err.message, offline: isNetworkErr };
    }
}

async function requireAdminForPush() {
    const token = getAdminToken();
    if (!token) throw new Error('Chưa đăng nhập Admin.');
    const cfg = getGitHubConfig();
    if (adminSession.verified && adminSession.canPush && isAllowedAdminLogin(adminSession.login, cfg.adminUser)) {
        return { token, cfg };
    }
    const res = await verifyAdminTokenWithGitHub(token, cfg, true);
    if (!res.ok) throw new Error(res.error || 'Không xác thực được quyền Admin.');
    return { token, cfg };
}

function serializeDocPretty(doc) {
    const ser = new XMLSerializer();
    let xmlText = ser.serializeToString(doc);
    xmlText = xmlText.replace(/></g, '>\n<');
    if (!xmlText.startsWith('<?xml')) {
        xmlText = '<?xml version="1.0" encoding="utf-8"?>\n' + xmlText;
    }
    return xmlText;
}

function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(bin);
}

function encodeGitHubPath(pathStr) {
    return String(pathStr || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .split('/')
        .filter(Boolean)
        .map(encodeURIComponent)
        .join('/');
}

function enqueueGitHubOp(taskFn) {
    const run = pushQueueMutex.then(taskFn, taskFn);
    pushQueueMutex = run.catch(() => { });
    return run;
}

async function githubPutFile(repoPath, base64Content, commitMessage) {
    return enqueueGitHubOp(async () => {
        const { token, cfg } = await requireAdminForPush();
        const encodedPath = encodeGitHubPath(repoPath);
        const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;
        const getHeaders = {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json'
        };
        const putHeaders = {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'Content-Type': 'application/json'
        };

        const fetchLatestSha = async () => {
            const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(cfg.branch)}`, {
                headers: getHeaders,
                cache: 'no-store'
            });
            if (getRes.status === 404) return null;
            if (getRes.status === 401) {
                clearAdminSessionData();
                updateAdminBadgeUI();
                throw new Error('GitHub Token hết hạn hoặc bị thu hồi (401).');
            }
            if (!getRes.ok) {
                const errJson = await getRes.json().catch(() => ({}));
                throw new Error(errJson.message || `Không đọc được SHA (${getRes.status})`);
            }
            const fileData = await getRes.json();
            return fileData.sha || null;
        };

        const doPut = async (sha) => {
            const body = {
                message: commitMessage,
                content: base64Content,
                branch: cfg.branch
            };
            if (sha) body.sha = sha;
            return fetch(apiUrl, {
                method: 'PUT',
                headers: putHeaders,
                body: JSON.stringify(body)
            });
        };

        let sha = await fetchLatestSha();
        let putRes = await doPut(sha);

        // Tự động lấy lại SHA mới và thử lại 1 lần nếu xung đột phiên bản (409/422)
        if (putRes.status === 409 || putRes.status === 422) {
            sha = await fetchLatestSha();
            putRes = await doPut(sha);
        }

        if (!putRes.ok) {
            if (putRes.status === 401) {
                clearAdminSessionData();
                updateAdminBadgeUI();
            }
            const errJson = await putRes.json().catch(() => ({}));
            throw new Error(errJson.message || `GitHub từ chối push (${putRes.status})`);
        }

        const resJson = await putRes.json().catch(() => ({}));
        return {
            ok: true,
            commitSha: resJson.commit ? resJson.commit.sha : '',
            path: repoPath
        };
    });
}

function getDocByFileName(fileName) {
    if (fileName === 'GiaPha.xml') return xmlDoc;
    if (fileName === 'NgayKyDo.xml') return ngayKyDoDoc;
    if (fileName === 'Ext_Familys.xml') return extFamiliesDoc;
    return null;
}

async function pushXmlFileToGitHub(fileName, doc, summary, silentToast = false) {
    if (!doc || !isAdminAuthorized()) return { ok: false, error: 'Không có quyền Admin' };
    const xmlContent = serializeDocPretty(doc);
    const commitMsg = `[Admin] ${summary || `Cập nhật ${fileName}`}`;

    isSyncingNow = true;
    lastSyncError = '';
    updateSyncStatusUI();

    if (!silentToast) showToast(`⏳ Đang tự động push ${fileName} lên GitHub...`);

    try {
        await githubPutFile(fileName, utf8ToBase64(xmlContent), commitMsg);
        clearFilePending(fileName);
        lastSyncError = '';
        addSyncHistory(fileName, summary || `Cập nhật ${fileName}`, true);
        if (!silentToast) showToast(`✅ Đã tự động push ${fileName} lên GitHub!`);
        return { ok: true };
    } catch (err) {
        lastSyncError = err.message;
        markFilePending(fileName, summary);
        addSyncHistory(fileName, summary || `Cập nhật ${fileName}`, false, err.message);
        if (!silentToast) showToast(`⚠️ Chưa push được ${fileName}: ${err.message} (đã lưu hàng đợi)`);
        return { ok: false, error: err.message };
    } finally {
        isSyncingNow = false;
        updateSyncStatusUI();
        renderSyncManagerModal();
    }
}

async function pushPendingQueueToGitHub(silent = false) {
    if (!isAdminAuthorized()) {
        if (!silent) showToast('⛔ Chỉ Admin mới được phép push lên GitHub');
        return;
    }
    const map = getPendingPushMap();
    const entries = Object.values(map);
    if (!entries.length) {
        if (!silent) showToast('✅ Không có thay đổi nào đang chờ push');
        return;
    }

    let okCount = 0;
    for (const entry of entries) {
        const doc = getDocByFileName(entry.fileName);
        if (!doc) {
            clearFilePending(entry.fileName);
            continue;
        }
        const res = await pushXmlFileToGitHub(entry.fileName, doc, entry.summary, true);
        if (res.ok) okCount++;
    }

    if (okCount === entries.length) {
        showToast(`✅ Đã push ${okCount} file chờ lên GitHub thành công!`);
    } else if (okCount > 0) {
        showToast(`⚠️ Đã push ${okCount}/${entries.length} file. Kiểm tra lại kết nối.`);
    } else if (!silent) {
        showToast(`❌ Push thất bại: ${lastSyncError || 'Không xác định'}`);
    }
}

async function pushAllXmlToGitHub() {
    if (!isAdminAuthorized()) {
        return showToast('⛔ Chỉ Admin mới được phép push lên GitHub');
    }
    const files = [
        { name: 'GiaPha.xml', doc: xmlDoc },
        { name: 'NgayKyDo.xml', doc: ngayKyDoDoc },
        { name: 'Ext_Familys.xml', doc: extFamiliesDoc }
    ].filter(f => Boolean(f.doc));

    if (!files.length) return showToast('Chưa có dữ liệu XML nào để push');

    let okCount = 0;
    for (const f of files) {
        const res = await pushXmlFileToGitHub(f.name, f.doc, `Đồng bộ toàn bộ ${f.name}`, true);
        if (res.ok) okCount++;
    }
    if (okCount === files.length) {
        showToast(`✅ Đã push toàn bộ ${okCount} file XML lên GitHub!`);
    } else {
        showToast(`⚠️ Đã push ${okCount}/${files.length} file XML (${lastSyncError || 'có lỗi'})`);
    }
}

function resolveRepoUploadPath(xmlImgPath) {
    const norm = normalizePath(xmlImgPath);
    if (!norm) return '';
    // Kiểm tra xem repo trên GitHub có lồng thư mục HinhAnh/HinhAnh/... hay không
    const hasNestedHinhAnh = [...repoExactPathMap.keys()].some(k => k.startsWith('hinhanh/hinhanh/'));
    if (hasNestedHinhAnh && /^hinhanh\//i.test(norm) && !/^hinhanh\/hinhanh\//i.test(norm)) {
        return 'HinhAnh/' + norm;
    }
    return norm;
}

function clearModalPendingImages(inputIds) {
    inputIds.forEach(id => {
        pendingModalImages.delete(id);
        const noteEl = document.getElementById('note-' + id);
        if (noteEl) {
            noteEl.style.display = 'none';
            noteEl.textContent = '';
        }
        const fileEl = document.getElementById('upload-' + id);
        if (fileEl) fileEl.value = '';
    });
}

async function uploadPendingModalImages(inputIds) {
    if (!isAdminAuthorized()) return;
    const toUpload = inputIds
        .map(id => ({ id, item: pendingModalImages.get(id) }))
        .filter(x => Boolean(x.item));

    if (!toUpload.length) return;

    if (!repoTreeLoaded && navigator.onLine) {
        await loadGitHubRepoTree(false);
    }

    for (const { id, item } of toUpload) {
        const inputVal = (document.getElementById(id)?.value || '').trim();
        const xmlPath = inputVal || item.xmlPath;
        const repoPath = resolveRepoUploadPath(xmlPath);

        // Lưu ngay vào cache cục bộ để hiển thị offline/ngay lập tức
        await saveImageToDB(item.fileName, xmlPath, item.dataUrl);

        if (getGitHubConfig().autoPush) {
            showToast(`⏳ Đang push ảnh ${item.fileName} lên GitHub...`);
            try {
                await githubPutFile(repoPath, item.base64, `[Admin] Tải ảnh ${item.fileName}`);
                addSyncHistory(repoPath, `Tải ảnh ${item.fileName}`, true);
                showToast(`✅ Đã push ảnh ${item.fileName} lên GitHub!`);
            } catch (err) {
                addSyncHistory(repoPath, `Tải ảnh ${item.fileName}`, false, err.message);
                showToast(`⚠️ Chưa push được ảnh ${item.fileName}: ${err.message}`);
            }
        }
        pendingModalImages.delete(id);
    }
    if (IS_WEB_SERVER && getGitHubConfig().autoPush) {
        loadGitHubRepoTree(true);
    }
}

function bindModalImageUploader(inputId, defaultFolder) {
    const btn = document.querySelector(`.admin-only-upload[data-target="${inputId}"]`);
    const fileInput = document.getElementById('upload-' + inputId);
    const textInput = document.getElementById(inputId);
    const noteEl = document.getElementById('note-' + inputId);
    if (!btn || !fileInput || !textInput) return;

    btn.onclick = () => {
        if (!isAdminAuthorized()) {
            showToast('⛔ Chỉ Admin mới có quyền tải ảnh lên GitHub');
            return;
        }
        fileInput.click();
    };

    fileInput.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            const dataUrl = String(ev.target.result || '');
            const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
            if (!base64) return showToast('Không đọc được nội dung file ảnh');

            let currentDir = `HinhAnh\\${defaultFolder}`;
            const curVal = textInput.value.trim();
            if (curVal && (curVal.includes('\\') || curVal.includes('/'))) {
                const idx = Math.max(curVal.lastIndexOf('\\'), curVal.lastIndexOf('/'));
                if (idx > 0) currentDir = curVal.substring(0, idx);
            }
            const xmlPath = `${currentDir}\\${file.name}`;
            textInput.value = xmlPath;

            pendingModalImages.set(inputId, {
                fileName: file.name,
                xmlPath,
                dataUrl,
                base64
            });

            if (noteEl) {
                noteEl.style.display = 'block';
                noteEl.textContent = `📎 Đã chọn: ${file.name} (sẽ tự động push lên GitHub khi Lưu)`;
            }
        };
        reader.readAsDataURL(file);
    };
}

function renderSyncManagerModal() {
    const targetEl = document.getElementById('sync-manager-target');
    const filesEl = document.getElementById('sync-files-status');
    const historyEl = document.getElementById('sync-history-list');
    if (!targetEl || !filesEl || !historyEl) return;

    const cfg = getGitHubConfig();
    const login = adminSession.login || localStorage.getItem('GH_ADMIN_VERIFIED_LOGIN') || cfg.adminUser;
    targetEl.innerHTML = `Admin: <b>@${escHtml(login)}</b> • Đích: <code>${escHtml(cfg.owner)}/${escHtml(cfg.repo)}@${escHtml(cfg.branch)}</code> • Tự động Push: <b>${cfg.autoPush ? 'BẬT' : 'TẮT'}</b>`;

    const pendingMap = getPendingPushMap();
    const trackedFiles = ['GiaPha.xml', 'NgayKyDo.xml', 'Ext_Familys.xml'];
    filesEl.innerHTML = trackedFiles.map(fn => {
        const doc = getDocByFileName(fn);
        const pend = pendingMap[fn];
        let statusHtml = '<span style="color:var(--text-dim);">Chưa nạp</span>';
        if (pend) {
            statusHtml = `<span style="color:#fcd34d; font-weight:600;">⏳ Chờ push: ${escHtml(pend.summary)}</span>`;
        } else if (doc) {
            statusHtml = '<span style="color:#86efac; font-weight:600;">✅ Đã đồng bộ</span>';
        }
        return `<div class="sync-file-row"><span><b>${fn}</b></span>${statusHtml}</div>`;
    }).join('');

    const btnPending = document.getElementById('btn-push-pending');
    if (btnPending) {
        const count = Object.keys(pendingMap).length;
        btnPending.disabled = count === 0;
        btnPending.textContent = count > 0 ? `🚀 Push thay đổi chờ (${count})` : '🚀 Không có thay đổi chờ';
    }

    const history = getSyncHistory();
    if (!history.length) {
        historyEl.innerHTML = '<div style="color:var(--text-dim); text-align:center; padding:8px;">Chưa có lịch sử push</div>';
    } else {
        historyEl.innerHTML = history.map(item => `
            <div class="sync-log-item">
                <div>${item.ok ? '✅' : '❌'} <b>${escHtml(item.fileName)}</b> — ${escHtml(item.summary)}</div>
                <div style="color:var(--text-muted); font-size:0.68rem;">${escHtml(item.time)}${item.detail ? ' • ' + escHtml(item.detail) : ''}</div>
            </div>
        `).join('');
    }
}

async function syncXmlChangeToCloud(fileName, doc, summary) {
    if (!doc) return;

    // CHẾ ĐỘ 1: CHỈ ADMIN ĐÃ XÁC THỰC MỚI ĐƯỢC PUSH LÊN GITHUB
    if (isAdminAuthorized()) {
        markFilePending(fileName, summary);
        const cfg = getGitHubConfig();
        if (cfg.autoPush) {
            await pushXmlFileToGitHub(fileName, doc, summary, false);
        } else {
            showToast(`💾 Đã lưu ${fileName} vào hàng đợi (bấm "☁️ Push" để đẩy lên GitHub)`);
        }
        return;
    }

    // CHẾ ĐỘ 2: NGƯỜI THÂN (KHÁCH) -> MỞ HỘP THOẠI GỬI ĐỀ XUẤT DUYỆT QUA GOOGLE APPS SCRIPT
    const xmlContent = serializeDocPretty(doc);
    const gasUrl = getGasUrl();
    if (!gasUrl) return;

    pendingProposalPayload = { fileName, xmlContent, summary };
    const savedSender = localStorage.getItem('GiaPha_SenderName') || '';
    document.getElementById('proposal-sender-name').value = savedSender;
    document.getElementById('proposal-summary').value = `${summary} (${fileName})`;
    const errBox = document.getElementById('proposal-error-box');
    if (errBox) { errBox.style.display = 'none'; errBox.innerHTML = ''; }
    document.getElementById('proposal-modal').style.display = 'flex';
}

function downloadPendingProposalFile() {
    if (!pendingProposalPayload) return;
    const blob = new Blob([pendingProposalPayload.xmlContent], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pendingProposalPayload.fileName || 'GiaPha_DeXuat.xml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`📥 Đã xuất ${pendingProposalPayload.fileName} — bạn có thể gửi file này cho Admin!`);
}

async function submitGuestProposal() {
    if (!pendingProposalPayload) return;
    const senderName = document.getElementById('proposal-sender-name').value.trim();
    if (!senderName) {
        showToast('Vui lòng nhập họ tên của bạn để Admin nhận biết');
        return;
    }
    localStorage.setItem('GiaPha_SenderName', senderName);
    const gasUrl = getGasUrl();
    const cfg = getGitHubConfig();
    const btnSend = document.getElementById('btn-proposal-send');
    const errBox = document.getElementById('proposal-error-box');
    if (errBox) { errBox.style.display = 'none'; errBox.innerHTML = ''; }
    btnSend.disabled = true;
    btnSend.textContent = '⏳ Đang gửi...';

    try {
        const payload = {
            fileName: pendingProposalPayload.fileName,
            xmlContent: pendingProposalPayload.xmlContent,
            summary: pendingProposalPayload.summary,
            senderName,
            owner: cfg.owner,
            repo: cfg.repo,
            branch: cfg.branch
        };

        const resp = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload)
        });
        const rawText = await resp.text();
        let resJson = null;
        try { resJson = JSON.parse(rawText); } catch (e) { }

        if (resJson && resJson.ok) {
            showToast('✅ Đã gửi đề xuất cho Quản trị viên duyệt thành công!');
            document.getElementById('proposal-modal').style.display = 'none';
            pendingProposalPayload = null;
        } else {
            const errDetail = (resJson && resJson.error) ? resJson.error : (rawText || `HTTP ${resp.status}`);
            const isTokenPermErr = /403|Resource not accessible by personal access token|create-a-pull-request/i.test(errDetail);
            if (errBox) {
                errBox.style.display = 'block';
                errBox.innerHTML = isTokenPermErr
                    ? `❌ <b>Lỗi phân quyền GitHub trên cổng Google Apps Script (403):</b> Token trong Apps Script đang thiếu quyền <code>Pull requests: Read &amp; write</code> (hoặc chưa cấp quyền cho đúng repo).<br><span style="color:var(--text-muted);">Bạn vẫn có thể bấm nút <b>📥 Xuất XML</b> bên dưới để gửi trực tiếp cho Admin.</span>`
                    : `❌ <b>Không gửi được đề xuất:</b> ${escHtml(errDetail)}`;
            }
            showToast('❌ Lỗi gửi đề xuất: ' + errDetail);
        }
    } catch (err) {
        if (errBox) {
            errBox.style.display = 'block';
            errBox.innerHTML = `❌ <b>Không kết nối được cổng gửi đề xuất:</b> ${escHtml(err.message)}<br><span style="color:var(--text-muted);">Bạn có thể bấm nút <b>📥 Xuất XML</b> bên dưới để gửi trực tiếp cho Admin.</span>`;
        }
        showToast('❌ Không thể kết nối cổng gửi đề xuất: ' + err.message);
    } finally {
        btnSend.disabled = false;
        btnSend.textContent = '🚀 Gửi đề xuất duyệt';
    }
}

/* ==========================================================================
   1. GITHUB AUTO-TREE MAPPER (TỰ ĐỘNG KHỚP CHỮ HOA/THƯỜNG & LỒNG THƯ MỤC)
   ========================================================================== */
const repoExactPathMap = new Map();
const repoSuffixMap = new Map();
const repoFileNameMap = new Map();
let repoTreeLoaded = false;

async function loadGitHubRepoTree(forceRefresh = false) {
    if (!IS_WEB_SERVER && !isAdminAuthorized()) return;
    const cfg = getGitHubConfig();
    const cacheKey = `GH_TREE_${cfg.owner}_${cfg.repo}_${cfg.branch}`;

    try {
        let treeItems = null;
        if (!forceRefresh) {
            const cached = sessionStorage.getItem(cacheKey);
            if (cached) treeItems = JSON.parse(cached);
        }

        if (!treeItems) {
            const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/trees/${encodeURIComponent(cfg.branch)}?recursive=1`;
            const headers = {};
            const tk = getAdminToken();
            if (tk && isAdminAuthorized()) headers['Authorization'] = `Bearer ${tk}`;
            const resp = await fetch(apiUrl, { headers, cache: 'no-store' });
            if (resp.ok) {
                const data = await resp.json();
                if (Array.isArray(data.tree)) {
                    treeItems = data.tree.filter(t => t.type === 'blob').map(t => t.path);
                    try { sessionStorage.setItem(cacheKey, JSON.stringify(treeItems)); } catch (e) { }
                }
            }
        }

        if (Array.isArray(treeItems)) {
            repoExactPathMap.clear();
            repoSuffixMap.clear();
            repoFileNameMap.clear();

            treeItems.forEach(p => {
                const lower = p.toLowerCase();
                repoExactPathMap.set(lower, p);
                const parts = lower.split('/');
                if (parts.length >= 2) {
                    const s2 = parts.slice(-2).join('/');
                    if (!repoSuffixMap.has(s2)) repoSuffixMap.set(s2, p);
                }
                if (parts.length >= 3) {
                    const s3 = parts.slice(-3).join('/');
                    if (!repoSuffixMap.has(s3)) repoSuffixMap.set(s3, p);
                }
                const fname = parts[parts.length - 1];
                if (!repoFileNameMap.has(fname)) repoFileNameMap.set(fname, p);
            });
            repoTreeLoaded = true;
        }
    } catch (err) {
        console.warn('GitHub Tree Mapper error:', err);
    }
}

/* ==========================================================================
   2. DATABASE & PERSISTENCE (IndexedDB with Dexie.js)
   ========================================================================== */
const db = new Dexie('GiaPhaDB_Mobile_Full');
db.version(2).stores({
    xmlData: 'id',
    extFamilies: 'id',
    ngayKyDo: 'id',
    images: 'key'
});

const imageCache = {};

async function saveXmlToDB(xmlDoc, type) {
    if (!xmlDoc) return;
    const ser = new XMLSerializer();
    const xmlText = ser.serializeToString(xmlDoc);
    await db[type].put({ id: 1, xmlText, lastModified: new Date().toISOString() });
}

async function loadXmlFromDB(type) {
    try {
        const record = await db[type].get(1);
        if (record && record.xmlText) {
            const doc = new DOMParser().parseFromString(record.xmlText, 'application/xml');
            return doc.querySelector('parsererror') ? null : doc;
        }
    } catch (e) {
        console.warn('DB Load Error:', e);
    }
    return null;
}

async function loadImagesFromDB() {
    if (IS_WEB_SERVER) return;
    try {
        const count = await db.images.count();
        if (count > 0) {
            const allImgs = await db.images.toArray();
            allImgs.forEach(item => {
                imageCache[item.key] = item.data;
            });
        }
    } catch (e) { }
}

async function saveImageToDB(filename, relativePath, dataUrl) {
    const keysToStore = new Set();
    if (filename) keysToStore.add(filename.toLowerCase());
    if (relativePath) {
        const norm = normalizePath(relativePath).toLowerCase();
        keysToStore.add(norm);
        const parts = norm.split('/');
        if (parts.length >= 2) keysToStore.add(parts.slice(-2).join('/'));
        if (parts.length >= 3) keysToStore.add(parts.slice(-3).join('/'));
    }
    for (const key of keysToStore) {
        imageCache[key] = dataUrl;
        try { await db.images.put({ key: key, data: dataUrl }); } catch (err) { }
    }
}

async function clearDB() {
    await db.xmlData.clear();
    await db.extFamilies.clear();
    await db.ngayKyDo.clear();
    await db.images.clear();
}

function exportXML() {
    if (!xmlDoc) return showToast('Chưa có dữ liệu để xuất');
    const blob = new Blob([serializeDocPretty(xmlDoc)], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'GiaPha.xml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('💾 Đã xuất file GiaPha.xml');
}

function exportNgayKyDoXML() {
    if (!ngayKyDoDoc) return showToast('Chưa có dữ liệu NgàyKỵGiỗ để xuất');
    const blob = new Blob([serializeDocPretty(ngayKyDoDoc)], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'NgayKyDo.xml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('🕯️💾 Đã xuất file NgayKyDo.xml');
}

function exportExtFamilysXML() {
    if (!extFamiliesDoc) return showToast('Chưa có dữ liệu Ext_Familys để xuất');
    const blob = new Blob([serializeDocPretty(extFamiliesDoc)], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Ext_Familys.xml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('👪💾 Đã xuất file Ext_Familys.xml');
}

/* ==========================================================================
   3. GLOBAL STATE & DOM ELEMENTS
   ========================================================================== */
let xmlDoc = null;
let extFamiliesDoc = null;
let ngayKyDoDoc = null;
let selectedNode = null;
let modalMode = 'edit';
let currentKyDoEditingEl = null;
let currentExtEditingEl = null;
let currentExtParentFamily = null;
let currentExtParentNguoi = null;
let extModalMode = 'add';
let isSearchComposing = false;
let isSearchInputFocused = false;
let pendingBackgroundRefresh = false;
let pendingDetailRefresh = false;

function isUserTypingSearch() {
    return isSearchComposing || isSearchInputFocused || (elements.searchInput && document.activeElement === elements.searchInput);
}

const nodeIndex = [];
const nodeMap = new Map();
const elToPtrMap = new WeakMap();

const elements = {
    treeContainer: document.getElementById('tree-container'),
    detailContent: document.getElementById('detail-content'),
    detailEmpty: document.getElementById('detail-empty'),
    loadOverlay: document.getElementById('load-overlay'),
    searchInput: document.getElementById('search-input'),
    btnClearSearch: document.getElementById('btn-clear-search'),
    filterGen: document.getElementById('filter-gen'),
    statTotal: document.getElementById('stat-total'),
    statGen: document.getElementById('stat-gen'),
    detailNavTitle: document.getElementById('detail-nav-title'),
    lightboxOverlay: document.getElementById('lightbox-overlay'),
    lightboxImg: document.getElementById('lightbox-img'),
    lightboxCaption: document.getElementById('lightbox-caption'),
    lightboxClose: document.getElementById('lightbox-close')
};

/* ==========================================================================
   4. HELPER FUNCTIONS & IMAGE RESOLVER
   ========================================================================== */
function normalizePath(path) {
    if (!path) return '';
    let p = String(path).trim().replace(/\\/g, '/');
    if (p.startsWith('./')) p = p.substring(2);
    if (p.startsWith('/')) p = p.substring(1);
    p = p.replace(/^hinhanh\//i, 'HinhAnh/');
    return p;
}

function buildNodeIndex() {
    nodeIndex.length = 0;
    nodeMap.clear();
    if (!xmlDoc) return;

    elToPtrMap.set(xmlDoc.documentElement, '__root__');

    function walk(el, parentPtr) {
        const children = el.children;
        for (let idx = 0; idx < children.length; idx++) {
            const ch = children[idx];
            const ptr = parentPtr === '__root__' ? String(idx) : `${parentPtr}-${idx}`;
            elToPtrMap.set(ch, ptr);
            if (!/^F\d+$/.test(ch.tagName)) continue;
            const gen = parseInt(ch.tagName.slice(1));
            const name = ch.getAttribute('Name') || '';
            const vo = ch.getAttribute('VoChong') || '';
            const note = ch.getAttribute('Note') || '';
            const entry = {
                el: ch, ptr, gen, name, vochong: vo, note,
                normName: normalizeValue(name),
                normVo: normalizeValue(vo),
                normNote: normalizeValue(note)
            };
            nodeIndex.push(entry);
            nodeMap.set(ptr, entry);
            walk(ch, ptr);
        }
    }
    walk(xmlDoc.documentElement, '__root__');
}

function isDefaultOrEmptyImage(path) {
    if (!path) return true;
    const p = path.toLowerCase();
    return p.includes('macdinh') || p === '' || p === 'null' || p === 'undefined';
}

function escHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function normalizeValue(str) {
    const value = String(str || '');
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .trim();
}

function telexToNormalized(normStr) {
    if (!normStr) return '';
    return normStr
        .split(' ')
        .map(word => {
            if (!word) return '';
            let w = word.replace(/([a-z])[1-9]+/g, '$1');
            w = w
                .replace(/^dd/, 'd')
                .replace(/dd/g, 'd')
                .replace(/aa+/g, 'a')
                .replace(/ee+/g, 'e')
                .replace(/oo+/g, 'o')
                .replace(/aw/g, 'a')
                .replace(/ow/g, 'o')
                .replace(/uw/g, 'u')
                .replace(/w/g, 'u');
            if (w.length > 1) {
                w = w[0] + w.slice(1).replace(/[fjz]/g, '');
                w = w[0] + w.slice(1).replace(/[srx]+$/g, '');
                w = w[0] + w.slice(1).replace(/([aeiouy])[srx]([a-z])/g, '$1$2');
            }
            return w;
        })
        .filter(Boolean)
        .join(' ');
}

const VN_TONE_TABLE = {
    a: ['a', 'á', 'à', 'ả', 'ã', 'ạ'],
    'ă': ['ă', 'ắ', 'ằ', 'ẳ', 'ẵ', 'ặ'],
    'â': ['â', 'ấ', 'ầ', 'ẩ', 'ẫ', 'ậ'],
    e: ['e', 'é', 'è', 'ẻ', 'ẽ', 'ẹ'],
    'ê': ['ê', 'ế', 'ề', 'ể', 'ễ', 'ệ'],
    i: ['i', 'í', 'ì', 'ỉ', 'ĩ', 'ị'],
    o: ['o', 'ó', 'ò', 'ỏ', 'õ', 'ọ'],
    'ô': ['ô', 'ố', 'ồ', 'ổ', 'ỗ', 'ộ'],
    'ơ': ['ơ', 'ớ', 'ờ', 'ở', 'ỡ', 'ợ'],
    u: ['u', 'ú', 'ù', 'ủ', 'ũ', 'ụ'],
    'ư': ['ư', 'ứ', 'ừ', 'ử', 'ữ', 'ự'],
    y: ['y', 'ý', 'ỳ', 'ỷ', 'ỹ', 'ỵ']
};

const VN_CHAR_INFO = (() => {
    const map = new Map();
    for (const [base, forms] of Object.entries(VN_TONE_TABLE)) {
        forms.forEach((ch, tone) => {
            map.set(ch, { base, tone, isUpper: false });
            const up = ch.toUpperCase();
            map.set(up, { base, tone, isUpper: true });
        });
    }
    return map;
})();

function makeVnVowel(base, tone, isUpper) {
    const forms = VN_TONE_TABLE[base];
    if (!forms) return base;
    const ch = forms[tone] || forms[0];
    return isUpper ? ch.toUpperCase() : ch;
}

function applyTelexKeyToWord(wordBeforeKey, keyChar) {
    if (!keyChar || keyChar.length !== 1) return null;
    const k = keyChar.toLowerCase();

    if (k === 'd') {
        if (!wordBeforeKey) return null;
        if (wordBeforeKey === 'đ') return 'dd';
        if (wordBeforeKey === 'Đ') return 'Dd';
        if (/^[dD][a-zA-Z\u00C0-\u1EF9]*$/.test(wordBeforeKey)) {
            return (wordBeforeKey[0] === 'D' ? 'Đ' : 'đ') + wordBeforeKey.slice(1);
        }
        return null;
    }

    if (k === 'a' || k === 'e' || k === 'o') {
        const targetMap = { a: 'â', e: 'ê', o: 'ô' };
        const targetBase = targetMap[k];
        const chars = Array.from(wordBeforeKey);
        for (let idx = chars.length - 1; idx >= 0; idx--) {
            const info = VN_CHAR_INFO.get(chars[idx]);
            if (!info) continue;
            if (info.base === k) {
                chars[idx] = makeVnVowel(targetBase, info.tone, info.isUpper);
                return chars.join('');
            }
            if (info.base === targetBase) {
                chars[idx] = makeVnVowel(k, info.tone, info.isUpper);
                return chars.join('') + keyChar;
            }
        }
        return null;
    }

    if (k === 'w') {
        const chars = Array.from(wordBeforeKey);
        for (let idx = chars.length - 1; idx >= 1; idx--) {
            const c1 = VN_CHAR_INFO.get(chars[idx - 1]);
            const c2 = VN_CHAR_INFO.get(chars[idx]);
            if (c1 && c2) {
                if ((c1.base === 'u' || c1.base === 'ư') && (c2.base === 'o' || c2.base === 'ơ')) {
                    if (c1.base === 'ư' && c2.base === 'ơ') {
                        chars[idx - 1] = makeVnVowel('u', c1.tone, c1.isUpper);
                        chars[idx] = makeVnVowel('o', c2.tone, c2.isUpper);
                        return chars.join('') + keyChar;
                    }
                    chars[idx - 1] = makeVnVowel('ư', c1.tone, c1.isUpper);
                    chars[idx] = makeVnVowel('ơ', c2.tone, c2.isUpper);
                    return chars.join('');
                }
                if (c1.base === 'u' && c2.base === 'u') {
                    chars[idx - 1] = makeVnVowel('ư', c1.tone, c1.isUpper);
                    return chars.join('');
                }
            }
        }
        const wMap = { a: 'ă', o: 'ơ', u: 'ư' };
        const wUndo = { 'ă': 'a', 'ơ': 'o', 'ư': 'u' };
        for (let idx = chars.length - 1; idx >= 0; idx--) {
            const info = VN_CHAR_INFO.get(chars[idx]);
            if (!info) continue;
            if (wMap[info.base]) {
                chars[idx] = makeVnVowel(wMap[info.base], info.tone, info.isUpper);
                return chars.join('');
            }
            if (wUndo[info.base]) {
                chars[idx] = makeVnVowel(wUndo[info.base], info.tone, info.isUpper);
                return chars.join('') + keyChar;
            }
        }
        if (/^[a-zA-ZđĐ]+$/.test(wordBeforeKey)) {
            const lastCh = chars[chars.length - 1];
            const isAllUpper = wordBeforeKey === wordBeforeKey.toUpperCase() && wordBeforeKey !== wordBeforeKey.toLowerCase();
            if (lastCh === 'ư' || lastCh === 'Ư') {
                chars[chars.length - 1] = isAllUpper ? 'W' : 'w';
                return chars.join('');
            }
            return wordBeforeKey + (isAllUpper && keyChar === 'W' ? 'Ư' : 'ư');
        }
        return null;
    }

    const toneMap = { z: 0, s: 1, f: 2, r: 3, x: 4, j: 5 };
    if (Object.prototype.hasOwnProperty.call(toneMap, k)) {
        if (!wordBeforeKey) return null;
        const toneIdx = toneMap[k];
        const chars = Array.from(wordBeforeKey);
        const vowelIndices = [];
        for (let i = 0; i < chars.length; i++) {
            if (VN_CHAR_INFO.has(chars[i])) vowelIndices.push(i);
        }
        if (vowelIndices.length === 0) return null;

        let nucleus = [...vowelIndices];
        if (nucleus.length >= 2) {
            const firstIdx = nucleus[0];
            const prevChar = firstIdx > 0 ? chars[firstIdx - 1].toLowerCase() : '';
            const firstInfo = VN_CHAR_INFO.get(chars[firstIdx]);
            if (prevChar === 'q' && firstInfo && firstInfo.base === 'u') {
                nucleus.shift();
            } else if (prevChar === 'g' && firstInfo && firstInfo.base === 'i' && nucleus.length >= 2) {
                nucleus.shift();
            }
        }
        if (nucleus.length === 0) nucleus = [...vowelIndices];

        let existingTone = 0;
        for (const idx of vowelIndices) {
            const info = VN_CHAR_INFO.get(chars[idx]);
            if (info && info.tone > 0) existingTone = info.tone;
        }

        if (toneIdx === 0) {
            if (existingTone === 0) return null;
            for (const idx of vowelIndices) {
                const info = VN_CHAR_INFO.get(chars[idx]);
                if (info) chars[idx] = makeVnVowel(info.base, 0, info.isUpper);
            }
            return chars.join('');
        }

        if (existingTone === toneIdx) {
            for (const idx of vowelIndices) {
                const info = VN_CHAR_INFO.get(chars[idx]);
                if (info) chars[idx] = makeVnVowel(info.base, 0, info.isUpper);
            }
            return chars.join('') + keyChar;
        }

        for (const idx of vowelIndices) {
            const info = VN_CHAR_INFO.get(chars[idx]);
            if (info) chars[idx] = makeVnVowel(info.base, 0, info.isUpper);
        }

        let targetIdx = nucleus[0];
        const modified = nucleus.filter(idx => {
            const info = VN_CHAR_INFO.get(chars[idx]);
            return info && ['ă', 'â', 'ê', 'ô', 'ơ', 'ư'].includes(info.base);
        });
        if (modified.length > 0) {
            targetIdx = modified[modified.length - 1];
        } else if (nucleus.length >= 3) {
            targetIdx = nucleus[1];
        } else if (nucleus.length === 2) {
            const lastVowelIdx = nucleus[nucleus.length - 1];
            const hasTrailingConsonant = lastVowelIdx < chars.length - 1;
            const b1 = VN_CHAR_INFO.get(chars[nucleus[0]])?.base || '';
            const b2 = VN_CHAR_INFO.get(chars[nucleus[1]])?.base || '';
            const pair = b1 + b2;
            if (hasTrailingConsonant || pair === 'oa' || pair === 'oe' || pair === 'uy') {
                targetIdx = nucleus[1];
            } else {
                targetIdx = nucleus[0];
            }
        }

        const tInfo = VN_CHAR_INFO.get(chars[targetIdx]);
        if (!tInfo) return null;
        chars[targetIdx] = makeVnVowel(tInfo.base, toneIdx, tInfo.isUpper);
        return chars.join('');
    }

    return null;
}

function convertRawTelexText(text) {
    if (!text) return text;
    return text.replace(/[A-Za-z\u00C0-\u1EF9]+/g, (word) => {
        if (/[\u00C0-\u1EF9]/.test(word)) return word;
        if (!/(dd|aa|ee|oo|aw|ow|uw|w|[sfjrxz]$)/i.test(word)) {
            return word;
        }
        let acc = '';
        for (const ch of word) {
            const next = applyTelexKeyToWord(acc, ch);
            acc = next !== null ? next : (acc + ch);
        }
        return acc;
    });
}

function applyWebViewTelexAtCursor(el) {
    if (!el) return false;
    const val = el.value || '';
    const prev = typeof el._prevTelexVal === 'string' ? el._prevTelexVal : '';
    el._prevTelexVal = val;
    if (val.length !== prev.length + 1) return false;

    const pos = typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
    if (pos <= 0 || pos > val.length) return false;

    const keyChar = val[pos - 1];
    if (!/[a-zA-Z]/.test(keyChar)) return false;

    const beforeCursor = val.slice(0, pos - 1);
    const match = beforeCursor.match(/([A-Za-z\u00C0-\u1EF9]+)$/);
    const wordBefore = match ? match[1] : '';
    const replaced = applyTelexKeyToWord(wordBefore, keyChar);
    if (replaced === null || replaced === wordBefore + keyChar) return false;

    const startIdx = pos - 1 - wordBefore.length;
    const newVal = val.slice(0, startIdx) + replaced + val.slice(pos);
    const newPos = startIdx + replaced.length;
    el.value = newVal;
    el._prevTelexVal = newVal;
    try {
        el.setSelectionRange(newPos, newPos);
    } catch (e) { }
    return true;
}

function attachWebViewTelexInput(el) {
    if (!IS_IN_APP_WEBVIEW || !el) return;
    let composing = false;
    el._prevTelexVal = el.value || '';
    el.addEventListener('focus', () => {
        el._prevTelexVal = el.value || '';
    });
    el.addEventListener('compositionstart', () => { composing = true; });
    el.addEventListener('compositionend', () => {
        composing = false;
        const converted = convertRawTelexText(el.value);
        if (converted !== el.value) {
            el.value = converted;
        }
        el._prevTelexVal = el.value;
    });
    el.addEventListener('input', (e) => {
        if (composing || e.isComposing) return;
        applyWebViewTelexAtCursor(el);
    });
}

function elToPtr(el) {
    if (!xmlDoc || el === xmlDoc.documentElement) return '__root__';
    if (elToPtrMap.has(el)) return elToPtrMap.get(el);
    const rootEl = (el && el.ownerDocument) ? el.ownerDocument.documentElement : xmlDoc.documentElement;
    if (el === rootEl) return '__root__';
    const parts = [];
    let cur = el;
    while (cur && cur !== rootEl) {
        const parent = cur.parentElement;
        if (!parent) break;
        const idx = [...parent.children].indexOf(cur);
        parts.unshift(idx);
        cur = parent;
    }
    return parts.join('-');
}

function ptrToEl(ptr) {
    if (!xmlDoc || ptr === '__root__') return xmlDoc ? xmlDoc.documentElement : null;
    const parts = ptr.split('-').map(Number);
    let cur = xmlDoc.documentElement;
    for (const idx of parts) {
        if (!cur || !cur.children[idx]) return null;
        cur = cur.children[idx];
    }
    return cur;
}

function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.style.display = 'block';
    setTimeout(() => { t.style.display = 'none'; }, 3200);
}

function resolveImageUrl(path) {
    if (!path || isDefaultOrEmptyImage(path)) return '';
    const normPath = normalizePath(path);
    const clean = normPath.toLowerCase();
    const parts = clean.split('/');
    const filename = parts[parts.length - 1];

    if (imageCache[clean]) return imageCache[clean];

    if (IS_WEB_SERVER) {
        if (repoTreeLoaded) {
            if (repoExactPathMap.has(clean)) return repoExactPathMap.get(clean);
            if (parts.length >= 3) {
                const s3 = parts.slice(-3).join('/');
                if (repoSuffixMap.has(s3)) return repoSuffixMap.get(s3);
            }
            if (parts.length >= 2) {
                const s2 = parts.slice(-2).join('/');
                if (repoSuffixMap.has(s2)) return repoSuffixMap.get(s2);
            }
            if (repoFileNameMap.has(filename)) return repoFileNameMap.get(filename);
        }
        return normPath;
    }

    if (parts.length >= 3) {
        const key3 = parts.slice(-3).join('/');
        if (imageCache[key3]) return imageCache[key3];
    }
    if (parts.length >= 2) {
        const key2 = parts.slice(-2).join('/');
        if (imageCache[key2]) return imageCache[key2];
    }
    if (imageCache[filename]) return imageCache[filename];
    return normPath;
}

window.handleImgFallback = function(imgEl) {
    const attempt = parseInt(imgEl.dataset.attempt || '0');
    const src = imgEl.getAttribute('src') || '';
    if (!src || src.startsWith('data:')) {
        showImgPlaceholder(imgEl);
        return;
    }

    const dotIdx = src.lastIndexOf('.');
    if (dotIdx !== -1 && attempt < 3) {
        const base = src.substring(0, dotIdx);
        const ext = src.substring(dotIdx);
        imgEl.dataset.attempt = attempt + 1;

        if (attempt === 0) {
            imgEl.src = base + (ext === ext.toLowerCase() ? ext.toUpperCase() : ext.toLowerCase());
            return;
        } else if (attempt === 1) {
            imgEl.src = base + (ext.toLowerCase() === '.jpg' ? '.png' : '.jpg');
            return;
        } else if (attempt === 2) {
            imgEl.src = base + (ext.toLowerCase() === '.jpg' ? '.PNG' : '.JPG');
            return;
        }
    }
    showImgPlaceholder(imgEl);
};

function showImgPlaceholder(imgEl) {
    imgEl.style.display = 'none';
    const parent = imgEl.parentElement;
    if (parent) {
        const zoomHint = parent.querySelector('.zoom-hint');
        if (zoomHint) zoomHint.style.display = 'none';
    }
    if (imgEl.nextElementSibling) {
        imgEl.nextElementSibling.style.display = 'flex';
    }
}

function openImagePickerModal() {
    document.getElementById('image-picker-modal').style.display = 'flex';
}

function handleImageFilesSelection(files) {
    if (!files || !files.length) return;
    const statusEl = document.getElementById('image-load-status');
    statusEl.style.display = 'block';
    statusEl.textContent = `Đang xử lý ${files.length} ảnh...`;

    let loadedCount = 0;
    Array.from(files).forEach(file => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            const dataUrl = e.target.result;
            const filename = file.name;
            const relPath = file.webkitRelativePath || file.name;
            await saveImageToDB(filename, relPath, dataUrl);
            loadedCount++;
            statusEl.textContent = `Đã nạp ${loadedCount}/${files.length} ảnh...`;
            if (loadedCount === files.length) {
                showToast(`✅ Đã lưu ${loadedCount} ảnh vào bộ nhớ máy!`);
                document.getElementById('image-picker-modal').style.display = 'none';
                if (selectedNode) renderDetail(selectedNode);
            }
        };
        reader.readAsDataURL(file);
    });
}

/* ==========================================================================
   5. LIGHTBOX ZOOM SYSTEM
   ========================================================================== */
function openLightbox(src, caption) {
    if (!src) return;
    elements.lightboxImg.src = src;
    elements.lightboxCaption.textContent = caption || '';
    elements.lightboxOverlay.classList.add('active');
}

elements.lightboxClose.onclick = () => elements.lightboxOverlay.classList.remove('active');
elements.lightboxOverlay.onclick = (e) => {
    if (e.target !== elements.lightboxImg) {
        elements.lightboxOverlay.classList.remove('active');
    }
};

/* ==========================================================================
   6. AUTO FETCH & INITIALIZATION
   ========================================================================== */
async function autoFetchXml(showNotify = false) {
    if (!IS_WEB_SERVER) {
        if (showNotify) showToast('Chạy file://, vui lòng dùng nút 📚 để chọn file XML');
        return false;
    }

    const loadDoc = async (filename) => {
        try {
            const url = new URL(filename + '?v=' + Date.now(), window.location.href);
            const resp = await fetch(url.href, { cache: 'no-store' });
            if (!resp.ok) return null;
            const text = await resp.text();
            const doc = new DOMParser().parseFromString(text, 'application/xml');
            if (doc.querySelector('parsererror')) return null;
            return doc;
        } catch (e) {
            return null;
        }
    };

    const serializeXml = (doc) => doc ? new XMLSerializer().serializeToString(doc) : '';

    try {
        let fetchedAny = false;
        let changed = false;

        const gDoc = await loadDoc('GiaPha.xml');
        if (gDoc) {
            fetchedAny = true;
            if (!xmlDoc || serializeXml(gDoc) !== serializeXml(xmlDoc)) {
                xmlDoc = gDoc;
                await saveXmlToDB(xmlDoc, 'xmlData');
                changed = true;
            }
        }

        const eDoc = await loadDoc('Ext_Familys.xml');
        if (eDoc) {
            fetchedAny = true;
            if (!extFamiliesDoc || serializeXml(eDoc) !== serializeXml(extFamiliesDoc)) {
                extFamiliesDoc = eDoc;
                await saveXmlToDB(extFamiliesDoc, 'extFamilies');
                changed = true;
            }
        }

        const nDoc = await loadDoc('NgayKyDo.xml');
        if (nDoc) {
            fetchedAny = true;
            if (!ngayKyDoDoc || serializeXml(nDoc) !== serializeXml(ngayKyDoDoc)) {
                ngayKyDoDoc = nDoc;
                await saveXmlToDB(ngayKyDoDoc, 'ngayKyDo');
                changed = true;
            }
        }

        if (changed) {
            const hasInitialView = elements.loadOverlay && elements.loadOverlay.style.display === 'none';
            if (hasInitialView && isUserTypingSearch()) {
                pendingBackgroundRefresh = true;
            } else {
                initApp();
            }
            if (showNotify) showToast('✅ Đã cập nhật dữ liệu mới nhất từ máy chủ!');
            return true;
        } else if (fetchedAny) {
            if (showNotify) showToast('✅ Dữ liệu đã là bản mới nhất!');
            return true;
        } else {
            if (showNotify) showToast('Không tìm thấy file XML trên máy chủ');
            return false;
        }
    } catch (err) {
        if (showNotify) showToast('Lỗi khi nạp dữ liệu từ máy chủ');
        return false;
    }
}

async function init() {
    const theme = localStorage.getItem('GiaPhaTheme') || 'default';
    setTheme(theme);
    document.getElementById('theme-selector').value = theme;
    document.getElementById('theme-selector').onchange = (e) => setTheme(e.target.value);

    updateAdminBadgeUI();

    // Bind Admin Settings Modal
    document.getElementById('btn-admin-settings').onclick = () => {
        const cfg = getGitHubConfig();
        const tkInput = document.getElementById('input-gh-token');
        tkInput.value = getAdminToken();
        tkInput.type = 'password';
        document.getElementById('input-auto-push').checked = cfg.autoPush;
        document.getElementById('input-gh-owner').value = cfg.owner;
        document.getElementById('input-gh-repo').value = cfg.repo;
        document.getElementById('input-gh-branch').value = cfg.branch;
        document.getElementById('input-gh-admin-user').value = cfg.adminUser;
        document.getElementById('input-gas-url').value = getGasUrl();
        updateAdminVerifiedBanner();
        document.getElementById('admin-settings-modal').style.display = 'flex';
    };
    document.getElementById('btn-toggle-token-vis').onclick = () => {
        const tkInput = document.getElementById('input-gh-token');
        tkInput.type = tkInput.type === 'password' ? 'text' : 'password';
    };
    document.getElementById('btn-save-admin-token').onclick = async () => {
        const btnSave = document.getElementById('btn-save-admin-token');
        const tk = document.getElementById('input-gh-token').value.trim();
        const gas = document.getElementById('input-gas-url').value.trim();
        const owner = document.getElementById('input-gh-owner').value.trim() || DEFAULT_GH_OWNER;
        const repo = document.getElementById('input-gh-repo').value.trim() || detectDefaultRepo();
        const branch = document.getElementById('input-gh-branch').value.trim() || DEFAULT_GH_BRANCH;
        const adminUser = document.getElementById('input-gh-admin-user').value.trim() || DEFAULT_GH_ADMIN_USER;
        const autoPush = document.getElementById('input-auto-push').checked;

        localStorage.setItem('GH_OWNER', owner);
        localStorage.setItem('GH_REPO', repo);
        localStorage.setItem('GH_BRANCH', branch);
        localStorage.setItem('GH_ADMIN_USER', adminUser);
        localStorage.setItem('GH_AUTO_PUSH', autoPush ? 'true' : 'false');
        if (gas) localStorage.setItem('GH_GAS_URL', gas);

        if (!tk) {
            clearAdminSessionData();
            updateAdminBadgeUI();
            document.getElementById('admin-settings-modal').style.display = 'none';
            showToast('👤 Đã chuyển sang chế độ Khách (chỉ gửi đề xuất)');
            return;
        }

        btnSave.disabled = true;
        btnSave.textContent = '⏳ Đang xác thực...';
        const checkCfg = { owner, repo, branch, adminUser, autoPush };
        const res = await verifyAdminTokenWithGitHub(tk, checkCfg, false);
        btnSave.disabled = false;
        btnSave.textContent = '🔍 Xác thực & Lưu';

        if (res.ok) {
            localStorage.setItem('GH_ADMIN_TOKEN', tk);
            updateAdminBadgeUI();
            document.getElementById('admin-settings-modal').style.display = 'none';
            showToast(`✅ Đã xác thực Admin @${res.login} — Sẵn sàng tự động push GitHub!`);
            loadGitHubRepoTree(true);
            if (autoPush && Object.keys(getPendingPushMap()).length > 0) {
                pushPendingQueueToGitHub(true);
            }
        } else if (res.offline) {
            showToast('⚠️ Không có kết nối mạng để xác thực Token với GitHub');
        }
    };
    document.getElementById('btn-clear-admin-token').onclick = () => {
        clearAdminSessionData();
        document.getElementById('input-gh-token').value = '';
        updateAdminBadgeUI();
        document.getElementById('admin-settings-modal').style.display = 'none';
        showToast('👤 Đã đăng xuất Admin');
    };
    document.getElementById('btn-close-admin-modal').onclick = () => {
        document.getElementById('admin-settings-modal').style.display = 'none';
    };

    // Bind Sync Manager Modal (Admin-only)
    document.getElementById('btn-sync-status').onclick = () => {
        if (!isAdminAuthorized()) return showToast('⛔ Chỉ Admin mới được mở bảng đồng bộ GitHub');
        renderSyncManagerModal();
        document.getElementById('sync-manager-modal').style.display = 'flex';
    };
    document.getElementById('btn-close-sync-modal').onclick = () => {
        document.getElementById('sync-manager-modal').style.display = 'none';
    };
    document.getElementById('btn-push-pending').onclick = () => pushPendingQueueToGitHub(false);
    document.getElementById('btn-push-all-xml').onclick = () => pushAllXmlToGitHub();
    document.getElementById('btn-pull-from-github').onclick = async () => {
        await loadGitHubRepoTree(true);
        await autoFetchXml(true);
        renderSyncManagerModal();
    };

    // Bind Admin-only Image Uploaders inside Edit Modals
    bindModalImageUploader('f-anh', 'AnhNhanoi');
    bindModalImageUploader('f-anh-vc', 'AnhNhanoi');
    bindModalImageUploader('k-f-anh', 'AnhNT');
    bindModalImageUploader('e-f-anh', 'AnhBaCon');

    // Auto-retry pending queue when network returns
    window.addEventListener('online', () => {
        if (isAdminAuthorized() && getGitHubConfig().autoPush && Object.keys(getPendingPushMap()).length > 0) {
            pushPendingQueueToGitHub(true);
        }
    });

    // Verify stored Admin token on startup
    const storedAdminToken = getAdminToken();
    if (storedAdminToken) {
        verifyAdminTokenWithGitHub(storedAdminToken, null, true).then(res => {
            if (res.ok && getGitHubConfig().autoPush && Object.keys(getPendingPushMap()).length > 0) {
                pushPendingQueueToGitHub(true);
            }
        });
    }

    // Bind Guest Proposal Modal
    document.getElementById('btn-proposal-cancel').onclick = () => {
        document.getElementById('proposal-modal').style.display = 'none';
        pendingProposalPayload = null;
        showToast('💾 Đã lưu tạm trên trình duyệt máy bạn');
    };
    document.getElementById('btn-proposal-send').onclick = submitGuestProposal;
    document.getElementById('btn-proposal-download').onclick = downloadPendingProposalFile;

    if (IS_WEB_SERVER) {
        const btnImgHeader = document.getElementById('btn-load-images');
        const btnImgOverlay = document.getElementById('btn-load-images-overlay');
        if (btnImgHeader) btnImgHeader.style.display = 'none';
        if (btnImgOverlay) btnImgOverlay.style.display = 'none';

        const btnServer = document.getElementById('btn-fetch-server');
        if (btnServer) {
            btnServer.style.display = 'block';
            btnServer.onclick = () => autoFetchXml(true);
        }
    }

    // Bind Header & Toolbar Buttons
    document.getElementById('btn-open-file').onclick = () => document.getElementById('file-input').click();
    document.getElementById('btn-open-all-files').onclick = () => document.getElementById('file-input-all').click();
    document.getElementById('btn-load-all').onclick = () => document.getElementById('file-input-all').click();
    document.getElementById('btn-export-xml').onclick = exportXML;
    document.getElementById('btn-export-kydo').onclick = exportNgayKyDoXML;
    document.getElementById('btn-export-ext').onclick = exportExtFamilysXML;
    document.getElementById('btn-graph3').onclick = openGraph3;
    document.getElementById('btn-load-images').onclick = openImagePickerModal;
    document.getElementById('btn-load-images-overlay').onclick = openImagePickerModal;

    // Image Picker Modal Buttons
    document.getElementById('btn-choose-img-folder').onclick = () => document.getElementById('image-folder-input').click();
    document.getElementById('btn-choose-img-files').onclick = () => document.getElementById('image-files-input').click();
    document.getElementById('btn-close-img-modal').onclick = () => document.getElementById('image-picker-modal').style.display = 'none';

    document.getElementById('image-folder-input').onchange = (e) => handleImageFilesSelection(e.target.files);
    document.getElementById('image-files-input').onchange = (e) => handleImageFilesSelection(e.target.files);

    document.getElementById('btn-refresh-data').onclick = async () => {
        showToast('Đang làm mới dữ liệu & cây hình ảnh...');
        if (IS_WEB_SERVER) await loadGitHubRepoTree(true);
        const success = await autoFetchXml(true);
        if (!success && !IS_WEB_SERVER) {
            if (confirm('Bạn đang mở dạng offline (file://). Bạn có muốn xóa dữ liệu đã lưu để chọn lại các file XML mới không?')) {
                await clearDB();
                location.reload();
            }
        }
    };

    // File Pickers
    document.getElementById('file-input').onchange = e => e.target.files[0] && loadSingleFile(e.target.files[0]);
    document.getElementById('file-input-all').onchange = e => e.target.files.length && loadMultipleFiles(Array.from(e.target.files));

    // Search & Filter
    let searchDebounceTimer = null;
    let searchRafId = null;
    let lastHasSearchText = false;
    let lastScheduledKey = null;

    const updateClearButton = (hasText) => {
        if (hasText === lastHasSearchText) return;
        lastHasSearchText = hasText;
        elements.btnClearSearch.classList.toggle('visible', hasText);
    };

    const runSearchRender = (val) => {
        if (!xmlDoc) return;
        const key = `${normalizeValue(val)}|${elements.filterGen.value}`;
        if (key === lastScheduledKey) return;
        lastScheduledKey = key;
        renderTree(val);
    };

    const scheduleSearch = (val, immediate = false, delayMs = 400) => {
        updateClearButton(Boolean(val));
        clearTimeout(searchDebounceTimer);
        if (searchRafId) {
            cancelAnimationFrame(searchRafId);
            searchRafId = null;
        }
        if (!xmlDoc) return;
        if (immediate) {
            runSearchRender(val);
        } else {
            searchDebounceTimer = setTimeout(() => {
                searchDebounceTimer = null;
                if (!xmlDoc) return;
                searchRafId = requestAnimationFrame(() => {
                    searchRafId = null;
                    runSearchRender(elements.searchInput.value);
                });
            }, delayMs);
        }
    };

    const flushPendingStartupUpdates = () => {
        if (isUserTypingSearch()) return;
        if (pendingBackgroundRefresh) {
            pendingBackgroundRefresh = false;
            pendingDetailRefresh = false;
            initApp();
            return;
        }
        if (pendingDetailRefresh) {
            pendingDetailRefresh = false;
            if (repoTreeLoaded && selectedNode) renderDetail(selectedNode);
        }
    };

    elements.searchInput._prevTelexVal = elements.searchInput.value || '';
    elements.searchInput.addEventListener('focus', () => {
        isSearchInputFocused = true;
        elements.searchInput._prevTelexVal = elements.searchInput.value || '';
    });
    elements.searchInput.addEventListener('compositionstart', () => {
        isSearchComposing = true;
        clearTimeout(searchDebounceTimer);
    });
    elements.searchInput.addEventListener('compositionupdate', () => {
        isSearchComposing = true;
        // Keep delaying search while user is actively composing or holding a key (e.g. Gboard 300ms hold)
        scheduleSearch(elements.searchInput.value, false, 650);
    });
    elements.searchInput.addEventListener('input', (e) => {
        if (IS_IN_APP_WEBVIEW && !isSearchComposing && !e.isComposing && e.inputType !== 'deleteContentBackward') {
            applyWebViewTelexAtCursor(elements.searchInput);
        } else {
            elements.searchInput._prevTelexVal = elements.searchInput.value || '';
        }
        const val = elements.searchInput.value;
        updateClearButton(Boolean(val));
        if (e.isComposing) {
            isSearchComposing = true;
            // Use idle debounce > Gboard 300ms hold delay so single-word Vietnamese input still filters after pause
            scheduleSearch(val, false, 650);
            return;
        }
        isSearchComposing = false;
        scheduleSearch(val, false, 400);
    });
    elements.searchInput.addEventListener('compositionend', (e) => {
        isSearchComposing = false;
        if (IS_IN_APP_WEBVIEW) {
            const converted = convertRawTelexText(elements.searchInput.value);
            if (converted !== elements.searchInput.value) {
                elements.searchInput.value = converted;
            }
        }
        elements.searchInput._prevTelexVal = elements.searchInput.value || '';
        scheduleSearch(elements.searchInput.value, false, 400);
    });
    elements.searchInput.addEventListener('blur', () => {
        isSearchComposing = false;
        isSearchInputFocused = false;
        if (IS_IN_APP_WEBVIEW) {
            const converted = convertRawTelexText(elements.searchInput.value);
            if (converted !== elements.searchInput.value) {
                elements.searchInput.value = converted;
                elements.searchInput._prevTelexVal = converted;
            }
        }
        scheduleSearch(elements.searchInput.value, true);
        setTimeout(flushPendingStartupUpdates, 50);
    });
    elements.searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !isSearchComposing && !e.isComposing && e.keyCode !== 229) {
            scheduleSearch(elements.searchInput.value, true);
        }
    });
    elements.searchInput.addEventListener('change', (e) => {
        if (!isSearchComposing) {
            scheduleSearch(e.target.value, false, 400);
        }
    });
    elements.btnClearSearch.onclick = (e) => {
        e.stopPropagation();
        isSearchComposing = false;
        elements.searchInput.value = '';
        elements.searchInput._prevTelexVal = '';
        updateClearButton(false);
        clearTimeout(searchDebounceTimer);
        if (searchRafId) {
            cancelAnimationFrame(searchRafId);
            searchRafId = null;
        }
        lastScheduledKey = null;
        renderTree('');
    };
    elements.filterGen.onchange = () => {
        lastScheduledKey = null;
        renderTree(elements.searchInput.value);
    };

    // Back Navigation
    const backAction = () => document.body.classList.remove('show-detail');
    document.getElementById('btn-top-back').onclick = backAction;
    document.getElementById('btn-floating-back').onclick = backAction;

    // Tree click handlers
    elements.treeContainer.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest && e.target.closest('.toggle-btn');
        if (toggleBtn) {
            const nodeDiv = toggleBtn.closest('.tree-node');
            const cWrap = nodeDiv ? nodeDiv.querySelector(':scope > .tree-children') : null;
            if (cWrap) {
                e.stopPropagation();
                cWrap.classList.toggle('hidden');
                toggleBtn.classList.toggle('collapsed');
                toggleBtn.textContent = cWrap.classList.contains('hidden') ? '▶' : '▼';
            }
            return;
        }
        const item = e.target.closest('.tree-item');
        if (!item) return;
        const ptr = item.dataset.ptr;
        if (!ptr) return;
        const el = ptrToEl(ptr);
        if (!el) return;
        if (el.getAttribute('Name')) selectMember(el, true);
    });

    elements.treeContainer.addEventListener('touchend', (e) => {
        try {
            const t = e.changedTouches && e.changedTouches[0];
            if (!t) return;
            const elAt = document.elementFromPoint(t.clientX, t.clientY);
            if (elAt && elAt.closest && elAt.closest('.toggle-btn')) return;
            const item = elAt ? elAt.closest('.tree-item') : null;
            if (!item) return;
            const ptr = item.dataset.ptr;
            if (!ptr) return;
            const node = ptrToEl(ptr);
            if (!node) return;
            if (node.getAttribute('Name')) selectMember(node, true);
        } catch (err) { }
    }, { passive: true });

    // Modals
    ['f-name', 'f-vochong', 'f-note', 'k-f-ten', 'k-f-tenba', 'k-f-note', 'e-f-name', 'e-f-quanhe', 'e-f-vochong', 'e-f-note', 'proposal-sender-name']
        .forEach(id => attachWebViewTelexInput(document.getElementById(id)));
    document.getElementById('btn-modal-cancel').onclick = () => document.getElementById('modal-overlay').style.display = 'none';
    document.getElementById('btn-modal-save').onclick = handleModalSave;
    document.getElementById('btn-kydo-cancel').onclick = () => document.getElementById('kydo-modal-overlay').style.display = 'none';
    document.getElementById('btn-kydo-save').onclick = handleKyDoSave;
    document.getElementById('btn-ext-cancel').onclick = () => document.getElementById('ext-modal-overlay').style.display = 'none';
    document.getElementById('btn-ext-save').onclick = handleExtSave;

    setupResizer();

    if (!IS_WEB_SERVER) {
        await loadImagesFromDB();
    }

    xmlDoc = await loadXmlFromDB('xmlData');
    extFamiliesDoc = await loadXmlFromDB('extFamilies');
    ngayKyDoDoc = await loadXmlFromDB('ngayKyDo');
    if (xmlDoc) initApp();

    if (IS_WEB_SERVER) {
        loadGitHubRepoTree(false).then(() => {
            if (repoTreeLoaded && selectedNode) {
                if (isUserTypingSearch()) {
                    pendingDetailRefresh = true;
                } else {
                    renderDetail(selectedNode);
                }
            }
        });
        autoFetchXml(false);
    }
}

function setTheme(theme) {
    if (theme === 'default') document.body.removeAttribute('data-theme');
    else document.body.setAttribute('data-theme', theme);
    localStorage.setItem('GiaPhaTheme', theme);
}

async function loadSingleFile(file) {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) return showToast('File XML không hợp lệ');
    xmlDoc = doc;
    await saveXmlToDB(xmlDoc, 'xmlData');
    initApp();
    showToast('✅ Đã nạp ' + file.name);
}

async function loadMultipleFiles(files) {
    for (const f of files) {
        const text = await f.text();
        const doc = new DOMParser().parseFromString(text, 'application/xml');
        if (doc.querySelector('parsererror')) continue;
        const name = f.name.toLowerCase();
        if (name.includes('giapha')) { xmlDoc = doc; await saveXmlToDB(doc, 'xmlData'); }
        else if (name.includes('ext_famil')) { extFamiliesDoc = doc; await saveXmlToDB(doc, 'extFamilies'); }
        else if (name.includes('ngaykydo')) { ngayKyDoDoc = doc; await saveXmlToDB(doc, 'ngayKyDo'); }
    }
    if (xmlDoc) initApp();
    showToast('✅ Đã nạp toàn bộ XML thành công!');
}

function initApp() {
    elements.loadOverlay.style.display = 'none';
    const prevPtr = selectedNode ? elToPtr(selectedNode) : null;
    buildNodeIndex();
    updateStats();
    const curQuery = elements.searchInput ? elements.searchInput.value : '';
    renderTree(curQuery);
    if (selectedNode && selectedNode.ownerDocument !== xmlDoc) {
        selectedNode = prevPtr ? ptrToEl(prevPtr) : null;
    }
    if (!selectedNode && xmlDoc) {
        // Quay về từ trang Grap 3 đời: chọn lại người đã xem
        try {
            const back = localStorage.getItem('gp_graph3_return');
            if (back) {
                localStorage.removeItem('gp_graph3_return');
                const backEl = ptrToEl(back);
                if (backEl && backEl !== xmlDoc.documentElement) { selectMember(backEl, true); return; }
            }
        } catch (e) { }
    }
    if (!selectedNode && xmlDoc && xmlDoc.documentElement.firstElementChild) {
        selectMember(xmlDoc.documentElement.firstElementChild, false);
    } else if (selectedNode) {
        renderDetail(selectedNode);
    }
}

function updateStats() {
    let total = 0, maxGen = 0;
    function walk(el) {
        for (const ch of el.children) {
            if (/^F\d+$/.test(ch.tagName)) {
                total++;
                maxGen = Math.max(maxGen, parseInt(ch.tagName.slice(1)));
                walk(ch);
            }
        }
    }
    if (!xmlDoc) return;
    walk(xmlDoc.documentElement);
    elements.statTotal.textContent = total;
    elements.statGen.textContent = maxGen;

    const prevGen = elements.filterGen.value || 'all';
    elements.filterGen.innerHTML = '<option value="all">Tất cả thế hệ</option>';
    for (let i = 0; i <= maxGen; i++) {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = 'Đời F' + i;
        elements.filterGen.appendChild(opt);
    }
    if ([...elements.filterGen.options].some(o => o.value === prevGen)) {
        elements.filterGen.value = prevGen;
    }
}

/* ==========================================================================
   7. TREE RENDERING
   ========================================================================== */
function renderTree(filterText = '') {
    elements.treeContainer.innerHTML = '';
    if (!xmlDoc) return;

    const query = normalizeValue(filterText);
    const telexQuery = telexToNormalized(query);
    const hasTelexAlt = Boolean(telexQuery) && telexQuery !== query;
    const genFilter = elements.filterGen.value;
    const hasFilter = Boolean(query) || genFilter !== 'all';
    const frag = document.createDocumentFragment();

    const visiblePtrs = new Set();
    for (const entry of nodeIndex) {
        const matchesGen = genFilter === 'all' || entry.gen === parseInt(genFilter);
        const matchesText = !query
            || entry.normName.includes(query)
            || entry.normVo.includes(query)
            || entry.normNote.includes(query)
            || (hasTelexAlt && (
                entry.normName.includes(telexQuery)
                || entry.normVo.includes(telexQuery)
                || entry.normNote.includes(telexQuery)
            ));
        if (matchesGen && matchesText) {
            const parts = entry.ptr === '__root__' ? [] : entry.ptr.split('-');
            let ptr = '__root__';
            visiblePtrs.add(ptr);
            for (let i = 0; i < parts.length; i++) {
                ptr = (ptr === '__root__') ? parts[0].toString() : ptr + '-' + parts[i];
                visiblePtrs.add(ptr);
            }
        }
    }

    if (hasFilter && visiblePtrs.size === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'tree-empty-msg';
        emptyDiv.textContent = 'Không tìm thấy thành viên phù hợp.';
        elements.treeContainer.appendChild(emptyDiv);
        return;
    }

    function buildNodeByElement(el) {
        const tag = el.tagName;
        if (!/^F\d+$/.test(tag)) return null;
        const ptr = elToPtr(el);
        if (hasFilter && !visiblePtrs.has(ptr)) return null;

        const gen = parseInt(tag.slice(1));
        const name = el.getAttribute('Name') || '(Không tên)';
        const vochong = el.getAttribute('VoChong') || '';

        const nodeDiv = document.createElement('div');
        nodeDiv.className = 'tree-node';

        const itemDiv = document.createElement('div');
        itemDiv.className = 'tree-item';
        itemDiv.dataset.ptr = ptr;
        if (selectedNode === el) itemDiv.classList.add('selected');

        const children = [...el.children].filter(c => /^F\d+$/.test(c.tagName));
        let togEl = null;
        if (children.length) {
            const tog = document.createElement('div');
            tog.className = 'toggle-btn';
            tog.textContent = '▶';
            togEl = tog;
            itemDiv.appendChild(tog);
        } else {
            const emptyTog = document.createElement('div');
            emptyTog.className = 'toggle-btn';
            emptyTog.textContent = '•';
            emptyTog.style.color = 'var(--text-dim)';
            itemDiv.appendChild(emptyTog);
        }

        const badge = document.createElement('div');
        badge.className = 'gen-badge';
        badge.textContent = 'F' + gen;
        itemDiv.appendChild(badge);

        const nameEl = document.createElement('div');
        nameEl.className = 'member-name';
        nameEl.appendChild(document.createTextNode(name));
        if (vochong) {
            const sp = document.createElement('span');
            sp.className = 'member-spouse-tag';
            sp.textContent = '💍 ' + vochong;
            nameEl.appendChild(sp);
        }
        itemDiv.appendChild(nameEl);

        nodeDiv.appendChild(itemDiv);

        if (children.length) {
            const cDiv = document.createElement('div');
            cDiv.className = 'tree-children';
            if (gen >= 5 && !query) {
                cDiv.classList.add('hidden');
                if (togEl) { togEl.classList.add('collapsed'); togEl.textContent = '▶'; }
            } else if (togEl) {
                togEl.textContent = '▼';
            }
            for (const c of children) {
                const childNode = buildNodeByElement(c);
                if (childNode) cDiv.appendChild(childNode);
            }
            nodeDiv.appendChild(cDiv);
        }

        return nodeDiv;
    }

    for (const child of xmlDoc.documentElement.children) {
        const node = buildNodeByElement(child);
        if (node) frag.appendChild(node);
    }

    elements.treeContainer.appendChild(frag);
}

function selectMember(el, openDetailOnMobile = true) {
    selectedNode = el;
    document.querySelectorAll('.tree-item').forEach(i => i.classList.remove('selected'));
    const ptr = elToPtr(el);
    const activeItem = elements.treeContainer.querySelector(`[data-ptr="${ptr}"]`);
    if (activeItem) {
        activeItem.classList.add('selected');
        expandAncestors(activeItem);
    }

    renderDetail(el);

    if (openDetailOnMobile && window.innerWidth <= 768) {
        document.body.classList.add('show-detail');
    }
}

function expandAncestors(treeItemEl) {
    let parent = treeItemEl.parentElement;
    while (parent && parent !== elements.treeContainer) {
        if (parent.classList.contains('tree-children')) {
            parent.classList.remove('hidden');
            const tog = parent.previousElementSibling ? parent.previousElementSibling.querySelector('.toggle-btn') : null;
            if (tog) {
                tog.classList.remove('collapsed');
                tog.innerHTML = '▼';
            }
        }
        parent = parent.parentElement;
    }
}

/* ==========================================================================
   8. DETAIL PANEL RENDERING
   ========================================================================== */
function renderDetail(el) {
    if (!el) return;
    elements.detailEmpty.style.display = 'none';
    elements.detailContent.style.display = 'block';
    elements.detailContent.innerHTML = '';

    const tag = el.tagName;
    const gen = parseInt(tag.slice(1));
    const name = el.getAttribute('Name') || '(Chưa đặt tên)';
    const vochong = el.getAttribute('VoChong') || '';
    const note = (el.getAttribute('Note') || '').replace(/&#xD;&#xA;/g, '\n').replace(/&#xD;/g, '\n');
    const rawAnh = el.getAttribute('Anh') || '';
    const rawAnhVc = el.getAttribute('Anh_VoChong') || '';
    const anhUrl = resolveImageUrl(rawAnh);
    const anhVcUrl = resolveImageUrl(rawAnhVc);
    const path = el.getAttribute('Path') || '';

    elements.detailNavTitle.textContent = name;

    // 1. Breadcrumb Phả Hệ
    const bc = document.createElement('div');
    bc.id = 'breadcrumb';
    bc.innerHTML = buildBreadcrumbHtml(el);
    bc.querySelectorAll('.bc-item').forEach(item => {
        item.onclick = () => {
            const targetPtr = item.dataset.ptr;
            const targetEl = ptrToEl(targetPtr);
            if (targetEl) selectMember(targetEl, true);
        };
    });
    elements.detailContent.appendChild(bc);

    // 2. Profile Card
    const card = document.createElement('div');
    card.className = 'profile-card-pro';

    const avatarsBox = document.createElement('div');
    avatarsBox.className = 'avatars-container';

    const ava1 = document.createElement('div');
    ava1.className = 'avatar-box';
    const frame1 = document.createElement('div');
    frame1.className = 'avatar-frame';
    const isFemale = name.includes('Thị');

    if (anhUrl) {
        frame1.innerHTML = `<img src="${anhUrl}" alt="${escHtml(name)}" onerror="handleImgFallback(this)">
            <div style="display:none; flex-direction:column; align-items:center; justify-content:center; width:100%; height:100%; padding:4px; text-align:center;">
                <span>${isFemale ? '👩' : '👤'}</span>
                ${!IS_WEB_SERVER ? `<button class="btn btn-ghost btn-sm" onclick="openImagePickerModal()" style="font-size:0.65rem; margin-top:4px; padding:2px 4px;">🖼️ Nạp ảnh</button>` : ''}
            </div>
            <span class="zoom-hint">🔍 Phóng to</span>`;
        frame1.onclick = (e) => {
            const img = frame1.querySelector('img');
            if (e.target.tagName !== 'BUTTON' && img && img.style.display !== 'none') {
                openLightbox(img.src, name + ' (Đời F' + gen + ')');
            }
        };
    } else {
        frame1.innerHTML = `<span>${isFemale ? '👩' : '👤'}</span>`;
        if (!isDefaultOrEmptyImage(rawAnh) && !IS_WEB_SERVER) {
            frame1.onclick = openImagePickerModal;
            frame1.title = "Chạm để nạp thư mục ảnh";
        }
    }
    const label1 = document.createElement('div');
    label1.className = 'avatar-tag';
    label1.textContent = name.split(' ').slice(-1)[0] || 'Thành viên';
    ava1.appendChild(frame1);
    ava1.appendChild(label1);
    avatarsBox.appendChild(ava1);

    if (vochong) {
        const ava2 = document.createElement('div');
        ava2.className = 'avatar-box';
        const frame2 = document.createElement('div');
        frame2.className = 'avatar-frame';

        if (anhVcUrl) {
            frame2.innerHTML = `<img src="${anhVcUrl}" alt="${escHtml(vochong)}" onerror="handleImgFallback(this)">
                <div style="display:none; flex-direction:column; align-items:center; justify-content:center; width:100%; height:100%; padding:4px; text-align:center;">
                    <span>👰</span>
                    ${!IS_WEB_SERVER ? `<button class="btn btn-ghost btn-sm" onclick="openImagePickerModal()" style="font-size:0.65rem; margin-top:4px; padding:2px 4px;">🖼️ Nạp ảnh</button>` : ''}
                </div>
                <span class="zoom-hint">🔍 Phóng to</span>`;
            frame2.onclick = (e) => {
                const img = frame2.querySelector('img');
                if (e.target.tagName !== 'BUTTON' && img && img.style.display !== 'none') {
                    openLightbox(img.src, vochong + ' (Vợ/Chồng của ' + name + ')');
                }
            };
        } else {
            frame2.innerHTML = `<span>👰</span>`;
            if (!isDefaultOrEmptyImage(rawAnhVc) && !IS_WEB_SERVER) {
                frame2.onclick = openImagePickerModal;
                frame2.title = "Chạm để nạp thư mục ảnh";
            }
        }
        const label2 = document.createElement('div');
        label2.className = 'avatar-tag';
        label2.textContent = 'Vợ / Chồng';
        ava2.appendChild(frame2);
        ava2.appendChild(label2);
        avatarsBox.appendChild(ava2);
    }
    card.appendChild(avatarsBox);

    const titleBox = document.createElement('div');
    titleBox.className = 'profile-title-row';
    titleBox.innerHTML = `
        <div class="profile-name">${escHtml(name)}</div>
        <div class="profile-gen-tag">Thế Hệ Đời ${gen} (${tag})</div>
    `;
    card.appendChild(titleBox);

    const infoBox = document.createElement('div');
    infoBox.className = 'profile-info-grid';
    infoBox.innerHTML = `
        ${vochong ? `<div class="info-item"><span class="info-label">💍 Vợ/Chồng:</span><span class="info-val" style="font-weight:600; color:var(--accent-light);">${escHtml(vochong)}</span></div>` : ''}
        ${path ? `<div class="info-item"><span class="info-label">🌿 Phân nhánh:</span><span class="info-val" style="font-family:monospace; font-size:0.8rem; color:var(--text-muted);">${escHtml(path)}</span></div>` : ''}
        ${note ? `<div class="info-item" style="flex-direction:column; gap:4px;"><span class="info-label">📝 Ghi chú:</span><div class="info-note-box">${escHtml(note.trim())}</div></div>` : ''}
    `;
    card.appendChild(infoBox);

    const actionsBox = document.createElement('div');
    actionsBox.className = 'profile-action-buttons';
    actionsBox.innerHTML = `
        <button class="btn btn-ghost btn-sm" id="btn-edit-member">✏️ Chỉnh sửa</button>
        <button class="btn btn-primary btn-sm" id="btn-add-child">➕ Thêm con</button>
        <button class="btn btn-danger btn-sm" id="btn-delete-member">🗑️ Xóa</button>
        <button class="btn btn-primary btn-sm" id="btn-graph3-detail">🕸️ Grap 3 đời</button>
    `;
    card.appendChild(actionsBox);
    elements.detailContent.appendChild(card);

    document.getElementById('btn-edit-member').onclick = () => openEditModal(el);
    document.getElementById('btn-add-child').onclick = () => openAddChildModal(el);
    document.getElementById('btn-delete-member').onclick = () => handleDeleteMember(el);
    document.getElementById('btn-graph3-detail').onclick = openGraph3;

    // 3. Children Grid
    const children = [...el.children].filter(c => /^F\d+$/.test(c.tagName));
    const childSection = document.createElement('div');
    childSection.innerHTML = `
        <div class="section-header">
            <span>👶 Con cái (${children.length})</span>
        </div>
    `;
    const grid = document.createElement('div');
    grid.className = 'children-grid-mobile';

    children.forEach(child => {
        const cName = child.getAttribute('Name') || '(Không tên)';
        const cTag = child.tagName;
        const cAnhRaw = child.getAttribute('Anh') || '';
        const cAnhUrl = resolveImageUrl(cAnhRaw);
        const cHasKids = [...child.children].some(c => /^F\d+$/.test(c.tagName));
        const cFemale = cName.includes('Thị');

        const cCard = document.createElement('div');
        cCard.className = 'child-card-pro';
        cCard.innerHTML = `
            <div class="child-avatar-frame">
                ${cAnhUrl
                ? `<img src="${cAnhUrl}" alt="${escHtml(cName)}" onerror="handleImgFallback(this)"><span style="display:none;">${cFemale ? '👩' : '👤'}</span>`
                : (cFemale ? '👩' : '👤')}
            </div>
            <div class="child-card-name">${escHtml(cName)}</div>
            <div class="child-card-gen">${cTag}</div>
            ${cHasKids ? '<div class="child-card-branch">▶ Có con cháu</div>' : ''}
        `;
        cCard.onclick = () => selectMember(child, true);
        grid.appendChild(cCard);
    });

    const addCard = document.createElement('div');
    addCard.className = 'add-child-box';
    addCard.innerHTML = '<div style="font-size:1.6rem">➕</div><div style="font-size:0.75rem; font-weight:600;">Thêm con</div>';
    addCard.onclick = () => openAddChildModal(el);
    grid.appendChild(addCard);

    childSection.appendChild(grid);
    elements.detailContent.appendChild(childSection);

    // 4. Ngày Kỵ Giỗ
    renderKyDoSection(name, vochong, path, el);

    // 5. Gia Đình Bên Vợ / Chồng
    renderExtFamilySection(name, path, vochong);

    // 6. Save/Export bar at bottom
    const saveBar = document.createElement('div');
    saveBar.className = 'save-export-bar';
    saveBar.innerHTML = `
        <button class="btn btn-primary" id="btn-save-giapha-bottom">💾 Xuất GiaPha.xml</button>
        <button class="btn btn-success" id="btn-save-kydo-bottom">🕯️ Xuất NgayKyDo.xml</button>
        <button class="btn btn-success" id="btn-save-ext-bottom">👪 Xuất Ext_Familys.xml</button>
    `;
    elements.detailContent.appendChild(saveBar);
    document.getElementById('btn-save-giapha-bottom').onclick = exportXML;
    document.getElementById('btn-save-kydo-bottom').onclick = exportNgayKyDoXML;
    document.getElementById('btn-save-ext-bottom').onclick = exportExtFamilysXML;
}

/* ==========================================================================
   9. NGÀY KỴ GIỖ & EXTENDED FAMILY RENDERING
   ========================================================================== */
function renderKyDoSection(name, vochong, path = '', el = null) {
    const namesToCheck = [];
    const relationsMap = new Map();

    const addName = (n, rel) => {
        if (!n) return;
        namesToCheck.push(n);
        const norm = normalizeValue(n);
        if (rel && !relationsMap.has(norm)) {
            relationsMap.set(norm, rel);
        }
    };

    addName(name, 'Bản thân');
    if (vochong) addName(vochong, 'Vợ/Chồng');

    if (el && el.parentElement && /^F\d+$/i.test(el.parentElement.tagName)) {
        const pName = el.parentElement.getAttribute('Name');
        const pVo = el.parentElement.getAttribute('VoChong');
        if (pName) addName(pName, 'Cha');
        if (pVo) addName(pVo, 'Mẹ');
    }

    const extInfo = getExtFamilyData(name, path) || (vochong ? getExtFamilyData(vochong) : null);
    if (extInfo && Array.isArray(extInfo.members)) {
        const collectExt = (members) => {
            members.forEach(m => {
                if (m.name) addName(m.name, m.relation || 'Bên vợ/chồng');
                if (m.voChong) addName(m.voChong, 'Dâu/Rể');
                if (m.children && m.children.length) collectExt(m.children);
            });
        };
        collectExt(extInfo.members);
    }

    const kydoList = getNgayKyDoList(namesToCheck);

    const section = document.createElement('div');
    section.className = 'kydo-card-box';
    section.innerHTML = `
        <div class="section-header" style="margin-top:0; border-bottom: 1px dashed var(--accent);">
            <span>🕯️ Ngày Kỵ Giỗ (${kydoList.length})</span>
            <button class="btn btn-primary btn-sm" id="btn-add-kydo">➕ Thêm giỗ</button>
        </div>
    `;

    if (kydoList.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding: 10px 0; color: var(--text-muted); font-size: 0.8rem; font-style: italic;';
        empty.textContent = 'Chưa có thông tin ngày kỵ giỗ cho người này.';
        section.appendChild(empty);
    } else {
        kydoList.forEach(k => {
            const item = document.createElement('div');
            item.className = 'kydo-item';
            const anhUrl = resolveImageUrl(k.anh);
            const normTen = normalizeValue(k.ten);
            const rel = relationsMap.get(normTen) || (k.tenBa && relationsMap.get(normalizeValue(k.tenBa)) ? `Con cụ ${k.tenBa}` : '');

            item.innerHTML = `
                <div class="kydo-thumb">
                    ${anhUrl
                    ? `<img src="${anhUrl}" alt="${escHtml(k.ten)}" onerror="handleImgFallback(this)"><span style="display:none;">🕯️</span>`
                    : '🕯️'}
                </div>
                <div class="kydo-details">
                    <div>
                        <b>${escHtml(k.ten)}</b>
                        ${rel ? `<span class="relation-badge" style="color:var(--accent-light); font-size:0.75rem; font-weight:600; background:rgba(217,119,6,0.12); padding:1px 6px; border-radius:4px; margin-left:4px;">${escHtml(rel)}</span>` : ''}
                        ${k.tenBa ? `<span style="color:var(--text-muted); font-size:0.75rem;">(Con cụ ${escHtml(k.tenBa)})</span>` : ''}
                    </div>
                    <div class="kydo-date">Ngày ${k.ngay}/${k.thang} (Âm lịch) ${k.nam ? `- Năm ${k.nam}` : ''}</div>
                    ${k.note ? `<div style="color:var(--text-muted); font-size:0.75rem; margin-top:2px;">${escHtml(k.note)}</div>` : ''}
                </div>
                <div class="kydo-actions">
                    <button class="btn btn-ghost btn-sm kydo-edit-btn" title="Sửa">✏️</button>
                    <button class="btn btn-danger btn-sm kydo-delete-btn" title="Xóa">🗑️</button>
                </div>
            `;
            if (anhUrl) {
                item.querySelector('.kydo-thumb').onclick = () => {
                    const img = item.querySelector('.kydo-thumb img');
                    if (img && img.style.display !== 'none') openLightbox(img.src, 'Di ảnh: ' + k.ten);
                };
            }
            item.querySelector('.kydo-edit-btn').onclick = (e) => {
                e.stopPropagation();
                openEditKyDoModal(k);
            };
            item.querySelector('.kydo-delete-btn').onclick = async (e) => {
                e.stopPropagation();
                if (!confirm(`Bạn có chắc muốn xóa ngày giỗ của "${k.ten}"?`)) return;
                if (k.xmlEl && k.xmlEl.parentNode) {
                    k.xmlEl.parentNode.removeChild(k.xmlEl);
                    await saveXmlToDB(ngayKyDoDoc, 'ngayKyDo');
                    if (selectedNode) renderDetail(selectedNode);
                    await syncXmlChangeToCloud('NgayKyDo.xml', ngayKyDoDoc, `Xóa ngày giỗ ${k.ten}`);
                }
            };
            section.appendChild(item);
        });
    }

    elements.detailContent.appendChild(section);
    document.getElementById('btn-add-kydo').onclick = () => openAddKyDoModal(name);
}

function getNgayKyDoList(names) {
    if (!ngayKyDoDoc || !Array.isArray(names)) return [];
    const results = [];
    const seen = new Set();
    const people = [...ngayKyDoDoc.querySelectorAll('Nguoi')];

    names.forEach(name => {
        const needle = normalizeValue(name);
        if (!needle) return;
        const partnerPrefix1 = `vo ${needle}`;
        const partnerPrefix2 = `chong ${needle}`;

        people.forEach(p => {
            const ten = normalizeValue(p.getAttribute('Ten') || '');
            const tenBa = normalizeValue(p.getAttribute('TenBa') || '');
            if (ten === needle || ten === partnerPrefix1 || ten === partnerPrefix2 || tenBa === needle) {
                const id = p.getAttribute('ID') || p.getAttribute('Ten');
                if (id && seen.has(id)) return;
                if (id) seen.add(id);

                results.push({
                    id: p.getAttribute('ID') || '',
                    ten: p.getAttribute('Ten') || '',
                    tenBa: p.getAttribute('TenBa') || '',
                    ngay: p.getAttribute('Ngay') || '',
                    thang: p.getAttribute('Thang') || '',
                    nam: p.getAttribute('Nam') || '',
                    anh: p.getAttribute('Anh') || '',
                    note: p.textContent.trim(),
                    xmlEl: p
                });
            }
        });
    });
    return results;
}

function renderExtFamilySection(name, path, vochong) {
    const extInfo = getExtFamilyData(name, path) || (vochong ? getExtFamilyData(vochong) : null);

    const section = document.createElement('div');
    section.className = 'ext-family-box';

    if (!extInfo || !extInfo.members.length) {
        section.innerHTML = `
            <div class="section-header" style="margin-top:0;">
                <span>👪 Gia đình bên vợ/chồng</span>
                <button class="btn btn-primary btn-sm btn-add-ext-family">➕ Thêm Family</button>
            </div>
            <div style="padding: 10px 0; color: var(--text-muted); font-size: 0.8rem; font-style: italic;">
                Chưa có thông tin gia đình bên vợ/chồng.
            </div>
        `;
        elements.detailContent.appendChild(section);
        section.querySelector('.btn-add-ext-family').onclick = () => {
            openAddExtFamilyMember(name, path);
        };
        return;
    }

    section.innerHTML = `
        <div class="section-header" style="margin-top:0;">
            <span>👪 Gia đình bên vợ/chồng (${escHtml(extInfo.familyName)})</span>
            <button class="btn btn-primary btn-sm btn-add-ext-member">➕ Thêm người</button>
        </div>
    `;

    const renderTreeHtml = (nodes) => {
        const wrap = document.createElement('div');
        nodes.forEach(n => {
            const nodeEl = document.createElement('div');
            nodeEl.className = 'ext-node';
            const anhUrl = resolveImageUrl(n.anh);

            nodeEl.innerHTML = `
                <div class="ext-node-header">
                    <div class="ext-thumb">
                        ${anhUrl
                    ? `<img src="${anhUrl}" alt="${escHtml(n.name)}" onerror="handleImgFallback(this)"><span style="display:none;">👤</span>`
                    : '👤'}
                    </div>
                    <div class="ext-meta">
                        <div><b>${escHtml(n.name)}</b> <span style="color:var(--accent-light);">(${escHtml(n.relation || 'Bà con')})</span></div>
                        ${n.voChong ? `<div style="color:var(--text-muted); font-size:0.72rem;">💍 Vợ/Chồng: ${escHtml(n.voChong)}</div>` : ''}
                        ${n.note ? `<div style="color:var(--text-muted); font-size:0.72rem;">📝 ${escHtml(n.note)}</div>` : ''}
                    </div>
                    <div class="ext-actions">
                        <button class="btn btn-ghost btn-sm ext-edit-btn" title="Sửa">✏️</button>
                        <button class="btn btn-primary btn-sm ext-add-child-btn" title="Thêm con">➕</button>
                        <button class="btn btn-danger btn-sm ext-delete-btn" title="Xóa">🗑️</button>
                    </div>
                </div>
            `;

            if (anhUrl) {
                nodeEl.querySelector('.ext-thumb').onclick = () => {
                    const img = nodeEl.querySelector('.ext-thumb img');
                    if (img && img.style.display !== 'none') openLightbox(img.src, n.name + ' (' + (n.relation || 'Bà con') + ')');
                };
            }

            nodeEl.querySelector('.ext-edit-btn').onclick = (e) => {
                e.stopPropagation();
                openEditExtModal(n);
            };

            nodeEl.querySelector('.ext-add-child-btn').onclick = (e) => {
                e.stopPropagation();
                openAddExtChildModal(n.xmlEl, extInfo.familyEl);
            };

            nodeEl.querySelector('.ext-delete-btn').onclick = async (e) => {
                e.stopPropagation();
                if (!confirm(`Bạn có chắc muốn xóa "${n.name}" khỏi danh sách bà con?`)) return;
                if (n.xmlEl && n.xmlEl.parentNode) {
                    n.xmlEl.parentNode.removeChild(n.xmlEl);
                    await saveXmlToDB(extFamiliesDoc, 'extFamilies');
                    if (selectedNode) renderDetail(selectedNode);
                    await syncXmlChangeToCloud('Ext_Familys.xml', extFamiliesDoc, `Xóa bà con ${n.name}`);
                }
            };

            if (n.children && n.children.length) {
                const cWrap = document.createElement('div');
                cWrap.className = 'ext-children';
                cWrap.appendChild(renderTreeHtml(n.children));
                nodeEl.appendChild(cWrap);
            }
            wrap.appendChild(nodeEl);
        });
        return wrap;
    };

    section.appendChild(renderTreeHtml(extInfo.members));
    elements.detailContent.appendChild(section);

    section.querySelector('.btn-add-ext-member').onclick = () => {
        openAddExtChildModal(extInfo.familyEl, extInfo.familyEl);
    };
}

function getExtFamilyData(name, memberPath = '') {
    if (!extFamiliesDoc) return null;
    const needle = normalizeValue(name);
    const needlePath = normalizeValue(memberPath);
    const families = [...extFamiliesDoc.querySelectorAll('Family')];

    let familyEl = families.find(f => normalizeValue(f.getAttribute('Name')) === needle);
    if (!familyEl && needlePath) {
        familyEl = families.find(f => normalizeValue(f.getAttribute('path')) === needlePath);
    }
    if (!familyEl) {
        familyEl = families.find(f => [...f.querySelectorAll('Nguoi')].some(n => normalizeValue(n.getAttribute('Name')) === needle));
    }
    if (!familyEl) return null;

    const collect = (el) => {
        const arr = [];
        for (const n of el.children) {
            if (n.tagName !== 'Nguoi') continue;
            arr.push({
                id: n.getAttribute('ID') || '',
                name: n.getAttribute('Name') || '',
                relation: n.getAttribute('quanHe') || '',
                note: n.getAttribute('Note') || '',
                anh: n.getAttribute('Anh') || '',
                voChong: n.getAttribute('Vochong') || n.getAttribute('VoChong') || '',
                children: collect(n),
                xmlEl: n
            });
        }
        return arr;
    };

    return {
        familyName: familyEl.getAttribute('Name') || name,
        members: collect(familyEl),
        familyEl: familyEl
    };
}

/* ==========================================================================
   10. BREADCRUMB BUILDER
   ========================================================================== */
function buildBreadcrumbHtml(el) {
    const chain = [];
    let cur = el;
    while (cur && cur !== xmlDoc.documentElement) {
        chain.unshift(cur);
        cur = cur.parentElement;
    }
    if (cur === xmlDoc.documentElement) {
        chain.unshift(cur);
    }
    return chain.map((node, i) => {
        const isLast = i === chain.length - 1;
        const nodeName = node === xmlDoc.documentElement ? '⛩️ Gốc' : (node.getAttribute('Name') || node.tagName);
        const ptr = elToPtr(node);
        return isLast
            ? `<span style="color:var(--text-primary); font-weight:700;">${escHtml(nodeName)}</span>`
            : `<span class="bc-item" data-ptr="${ptr}">${escHtml(nodeName)}</span><span class="bc-sep">›</span>`;
    }).join('');
}

/* ==========================================================================
   11. MODALS & CRUD OPERATIONS (WITH CLOUD SYNC)
   ========================================================================== */
function openEditModal(el) {
    if (!el) return;
    modalMode = 'edit';
    clearModalPendingImages(['f-anh', 'f-anh-vc']);
    document.getElementById('modal-title').innerHTML = '✏️ Chỉnh sửa: ' + escHtml(el.getAttribute('Name') || '');
    document.getElementById('f-name').value = el.getAttribute('Name') || '';
    document.getElementById('f-vochong').value = el.getAttribute('VoChong') || '';
    document.getElementById('f-note').value = el.getAttribute('Note') || '';
    document.getElementById('f-anh').value = el.getAttribute('Anh') || '';
    document.getElementById('f-anh-vc').value = el.getAttribute('Anh_VoChong') || '';
    document.getElementById('modal-overlay').style.display = 'flex';
}

function openAddChildModal(parentEl) {
    if (!parentEl) return;
    modalMode = 'add';
    clearModalPendingImages(['f-anh', 'f-anh-vc']);
    document.getElementById('modal-title').innerHTML = '➕ Thêm con cho: ' + escHtml(parentEl.getAttribute('Name') || '');
    document.getElementById('f-name').value = '';
    document.getElementById('f-vochong').value = '';
    document.getElementById('f-note').value = '';
    document.getElementById('f-anh').value = '';
    document.getElementById('f-anh-vc').value = '';
    document.getElementById('modal-overlay').style.display = 'flex';
}

async function handleModalSave() {
    if (!selectedNode) return;
    const nameVal = document.getElementById('f-name').value.trim();
    if (!nameVal) return showToast('Vui lòng nhập họ và tên');

    const vochongVal = document.getElementById('f-vochong').value.trim();
    const noteVal = document.getElementById('f-note').value.trim();
    const anhVal = document.getElementById('f-anh').value.trim();
    const anhVcVal = document.getElementById('f-anh-vc').value.trim();

    await uploadPendingModalImages(['f-anh', 'f-anh-vc']);

    let summary = '';
    if (modalMode === 'add') {
        const parentName = selectedNode.getAttribute('Name') || '';
        const parentTag = selectedNode.tagName;
        const childGen = selectedNode === xmlDoc.documentElement ? 0 : (parseInt(parentTag.slice(1)) + 1);
        const childTag = 'F' + childGen;

        const newNode = xmlDoc.createElement(childTag);
        newNode.setAttribute('Name', nameVal);
        if (vochongVal) newNode.setAttribute('VoChong', vochongVal);
        if (noteVal) newNode.setAttribute('Note', noteVal);
        if (anhVal) newNode.setAttribute('Anh', anhVal);
        if (anhVcVal) newNode.setAttribute('Anh_VoChong', anhVcVal);

        selectedNode.appendChild(newNode);
        selectedNode = newNode;
        summary = `Thêm con: ${nameVal} (con của ${parentName})`;
        buildNodeIndex();
    } else {
        selectedNode.setAttribute('Name', nameVal);
        selectedNode.setAttribute('VoChong', vochongVal);
        selectedNode.setAttribute('Note', noteVal);
        selectedNode.setAttribute('Anh', anhVal);
        selectedNode.setAttribute('Anh_VoChong', anhVcVal);
        summary = `Cập nhật thông tin: ${nameVal}`;
        buildNodeIndex();
    }

    await saveXmlToDB(xmlDoc, 'xmlData');
    document.getElementById('modal-overlay').style.display = 'none';
    renderTree(elements.searchInput.value);
    renderDetail(selectedNode);
    updateStats();

    await syncXmlChangeToCloud('GiaPha.xml', xmlDoc, summary);
}

async function handleDeleteMember(el) {
    const name = el.getAttribute('Name') || 'người này';
    if (!confirm(`Bạn có chắc muốn xóa "${name}" và toàn bộ con cháu?`)) return;

    const parent = el.parentNode;
    if (parent) {
        parent.removeChild(el);
        selectedNode = null;
        elements.detailContent.style.display = 'none';
        elements.detailEmpty.style.display = 'block';
        await saveXmlToDB(xmlDoc, 'xmlData');
        buildNodeIndex();
        renderTree(elements.searchInput.value);
        updateStats();

        await syncXmlChangeToCloud('GiaPha.xml', xmlDoc, `Xóa thành viên: ${name}`);
    }
}

// ===== KỴ GIỖ MODAL =====
function openAddKyDoModal(defaultName) {
    currentKyDoEditingEl = null;
    clearModalPendingImages(['k-f-anh']);
    document.getElementById('kydo-modal-title').innerHTML = '➕ Thêm ngày kỵ giỗ';
    document.getElementById('k-f-ten').value = defaultName || '';
    document.getElementById('k-f-tenba').value = '';
    document.getElementById('k-f-ngay').value = '';
    document.getElementById('k-f-thang').value = '';
    document.getElementById('k-f-nam').value = '';
    document.getElementById('k-f-id').value = '';
    document.getElementById('k-f-anh').value = '';
    document.getElementById('k-f-note').value = '';
    document.getElementById('kydo-modal-overlay').style.display = 'flex';
}

function openEditKyDoModal(k) {
    currentKyDoEditingEl = k.xmlEl || null;
    clearModalPendingImages(['k-f-anh']);
    document.getElementById('kydo-modal-title').innerHTML = '✏️ Sửa ngày kỵ giỗ: ' + escHtml(k.ten);
    document.getElementById('k-f-ten').value = k.ten || '';
    document.getElementById('k-f-tenba').value = k.tenBa || '';
    document.getElementById('k-f-ngay').value = k.ngay || '';
    document.getElementById('k-f-thang').value = k.thang || '';
    document.getElementById('k-f-nam').value = k.nam || '';
    document.getElementById('k-f-id').value = k.id || '';
    document.getElementById('k-f-anh').value = k.anh || '';
    document.getElementById('k-f-note').value = k.note || '';
    document.getElementById('kydo-modal-overlay').style.display = 'flex';
}

async function handleKyDoSave() {
    if (!ngayKyDoDoc) {
        ngayKyDoDoc = new DOMParser().parseFromString('<?xml version="1.0" encoding="utf-8"?><NgayKyDo></NgayKyDo>', 'application/xml');
    }
    const ten = document.getElementById('k-f-ten').value.trim();
    if (!ten) return showToast('Vui lòng nhập tên người mất');

    const tenBa = document.getElementById('k-f-tenba').value.trim();
    const ngay = document.getElementById('k-f-ngay').value.trim();
    const thang = document.getElementById('k-f-thang').value.trim();
    const nam = document.getElementById('k-f-nam').value.trim();
    const id = document.getElementById('k-f-id').value.trim();
    const anh = document.getElementById('k-f-anh').value.trim();
    const note = document.getElementById('k-f-note').value.trim();

    await uploadPendingModalImages(['k-f-anh']);

    let summary = '';
    if (currentKyDoEditingEl) {
        currentKyDoEditingEl.setAttribute('Ten', ten);
        if (tenBa) currentKyDoEditingEl.setAttribute('TenBa', tenBa); else currentKyDoEditingEl.removeAttribute('TenBa');
        if (ngay) currentKyDoEditingEl.setAttribute('Ngay', ngay); else currentKyDoEditingEl.removeAttribute('Ngay');
        if (thang) currentKyDoEditingEl.setAttribute('Thang', thang); else currentKyDoEditingEl.removeAttribute('Thang');
        if (nam) currentKyDoEditingEl.setAttribute('Nam', nam); else currentKyDoEditingEl.removeAttribute('Nam');
        if (id) currentKyDoEditingEl.setAttribute('ID', id); else currentKyDoEditingEl.removeAttribute('ID');
        if (anh) currentKyDoEditingEl.setAttribute('Anh', anh); else currentKyDoEditingEl.removeAttribute('Anh');
        currentKyDoEditingEl.textContent = note || '';
        summary = `Sửa ngày kỵ giỗ: ${ten}`;
    } else {
        const newNguoi = ngayKyDoDoc.createElement('Nguoi');
        if (id) newNguoi.setAttribute('ID', id);
        newNguoi.setAttribute('Ten', ten);
        if (tenBa) newNguoi.setAttribute('TenBa', tenBa);
        if (ngay) newNguoi.setAttribute('Ngay', ngay);
        if (thang) newNguoi.setAttribute('Thang', thang);
        if (nam) newNguoi.setAttribute('Nam', nam);
        if (anh) newNguoi.setAttribute('Anh', anh);
        if (note) newNguoi.textContent = note;

        ngayKyDoDoc.documentElement.appendChild(newNguoi);
        summary = `Thêm ngày kỵ giỗ: ${ten}`;
    }

    await saveXmlToDB(ngayKyDoDoc, 'ngayKyDo');
    document.getElementById('kydo-modal-overlay').style.display = 'none';
    currentKyDoEditingEl = null;
    if (selectedNode) renderDetail(selectedNode);

    await syncXmlChangeToCloud('NgayKyDo.xml', ngayKyDoDoc, summary);
}

// ===== EXT FAMILY MODAL =====
function openEditExtModal(n) {
    extModalMode = 'edit';
    currentExtEditingEl = n.xmlEl || null;
    clearModalPendingImages(['e-f-anh']);
    document.getElementById('ext-modal-title').innerHTML = '✏️ Sửa: ' + escHtml(n.name);
    document.getElementById('e-f-name').value = n.name || '';
    document.getElementById('e-f-quanhe').value = n.relation || '';
    document.getElementById('e-f-id').value = n.id || '';
    document.getElementById('e-f-vochong').value = n.voChong || '';
    document.getElementById('e-f-note').value = n.note || '';
    document.getElementById('e-f-anh').value = n.anh || '';
    document.getElementById('ext-modal-overlay').style.display = 'flex';
}

function openAddExtChildModal(parentEl, familyEl) {
    extModalMode = 'add';
    currentExtEditingEl = null;
    currentExtParentNguoi = parentEl;
    currentExtParentFamily = familyEl;
    clearModalPendingImages(['e-f-anh']);
    document.getElementById('ext-modal-title').innerHTML = '➕ Thêm người vào gia đình bà con';
    document.getElementById('e-f-name').value = '';
    document.getElementById('e-f-quanhe').value = '';
    document.getElementById('e-f-id').value = '';
    document.getElementById('e-f-vochong').value = '';
    document.getElementById('e-f-note').value = '';
    document.getElementById('e-f-anh').value = '';
    document.getElementById('ext-modal-overlay').style.display = 'flex';
}

function openAddExtFamilyMember(memberName, memberPath) {
    if (!extFamiliesDoc) {
        extFamiliesDoc = new DOMParser().parseFromString('<?xml version="1.0" encoding="utf-8"?><Ext_Familys Name="Bà Con"></Ext_Familys>', 'application/xml');
    }
    const newFamily = extFamiliesDoc.createElement('Family');
    newFamily.setAttribute('Name', memberName);
    if (memberPath) newFamily.setAttribute('path', memberPath);
    extFamiliesDoc.documentElement.appendChild(newFamily);

    currentExtParentNguoi = newFamily;
    currentExtParentFamily = newFamily;
    extModalMode = 'add';
    currentExtEditingEl = null;
    clearModalPendingImages(['e-f-anh']);
    document.getElementById('ext-modal-title').innerHTML = '➕ Thêm người vào gia đình bà con';
    document.getElementById('e-f-name').value = '';
    document.getElementById('e-f-quanhe').value = '';
    document.getElementById('e-f-id').value = '';
    document.getElementById('e-f-vochong').value = '';
    document.getElementById('e-f-note').value = '';
    document.getElementById('e-f-anh').value = '';
    document.getElementById('ext-modal-overlay').style.display = 'flex';
}

async function handleExtSave() {
    if (!extFamiliesDoc) {
        extFamiliesDoc = new DOMParser().parseFromString('<?xml version="1.0" encoding="utf-8"?><Ext_Familys Name="Bà Con"></Ext_Familys>', 'application/xml');
    }

    const nameVal = document.getElementById('e-f-name').value.trim();
    if (!nameVal) return showToast('Vui lòng nhập họ và tên');

    const quanheVal = document.getElementById('e-f-quanhe').value.trim();
    const idVal = document.getElementById('e-f-id').value.trim();
    const vochongVal = document.getElementById('e-f-vochong').value.trim();
    const noteVal = document.getElementById('e-f-note').value.trim();
    const anhVal = document.getElementById('e-f-anh').value.trim();

    await uploadPendingModalImages(['e-f-anh']);

    let summary = '';
    if (extModalMode === 'edit' && currentExtEditingEl) {
        currentExtEditingEl.setAttribute('Name', nameVal);
        if (quanheVal) currentExtEditingEl.setAttribute('quanHe', quanheVal); else currentExtEditingEl.removeAttribute('quanHe');
        if (idVal) currentExtEditingEl.setAttribute('ID', idVal);
        if (vochongVal) {
            currentExtEditingEl.setAttribute('VoChong', vochongVal);
            currentExtEditingEl.setAttribute('Vochong', vochongVal);
        } else {
            currentExtEditingEl.removeAttribute('VoChong');
            currentExtEditingEl.removeAttribute('Vochong');
        }
        if (noteVal) currentExtEditingEl.setAttribute('Note', noteVal); else currentExtEditingEl.removeAttribute('Note');
        if (anhVal) currentExtEditingEl.setAttribute('Anh', anhVal); else currentExtEditingEl.removeAttribute('Anh');
        summary = `Cập nhật bà con: ${nameVal}`;
    } else {
        const parentEl = currentExtParentNguoi || (currentExtParentFamily ? currentExtParentFamily : extFamiliesDoc.documentElement);
        const newNguoi = extFamiliesDoc.createElement('Nguoi');
        if (idVal) newNguoi.setAttribute('ID', idVal);
        newNguoi.setAttribute('Name', nameVal);
        if (quanheVal) newNguoi.setAttribute('quanHe', quanheVal);
        if (noteVal) newNguoi.setAttribute('Note', noteVal);
        if (anhVal) newNguoi.setAttribute('Anh', anhVal);
        if (vochongVal) newNguoi.setAttribute('VoChong', vochongVal);
        parentEl.appendChild(newNguoi);
        summary = `Thêm bà con: ${nameVal}`;
    }

    await saveXmlToDB(extFamiliesDoc, 'extFamilies');
    document.getElementById('ext-modal-overlay').style.display = 'none';
    currentExtEditingEl = null;
    currentExtParentNguoi = null;
    currentExtParentFamily = null;
    if (selectedNode) renderDetail(selectedNode);

    await syncXmlChangeToCloud('Ext_Familys.xml', extFamiliesDoc, summary);
}

/* ==========================================================================
   12. RESIZE FUNCTIONALITY FOR DESKTOP / TABLET
   ========================================================================== */
function setupResizer() {
    const resizer = document.getElementById('resizer');
    const treePanel = document.getElementById('tree-panel');
    if (!resizer || !treePanel) return;

    const savedWidth = localStorage.getItem('GiaPhaTreeWidth_Mobile_Full');
    if (savedWidth && window.innerWidth >= 769) {
        treePanel.style.width = savedWidth + 'px';
    }

    let isResizing = false;
    let startX = 0, startWidth = 0;

    const startResize = (clientX) => {
        isResizing = true;
        startX = clientX;
        startWidth = treePanel.offsetWidth;
        resizer.classList.add('active');
        document.body.style.cursor = 'ew-resize';
        document.body.style.userSelect = 'none';
    };

    const doResize = (clientX) => {
        if (!isResizing) return;
        const dx = clientX - startX;
        const minW = 240;
        const maxW = Math.max(minW, window.innerWidth * 0.7);
        const newWidth = Math.min(Math.max(minW, startWidth + dx), maxW);
        treePanel.style.width = newWidth + 'px';
        localStorage.setItem('GiaPhaTreeWidth_Mobile_Full', newWidth);
    };

    const stopResize = () => {
        if (isResizing) {
            isResizing = false;
            resizer.classList.remove('active');
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        }
    };

    resizer.addEventListener('mousedown', (e) => {
        e.preventDefault();
        startResize(e.clientX);
    });
    document.addEventListener('mousemove', (e) => {
        if (isResizing) doResize(e.clientX);
    });
    document.addEventListener('mouseup', stopResize);

    resizer.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) startResize(e.touches[0].clientX);
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
        if (isResizing && e.touches.length === 1) doResize(e.touches[0].clientX);
    }, { passive: true });
    document.addEventListener('touchend', stopResize);
    document.addEventListener('touchcancel', stopResize);
}

// Khởi chạy ứng dụng
init();


/* ==========================================================================
   GRAP 3 ĐỜI — chuyển dữ liệu sang graph.html
   ========================================================================== */
function openGraph3() {
    if (!xmlDoc || !selectedNode || selectedNode === xmlDoc.documentElement) {
        showToast('⚠️ Hãy chọn một thành viên trước');
        return;
    }
    const ser = new XMLSerializer();
    const imgs = {};
    [xmlDoc, extFamiliesDoc].forEach(d => {
        if (!d) return;
        d.querySelectorAll('[Anh],[Anh_VoChong]').forEach(e => {
            ['Anh', 'Anh_VoChong'].forEach(a => {
                const raw = e.getAttribute(a);
                if (raw && !(raw in imgs)) {
                    const u = resolveImageUrl(raw);
                    if (u) imgs[raw] = u;
                }
            });
        });
    });
    const payload = {
        giapha: ser.serializeToString(xmlDoc),
        ext: extFamiliesDoc ? ser.serializeToString(extFamiliesDoc) : '',
        focusPtr: elToPtr(selectedNode),
        imgs
    };
    const save = () => localStorage.setItem('gp_graph3', JSON.stringify(payload));
    try { save(); }
    catch (e) {
        // Ảnh dạng data: quá lớn -> bỏ bớt ảnh nhúng
        for (const k in imgs) if (String(imgs[k]).startsWith('data:')) delete imgs[k];
        try { save(); } catch (e2) { showToast('❌ Không đủ bộ nhớ để mở đồ thị'); return; }
    }
    window.location.href = 'graph.html';
}
