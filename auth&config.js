//update auth.js 13:14 12,9,2026//
// ================================================================
// AUTH UI CONTROLLER & HANDLERS (auth.js)
// ================================================================

(function () {
    'use strict';

    // ============================================================
    // 1. AUTH STATE & HELPERS
    // ============================================================

    let isAuthProcessing = false;
    let lastAuthEventKey = '';
    let lastAuthEventTime = 0;
    let lastAuthUserId = null;
    let authBindingsInitialized = false;

    const DUPLICATE_EVENT_WINDOW = 1500;

    function getState() {
        return window._state || (window._state = {});
    }

    function triggerToast(message, type = 'info') {
        if (typeof window.safeShowToast === 'function') {
            window.safeShowToast(message, type);
        } else {
            console.log(`[${type.toUpperCase()}] ${message}`);
        }
    }

    function isAdminProfile(profile) {
        if (!profile) return false;

        const role = String(profile.role || '').toLowerCase();

        return (
            profile.is_admin === true ||
            profile.is_senior_admin === true ||
            role === 'admin' ||
            role === 'senior_admin'
        );
    }

    function isSeniorAdminProfile(profile) {
        if (!profile) return false;

        return (
            profile.is_senior_admin === true ||
            String(profile.role || '').toLowerCase() === 'senior_admin'
        );
    }

    function getElement(id) {
        return document.getElementById(id);
    }

    // ============================================================
    // 2. AUTH MODAL CONTROLS
    // ============================================================

    window.showAuthModal = function () {
        const modal = getElement('nameSetupModal');

        if (!modal) return;

        modal.style.display = 'flex';
        modal.classList.add('active', 'show');
        document.body.classList.add('modal-open');
    };

    window.forceDismissAuthModals = function () {
        const modals = document.querySelectorAll(
            '.auth-modal, .modal-auth, #nameSetupModal, #loginModal, #registerModal'
        );

        modals.forEach(modal => {
            modal.style.display = 'none';
            modal.classList.remove('active', 'show');
        });

        document.body.classList.remove('modal-open');
    };

    function clearAuthFormInputs() {
        const ids = [
            'setupEmail',
            'setupPassword',
            'setupUserName'
        ];

        ids.forEach(id => {
            const element = getElement(id);
            if (element) element.value = '';
        });
    }

    // ============================================================
    // 3. DEVICE INFORMATION
    // ============================================================

    function getDeviceInfo() {
        return {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            language: navigator.language,
            screen: `${window.screen.width}x${window.screen.height}`,
            deviceId:
                typeof window.getDeviceId === 'function'
                    ? window.getDeviceId()
                    : 'dev_unknown'
        };
    }

    function getCurrentDeviceId() {
        if (typeof window.getDeviceId !== 'function') {
            return '';
        }

        return window.getDeviceId();
    }

async function claimCurrentActiveDevice() {
    const deviceId = getCurrentDeviceId();

    if (
        !deviceId ||
        !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)
    ) {
        throw new Error('DEVICE_ID_INVALID');
    }

    const sb = window.supabaseClient;

    if (!sb || typeof sb.rpc !== 'function') {
        throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
    }

    const { data, error } = await sb.rpc(
        'claim_active_device',
        {
            p_device_id: deviceId
        }
    );

    if (error) {
        console.error(
            '[AUTH] Active device claim failed:',
            error
        );

        throw new Error('DEVICE_CLAIM_FAILED');
    }

    if (data !== true) {
        throw new Error('DEVICE_NOT_ALLOWED');
    }

    return true;
}

function beginActiveDeviceClaimGate() {
    let resolvePromise;

    const gate = {
        promise: new Promise(resolve => {
            resolvePromise = resolve;
        }),

        settled: false,

        resolve(value) {
            if (gate.settled) {
                return false;
            }

            gate.settled = true;
            resolvePromise(value === true);

            return true;
        }
    };

    window._activeDeviceClaimGate = gate;

    return gate;
}
    
    
    // ============================================================
    // 4. GENERATED LOGIN EMAIL NOTICE
    // ============================================================

    function showGeneratedLoginEmail(loginEmail) {
        const safeEmail = String(loginEmail || '')
            .trim()
            .toLowerCase();

        if (!safeEmail) return;

        try {
            sessionStorage.setItem(
                'emotion_last_login_email',
                safeEmail
            );
        } catch (error) {
            console.warn(
                '[AUTH] Login email session storage failed:',
                error
            );
        }

        const oldNotice = getElement(
            'emotionGeneratedLoginEmailNotice'
        );

        if (oldNotice) oldNotice.remove();

        const notice = document.createElement('div');

        notice.id = 'emotionGeneratedLoginEmailNotice';

        notice.style.cssText = `
            position: fixed;
            left: 50%;
            top: 50%;
            transform: translate(-50%, -50%);
            width: min(92vw, 420px);
            box-sizing: border-box;
            z-index: 999999;
            background: #ffffff;
            color: #222222;
            border-radius: 16px;
            padding: 24px 20px;
            text-align: center;
            box-shadow: 0 12px 40px rgba(0,0,0,.28);
            font-family: inherit;
        `;

        const title = document.createElement('div');

        title.textContent = '🎉 အကောင့်ဖွင့်ခြင်း အောင်မြင်ပါပြီ';

        title.style.cssText = `
            font-size: 18px;
            font-weight: 700;
            margin-bottom: 14px;
        `;

        const description = document.createElement('div');

        description.textContent =
            'နောက်တစ်ကြိမ် Login ဝင်ရာတွင် အောက်ပါ Email ကို အပြည့်အစုံ အသုံးပြုပါ။';

        description.style.cssText = `
            font-size: 14px;
            line-height: 1.6;
            margin-bottom: 14px;
            color: #555;
        `;

        const email = document.createElement('div');

        email.textContent = safeEmail;

        email.style.cssText = `
            background: #f5f0f8;
            border: 1px solid #800080;
            color: #800080;
            border-radius: 10px;
            padding: 12px 10px;
            font-size: 16px;
            font-weight: 700;
            word-break: break-all;
            user-select: text;
            margin-bottom: 16px;
        `;

        const copyBtn = document.createElement('button');

        copyBtn.type = 'button';
        copyBtn.textContent = '📋 Login Email ကူးယူမည်';

        copyBtn.style.cssText = `
            width: 100%;
            border: none;
            border-radius: 10px;
            padding: 11px;
            background: #800080;
            color: #fff;
            font-size: 14px;
            font-weight: 700;
            cursor: pointer;
            margin-bottom: 10px;
        `;

        copyBtn.addEventListener('click', async function () {
            try {
                if (!navigator.clipboard?.writeText) {
                    throw new Error('Clipboard unavailable');
                }

                await navigator.clipboard.writeText(safeEmail);

                copyBtn.textContent = '✅ Email ကူးပြီးပါပြီ';

            } catch (error) {
                console.warn(
                    '[AUTH] Clipboard copy failed:',
                    error
                );

                copyBtn.textContent =
                    'Email ကို ဖိထားပြီး Copy လုပ်ပါ';
            }
        });

        const closeBtn = document.createElement('button');

        closeBtn.type = 'button';
        closeBtn.textContent = 'ဆက်သွားမည်';

        closeBtn.style.cssText = `
            width: 100%;
            border: 1px solid #ddd;
            border-radius: 10px;
            padding: 10px;
            background: #fff;
            color: #555;
            font-size: 14px;
            cursor: pointer;
        `;

        closeBtn.addEventListener('click', function () {
            notice.remove();

            console.log(
                '[AUTH] Signup complete → refreshing app'
            );

            window.location.reload();
        });

        notice.append(
            title,
            description,
            email,
            copyBtn,
            closeBtn
        );

        document.body.appendChild(notice);

        triggerToast(
            `သင့် Login Email: ${safeEmail}`,
            'success'
        );

        console.log('[AUTH] Generated Login Email:', safeEmail);
    }

    // ============================================================
    // 5. BADGE RENDERING
    // ============================================================

    function createSeniorBadge() {
        const badge = document.createElement('span');

        badge.className = 'badge-chip senior-admin';

        badge.style.cssText = `
            background: linear-gradient(135deg, #FF416C, #FF4B2B);
            color: white;
            border-radius: 4px;
            padding: 2px 6px;
            font-size: 10px;
            font-weight: bold;
            margin-left: 4px;
        `;

        badge.textContent = 'SENIOR';

        return badge;
    }

    function createAdminBadgeChip() {
        const badge = document.createElement('span');

        badge.className = 'badge-chip admin';

        badge.style.cssText = `
            background: linear-gradient(135deg, #800080, #a020a0);
            color: white;
            border-radius: 4px;
            padding: 2px 6px;
            font-size: 10px;
            font-weight: bold;
            margin-left: 4px;
        `;

        badge.textContent = 'ADMIN';

        return badge;
    }

    function createGoldBadgeChip() {
        const badge = document.createElement('span');

        badge.className = 'badge-chip senior-gold';

        badge.style.cssText = `
            background: linear-gradient(135deg, #DAA520, #FFD700);
            color: #222;
            border-radius: 4px;
            padding: 2px 6px;
            font-size: 10px;
            font-weight: bold;
            margin-left: 4px;
        `;

        badge.textContent = 'GOLD';

        return badge;
    }

    function renderProfileBadges(profile, nameElement) {
        if (!nameElement) return;

        const oldSeniorBadge = nameElement.querySelector(
            '.badge-chip.senior-admin'
        );

        if (oldSeniorBadge) oldSeniorBadge.remove();

        if (isSeniorAdminProfile(profile)) {
            nameElement.appendChild(createSeniorBadge());
        }
    }

    // ============================================================
    // 6. AUTHENTICATED USER UI
    // ============================================================

    function updateUserUI(userProfile) {
        if (!userProfile) {
            updateGuestUI();
            return;
        }

        const usernameDisplay = document.querySelectorAll(
            '.user-display-name, #userNameDisplay'
        );

        const userBadgeDisplay = document.querySelectorAll(
            '.user-badge-display'
        );

        const adminBadge = getElement('adminBadge');

        const displayName = String(
            userProfile.display_name ||
            userProfile.username ||
            'အကောင့်ပိုင်ရှင်'
        );

        usernameDisplay.forEach(element => {
            element.textContent = displayName;

            renderProfileBadges(userProfile, element);
        });

        userBadgeDisplay.forEach(element => {
            element.replaceChildren();

            if (isSeniorAdminProfile(userProfile)) {
                element.appendChild(createSeniorBadge());
            } else if (isAdminProfile(userProfile)) {
                element.appendChild(createAdminBadgeChip());
            }
        });

        if (adminBadge) {
            adminBadge.style.display =
                isAdminProfile(userProfile)
                    ? 'inline-block'
                    : 'none';
        }

        document.body.classList.add('user-logged-in');
        document.body.classList.remove('user-logged-out');
    }

    // ============================================================
    // 7. GUEST UI
    // ============================================================

    function updateGuestUI() {
        const usernameDisplay = document.querySelectorAll(
            '.user-display-name, #userNameDisplay'
        );

        const userBadgeDisplay = document.querySelectorAll(
            '.user-badge-display'
        );

        const adminBadge = getElement('adminBadge');

        usernameDisplay.forEach(element => {
            element.textContent = 'ဧည့်သည်';

            const seniorBadge = element.querySelector(
                '.badge-chip.senior-admin'
            );

            if (seniorBadge) seniorBadge.remove();
        });

        userBadgeDisplay.forEach(element => {
            element.replaceChildren();
        });

        if (adminBadge) {
            adminBadge.style.display = 'none';
        }

        document.body.classList.add('user-logged-out');
        document.body.classList.remove('user-logged-in');
    }

    // ============================================================
    // 8. REGISTER USER
    // ============================================================
window.registerUser = async function (
    displayName,
    password
) {
    if (isAuthProcessing) {
        return {
            success: false,
            message: 'လုပ်ဆောင်ချက် မပြီးသေးပါ။ ခေတ္တစောင့်ပါ။'
        };
    }

    isAuthProcessing = true;

    const signUpBtn = getElement('signUpBtn');
    const originalBtnText = signUpBtn?.textContent || '';

    let activeDeviceGate = null;
    let signupSessionCreated = false;

    try {
        if (signUpBtn) {
            signUpBtn.disabled = true;
            signUpBtn.textContent = 'အကောင့်ဖွင့်နေသည်...';
        }

        const rawDisplayName = String(
            displayName || ''
        ).trim();

        if (!rawDisplayName) {
            triggerToast(
                '⚠️ Display Name ထည့်သွင်းပါ',
                'warning'
            );

            return { success: false };
        }

        if (
            typeof password !== 'string' ||
            password.length < 6
        ) {
            triggerToast(
                '⚠️ စကားဝှက် အနည်းဆုံး ၆ လုံး ထည့်သွင်းပါ',
                'warning'
            );

            return { success: false };
        }

        const sb = window.supabaseClient;

        if (!sb || !sb.auth || typeof sb.rpc !== 'function') {
            triggerToast(
                '❌ Database ချိတ်ဆက်မှု မရရှိသေးပါ။',
                'error'
            );

            return { success: false };
        }

        const currentDeviceId = getCurrentDeviceId();

        if (
            !currentDeviceId ||
            !/^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)
        ) {
            const message =
                'စက်အချက်အလက် အတည်ပြုမရပါ။ App ကို ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။';

            triggerToast(message, 'error');

            return {
                success: false,
                message
            };
        }

        const {
            data: deviceAvailable,
            error: deviceCheckError
        } = await sb.rpc(
            'is_device_id_available',
            {
                p_device_id: currentDeviceId
            }
        );

        if (deviceCheckError) {
            console.error(
                '[AUTH] Device availability check failed:',
                deviceCheckError
            );

            throw deviceCheckError;
        }

        if (deviceAvailable !== true) {
            const message =
                'ဒီစက်မှာ Account တစ်ခု အသုံးပြုထားပြီးဖြစ်ပါတယ်။ Account အသစ်ဖွင့်လို့ မရပါ။';

            triggerToast(message, 'error');

            return {
                success: false,
                message
            };
        }

        const {
            data: identityData,
            error: identityError
        } = await sb.rpc(
            'reserve_signup_identity',
            {
                p_display_name: rawDisplayName
            }
        );

        if (identityError) {
            throw identityError;
        }

        const identity = Array.isArray(identityData)
            ? identityData[0]
            : identityData;

        const finalDisplayName = String(
            identity?.display_name || ''
        ).trim();

        const loginEmail = String(
            identity?.login_email || ''
        ).trim().toLowerCase();

        const reservationToken = String(
            identity?.reservation_token || ''
        ).trim();

        if (
            !finalDisplayName ||
            !loginEmail ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reservationToken)
        ) {
            throw new Error(
                'Signup identity reservation မအောင်မြင်ပါ။'
            );
        }

        const currentDeviceInfo = getDeviceInfo();

        // Gate must exist before Supabase can emit SIGNED_IN.
        activeDeviceGate = beginActiveDeviceClaimGate();

        const { data, error } = await sb.auth.signUp({
            email: loginEmail,
            password,

            options: {
                data: {
                    display_name: finalDisplayName,
                    device_info: currentDeviceInfo,
                    device_id: currentDeviceId,
                    signup_reservation_token: reservationToken
                }
            }
        });

        if (error) {
            throw error;
        }

        if (!data?.user) {
            throw new Error(
                'အကောင့်ဖွင့်ခြင်း မအောင်မြင်ပါ။'
            );
        }

        signupSessionCreated = !!data.session;

        if (signupSessionCreated) {
            try {
                await claimCurrentActiveDevice();

                activeDeviceGate.resolve(true);

                console.log(
                    '[AUTH] Signup device claim successful.'
                );

            } catch (claimError) {
                console.error(
                    '[AUTH] Signup device claim failed:',
                    claimError
                );

                activeDeviceGate.resolve(false);

                try {
                    await sb.auth.signOut({
                        scope: 'local'
                    });
                } catch (signOutError) {
                    console.error(
                        '[AUTH] Signup local sign-out failed:',
                        signOutError
                    );
                }

                triggerToast(
                    'စက်အတည်ပြုခြင်း မအောင်မြင်ပါ။ အကောင့်ဝင်ခြင်းကို ပိတ်ထားပါသည်။',
                    'error'
                );

                return {
                    success: false,
                    message: 'DEVICE_CLAIM_FAILED'
                };
            }
        } else {
            // No session means no authenticated SIGNED_IN is allowed.
            activeDeviceGate.resolve(false);

            if (
                window._activeDeviceClaimGate === activeDeviceGate
            ) {
                window._activeDeviceClaimGate = null;
            }
        }

        showGeneratedLoginEmail(loginEmail);
        clearAuthFormInputs();

        if (signupSessionCreated) {
            triggerToast(
                'အကောင့် အောင်မြင်စွာ ဖွင့်ပြီးပါပြီ။',
                'success'
            );

            window.forceDismissAuthModals();

            return {
                success: true,
                data,
                loginEmail,
                displayName: finalDisplayName
            };
        }

        triggerToast(
            `အကောင့်ဖွင့်ပြီးပါပြီ။ Login Email: ${loginEmail}`,
            'success'
        );

        return {
            success: true,
            requiresLogin: true,
            requiresEmailConfirmation: true,
            data,
            loginEmail,
            displayName: finalDisplayName
        };

    } catch (error) {
        console.error(
            '[AUTH] Registration Error:',
            error
        );

        triggerToast(
            error?.message ||
            'အကောင့်ဖွင့်ခြင်း ပျက်ကွက်ပါသည်။',
            'error'
        );

        return {
            success: false,
            error
        };

    } finally {
        if (
            activeDeviceGate &&
            !activeDeviceGate.settled
        ) {
            activeDeviceGate.resolve(false);
        }

        // Keep a session-created Gate available for config.js
        // to consume from the queued SIGNED_IN event.
        if (
            activeDeviceGate &&
            !signupSessionCreated &&
            window._activeDeviceClaimGate === activeDeviceGate
        ) {
            window._activeDeviceClaimGate = null;
        }

        isAuthProcessing = false;

        if (signUpBtn) {
            signUpBtn.disabled = false;
            signUpBtn.textContent =
                originalBtnText || 'အကောင့်သစ်ဖွင့်မည်';
        }
    }
};
    window.loginUser = async function (
    email,
    password
) {
    if (isAuthProcessing) {
        return {
            success: false,
            message: 'လုပ်ဆောင်ချက် မပြီးသေးပါ။'
        };
    }

    isAuthProcessing = true;

    const signInBtn = getElement('signInBtn');
    const originalBtnText = signInBtn?.textContent || '';

    let activeDeviceGate = null;
    let loginSessionCreated = false;

    try {
        if (signInBtn) {
            signInBtn.disabled = true;
            signInBtn.textContent = 'ဝင်ရောက်နေသည်...';
        }

        const loginEmail = String(email || '')
            .trim()
            .toLowerCase();

        if (!loginEmail) {
            triggerToast(
                '⚠️ Login Email အပြည့်အစုံ ရိုက်ထည့်ပါ',
                'warning'
            );

            return { success: false };
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) {
            triggerToast(
                '⚠️ Login Email ပုံစံ မှန်ကန်စွာ ထည့်ပါ',
                'warning'
            );

            return { success: false };
        }

        if (
            typeof password !== 'string' ||
            !password
        ) {
            triggerToast(
                '⚠️ စကားဝှက် ရိုက်ထည့်ပါ',
                'warning'
            );

            return { success: false };
        }

        const sb = window.supabaseClient;

        if (!sb || !sb.auth || typeof sb.rpc !== 'function') {
            triggerToast(
                '❌ Database ချိတ်ဆက်မှု မရရှိသေးပါ။',
                'error'
            );

            return { success: false };
        }

        // Gate must exist before Supabase can emit SIGNED_IN.
        activeDeviceGate = beginActiveDeviceClaimGate();

        const { data, error } =
            await sb.auth.signInWithPassword({
                email: loginEmail,
                password
            });

        if (error) {
            throw error;
        }

        loginSessionCreated = !!data?.session;

        if (!loginSessionCreated) {
            activeDeviceGate.resolve(false);

            return {
                success: false,
                message: 'LOGIN_SESSION_NOT_CREATED'
            };
        }

        try {
            // Claim this device before allowing auth processing.
            await claimCurrentActiveDevice();

            console.log(
                '[AUTH] Login device claim successful.'
            );

            activeDeviceGate.resolve(true);

        } catch (claimError) {
            console.error(
                '[AUTH] Device claim rejected:',
                claimError
            );

            activeDeviceGate.resolve(false);

            try {
                await sb.auth.signOut({
                    scope: 'local'
                });
            } catch (signOutError) {
                console.error(
                    '[AUTH] Local sign-out failed:',
                    signOutError
                );
            }

            let message;

            if (claimError.message === 'DEVICE_NOT_ALLOWED') {
                message =
                    'ဒီစက်ကို ဒီ Account နဲ့ အသုံးပြုခွင့်မရှိပါ။';
            } else if (claimError.message === 'DEVICE_ID_INVALID') {
                message =
                    'စက်အချက်အလက် မှန်ကန်မှုမရှိပါ။';
            } else {
                message =
                    'စက်အတည်ပြုခြင်း မအောင်မြင်ပါ။ အင်တာနက်စစ်ပြီး ထပ်ကြိုးစားပါ။';
            }

            triggerToast(message, 'error');

            return {
                success: false,
                message: claimError.message || 'DEVICE_CLAIM_FAILED'
            };
        }

        // Revoke other sessions only after this device is claimed.
        try {
            const { error: revokeError } =
                await sb.auth.signOut({
                    scope: 'others'
                });

            if (revokeError) {
                console.warn(
                    '[AUTH] Other sessions revocation failed:',
                    revokeError
                );
            } else {
                console.log(
                    '[AUTH] Other sessions revocation requested.'
                );
            }

        } catch (revokeError) {
            console.warn(
                '[AUTH] Other sessions revocation error:',
                revokeError
            );
        }

        triggerToast(
            'အောင်မြင်စွာ ဝင်ရောက်ပြီးပါပြီ။',
            'success'
        );

        clearAuthFormInputs();
        window.forceDismissAuthModals();

        return {
            success: true,
            data
        };

    } catch (error) {
        console.error(
            '[AUTH] Login Error:',
            error
        );

        const isInvalidCredentials =
            error?.code === 'invalid_credentials';

        triggerToast(
            isInvalidCredentials
                ? 'Login Email သို့မဟုတ် လျှို့ဝှက်နံပါတ် မှားယွင်းနေပါသည်။'
                : 'Login မအောင်မြင်ပါ။ အင်တာနက်ချိတ်ဆက်မှုနှင့် Server အခြေအနေကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။',
            'error'
        );

        return {
            success: false,
            error
        };

    } finally {
        if (
            activeDeviceGate &&
            !activeDeviceGate.settled
        ) {
            activeDeviceGate.resolve(false);
        }

        // If a session was created, config.js must consume the
        // captured Gate from the queued SIGNED_IN event.
        if (
            activeDeviceGate &&
            !loginSessionCreated &&
            window._activeDeviceClaimGate === activeDeviceGate
        ) {
            window._activeDeviceClaimGate = null;
        }

        isAuthProcessing = false;

        if (signInBtn) {
            signInBtn.disabled = false;
            signInBtn.textContent =
                originalBtnText || 'အကောင့်ဝင်မည်';
        }
    }
};
    

    // ============================================================
    // 10. LOGOUT
    // ============================================================

    
async function logoutUser() {
    if (isAuthProcessing) return;

    isAuthProcessing = true;

    let signOutSucceeded = false;

    try {
        console.log('[AUTH] Logout started');

        if (!window.supabaseClient) {
            throw new Error(
                'Supabase client မရရှိပါ။'
            );
        }

        // ----------------------------------------------------
        // 1. MARK INTENTIONAL LOGOUT
        // ----------------------------------------------------
        // Prevent an in-flight Realtime callback from
        // rejecting the session during manual logout.
        window._intentionalDeviceLogout = true;

        // ----------------------------------------------------
        // 2. STOP DEVICE REALTIME LISTENER
        // ----------------------------------------------------
        if (
            typeof window.stopDeviceRealtimeListener === 'function'
        ) {
            await window.stopDeviceRealtimeListener();
        }

        // ----------------------------------------------------
        // 3. DEACTIVATE ONLY THIS DEVICE
        // ----------------------------------------------------
        const currentDeviceId = getCurrentDeviceId();

        let deviceDeactivationConfirmed = false;

        if (
            currentDeviceId &&
            /^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)
        ) {
            try {
                const {
                    data: deactivateData,
                    error: deactivateError
                } = await window.supabaseClient.rpc(
                    'deactivate_current_device',
                    {
                        p_device_id: currentDeviceId
                    }
                );

                if (deactivateError) {
                    console.error(
                        '[AUTH] Device deactivation failed:',
                        deactivateError
                    );

                } else if (deactivateData === true) {
                    deviceDeactivationConfirmed = true;

                    console.log(
                        '[AUTH] Current device deactivated.'
                    );

                } else {
                    console.warn(
                        '[AUTH] Device deactivation was not confirmed.'
                    );
                }

            } catch (deactivateError) {
                console.error(
                    '[AUTH] Device deactivation error:',
                    deactivateError
                );
            }

        } else {
            console.warn(
                '[AUTH] Valid device ID unavailable during logout.'
            );
        }

        // ----------------------------------------------------
        // 4. SIGN OUT
        // ----------------------------------------------------
        let signOutError = null;

        try {
            const { error } =
                await window.supabaseClient.auth.signOut();

            signOutError = error || null;

        } catch (error) {
            signOutError = error;
        }

        // ----------------------------------------------------
        // 5. LOCAL SIGN-OUT FALLBACK
        // ----------------------------------------------------
        // If global sign-out fails, still try to remove
        // the current device's local session.
        if (signOutError) {
            console.error(
                '[AUTH] Global sign-out failed:',
                signOutError
            );

            console.warn(
                '[AUTH] Trying local sign-out fallback.'
            );

            const {
                error: localSignOutError
            } = await window.supabaseClient.auth.signOut({
                scope: 'local'
            });

            if (localSignOutError) {
                throw localSignOutError;
            }

            console.log(
                '[AUTH] Local sign-out fallback succeeded.'
            );
        }

        signOutSucceeded = true;

        console.log(
            '[AUTH] Supabase sign-out completed.'
        );

        // ----------------------------------------------------
        // 6. RESET AUTH EVENT TRACKING
        // ----------------------------------------------------
        lastAuthEventKey = '';
        lastAuthEventTime = 0;
        lastAuthUserId = null;

        // ----------------------------------------------------
        // 7. CLEAR LOCAL CACHE
        // ----------------------------------------------------
        try {
            localStorage.removeItem(
                'app_cached_session_user'
            );

            localStorage.removeItem(
                'app_cached_profile'
            );

        } catch (error) {
            console.warn(
                '[AUTH] Local cache clear failed:',
                error
            );
        }

        // ----------------------------------------------------
        // 8. RESET APPLICATION AUTH STATE
        // ----------------------------------------------------
        const state = getState();

        state.currentUser = null;
        state.currentUserId = null;
        state.currentUserData = null;
        state.isAdmin = false;
        state.isAuthChecking = false;

        updateGuestUI();

        // ----------------------------------------------------
        // 9. CLEAR PROFILE STATE
        // ----------------------------------------------------
        if (
            typeof window.syncUserProfile === 'function'
        ) {
            try {
                await window.syncUserProfile(null);

            } catch (error) {
                console.warn(
                    '[AUTH] Profile state cleanup failed:',
                    error
                );
            }
        }

        // ----------------------------------------------------
        // 10. COMPLETE LOGOUT
        // ----------------------------------------------------
        if (signOutSucceeded) {
            console.log(
                '[AUTH] Logout completed.',
                'Device deactivated:',
                deviceDeactivationConfirmed
            );

            triggerToast(
                'Logged out successfully',
                'success'
            );

            window.location.href = 'index.html';
        }

    } catch (error) {
        console.error(
            '[AUTH] Logout error:',
            error
        );

        triggerToast(
            'Logout မအောင်မြင်ပါ။ ထပ်မံကြိုးစားပါ။',
            'error'
        );

        // ----------------------------------------------------
        // 11. FAILURE RECOVERY
        // ----------------------------------------------------
        if (!signOutSucceeded) {
            // Re-enable normal device validation.
            window._intentionalDeviceLogout = false;

            console.warn(
                '[AUTH] Logout failed. Reloading to revalidate session.'
            );

            // Important:
            // If device deactivation succeeded but sign-out failed,
            // INITIAL_SESSION will detect the inactive device.
            // If deactivation failed, the session will be checked again.
            window.location.reload();
        }

    } finally {
        isAuthProcessing = false;
    }
}

window.logoutUser = logoutUser;

    // ============================================================
    // 11. PASSWORD VISIBILITY
    // ============================================================

    function initPasswordToggles() {
        const buttons = document.querySelectorAll(
            '#togglePasswordBtn, .toggle-password'
        );

        buttons.forEach(button => {
            if (button.dataset.passwordToggleBound === 'true') {
                return;
            }

            button.dataset.passwordToggleBound = 'true';

            button.addEventListener('click', function (event) {
                event.preventDefault();
                event.stopPropagation();

                const targetId = this.getAttribute(
                    'data-target-input'
                );

                const targetInput = targetId
                    ? getElement(targetId)
                    : getElement('setupPassword');

                if (!targetInput) {
                    console.warn(
                        '[AUTH] Password input not found'
                    );
                    return;
                }

                const isPassword =
                    targetInput.type === 'password';

                targetInput.type = isPassword
                    ? 'text'
                    : 'password';

                this.textContent = isPassword
                    ? '🙈'
                    : '👁️';
            });
        });
    }

    // ============================================================
    // 12. AUTH EVENT LISTENER
    // ============================================================

    function handleAuthChanged(eventObject) {
        const {
            user,
            profile,
            event
        } = eventObject.detail || {};

        const currentUserId =
            user?.id ||
            profile?.id ||
            null;

        const currentEventKey =
            `${event || 'UNKNOWN'}:${currentUserId || 'Guest'}`;

        const now = Date.now();

        if (
            currentEventKey === lastAuthEventKey &&
            now - lastAuthEventTime < DUPLICATE_EVENT_WINDOW
        ) {
            console.log(
                '[AUTH UI] Duplicate auth event ignored:',
                currentEventKey
            );

            return;
        }

        lastAuthEventKey = currentEventKey;
        lastAuthEventTime = now;

        console.log(
            '[AUTH UI] Auth changed:',
            event,
            currentUserId || 'Guest'
        );

        if (!user && !profile) {
            lastAuthUserId = null;

            const state = getState();

            state.currentUser = null;
            state.currentUserId = null;
            state.currentUserData = null;
            state.isAdmin = false;

            updateGuestUI();

            if (event === 'SIGNED_OUT') {
                window.forceDismissAuthModals();
            }

            return;
        }

        const cachedProfile = getState().currentUserData;

        const authenticatedUserId =
            user?.id ||
            profile?.id ||
            null;

        const uiProfile =
            profile?.id === authenticatedUserId
                ? profile
                : cachedProfile?.id === authenticatedUserId
                    ? cachedProfile
                    : user || profile;

        if (!authenticatedUserId) {
            console.warn(
                '[AUTH UI] Auth event without valid user ID:',
                event
            );

            return;
        }

        lastAuthUserId = authenticatedUserId;

        const state = getState();

        state.currentUser =
            user ||
            (
                state.currentUser?.id === authenticatedUserId
                    ? state.currentUser
                    : null
            );

        state.currentUserId = authenticatedUserId;
        state.currentUserData = uiProfile;
        state.isAdmin = isAdminProfile(uiProfile);

        updateUserUI(uiProfile);

        if (event === 'TOKEN_REFRESHED') {
            return;
        }

        if (
            event === 'SIGNED_IN' ||
            event === 'USER_UPDATED'
        ) {
            window.forceDismissAuthModals();
        }
    }

    // ============================================================
    // 13. INITIALIZE AUTH UI BINDINGS
    // ============================================================

    function initAuthBindings() {
        if (authBindingsInitialized) return;

        authBindingsInitialized = true;

        try {
            if (
                sessionStorage.getItem(
                    'emotion_login_reload_once'
                ) === 'done'
            ) {
                sessionStorage.removeItem(
                    'emotion_login_reload_once'
                );
            }
        } catch (error) {
            console.warn(
                '[AUTH] Reload flag cleanup failed:',
                error
            );
        }

        const photoViewerModal = getElement('photoViewerModal');

        if (photoViewerModal) {
            photoViewerModal.style.display = 'none';
        }

        const state = getState();

        if (
            state.currentUserId &&
            state.currentUserData?.id === state.currentUserId
        ) {
            window.forceDismissAuthModals();
            updateUserUI(state.currentUserData);

        } else if (state.isAuthChecking === true) {
            console.log(
                '[AUTH UI] Waiting for central auth initialization...'
            );

        } else {
            console.log(
                '[AUTH UI] Waiting for config.js auth result...'
            );
        }

        const btnLogout = getElement('btnLogout');

        if (
            btnLogout &&
            btnLogout.dataset.authLogoutBound !== 'true'
        ) {
            btnLogout.dataset.authLogoutBound = 'true';

            btnLogout.addEventListener('click', function (event) {
                event.preventDefault();

                if (!isAuthProcessing) {
                    window.logoutUser();
                }
            });
        }

        const userNameDisplay = getElement('userNameDisplay');

        if (
            userNameDisplay &&
            userNameDisplay.dataset.authModalBound !== 'true'
        ) {
            userNameDisplay.dataset.authModalBound = 'true';

            userNameDisplay.addEventListener('click', function () {
                if (!getState().currentUserId) {
                    window.showAuthModal();
                }
            });
        }

        const signInBtn = getElement('signInBtn');
        const signUpBtn = getElement('signUpBtn');

        const setupEmail = getElement('setupEmail');
        const setupPassword = getElement('setupPassword');
        const setupUserName = getElement('setupUserName');

        if (
            signInBtn &&
            signInBtn.dataset.authLoginBound !== 'true'
        ) {
            signInBtn.dataset.authLoginBound = 'true';

            signInBtn.addEventListener('click', async function (event) {
                event.preventDefault();

                if (isAuthProcessing) return;

                await window.loginUser(
                    setupEmail?.value,
                    setupPassword?.value
                );
            });
        }

        if (
            signUpBtn &&
            signUpBtn.dataset.authSignupBound !== 'true'
        ) {
            signUpBtn.dataset.authSignupBound = 'true';

            signUpBtn.addEventListener('click', async function (event) {
                event.preventDefault();

                if (isAuthProcessing) return;

                await window.registerUser(
                    setupUserName?.value,
                    setupPassword?.value
                );
            });
        }

        initPasswordToggles();

        window.addEventListener(
            'app:auth-changed',
            handleAuthChanged
        );

        console.log(
            '[AUTH UI] Event listeners initialized.'
        );
    }

    // ============================================================
    // 14. DOM READY
    // ============================================================

    if (document.readyState === 'loading') {
        document.addEventListener(
            'DOMContentLoaded',
            initAuthBindings,
            { once: true }
        );
    } else {
        initAuthBindings();
    }

    console.log(
        '✅ Auth UI Controller & Handlers Loaded Successfully'
    );

})();
// ================================================================
// AUTH UI CONTROLLER & HANDLERS (auth.js)
// ================================================================

(function () {
'use strict';

// ============================================================  
// 1. AUTH STATE & HELPERS  
// ============================================================  

let isAuthProcessing = false;  
let lastAuthEventKey = '';  
let lastAuthEventTime = 0;  
let lastAuthUserId = null;  
let authBindingsInitialized = false;  

const DUPLICATE_EVENT_WINDOW = 1500;  

function getState() {  
    return window._state || (window._state = {});  
}  

function triggerToast(message, type = 'info') {  
    if (typeof window.safeShowToast === 'function') {  
        window.safeShowToast(message, type);  
    } else {  
        console.log(`[${type.toUpperCase()}] ${message}`);  
    }  
}  

function isAdminProfile(profile) {  
    if (!profile) return false;  

    const role = String(profile.role || '').toLowerCase();  

    return (  
        profile.is_admin === true ||  
        profile.is_senior_admin === true ||  
        role === 'admin' ||  
        role === 'senior_admin'  
    );  
}  

function isSeniorAdminProfile(profile) {  
    if (!profile) return false;  

    return (  
        profile.is_senior_admin === true ||  
        String(profile.role || '').toLowerCase() === 'senior_admin'  
    );  
}  

function getElement(id) {  
    return document.getElementById(id);  
}  

// ============================================================  
// 2. AUTH MODAL CONTROLS  
// ============================================================  

window.showAuthModal = function () {  
    const modal = getElement('nameSetupModal');  

    if (!modal) return;  

    modal.style.display = 'flex';  
    modal.classList.add('active', 'show');  
    document.body.classList.add('modal-open');  
};  

window.forceDismissAuthModals = function () {  
    const modals = document.querySelectorAll(  
        '.auth-modal, .modal-auth, #nameSetupModal, #loginModal, #registerModal'  
    );  

    modals.forEach(modal => {  
        modal.style.display = 'none';  
        modal.classList.remove('active', 'show');  
    });  

    document.body.classList.remove('modal-open');  
};  

function clearAuthFormInputs() {  
    const ids = [  
        'setupEmail',  
        'setupPassword',  
        'setupUserName'  
    ];  

    ids.forEach(id => {  
        const element = getElement(id);  
        if (element) element.value = '';  
    });  
}  

// ============================================================  
// 3. DEVICE INFORMATION  
// ============================================================  

function getDeviceInfo() {  
    return {  
        userAgent: navigator.userAgent,  
        platform: navigator.platform,  
        language: navigator.language,  
        screen: `${window.screen.width}x${window.screen.height}`,  
        deviceId:  
            typeof window.getDeviceId === 'function'  
                ? window.getDeviceId()  
                : 'dev_unknown'  
    };  
}  

function getCurrentDeviceId() {  
    if (typeof window.getDeviceId !== 'function') {  
        return '';  
    }  

    return window.getDeviceId();  
}

async function claimCurrentActiveDevice() {
const deviceId = getCurrentDeviceId();

if (  
    !deviceId ||  
    !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)  
) {  
    throw new Error('DEVICE_ID_INVALID');  
}  

const sb = window.supabaseClient;  

if (!sb || typeof sb.rpc !== 'function') {  
    throw new Error('SUPABASE_CLIENT_UNAVAILABLE');  
}  

const { data, error } = await sb.rpc(  
    'claim_active_device',  
    {  
        p_device_id: deviceId  
    }  
);  

if (error) {  
    console.error(  
        '[AUTH] Active device claim failed:',  
        error  
    );  

    throw new Error('DEVICE_CLAIM_FAILED');  
}  

if (data !== true) {  
    throw new Error('DEVICE_NOT_ALLOWED');  
}  

return true;

}

function beginActiveDeviceClaimGate() {
let resolvePromise;

const gate = {  
    promise: new Promise(resolve => {  
        resolvePromise = resolve;  
    }),  

    settled: false,  

    resolve(value) {  
        if (gate.settled) {  
            return false;  
        }  

        gate.settled = true;  
        resolvePromise(value === true);  

        return true;  
    }  
};  

window._activeDeviceClaimGate = gate;  

return gate;

}

// ============================================================  
// 4. GENERATED LOGIN EMAIL NOTICE  
// ============================================================  

function showGeneratedLoginEmail(loginEmail) {  
    const safeEmail = String(loginEmail || '')  
        .trim()  
        .toLowerCase();  

    if (!safeEmail) return;  

    try {  
        sessionStorage.setItem(  
            'emotion_last_login_email',  
            safeEmail  
        );  
    } catch (error) {  
        console.warn(  
            '[AUTH] Login email session storage failed:',  
            error  
        );  
    }  

    const oldNotice = getElement(  
        'emotionGeneratedLoginEmailNotice'  
    );  

    if (oldNotice) oldNotice.remove();  

    const notice = document.createElement('div');  

    notice.id = 'emotionGeneratedLoginEmailNotice';  

    notice.style.cssText = `  
        position: fixed;  
        left: 50%;  
        top: 50%;  
        transform: translate(-50%, -50%);  
        width: min(92vw, 420px);  
        box-sizing: border-box;  
        z-index: 999999;  
        background: #ffffff;  
        color: #222222;  
        border-radius: 16px;  
        padding: 24px 20px;  
        text-align: center;  
        box-shadow: 0 12px 40px rgba(0,0,0,.28);  
        font-family: inherit;  
    `;  

    const title = document.createElement('div');  

    title.textContent = '🎉 အကောင့်ဖွင့်ခြင်း အောင်မြင်ပါပြီ';  

    title.style.cssText = `  
        font-size: 18px;  
        font-weight: 700;  
        margin-bottom: 14px;  
    `;  

    const description = document.createElement('div');  

    description.textContent =  
        'နောက်တစ်ကြိမ် Login ဝင်ရာတွင် အောက်ပါ Email ကို အပြည့်အစုံ အသုံးပြုပါ။';  

    description.style.cssText = `  
        font-size: 14px;  
        line-height: 1.6;  
        margin-bottom: 14px;  
        color: #555;  
    `;  

    const email = document.createElement('div');  

    email.textContent = safeEmail;  

    email.style.cssText = `  
        background: #f5f0f8;  
        border: 1px solid #800080;  
        color: #800080;  
        border-radius: 10px;  
        padding: 12px 10px;  
        font-size: 16px;  
        font-weight: 700;  
        word-break: break-all;  
        user-select: text;  
        margin-bottom: 16px;  
    `;  

    const copyBtn = document.createElement('button');  

    copyBtn.type = 'button';  
    copyBtn.textContent = '📋 Login Email ကူးယူမည်';  

    copyBtn.style.cssText = `  
        width: 100%;  
        border: none;  
        border-radius: 10px;  
        padding: 11px;  
        background: #800080;  
        color: #fff;  
        font-size: 14px;  
        font-weight: 700;  
        cursor: pointer;  
        margin-bottom: 10px;  
    `;  

    copyBtn.addEventListener('click', async function () {  
        try {  
            if (!navigator.clipboard?.writeText) {  
                throw new Error('Clipboard unavailable');  
            }  

            await navigator.clipboard.writeText(safeEmail);  

            copyBtn.textContent = '✅ Email ကူးပြီးပါပြီ';  

        } catch (error) {  
            console.warn(  
                '[AUTH] Clipboard copy failed:',  
                error  
            );  

            copyBtn.textContent =  
                'Email ကို ဖိထားပြီး Copy လုပ်ပါ';  
        }  
    });  

    const closeBtn = document.createElement('button');  

    closeBtn.type = 'button';  
    closeBtn.textContent = 'ဆက်သွားမည်';  

    closeBtn.style.cssText = `  
        width: 100%;  
        border: 1px solid #ddd;  
        border-radius: 10px;  
        padding: 10px;  
        background: #fff;  
        color: #555;  
        font-size: 14px;  
        cursor: pointer;  
    `;  

    closeBtn.addEventListener('click', function () {  
        notice.remove();  

        console.log(  
            '[AUTH] Signup complete → refreshing app'  
        );  

        window.location.reload();  
    });  

    notice.append(  
        title,  
        description,  
        email,  
        copyBtn,  
        closeBtn  
    );  

    document.body.appendChild(notice);  

    triggerToast(  
        `သင့် Login Email: ${safeEmail}`,  
        'success'  
    );  

    console.log('[AUTH] Generated Login Email:', safeEmail);  
}  

// ============================================================  
// 5. BADGE RENDERING  
// ============================================================  

function createSeniorBadge() {  
    const badge = document.createElement('span');  

    badge.className = 'badge-chip senior-admin';  

    badge.style.cssText = `  
        background: linear-gradient(135deg, #FF416C, #FF4B2B);  
        color: white;  
        border-radius: 4px;  
        padding: 2px 6px;  
        font-size: 10px;  
        font-weight: bold;  
        margin-left: 4px;  
    `;  

    badge.textContent = 'SENIOR';  

    return badge;  
}  

function createAdminBadgeChip() {  
    const badge = document.createElement('span');  

    badge.className = 'badge-chip admin';  

    badge.style.cssText = `  
        background: linear-gradient(135deg, #800080, #a020a0);  
        color: white;  
        border-radius: 4px;  
        padding: 2px 6px;  
        font-size: 10px;  
        font-weight: bold;  
        margin-left: 4px;  
    `;  

    badge.textContent = 'ADMIN';  

    return badge;  
}  

function createGoldBadgeChip() {  
    const badge = document.createElement('span');  

    badge.className = 'badge-chip senior-gold';  

    badge.style.cssText = `  
        background: linear-gradient(135deg, #DAA520, #FFD700);  
        color: #222;  
        border-radius: 4px;  
        padding: 2px 6px;  
        font-size: 10px;  
        font-weight: bold;  
        margin-left: 4px;  
    `;  

    badge.textContent = 'GOLD';  

    return badge;  
}  

function renderProfileBadges(profile, nameElement) {  
    if (!nameElement) return;  

    const oldSeniorBadge = nameElement.querySelector(  
        '.badge-chip.senior-admin'  
    );  

    if (oldSeniorBadge) oldSeniorBadge.remove();  

    if (isSeniorAdminProfile(profile)) {  
        nameElement.appendChild(createSeniorBadge());  
    }  
}  

// ============================================================  
// 6. AUTHENTICATED USER UI  
// ============================================================  

function updateUserUI(userProfile) {  
    if (!userProfile) {  
        updateGuestUI();  
        return;  
    }  

    const usernameDisplay = document.querySelectorAll(  
        '.user-display-name, #userNameDisplay'  
    );  

    const userBadgeDisplay = document.querySelectorAll(  
        '.user-badge-display'  
    );  

    const adminBadge = getElement('adminBadge');  

    const displayName = String(  
        userProfile.display_name ||  
        userProfile.username ||  
        'အကောင့်ပိုင်ရှင်'  
    );  

    usernameDisplay.forEach(element => {  
        element.textContent = displayName;  

        renderProfileBadges(userProfile, element);  
    });  

    userBadgeDisplay.forEach(element => {  
        element.replaceChildren();  

        if (isSeniorAdminProfile(userProfile)) {  
            element.appendChild(createSeniorBadge());  
        } else if (isAdminProfile(userProfile)) {  
            element.appendChild(createAdminBadgeChip());  
        }  
    });  

    if (adminBadge) {  
        adminBadge.style.display =  
            isAdminProfile(userProfile)  
                ? 'inline-block'  
                : 'none';  
    }  

    document.body.classList.add('user-logged-in');  
    document.body.classList.remove('user-logged-out');  
}  

// ============================================================  
// 7. GUEST UI  
// ============================================================  

function updateGuestUI() {  
    const usernameDisplay = document.querySelectorAll(  
        '.user-display-name, #userNameDisplay'  
    );  

    const userBadgeDisplay = document.querySelectorAll(  
        '.user-badge-display'  
    );  

    const adminBadge = getElement('adminBadge');  

    usernameDisplay.forEach(element => {  
        element.textContent = 'ဧည့်သည်';  

        const seniorBadge = element.querySelector(  
            '.badge-chip.senior-admin'  
        );  

        if (seniorBadge) seniorBadge.remove();  
    });  

    userBadgeDisplay.forEach(element => {  
        element.replaceChildren();  
    });  

    if (adminBadge) {  
        adminBadge.style.display = 'none';  
    }  

    document.body.classList.add('user-logged-out');  
    document.body.classList.remove('user-logged-in');  
}  

// ============================================================  
// 8. REGISTER USER  
// ============================================================

window.registerUser = async function (
displayName,
password
) {
if (isAuthProcessing) {
return {
success: false,
message: 'လုပ်ဆောင်ချက် မပြီးသေးပါ။ ခေတ္တစောင့်ပါ။'
};
}

isAuthProcessing = true;  

const signUpBtn = getElement('signUpBtn');  
const originalBtnText = signUpBtn?.textContent || '';  

let activeDeviceGate = null;  
let signupSessionCreated = false;  

try {  
    if (signUpBtn) {  
        signUpBtn.disabled = true;  
        signUpBtn.textContent = 'အကောင့်ဖွင့်နေသည်...';  
    }  

    const rawDisplayName = String(  
        displayName || ''  
    ).trim();  

    if (!rawDisplayName) {  
        triggerToast(  
            '⚠️ Display Name ထည့်သွင်းပါ',  
            'warning'  
        );  

        return { success: false };  
    }  

    if (  
        typeof password !== 'string' ||  
        password.length < 6  
    ) {  
        triggerToast(  
            '⚠️ စကားဝှက် အနည်းဆုံး ၆ လုံး ထည့်သွင်းပါ',  
            'warning'  
        );  

        return { success: false };  
    }  

    const sb = window.supabaseClient;  

    if (!sb || !sb.auth || typeof sb.rpc !== 'function') {  
        triggerToast(  
            '❌ Database ချိတ်ဆက်မှု မရရှိသေးပါ။',  
            'error'  
        );  

        return { success: false };  
    }  

    const currentDeviceId = getCurrentDeviceId();  

    if (  
        !currentDeviceId ||  
        !/^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)  
    ) {  
        const message =  
            'စက်အချက်အလက် အတည်ပြုမရပါ။ App ကို ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။';  

        triggerToast(message, 'error');  

        return {  
            success: false,  
            message  
        };  
    }  

    const {  
        data: deviceAvailable,  
        error: deviceCheckError  
    } = await sb.rpc(  
        'is_device_id_available',  
        {  
            p_device_id: currentDeviceId  
        }  
    );  

    if (deviceCheckError) {  
        console.error(  
            '[AUTH] Device availability check failed:',  
            deviceCheckError  
        );  

        throw deviceCheckError;  
    }  

    if (deviceAvailable !== true) {  
        const message =  
            'ဒီစက်မှာ Account တစ်ခု အသုံးပြုထားပြီးဖြစ်ပါတယ်။ Account အသစ်ဖွင့်လို့ မရပါ။';  

        triggerToast(message, 'error');  

        return {  
            success: false,  
            message  
        };  
    }  

    const {  
        data: identityData,  
        error: identityError  
    } = await sb.rpc(  
        'prepare_signup_identity',  
        {  
            p_display_name: rawDisplayName  
        }  
    );  

    if (identityError) {  
        throw identityError;  
    }  

    const identity = Array.isArray(identityData)  
        ? identityData[0]  
        : identityData;  

    const finalDisplayName = String(  
        identity?.display_name || ''  
    ).trim();  

    const loginEmail = String(  
        identity?.login_email || ''  
    ).trim().toLowerCase();  

    if (!finalDisplayName || !loginEmail) {  
        throw new Error(  
            'Signup identity ဖန်တီး၍ မရပါ။'  
        );  
    }  

    const currentDeviceInfo = getDeviceInfo();  

    // Gate must exist before Supabase can emit SIGNED_IN.  
    activeDeviceGate = beginActiveDeviceClaimGate();  

    const { data, error } = await sb.auth.signUp({  
        email: loginEmail,  
        password,  

        options: {  
            data: {  
                display_name: finalDisplayName,  
                device_info: currentDeviceInfo,  
                device_id: currentDeviceId  
            }  
        }  
    });  

    if (error) {  
        throw error;  
    }  

    if (!data?.user) {  
        throw new Error(  
            'အကောင့်ဖွင့်ခြင်း မအောင်မြင်ပါ။'  
        );  
    }  

    signupSessionCreated = !!data.session;  

    if (signupSessionCreated) {  
        try {  
            await claimCurrentActiveDevice();  

            activeDeviceGate.resolve(true);  

            console.log(  
                '[AUTH] Signup device claim successful.'  
            );  

        } catch (claimError) {  
            console.error(  
                '[AUTH] Signup device claim failed:',  
                claimError  
            );  

            activeDeviceGate.resolve(false);  

            try {  
                await sb.auth.signOut({  
                    scope: 'local'  
                });  
            } catch (signOutError) {  
                console.error(  
                    '[AUTH] Signup local sign-out failed:',  
                    signOutError  
                );  
            }  

            triggerToast(  
                'စက်အတည်ပြုခြင်း မအောင်မြင်ပါ။ အကောင့်ဝင်ခြင်းကို ပိတ်ထားပါသည်။',  
                'error'  
            );  

            return {  
                success: false,  
                message: 'DEVICE_CLAIM_FAILED'  
            };  
        }  
    } else {  
        // No session means no authenticated SIGNED_IN is allowed.  
        activeDeviceGate.resolve(false);  

        if (  
            window._activeDeviceClaimGate === activeDeviceGate  
        ) {  
            window._activeDeviceClaimGate = null;  
        }  
    }  

    showGeneratedLoginEmail(loginEmail);  
    clearAuthFormInputs();  

    if (signupSessionCreated) {  
        triggerToast(  
            'အကောင့် အောင်မြင်စွာ ဖွင့်ပြီးပါပြီ။',  
            'success'  
        );  

        window.forceDismissAuthModals();  

        return {  
            success: true,  
            data,  
            loginEmail,  
            displayName: finalDisplayName  
        };  
    }  

    triggerToast(  
        `အကောင့်ဖွင့်ပြီးပါပြီ။ Login Email: ${loginEmail}`,  
        'success'  
    );  

    return {  
        success: true,  
        requiresLogin: true,  
        requiresEmailConfirmation: true,  
        data,  
        loginEmail,  
        displayName: finalDisplayName  
    };  

} catch (error) {  
    console.error(  
        '[AUTH] Registration Error:',  
        error  
    );  

    triggerToast(  
        error?.message ||  
        'အကောင့်ဖွင့်ခြင်း ပျက်ကွက်ပါသည်။',  
        'error'  
    );  

    return {  
        success: false,  
        error  
    };  

} finally {  
    if (  
        activeDeviceGate &&  
        !activeDeviceGate.settled  
    ) {  
        activeDeviceGate.resolve(false);  
    }  

    // Keep a session-created Gate available for config.js  
    // to consume from the queued SIGNED_IN event.  
    if (  
        activeDeviceGate &&  
        !signupSessionCreated &&  
        window._activeDeviceClaimGate === activeDeviceGate  
    ) {  
        window._activeDeviceClaimGate = null;  
    }  

    isAuthProcessing = false;  

    if (signUpBtn) {  
        signUpBtn.disabled = false;  
        signUpBtn.textContent =  
            originalBtnText || 'အကောင့်သစ်ဖွင့်မည်';  
    }  
}

};
window.loginUser = async function (
email,
password
) {
if (isAuthProcessing) {
return {
success: false,
message: 'လုပ်ဆောင်ချက် မပြီးသေးပါ။'
};
}

isAuthProcessing = true;  

const signInBtn = getElement('signInBtn');  
const originalBtnText = signInBtn?.textContent || '';  

let activeDeviceGate = null;  
let loginSessionCreated = false;  

try {  
    if (signInBtn) {  
        signInBtn.disabled = true;  
        signInBtn.textContent = 'ဝင်ရောက်နေသည်...';  
    }  

    const loginEmail = String(email || '')  
        .trim()  
        .toLowerCase();  

    if (!loginEmail) {  
        triggerToast(  
            '⚠️ Login Email အပြည့်အစုံ ရိုက်ထည့်ပါ',  
            'warning'  
        );  

        return { success: false };  
    }  

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) {  
        triggerToast(  
            '⚠️ Login Email ပုံစံ မှန်ကန်စွာ ထည့်ပါ',  
            'warning'  
        );  

        return { success: false };  
    }  

    if (  
        typeof password !== 'string' ||  
        !password  
    ) {  
        triggerToast(  
            '⚠️ စကားဝှက် ရိုက်ထည့်ပါ',  
            'warning'  
        );  

        return { success: false };  
    }  

    const sb = window.supabaseClient;  

    if (!sb || !sb.auth || typeof sb.rpc !== 'function') {  
        triggerToast(  
            '❌ Database ချိတ်ဆက်မှု မရရှိသေးပါ။',  
            'error'  
        );  

        return { success: false };  
    }  

    // Gate must exist before Supabase can emit SIGNED_IN.  
    activeDeviceGate = beginActiveDeviceClaimGate();  

    const { data, error } =  
        await sb.auth.signInWithPassword({  
            email: loginEmail,  
            password  
        });  

    if (error) {  
        throw error;  
    }  

    loginSessionCreated = !!data?.session;  

    if (!loginSessionCreated) {  
        activeDeviceGate.resolve(false);  

        return {  
            success: false,  
            message: 'LOGIN_SESSION_NOT_CREATED'  
        };  
    }  

    try {  
        // Claim this device before allowing auth processing.  
        await claimCurrentActiveDevice();  

        console.log(  
            '[AUTH] Login device claim successful.'  
        );  

        activeDeviceGate.resolve(true);  

    } catch (claimError) {  
        console.error(  
            '[AUTH] Device claim rejected:',  
            claimError  
        );  

        activeDeviceGate.resolve(false);  

        try {  
            await sb.auth.signOut({  
                scope: 'local'  
            });  
        } catch (signOutError) {  
            console.error(  
                '[AUTH] Local sign-out failed:',  
                signOutError  
            );  
        }  

        let message;  

        if (claimError.message === 'DEVICE_NOT_ALLOWED') {  
            message =  
                'ဒီစက်ကို ဒီ Account နဲ့ အသုံးပြုခွင့်မရှိပါ။';  
        } else if (claimError.message === 'DEVICE_ID_INVALID') {  
            message =  
                'စက်အချက်အလက် မှန်ကန်မှုမရှိပါ။';  
        } else {  
            message =  
                'စက်အတည်ပြုခြင်း မအောင်မြင်ပါ။ အင်တာနက်စစ်ပြီး ထပ်ကြိုးစားပါ။';  
        }  

        triggerToast(message, 'error');  

        return {  
            success: false,  
            message: claimError.message || 'DEVICE_CLAIM_FAILED'  
        };  
    }  

    // Revoke other sessions only after this device is claimed.  
    try {  
        const { error: revokeError } =  
            await sb.auth.signOut({  
                scope: 'others'  
            });  

        if (revokeError) {  
            console.warn(  
                '[AUTH] Other sessions revocation failed:',  
                revokeError  
            );  
        } else {  
            console.log(  
                '[AUTH] Other sessions revocation requested.'  
            );  
        }  

    } catch (revokeError) {  
        console.warn(  
            '[AUTH] Other sessions revocation error:',  
            revokeError  
        );  
    }  

    triggerToast(  
        'အောင်မြင်စွာ ဝင်ရောက်ပြီးပါပြီ။',  
        'success'  
    );  

    clearAuthFormInputs();  
    window.forceDismissAuthModals();  

    return {  
        success: true,  
        data  
    };  

} catch (error) {  
    console.error(  
        '[AUTH] Login Error:',  
        error  
    );  

    const isInvalidCredentials =  
        error?.code === 'invalid_credentials';  

    triggerToast(  
        isInvalidCredentials  
            ? 'Login Email သို့မဟုတ် လျှို့ဝှက်နံပါတ် မှားယွင်းနေပါသည်။'  
            : 'Login မအောင်မြင်ပါ။ အင်တာနက်ချိတ်ဆက်မှုနှင့် Server အခြေအနေကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။',  
        'error'  
    );  

    return {  
        success: false,  
        error  
    };  

} finally {  
    if (  
        activeDeviceGate &&  
        !activeDeviceGate.settled  
    ) {  
        activeDeviceGate.resolve(false);  
    }  

    // If a session was created, config.js must consume the  
    // captured Gate from the queued SIGNED_IN event.  
    if (  
        activeDeviceGate &&  
        !loginSessionCreated &&  
        window._activeDeviceClaimGate === activeDeviceGate  
    ) {  
        window._activeDeviceClaimGate = null;  
    }  

    isAuthProcessing = false;  

    if (signInBtn) {  
        signInBtn.disabled = false;  
        signInBtn.textContent =  
            originalBtnText || 'အကောင့်ဝင်မည်';  
    }  
}

};

// ============================================================  
// 10. LOGOUT  
// ============================================================

async function logoutUser() {
if (isAuthProcessing) return;

isAuthProcessing = true;  

let signOutSucceeded = false;  

try {  
    console.log('[AUTH] Logout started');  

    if (!window.supabaseClient) {  
        throw new Error(  
            'Supabase client မရရှိပါ။'  
        );  
    }  

    // ----------------------------------------------------  
    // 1. MARK INTENTIONAL LOGOUT  
    // ----------------------------------------------------  
    // Prevent an in-flight Realtime callback from  
    // rejecting the session during manual logout.  
    window._intentionalDeviceLogout = true;  

    // ----------------------------------------------------  
    // 2. STOP DEVICE REALTIME LISTENER  
    // ----------------------------------------------------  
    if (  
        typeof window.stopDeviceRealtimeListener === 'function'  
    ) {  
        await window.stopDeviceRealtimeListener();  
    }  

    // ----------------------------------------------------  
    // 3. DEACTIVATE ONLY THIS DEVICE  
    // ----------------------------------------------------  
    const currentDeviceId = getCurrentDeviceId();  

    let deviceDeactivationConfirmed = false;  

    if (  
        currentDeviceId &&  
        /^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)  
    ) {  
        try {  
            const {  
                data: deactivateData,  
                error: deactivateError  
            } = await window.supabaseClient.rpc(  
                'deactivate_current_device',  
                {  
                    p_device_id: currentDeviceId  
                }  
            );  

            if (deactivateError) {  
                console.error(  
                    '[AUTH] Device deactivation failed:',  
                    deactivateError  
                );  

            } else if (deactivateData === true) {  
                deviceDeactivationConfirmed = true;  

                console.log(  
                    '[AUTH] Current device deactivated.'  
                );  

            } else {  
                console.warn(  
                    '[AUTH] Device deactivation was not confirmed.'  
                );  
            }  

        } catch (deactivateError) {  
            console.error(  
                '[AUTH] Device deactivation error:',  
                deactivateError  
            );  
        }  

    } else {  
        console.warn(  
            '[AUTH] Valid device ID unavailable during logout.'  
        );  
    }  

    // ----------------------------------------------------  
    // 4. SIGN OUT  
    // ----------------------------------------------------  
    let signOutError = null;  

    try {  
        const { error } =  
            await window.supabaseClient.auth.signOut();  

        signOutError = error || null;  

    } catch (error) {  
        signOutError = error;  
    }  

    // ----------------------------------------------------  
    // 5. LOCAL SIGN-OUT FALLBACK  
    // ----------------------------------------------------  
    // If global sign-out fails, still try to remove  
    // the current device's local session.  
    if (signOutError) {  
        console.error(  
            '[AUTH] Global sign-out failed:',  
            signOutError  
        );  

        console.warn(  
            '[AUTH] Trying local sign-out fallback.'  
        );  

        const {  
            error: localSignOutError  
        } = await window.supabaseClient.auth.signOut({  
            scope: 'local'  
        });  

        if (localSignOutError) {  
            throw localSignOutError;  
        }  

        console.log(  
            '[AUTH] Local sign-out fallback succeeded.'  
        );  
    }  

    signOutSucceeded = true;  

    console.log(  
        '[AUTH] Supabase sign-out completed.'  
    );  

    // ----------------------------------------------------  
    // 6. RESET AUTH EVENT TRACKING  
    // ----------------------------------------------------  
    lastAuthEventKey = '';  
    lastAuthEventTime = 0;  
    lastAuthUserId = null;  

    // ----------------------------------------------------  
    // 7. CLEAR LOCAL CACHE  
    // ----------------------------------------------------  
    try {  
        localStorage.removeItem(  
            'app_cached_session_user'  
        );  

        localStorage.removeItem(  
            'app_cached_profile'  
        );  

    } catch (error) {  
        console.warn(  
            '[AUTH] Local cache clear failed:',  
            error  
        );  
    }  

    // ----------------------------------------------------  
    // 8. RESET APPLICATION AUTH STATE  
    // ----------------------------------------------------  
    const state = getState();  

    state.currentUser = null;  
    state.currentUserId = null;  
    state.currentUserData = null;  
    state.isAdmin = false;  
    state.isAuthChecking = false;  

    updateGuestUI();  

    // ----------------------------------------------------  
    // 9. CLEAR PROFILE STATE  
    // ----------------------------------------------------  
    if (  
        typeof window.syncUserProfile === 'function'  
    ) {  
        try {  
            await window.syncUserProfile(null);  

        } catch (error) {  
            console.warn(  
                '[AUTH] Profile state cleanup failed:',  
                error  
            );  
        }  
    }  

    // ----------------------------------------------------  
    // 10. COMPLETE LOGOUT  
    // ----------------------------------------------------  
    if (signOutSucceeded) {  
        console.log(  
            '[AUTH] Logout completed.',  
            'Device deactivated:',  
            deviceDeactivationConfirmed  
        );  

        triggerToast(  
            'Logged out successfully',  
            'success'  
        );  

        window.location.href = 'index.html';  
    }  

} catch (error) {  
    console.error(  
        '[AUTH] Logout error:',  
        error  
    );  

    triggerToast(  
        'Logout မအောင်မြင်ပါ။ ထပ်မံကြိုးစားပါ။',  
        'error'  
    );  

    // ----------------------------------------------------  
    // 11. FAILURE RECOVERY  
    // ----------------------------------------------------  
    if (!signOutSucceeded) {  
        // Re-enable normal device validation.  
        window._intentionalDeviceLogout = false;  

        console.warn(  
            '[AUTH] Logout failed. Reloading to revalidate session.'  
        );  

        // Important:  
        // If device deactivation succeeded but sign-out failed,  
        // INITIAL_SESSION will detect the inactive device.  
        // If deactivation failed, the session will be checked again.  
        window.location.reload();  
    }  

} finally {  
    isAuthProcessing = false;  
}

}

window.logoutUser = logoutUser;

// ============================================================  
// 11. PASSWORD VISIBILITY  
// ============================================================  

function initPasswordToggles() {  
    const buttons = document.querySelectorAll(  
        '#togglePasswordBtn, .toggle-password'  
    );  

    buttons.forEach(button => {  
        if (button.dataset.passwordToggleBound === 'true') {  
            return;  
        }  

        button.dataset.passwordToggleBound = 'true';  

        button.addEventListener('click', function (event) {  
            event.preventDefault();  
            event.stopPropagation();  

            const targetId = this.getAttribute(  
                'data-target-input'  
            );  

            const targetInput = targetId  
                ? getElement(targetId)  
                : getElement('setupPassword');  

            if (!targetInput) {  
                console.warn(  
                    '[AUTH] Password input not found'  
                );  
                return;  
            }  

            const isPassword =  
                targetInput.type === 'password';  

            targetInput.type = isPassword  
                ? 'text'  
                : 'password';  

            this.textContent = isPassword  
                ? '🙈'  
                : '👁️';  
        });  
    });  
}  

// ============================================================  
// 12. AUTH EVENT LISTENER  
// ============================================================  

function handleAuthChanged(eventObject) {  
    const {  
        user,  
        profile,  
        event  
    } = eventObject.detail || {};  

    const currentUserId =  
        user?.id ||  
        profile?.id ||  
        null;  

    const currentEventKey =  
        `${event || 'UNKNOWN'}:${currentUserId || 'Guest'}`;  

    const now = Date.now();  

    if (  
        currentEventKey === lastAuthEventKey &&  
        now - lastAuthEventTime < DUPLICATE_EVENT_WINDOW  
    ) {  
        console.log(  
            '[AUTH UI] Duplicate auth event ignored:',  
            currentEventKey  
        );  

        return;  
    }  

    lastAuthEventKey = currentEventKey;  
    lastAuthEventTime = now;  

    console.log(  
        '[AUTH UI] Auth changed:',  
        event,  
        currentUserId || 'Guest'  
    );  

    if (!user && !profile) {  
        lastAuthUserId = null;  

        const state = getState();  

        state.currentUser = null;  
        state.currentUserId = null;  
        state.currentUserData = null;  
        state.isAdmin = false;  

        updateGuestUI();  

        if (event === 'SIGNED_OUT') {  
            window.forceDismissAuthModals();  
        }  

        return;  
    }  

    const cachedProfile = getState().currentUserData;  

    const authenticatedUserId =  
        user?.id ||  
        profile?.id ||  
        null;  

    const uiProfile =  
        profile?.id === authenticatedUserId  
            ? profile  
            : cachedProfile?.id === authenticatedUserId  
                ? cachedProfile  
                : user || profile;  

    if (!authenticatedUserId) {  
        console.warn(  
            '[AUTH UI] Auth event without valid user ID:',  
            event  
        );  

        return;  
    }  

    lastAuthUserId = authenticatedUserId;  

    const state = getState();  

    state.currentUser =  
        user ||  
        (  
            state.currentUser?.id === authenticatedUserId  
                ? state.currentUser  
                : null  
        );  

    state.currentUserId = authenticatedUserId;  
    state.currentUserData = uiProfile;  
    state.isAdmin = isAdminProfile(uiProfile);  

    updateUserUI(uiProfile);  

    if (event === 'TOKEN_REFRESHED') {  
        return;  
    }  

    if (  
        event === 'SIGNED_IN' ||  
        event === 'USER_UPDATED'  
    ) {  
        window.forceDismissAuthModals();  
    }  
}  

// ============================================================  
// 13. INITIALIZE AUTH UI BINDINGS  
// ============================================================  

function initAuthBindings() {  
    if (authBindingsInitialized) return;  

    authBindingsInitialized = true;  

    try {  
        if (  
            sessionStorage.getItem(  
                'emotion_login_reload_once'  
            ) === 'done'  
        ) {  
            sessionStorage.removeItem(  
                'emotion_login_reload_once'  
            );  
        }  
    } catch (error) {  
        console.warn(  
            '[AUTH] Reload flag cleanup failed:',  
            error  
        );  
    }  

    const photoViewerModal = getElement('photoViewerModal');  

    if (photoViewerModal) {  
        photoViewerModal.style.display = 'none';  
    }  

    const state = getState();  

    if (  
        state.currentUserId &&  
        state.currentUserData?.id === state.currentUserId  
    ) {  
        window.forceDismissAuthModals();  
        updateUserUI(state.currentUserData);  

    } else if (state.isAuthChecking === true) {  
        console.log(  
            '[AUTH UI] Waiting for central auth initialization...'  
        );  

    } else {  
        console.log(  
            '[AUTH UI] Waiting for config.js auth result...'  
        );  
    }  

    const btnLogout = getElement('btnLogout');  

    if (  
        btnLogout &&  
        btnLogout.dataset.authLogoutBound !== 'true'  
    ) {  
        btnLogout.dataset.authLogoutBound = 'true';  

        btnLogout.addEventListener('click', function (event) {  
            event.preventDefault();  

            if (!isAuthProcessing) {  
                window.logoutUser();  
            }  
        });  
    }  

    const userNameDisplay = getElement('userNameDisplay');  

    if (  
        userNameDisplay &&  
        userNameDisplay.dataset.authModalBound !== 'true'  
    ) {  
        userNameDisplay.dataset.authModalBound = 'true';  

        userNameDisplay.addEventListener('click', function () {  
            if (!getState().currentUserId) {  
                window.showAuthModal();  
            }  
        });  
    }  

    const signInBtn = getElement('signInBtn');  
    const signUpBtn = getElement('signUpBtn');  

    const setupEmail = getElement('setupEmail');  
    const setupPassword = getElement('setupPassword');  
    const setupUserName = getElement('setupUserName');  

    if (  
        signInBtn &&  
        signInBtn.dataset.authLoginBound !== 'true'  
    ) {  
        signInBtn.dataset.authLoginBound = 'true';  

        signInBtn.addEventListener('click', async function (event) {  
            event.preventDefault();  

            if (isAuthProcessing) return;  

            await window.loginUser(  
                setupEmail?.value,  
                setupPassword?.value  
            );  
        });  
    }  

    if (  
        signUpBtn &&  
        signUpBtn.dataset.authSignupBound !== 'true'  
    ) {  
        signUpBtn.dataset.authSignupBound = 'true';  

        signUpBtn.addEventListener('click', async function (event) {  
            event.preventDefault();  

            if (isAuthProcessing) return;  

            await window.registerUser(  
                setupUserName?.value,  
                setupPassword?.value  
            );  
        });  
    }  

    initPasswordToggles();  

    window.addEventListener(  
        'app:auth-changed',  
        handleAuthChanged  
    );  

    console.log(  
        '[AUTH UI] Event listeners initialized.'  
    );  
}  

// ============================================================  
// 14. DOM READY  
// ============================================================  

if (document.readyState === 'loading') {  
    document.addEventListener(  
        'DOMContentLoaded',  
        initAuthBindings,  
        { once: true }  
    );  
} else {  
    initAuthBindings();  
}  

console.log(  
    '✅ Auth UI Controller & Handlers Loaded Successfully'  
);

})();


//______________auth.js end__________//


// ================================================================
// GLOBAL CONFIG & INITIALIZATION (config.js)
// EmotioN Production Auth Engine
// ================================================================

(function () {
'use strict';

// ============================================================  
// 1. ENVIRONMENT  
// ============================================================  

window.ENV = {  
    isDevelopment:  
        window.location.hostname === 'localhost' ||  
        window.location.hostname === '127.0.0.1',  

    isProduction:  
        window.location.hostname !== 'localhost' &&  
        window.location.hostname !== '127.0.0.1',  

    version: '1.0.0'  
};  

// ============================================================  
// 2. SUPABASE CREDENTIALS  
// ============================================================  

let viteEnvUrl = null;  
let viteEnvAnonKey = null;  

try {  
    if (  
        typeof process !== 'undefined' &&  
        process.env  
    ) {  
        viteEnvUrl =  
            process.env.VITE_SUPABASE_URL || null;  

        viteEnvAnonKey =  
            process.env.VITE_SUPABASE_ANON_KEY || null;  
    }  
} catch (error) {  
    console.warn(  
        '[CONFIG] Build environment variables unavailable.'  
    );  
}  

const SUPABASE_URL =  
    window.__SUPABASE_URL__ ||  
    viteEnvUrl ||  
    'https://oktdmqfgqmhipbpbtnbl.supabase.co';  

const SUPABASE_ANON_KEY =  
    window.__SUPABASE_ANON_KEY__ ||  
    viteEnvAnonKey ||  
    'sb_publishable_4XuF6Eak9wsVtl1npgIyFA_xRlK8x3S';  

// ============================================================  
// 3. GLOBAL APP STATE  
// ============================================================  

const LOCAL_KEY_USER = 'app_cached_session_user';  
const LOCAL_KEY_PROFILE = 'app_cached_profile';  

window._isFeedLoading = false;  
window._feedLoadPromise = null;  

window._state = window._state || {};  

// Never trust cached authentication or admin state.  
// The user must pass Supabase session and device validation.  
window._state.currentUser = null;  
window._state.currentUserId = null;  
window._state.currentUserData = null;  
window._state.isAdmin = false;  
window._state.isAuthChecking = true;  

if (window._state.selectedFiles === undefined)  
    window._state.selectedFiles = [];  

if (window._state.currentPage === undefined)  
    window._state.currentPage = 0;  

if (window._state.postsPerPage === undefined)  
    window._state.postsPerPage = 10;  

if (window._state.hasMorePosts === undefined)  
    window._state.hasMorePosts = true;  

if (window._state.isLoadingMore === undefined)  
    window._state.isLoadingMore = false;  

if (window._state._rateLimits === undefined)  
    window._state._rateLimits = {};  

if (window._state._uploadAbortControllers === undefined)  
    window._state._uploadAbortControllers = [];  

// ============================================================  
// 4. AUTH READY PROMISE  
// ============================================================  

let resolveAuthReady;  

window.authReadyPromise = new Promise((resolve) => {  
    resolveAuthReady = resolve;  
});  

window._authReadyResolved = false;  

window.resolveAuthReady = function () {  
    if (window._authReadyResolved) return;  

    window._authReadyResolved = true;  

    try {  
        resolveAuthReady(true);  
    } catch (_) {}  

    window.enablePostButtons();  

    console.log(  
        '[AUTH READY] Initial auth state is ready.'  
    );  
};  

// ============================================================  
// 5. ENABLE POST BUTTONS  
// ============================================================  

window.enablePostButtons = function () {  
    try {  
        [  
            'btnPost',  
            'btnPostProfile',  
            'btnPostPage'  
        ].forEach((id) => {  
            const btn = document.getElementById(id);  

            if (!btn) return;  

            btn.removeAttribute('data-init-pending');  
            btn.disabled = false;  
        });  

        console.log(  
            '[AUTH READY] Post buttons enabled.'  
        );  

    } catch (error) {  
        console.warn(  
            '[AUTH READY] Failed to enable post buttons:',  
            error  
        );  
    }  
};  

// ============================================================  
// 6. DEVICE ID  
// ============================================================  

window.getDeviceId = function () {  
    let deviceId = null;  

    try {  
        deviceId = localStorage.getItem('app_device_id');  

        if (!deviceId) {  
            if (  
                typeof crypto !== 'undefined' &&  
                typeof crypto.randomUUID === 'function'  
            ) {  
                deviceId =  
                    'dev_' + crypto.randomUUID();  

            } else if (  
                typeof crypto !== 'undefined' &&  
                typeof crypto.getRandomValues === 'function'  
            ) {  
                const array = new Uint32Array(4);  

                crypto.getRandomValues(array);  

                deviceId =  
                    'dev_' +  
                    Array.from(  
                        array,  
                        value => value.toString(36)  
                    ).join('');  

            } else {  
                deviceId =  
                    'dev_' +  
                    Math.random().toString(36).substring(2, 15) +  
                    Date.now().toString(36);  
            }  

            localStorage.setItem(  
                'app_device_id',  
                deviceId  
            );  
        }  

        return deviceId;  

    } catch (error) {  
        console.error(  
            '[DEVICE] Unable to read/create device ID:',  
            error  
        );  

        return null;  
    }  
};  

// ============================================================  
// 7. SAFE TOAST & UTILITIES  
// ============================================================  

window.safeShowToast = function (  
    message,  
    type = 'info',  
    duration = 3800  
) {  
    if (typeof window.showToast === 'function') {  
        window.showToast(message, type, duration);  
    } else {  
        console.log(  
            `[${String(type).toUpperCase()}] ${message}`  
        );  

        if (window.ENV?.isDevelopment) {  
            console.warn(  
                `[DEV ALERT]: ${message}`  
            );  
        }  
    }  
};  

window.escapeHtml = function (str) {  
    if (str === null || str === undefined) return '';  

    return String(str)  
        .replace(/&/g, '&amp;')  
        .replace(/</g, '&lt;')  
        .replace(/>/g, '&gt;')  
        .replace(/"/g, '&quot;')  
        .replace(/'/g, '&#039;');  
};  

// ============================================================  
// 8. SENIOR GOLD — ADMIN FLAGS / ROLES ONLY  
// ============================================================  

window.isGoldBadgeActive = function (profile) {  
    if (!profile) return false;  

    const role = (  
        profile.role || ''  
    ).trim().toLowerCase();  

    return (  
        profile.is_admin === true ||  
        profile.is_senior_admin === true ||  
        role === 'admin' ||  
        role === 'senior_admin'  
    );  
};  

window.renderUserBadge = function (profile) {  
    if (window.isGoldBadgeActive(profile)) {  
        const safeName = window.escapeHtml(  
            profile.display_name ||  
            profile.username ||  
            'Senior Gold Member'  
        );  

        return (  
            `<span class="badge badge-gold" ` +  
            `title="${safeName}">🥇 Senior Gold</span>`  
        );  
    }  

    return '';  
};  

window.togglePostReaction = async function (  
    postId,  
    reactionType = 'like'  
) {  
    if (typeof window.handlePostReaction === 'function') {  
        return window.handlePostReaction(  
            postId,  
            reactionType  
        );  
    }  

    console.warn(  
        '[REACTION] Reaction module not loaded yet.'  
    );  

    window.safeShowToast(  
        '⚠️ Reaction စနစ် တင်ယူနေဆဲ ဖြစ်ပါသည်',  
        'warning'  
    );  

    return null;  
};  

// ============================================================  
// 9. AUTH STATE BROADCAST  
// ============================================================  

function broadcastAuthChanged(  
    session,  
    userProfile,  
    eventType  
) {  
    const user = session?.user || null;  

    const forceFeedReload =  
        eventType === 'SIGNED_IN' ||  
        eventType === 'SIGNED_OUT';  

    console.log(  
        '[AUTH BROADCAST]',  
        eventType,  
        user?.id || 'NO USER',  
        'Feed Reload:',  
        forceFeedReload  
    );  

    const detail = {  
        session: session || null,  
        user,  
        profile: userProfile || null,  
        event: eventType,  
        forceFeedReload  
    };  

    window.dispatchEvent(  
        new CustomEvent('app:auth-changed', {  
            detail  
        })  
    );  

    window.dispatchEvent(  
        new CustomEvent('authStateChanged', {  
            detail  
        })  
    );  
}  

// ============================================================  
// 10. PROFILE SYNCHRONIZATION  
// Call only after successful device validation.  
// ============================================================  

window.syncUserProfile = async function (user) {  
    const state = window._state;  

    if (!state) {  
        console.error(  
            '[AUTH] _state is not initialized.'  
        );  

        return null;  
    }  

    if (!user) {  
        state.currentUser = null;  
        state.currentUserId = null;  
        state.currentUserData = null;  
        state.isAdmin = false;  

        try {  
            localStorage.removeItem(LOCAL_KEY_USER);  
            localStorage.removeItem(LOCAL_KEY_PROFILE);  
        } catch (_) {}  

        return null;  
    }  

    const targetUserId = user.id;  

    const isTargetUserCurrent = async () => {  
        if (  
            !targetUserId ||  
            state.currentUserId !== targetUserId ||  
            state.currentUser?.id !== targetUserId ||  
            window._intentionalDeviceLogout === true  
        ) {  
            return false;  
        }  

        try {  
            const client = window.supabaseClient;  

            if (!client?.auth?.getSession) {  
                return false;  
            }  

            const { data, error } =  
                await client.auth.getSession();  

            if (error || !data?.session?.user?.id) {  
                return false;  
            }  

            return (  
                data.session.user.id === targetUserId &&  
                state.currentUserId === targetUserId &&  
                state.currentUser?.id === targetUserId &&  
                window._intentionalDeviceLogout !== true  
            );  

        } catch (error) {  
            console.warn(  
                '[AUTH] Profile session verification failed:',  
                error  
            );  

            return false;  
        }  
    };  

    if (  
        state.currentUserId !== targetUserId ||  
        state.currentUser?.id !== targetUserId ||  
        window._intentionalDeviceLogout === true  
    ) {  
        console.warn(  
            '[AUTH] Ignored profile sync for stale user:',  
            targetUserId  
        );  

        return null;  
    }  

    try {  
        localStorage.setItem(  
            LOCAL_KEY_USER,  
            JSON.stringify(user)  
        );  
    } catch (_) {}  

    const oldProfile =  
        state.currentUserData?.id === targetUserId  
            ? state.currentUserData  
            : null;  

    const fallbackProfile = {  
        id: targetUserId,  

        display_name:  
            oldProfile?.display_name || null,  

        username:  
            oldProfile?.username || null,  

        avatar_url:  
            oldProfile?.avatar_url || null,  

        profile_url:  
            oldProfile?.profile_url || null,  

        is_crown:  
            oldProfile?.is_crown === true,  

        is_gold:  
            oldProfile?.is_gold === true,  

        has_badge:  
            oldProfile?.has_badge === true,  

        followers_count:  
            Number(oldProfile?.followers_count || 0),  

        following_count:  
            Number(oldProfile?.following_count || 0),  

        badge_started_at:  
            oldProfile?.badge_started_at || null,  

        badge_expires_at:  
            oldProfile?.badge_expires_at || null,  

        // Fail closed: never inherit admin privileges  
        // from cached profile data.  
        is_admin: false,  
        is_senior_admin: false,  
        role: null  
    };  

    state.currentUserData = fallbackProfile;  
    state.isAdmin = false;  

    let safeProfile = fallbackProfile;  

    try {  
        if (!window.supabaseClient) {  
            console.warn(  
                '[AUTH] Supabase client unavailable.'  
            );  

            return safeProfile;  
        }  

        const { data, error } =  
            await window.supabaseClient.rpc(  
                'get_public_profile',  
                { p_user_id: targetUserId }  
            );  

        if (!(await isTargetUserCurrent())) {  
            console.warn(  
                '[AUTH] Discarded stale profile response:',  
                targetUserId  
            );  

            return null;  
        }  

        if (error) {  
            console.error(  
                '[AUTH] get_public_profile failed:',  
                error  
            );  

            return safeProfile;  
        }  

        const profile =  
            Array.isArray(data) ? data[0] : data;  

        if (profile) {  
            safeProfile = {  
                id: profile.id || targetUserId,  

                display_name:  
                    profile.display_name || null,  

                username:  
                    profile.username || null,  

                avatar_url:  
                    profile.avatar_url || null,  

                profile_url:  
                    profile.profile_url || null,  

                is_crown:  
                    profile.is_crown === true,  

                is_gold:  
                    profile.is_gold === true,  

                has_badge:  
                    profile.has_badge === true,  

                followers_count:  
                    Number(profile.followers_count || 0),  

                following_count:  
                    Number(profile.following_count || 0),  

                badge_started_at:  
                    profile.badge_started_at || null,  

                badge_expires_at:  
                    profile.badge_expires_at || null,  

                is_admin:  
                    profile.is_admin === true,  

                is_senior_admin:  
                    profile.is_senior_admin === true,  

                role:  
                    profile.role || null  
            };  
        }  

    } catch (error) {  
        console.error(  
            '[AUTH] Public profile loading failed:',  
            error  
        );  

        safeProfile = fallbackProfile;  
    }  

    if (!(await isTargetUserCurrent())) {  
        console.warn(  
            '[AUTH] Prevented stale profile state update:',  
            targetUserId  
        );  

        return null;  
    }  

    state.currentUserData = safeProfile;  

    const role = (  
        safeProfile.role || ''  
    ).trim().toLowerCase();  

    state.isAdmin =  
        safeProfile.is_admin === true ||  
        safeProfile.is_senior_admin === true ||  
        role === 'admin' ||  
        role === 'senior_admin';  

    try {  
        localStorage.setItem(  
            LOCAL_KEY_PROFILE,  
            JSON.stringify(safeProfile)  
        );  
    } catch (_) {}  

    return safeProfile;  
};  

// ============================================================  
// 11. SUPABASE INITIALIZATION  
// ============================================================  

if (  
    typeof supabase === 'undefined' ||  
    typeof supabase.createClient !== 'function'  
) {  
    console.error(  
        '[CONFIG] Supabase SDK not loaded.'  
    );  

    window.safeShowToast(  
        '⚠️ Supabase SDK မတင်ဆောင်ရသေးပါ။',  
        'error'  
    );  

    window._state.isAuthChecking = false;  
    window.resolveAuthReady();  

} else if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {  
    console.error(  
        '[CONFIG] Supabase credentials are missing.'  
    );  

    window.safeShowToast(  
        '⚠️ စနစ်ဖွဲ့စည်းပုံ အမှားအယွင်းရှိနေပါသည်။',  
        'error'  
    );  

    window._state.isAuthChecking = false;  
    window.resolveAuthReady();  

} else {  
    try {  
        window.supabaseClient = supabase.createClient(  
            SUPABASE_URL,  
            SUPABASE_ANON_KEY,  
            {  
                auth: {  
                    persistSession: true,  
                    autoRefreshToken: true,  
                    detectSessionInUrl: true,  
                    storage: window.localStorage  
                },  

                rest: {  
                    returning: 'minimal'  
                }  
            }  
        );  

        console.log(  
            '[CONFIG] Supabase client initialized.'  
        );  

        // ========================================================  
        // 12. PROFILE FETCH LOCK  
        // ========================================================  

        let profileFetchPromise = null;  
        let profileFetchUserId = null;  

        async function getProfileOnce(user) {  
            if (!user?.id) return null;  

            if (  
                profileFetchPromise &&  
                profileFetchUserId === user.id  
            ) {  
                return await profileFetchPromise;  
            }  

            const targetUserId = user.id;  

            const currentPromise =  
                Promise.resolve().then(() =>  
                    window.syncUserProfile(user)  
                );  

            profileFetchUserId = targetUserId;  
            profileFetchPromise = currentPromise;  

            try {  
                return await currentPromise;  

            } finally {  
                if (  
                    profileFetchPromise === currentPromise  
                ) {  
                    profileFetchPromise = null;  
                    profileFetchUserId = null;  
                }  
            }  
        }  

        // ========================================================  
        // 13. ENSURE LIVE SESSION  
        // ========================================================  

        async function ensureLiveSession(session) {  
            let liveSession = session;  

            try {  
                const { data, error } =  
                    await window.supabaseClient.auth.getSession();  

                if (error) throw error;  

                if (data?.session) {  
                    liveSession = data.session;  
                }  

                if (!liveSession?.access_token) {  
                    return null;  
                }  

                const expiresAt = Number(  
                    liveSession.expires_at || 0  
                );  

                const now = Math.floor(  
                    Date.now() / 1000  
                );  

                if (  
                    expiresAt &&  
                    expiresAt - now < 60  
                ) {  
                    console.log(  
                        '[AUTH] Refreshing near-expiry session.'  
                    );  

                    const {  
                        data: refreshed,  
                        error: refreshError  
                    } = await window.supabaseClient.auth.refreshSession();  

                    if (refreshError) {  
                        console.error(  
                            '[AUTH] Session refresh failed:',  
                            refreshError  
                        );  

                        return null;  
                    }  

                    if (  
                        !refreshed?.session?.access_token  
                    ) {  
                        console.error(  
                            '[AUTH] Refresh returned no valid session.'  
                        );  

                        return null;  
                    }  

                    liveSession = refreshed.session;  
                }  

                return liveSession;  

            } catch (error) {  
                console.error(  
                    '[AUTH] ensureLiveSession failed:',  
                    error  
                );  

                return null;  
            }  
        }  

        // ========================================================  
        // 13A. VERIFY AUTH SESSION AFTER ASYNC OPERATIONS  
        // ========================================================  

        async function isAuthSessionCurrent(userId) {  
            if (  
                !userId ||  
                window._intentionalDeviceLogout === true  
            ) {  
                return false;  
            }  

            try {  
                const { data, error } =  
                    await window.supabaseClient.auth.getSession();  

                if (error) return false;  

                return (  
                    window._intentionalDeviceLogout !== true &&  
                    data?.session?.user?.id === userId  
                );  

            } catch (error) {  
                console.warn(  
                    '[AUTH] Session recheck failed:',  
                    error  
                );  

                return false;  
            }  
        }  

        // ========================================================  
        // 14. ACTIVE DEVICE VALIDATION  
        //  
        // true  = confirmed active  
        // false = confirmed inactive  
        // null  = unknown / RPC error / invalid response  
        // ========================================================  

        async function isCurrentDeviceActive() {  
            try {  
                const deviceId = window.getDeviceId();  

                if (  
                    !deviceId ||  
                    !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)  
                ) {  
                    console.warn(  
                        '[DEVICE] Device ID unavailable or invalid.'  
                    );  

                    return null;  
                }  

                const { data, error } =  
                    await window.supabaseClient.rpc(  
                        'is_current_device_active',  
                        { p_device_id: deviceId }  
                    );  

                if (error) {  
                    console.error(  
                        '[DEVICE] Active device RPC failed:',  
                        error  
                    );  

                    return null;  
                }  

                if (data === true) return true;  
                if (data === false) return false;  

                console.warn(  
                    '[DEVICE] RPC returned an unknown status:',  
                    data  
                );  

                return null;  

            } catch (error) {  
                console.error(  
                    '[DEVICE] Active device validation error:',  
                    error  
                );  

                return null;  
            }  
        }  

        // ========================================================  
        // 14A. REALTIME DEVICE STATUS LISTENER  
        // ========================================================  

        let deviceRealtimeChannel = null;  
        let deviceRealtimeKey = null;  
        let deviceRealtimeGeneration = 0;  

        async function removeCurrentDeviceRealtimeChannel() {  
            const channel = deviceRealtimeChannel;  

            deviceRealtimeChannel = null;  
            deviceRealtimeKey = null;  

            if (!channel) return;  

            try {  
                await window.supabaseClient.removeChannel(  
                    channel  
                );  

                console.log(  
                    '[DEVICE REALTIME] Listener stopped.'  
                );  

            } catch (error) {  
                console.warn(  
                    '[DEVICE REALTIME] Stop failed:',  
                    error  
                );  
            }  
        }  

        async function stopDeviceRealtimeListener() {  
            deviceRealtimeGeneration++;  

            await removeCurrentDeviceRealtimeChannel();  
        }  

        window.stopDeviceRealtimeListener =  
            stopDeviceRealtimeListener;  

        async function startDeviceRealtimeListener(userId) {  
            const deviceId = window.getDeviceId();  

            if (  
                !userId ||  
                !deviceId ||  
                window._intentionalDeviceLogout === true  
            ) {  
                return;  
            }  

            const listenerKey =  
                userId + ':' + deviceId;  

            if (  
                deviceRealtimeChannel &&  
                deviceRealtimeKey === listenerKey  
            ) {  
                return;  
            }  

            const generation =  
                ++deviceRealtimeGeneration;  

            await removeCurrentDeviceRealtimeChannel();  

            if (  
                generation !== deviceRealtimeGeneration  
            ) {  
                return;  
            }  

            if (  
                window._intentionalDeviceLogout === true ||  
                window._state.currentUserId !== userId  
            ) {  
                return;  
            }  

            const sessionCurrent =  
                await isAuthSessionCurrent(userId);  

            if (  
                generation !== deviceRealtimeGeneration ||  
                !sessionCurrent  
            ) {  
                return;  
            }  

            const channel = window.supabaseClient  
                .channel('device-status-' + listenerKey)  
                .on(  
                    'postgres_changes',  
                    {  
                        event: 'UPDATE',  
                        schema: 'public',  
                        table: 'devices',  
                        filter: 'user_id=eq.' + userId  
                    },  
                    async (payload) => {  
                        try {  
                            if (  
                                generation !== deviceRealtimeGeneration ||  
                                window._intentionalDeviceLogout === true  
                            ) {  
                                return;  
                            }  

                            const updatedDevice =  
                                payload?.new;  

                            if (  
                                updatedDevice?.device_id !== deviceId  
                            ) {  
                                return;  
                            }  

                            if (  
                                updatedDevice.is_active !== false &&  
                                updatedDevice.is_banned !== true  
                            ) {  
                                return;  
                            }  

                            if (  
                                window._state.currentUserId !== userId  
                            ) {  
                                return;  
                            }  

                            console.warn(  
                                '[DEVICE REALTIME] Current device status changed.'  
                            );  

                            const active =  
                                await isCurrentDeviceActive();  

                            if (  
                                generation !== deviceRealtimeGeneration ||  
                                window._intentionalDeviceLogout === true ||  
                                window._state.currentUserId !== userId  
                            ) {  
                                return;  
                            }  

                            const stillCurrent =  
                                await isAuthSessionCurrent(userId);  

                            if (  
                                generation !== deviceRealtimeGeneration ||  
                                !stillCurrent  
                            ) {  
                                return;  
                            }  

                            if (active === null) {  
                                console.warn(  
                                    '[DEVICE REALTIME] Verification unavailable; logout skipped.'  
                                );  

                                return;  
                            }  

                            if (active === false) {  
                                await rejectInactiveDeviceSession(  
                                    'REALTIME: current device is no longer active.'  
                                );  
                            }  

                        } catch (error) {  
                            console.error(  
                                '[DEVICE REALTIME] Event processing failed:',  
                                error  
                            );  
                        }  
                    }  
                );  

            if (  
                generation !== deviceRealtimeGeneration ||  
                window._intentionalDeviceLogout === true ||  
                window._state.currentUserId !== userId  
            ) {  
                try {  
                    await window.supabaseClient.removeChannel(  
                        channel  
                    );  
                } catch (_) {}  

                return;  
            }  

            deviceRealtimeChannel = channel;  
            deviceRealtimeKey = listenerKey;  

            channel.subscribe((status, error) => {  
                if (  
                    generation !== deviceRealtimeGeneration ||  
                    deviceRealtimeChannel !== channel  
                ) {  
                    return;  
                }  

                console.log(  
                    '[DEVICE REALTIME] Subscription status:',  
                    status  
                );  

                if (error) {  
                    console.warn(  
                        '[DEVICE REALTIME] Subscription error:',  
                        error  
                    );  
                }  
            });  
        }  

        // ========================================================  
        // 15. REJECT NON-ACTIVE DEVICE SESSION  
        // ========================================================  

        let deviceRejectInProgress = false;  

        async function rejectInactiveDeviceSession(reason) {  
            if (deviceRejectInProgress) {  
                console.warn(  
                    '[DEVICE] Rejection already in progress.'  
                );  

                return false;  
            }  

            deviceRejectInProgress = true;  

            console.warn(  
                '[DEVICE] Session rejected:',  
                reason  
            );  

            window._intentionalDeviceLogout = true;  

            // Invalidate pending device validation retries.  
            pendingValidationGeneration++;  
            clearPendingValidationTimer();  

            await stopDeviceRealtimeListener();  

            const state = window._state;  

            state.currentUser = null;  
            state.currentUserId = null;  
            state.currentUserData = null;  
            state.isAdmin = false;  
            state.isAuthChecking = false;  

            try {  
                localStorage.removeItem(LOCAL_KEY_USER);  
                localStorage.removeItem(LOCAL_KEY_PROFILE);  
            } catch (error) {  
                console.warn(  
                    '[DEVICE] Local cache cleanup failed:',  
                    error  
                );  
            }  

            window.resolveAuthReady();  

            try {  
                const { error } =  
                    await window.supabaseClient.auth.signOut({  
                        scope: 'local'  
                    });  

                if (error) {  
                    console.error(  
                        '[DEVICE] Local sign-out returned an error:',  
                        error  
                    );  

                    deviceRejectInProgress = false;  
                    return false;  
                }  

                const {  
                    data,  
                    error: sessionError  
                } = await window.supabaseClient.auth.getSession();  

                if (sessionError) {  
                    console.error(  
                        '[DEVICE] Session verification failed:',  
                        sessionError  
                    );  

                    deviceRejectInProgress = false;  
                    return false;  
                }  

                if (data?.session) {  
                    console.error(  
                        '[DEVICE] CRITICAL: Session remains after local sign-out.'  
                    );  

                    deviceRejectInProgress = false;  
                    return false;  
                }  

                console.log(  
                    '[DEVICE] Rejected session cleared successfully.'  
                );  

                broadcastAuthChanged(  
                    null,  
                    null,  
                    'SIGNED_OUT'  
                );  

                deviceRejectInProgress = false;  
                return true;  

            } catch (error) {  
                console.error(  
                    '[DEVICE] Local sign-out failed:',  
                    error  
                );  

                deviceRejectInProgress = false;  
                return false;  
            }  
        }  

        // ========================================================  
        // 16. AUTH ACCEPTANCE & PENDING VALIDATION  
        // ========================================================  

        const rejectedSignInUserIds = new Set();  

        function getSessionIdentity(session) {  
            const userId = session?.user?.id || null;  
            const deviceId = window.getDeviceId();  
            const accessToken = session?.access_token || null;  

            if (!userId || !deviceId || !accessToken) {  
                return null;  
            }  

            return {  
                userId,  
                deviceId,  
                accessToken  
            };  
        }  

        async function isPendingIdentityCurrent(record) {  
            if (!record) return false;  

            if (  
                window._intentionalDeviceLogout === true ||  
                window.getDeviceId() !== record.deviceId  
            ) {  
                return false;  
            }  

            try {  
                const { data, error } =  
                    await window.supabaseClient.auth.getSession();  

                if (error) return false;  

                const liveSession = data?.session;  

                return (  
                    liveSession?.user?.id === record.userId &&  
                    liveSession?.access_token === record.accessToken &&  
                    window.getDeviceId() === record.deviceId &&  
                    window._intentionalDeviceLogout !== true  
                );  
            } catch (error) {  
                console.warn(  
                    '[DEVICE] Session identity verification failed:',  
                    error  
                );  

                return false;  
            }  
        }  

        let acceptedDeviceRetryTimer = null;  
        let acceptedDeviceRetryGeneration = 0;  

        function clearAcceptedDeviceRetry() {  
            acceptedDeviceRetryGeneration++;  

            if (acceptedDeviceRetryTimer !== null) {  
                clearTimeout(acceptedDeviceRetryTimer);  
                acceptedDeviceRetryTimer = null;  
            }  
        }  

        function scheduleAcceptedDeviceRecheck(  
            session,  
            attempt = 0  
        ) {  
            const identity = getSessionIdentity(session);  

            if (!identity) return;  

            const delays = [  
                2000,  
                5000,  
                10000,  
                20000,  
                30000  
            ];  

            clearAcceptedDeviceRetry();  

            const generation =  
                acceptedDeviceRetryGeneration;  

            if (attempt >= delays.length) {  
                console.warn(  
                    '[DEVICE] Accepted-session retry limit reached.'  
                );  
                return;  
            }  

            acceptedDeviceRetryTimer = setTimeout(  
                async () => {  
                    acceptedDeviceRetryTimer = null;  

                    if (  
                        generation !== acceptedDeviceRetryGeneration  
                    ) {  
                        return;  
                    }  

                    const state = window._state;  

                    if (  
                        window._intentionalDeviceLogout === true ||  
                        state.currentUserId !== identity.userId ||  
                        state.currentUser?.id !== identity.userId  
                    ) {  
                        return;  
                    }  

                    const identityCurrent =  
                        await isPendingIdentityCurrent(identity);  

                    if (  
                        !identityCurrent ||  
                        generation !== acceptedDeviceRetryGeneration  
                    ) {  
                        return;  
                    }  

                    const active =  
                        await isCurrentDeviceActive();  

                    if (  
                        generation !== acceptedDeviceRetryGeneration  
                    ) {  
                        return;  
                    }  

                    const stillCurrent =  
                        await isPendingIdentityCurrent(identity);  

                    if (!stillCurrent) return;  

                    if (active === false) {  
                        await rejectInactiveDeviceSession(  
                            'ACCEPTED SESSION RETRY: device confirmed inactive.'  
                        );  
                        return;  
                    }  

                    if (active === null) {  
                        scheduleAcceptedDeviceRecheck(  
                            session,  
                            attempt + 1  
                        );  
                        return;  
                    }  

                    console.log(  
                        '[DEVICE] Accepted session recheck passed:',  
                        identity.userId  
                    );  
                },  
                delays[attempt]  
            );  
        }  

        let pendingValidationGeneration = 0;  
        let pendingValidationTimer = null;  
        let pendingValidationRecord = null;  
        let pendingValidationAttempts = 0;  
        let pendingValidationPromise = null;  

        const PENDING_RETRY_DELAYS = [  
            2000,  
            5000,  
            10000,  
            20000,  
            30000  
        ];  

        function clearPendingValidationTimer() {  
            if (pendingValidationTimer !== null) {  
                clearTimeout(pendingValidationTimer);  
                pendingValidationTimer = null;  
            }  
        }  

        function clearPendingValidation() {  
            pendingValidationGeneration++;  

            clearPendingValidationTimer();  
            clearAcceptedDeviceRetry();  

            pendingValidationRecord = null;  
            pendingValidationAttempts = 0;  
            pendingValidationPromise = null;  
        }  

        function setAppGuestState() {  
            const state = window._state;  

            state.currentUser = null;  
            state.currentUserId = null;  
            state.currentUserData = null;  
            state.isAdmin = false;  
            state.isAuthChecking = false;  

            try {  
                localStorage.removeItem(LOCAL_KEY_USER);  
                localStorage.removeItem(LOCAL_KEY_PROFILE);  
            } catch (_) {}  
        }  

        async function acceptValidatedSession(  
            session,  
            eventType,  
            generation  
        ) {  
            const user = session?.user || null;  

            if (!user?.id) return false;  

            if (  
                generation !== undefined &&  
                generation !== pendingValidationGeneration  
            ) {  
                return false;  
            }  

            if (  
                window._intentionalDeviceLogout === true ||  
                rejectedSignInUserIds.has(user.id)  
            ) {  
                return false;  
            }  

            const current =  
                await isAuthSessionCurrent(user.id);  

            if (!current) return false;  

            const state = window._state;  

            // Only accept after device validation returned true.  
            state.currentUser = user;  
            state.currentUserId = user.id;  
            state.currentUserData = null;  
            state.isAdmin = false;  

            await startDeviceRealtimeListener(user.id);  

            if (  
                window._intentionalDeviceLogout === true ||  
                state.currentUserId !== user.id  
            ) {  
                return false;  
            }  

            const stillCurrent =  
                await isAuthSessionCurrent(user.id);  

            if (!stillCurrent) return false;  

            let profile = null;  

            try {  
                profile = await getProfileOnce(user);  
            } catch (error) {  
                console.error(  
                    '[AUTH] Profile synchronization failed:',  
                    error  
                );  
            }  

            const afterProfile =  
                await isAuthSessionCurrent(user.id);  

            if (  
                !afterProfile ||  
                state.currentUserId !== user.id ||  
                window._intentionalDeviceLogout === true  
            ) {  
                return false;  
            }  

            state.currentUser = user;  
            state.currentUserId = user.id;  
            state.currentUserData =  
                profile || state.currentUserData || null;  

            state.isAuthChecking = false;  

            window.resolveAuthReady();  

            clearPendingValidation();  

            broadcastAuthChanged(  
                session,  
                state.currentUserData,  
                eventType  
            );  

            console.log(  
                '[AUTH] User accepted after device validation:',  
                user.id  
            );  

            return true;  
        }  

        async function runPendingDeviceValidation(  
            generation,  
            reason  
        ) {  
            if (  
                generation !== pendingValidationGeneration ||  
                !pendingValidationRecord ||  
                window._intentionalDeviceLogout === true  
            ) {  
                return;  
            }  

            if (pendingValidationPromise) {  
                return pendingValidationPromise;  
            }  

            const record = pendingValidationRecord;  

            const currentPromise = (async () => {  
                try {  
                    const {  
                        data,  
                        error  
                    } = await window.supabaseClient.auth.getSession();  

                    if (  
                        generation !== pendingValidationGeneration  
                    ) {  
                        return;  
                    }  

                    if (error) {  
                        throw error;  
                    }  

                    const latestSession =  
                        data?.session || null;  

                    if (  
                        !latestSession?.user?.id ||  
                        latestSession.user.id !== record.userId ||  
                        latestSession.access_token !== record.accessToken ||  
                        window.getDeviceId() !== record.deviceId  
                    ) {  
                        console.warn(  
                            '[DEVICE PENDING] Pending session identity changed.'  
                        );  

                        clearPendingValidation();  
                        return;  
                    }  

                    const deviceActive =  
                        await isCurrentDeviceActive();  

                    if (  
                        generation !== pendingValidationGeneration ||  
                        window._intentionalDeviceLogout === true  
                    ) {  
                        return;  
                    }  

                    const stillCurrent =  
                        await isPendingIdentityCurrent(record);  

                    if (!stillCurrent) {  
                        clearPendingValidation();  
                        return;  
                    }  

                    if (deviceActive === false) {  
                        clearPendingValidation();  

                        await rejectInactiveDeviceSession(  
                            'PENDING VALIDATION: device is confirmed inactive.'  
                        );  

                        return;  
                    }  

                    if (deviceActive === true) {  
                        console.log(  
                            '[DEVICE PENDING] Validation passed:',  
                            reason  
                        );  

                        await acceptValidatedSession(  
                            latestSession,  
                            record.eventType,  
                            generation  
                        );  

                        return;  
                    }  

                    // null = unknown. Never accept and never logout.  
                    console.warn(  
                        '[DEVICE PENDING] Validation unavailable:',  
                        reason  
                    );  

                    schedulePendingValidation(generation);  

                } catch (error) {  
                    console.warn(  
                        '[DEVICE PENDING] Retry failed:',  
                        error  
                    );  

                    if (  
                        generation === pendingValidationGeneration  
                    ) {  
                        schedulePendingValidation(generation);  
                    }  

                } finally {  
                    if (  
                        pendingValidationPromise === currentPromise  
                    ) {  
                        pendingValidationPromise = null;  
                    }  
                }  
            })();  

            pendingValidationPromise = currentPromise;  

            return currentPromise;  
        }  

        function schedulePendingValidation(generation) {  
            if (  
                generation !== pendingValidationGeneration ||  
                !pendingValidationRecord ||  
                window._intentionalDeviceLogout === true  
            ) {  
                return;  
            }  

            clearPendingValidationTimer();  

            if (  
                pendingValidationAttempts >=  
                PENDING_RETRY_DELAYS.length  
            ) {  
                console.warn(  
                    '[DEVICE PENDING] Automatic retry limit reached. Waiting for foreground or network event.'  
                );  

                return;  
            }  

            const delay =  
                PENDING_RETRY_DELAYS[  
                    pendingValidationAttempts  
                ];  

            pendingValidationAttempts++;  

            pendingValidationTimer = setTimeout(() => {  
                pendingValidationTimer = null;  

                runPendingDeviceValidation(  
                    generation,  
                    'RETRY_' + pendingValidationAttempts  
                );  

            }, delay);  
        }  

        function beginPendingDeviceValidation(  
            session,  
            eventType  
        ) {  
            const identity = getSessionIdentity(session);  

            if (!identity) {  
                console.warn(  
                    '[DEVICE PENDING] Cannot create pending record: session identity is incomplete.'  
                );  
                return;  
            }  

            clearPendingValidation();  

            const generation =  
                pendingValidationGeneration;  

            pendingValidationRecord = {  
                ...identity,  
                eventType,  
                startedAt: Date.now()  
            };  

            setAppGuestState();  

            window.resolveAuthReady();  

            console.warn(  
                '[DEVICE PENDING] Session pending device validation:',  
                identity.userId,  
                identity.deviceId  
            );  

            schedulePendingValidation(generation);  
        }  

        async function validateAndAcceptSession(  
            session,  
            eventType  
        ) {  
            const user = session?.user || null;  

            if (!user?.id) return false;  

            const sessionCurrent =  
                await isAuthSessionCurrent(user.id);  

            if (!sessionCurrent) {  
                console.warn(  
                    '[AUTH] Session changed before device validation.'  
                );  

                return false;  
            }  

            const deviceActive =  
                await isCurrentDeviceActive();  

            const stillCurrent =  
                await isAuthSessionCurrent(user.id);  

            if (!stillCurrent) {  
                console.warn(  
                    '[AUTH] Session changed during device validation.'  
                );  

                return false;  
            }  

            if (deviceActive === false) {  
                await rejectInactiveDeviceSession(  
                    eventType + ': device is no longer active.'  
                );  

                return false;  
            }  

            if (deviceActive === null) {  
                beginPendingDeviceValidation(  
                    session,  
                    eventType  
                );  

                return false;  
            }  

            clearPendingValidation();  

            return await acceptValidatedSession(  
                session,  
                eventType  
            );  
        }  

        // ========================================================  
        // 17. PROCESS ONE AUTH EVENT  
        // ========================================================  

        async function processAuthEvent(  
            event,  
            session,  
            claimGate  
        ) {  
            const state = window._state;  
            const user = session?.user || null;  

            function finishInitialAuthCheck() {  
                state.isAuthChecking = false;  
                window.resolveAuthReady();  
            }  

            // ------------------------------------------------  
            // 1. NO SESSION / SIGNED_OUT  
            // ------------------------------------------------  

            if (!user) {  
                await stopDeviceRealtimeListener();  

                let latestSession = null;  
                let sessionCheckFailed = false;  

                try {  
                    const {  
                        data,  
                        error  
                    } = await window.supabaseClient.auth.getSession();  

                    if (error) {  
                        sessionCheckFailed = true;  
                    } else {  
                        latestSession =  
                            data?.session || null;  
                    }  

                } catch (error) {  
                    sessionCheckFailed = true;  

                    console.warn(  
                        '[AUTH] SIGNED_OUT session verification failed:',  
                        error  
                    );  
                }  

                if (sessionCheckFailed) {  
                    console.warn(  
                        '[AUTH] SIGNED_OUT cleanup skipped: current session is unknown.'  
                    );  

                    return;  
                }  

                if (latestSession?.user?.id) {  
                    console.warn(  
                        '[AUTH] Stale SIGNED_OUT event ignored. A newer session exists.'  
                    );  

                    return;  
                }  

                clearPendingValidation();  

                window._intentionalDeviceLogout = false;  

                setAppGuestState();  

                finishInitialAuthCheck();  

                broadcastAuthChanged(  
                    null,  
                    null,  
                    event  
                );  

                return;  
            }  

            // ------------------------------------------------  
            // 2. SIGNED_IN MUST PASS DEVICE CLAIM GATE  
            // ------------------------------------------------  

            if (event === 'SIGNED_IN') {  
                let claimAllowed = false;  

                if (  
                    !claimGate ||  
                    !claimGate.promise ||  
                    typeof claimGate.promise.then !== 'function'  
                ) {  
                    rejectedSignInUserIds.add(user.id);  

                    console.error(  
                        '[AUTH] SIGNED_IN rejected: missing device claim gate.'  
                    );  

                    await rejectInactiveDeviceSession(  
                        'SIGNED_IN: device claim gate is missing.'  
                    );  

                    return;  
                }  

                try {  
                    claimAllowed = await claimGate.promise;  

                } catch (error) {  
                    console.error(  
                        '[AUTH] Device claim gate failed:',  
                        error  
                    );  

                    claimAllowed = false;  

                } finally {  
                    if (  
                        window._activeDeviceClaimGate === claimGate  
                    ) {  
                        window._activeDeviceClaimGate = null;  
                    }  
                }  

                if (claimAllowed !== true) {  
                    rejectedSignInUserIds.add(user.id);  

                    console.warn(  
                        '[AUTH] SIGNED_IN rejected: device claim failed.'  
                    );  

                    await rejectInactiveDeviceSession(  
                        'SIGNED_IN: device claim failed.'  
                    );  

                    return;  
                }  

                rejectedSignInUserIds.delete(user.id);  

                console.log(  
                    '[AUTH] SIGNED_IN device claim gate passed.'  
                );  
            }  

            // ------------------------------------------------  
            // 3. BLOCK REJECTED SIGN-IN FOLLOW-UP EVENTS  
            // ------------------------------------------------  

            if (rejectedSignInUserIds.has(user.id)) {  
                console.warn(  
                    '[AUTH] Event ignored for rejected sign-in:',  
                    event,  
                    user.id  
                );  

                return;  
            }  

            // ------------------------------------------------  
            // 4. TOKEN_REFRESHED  
            // ------------------------------------------------  

            if (event === 'TOKEN_REFRESHED') {  
                const deviceActive =  
                    await isCurrentDeviceActive();  

                const sessionCurrent =  
                    await isAuthSessionCurrent(user.id);  

                if (!sessionCurrent) {  
                    console.warn(  
                        '[AUTH] Stale TOKEN_REFRESHED event ignored.'  
                    );  
                    return;  
                }  

                if (deviceActive === false) {  
                    await rejectInactiveDeviceSession(  
                        'TOKEN_REFRESHED: device is no longer active.'  
                    );  
                    return;  
                }  

                if (deviceActive === null) {  
                    if (  
                        state.currentUserId === user.id &&  
                        state.currentUser?.id === user.id  
                    ) {  
                        console.warn(  
                            '[DEVICE] TOKEN_REFRESHED RPC unavailable; existing accepted state preserved.'  
                        );  

                        // Do not call beginPendingDeviceValidation().  
                        // It clears the accepted profile/admin state.  
                        scheduleAcceptedDeviceRecheck(session);  
                        return;  
                    }  

                    // A session not yet accepted remains pending.  
                    beginPendingDeviceValidation(  
                        session,  
                        'TOKEN_REFRESHED'  
                    );  
                    return;  
                }  

                clearAcceptedDeviceRetry();  

                if (  
                    state.currentUserId !== user.id ||  
                    state.currentUser?.id !== user.id  
                ) {  
                    await acceptValidatedSession(  
                        session,  
                        'TOKEN_REFRESHED'  
                    );  
                } else {  
                    state.currentUser = user;  
                    state.currentUserId = user.id;  
                }  

                return;  
            }  

            // ------------------------------------------------  
            // 5. INITIAL_SESSION  
            // ------------------------------------------------  

            if (event === 'INITIAL_SESSION') {  
                console.log(  
                    '[AUTH] INITIAL_SESSION: validating live session.'  
                );  

                const liveSession =  
                    await ensureLiveSession(session);  

                if (  
                    !liveSession?.user?.id ||  
                    !liveSession?.access_token  
                ) {  
                    let latestSession = null;  
                    let sessionCheckFailed = false;  

                    try {  
                        const {  
                            data,  
                            error  
                        } = await window.supabaseClient.auth.getSession();  

                        if (error) {  
                            sessionCheckFailed = true;  
                        } else {  
                            latestSession =  
                                data?.session || null;  
                        }  

                    } catch (error) {  
                        sessionCheckFailed = true;  

                        console.warn(  
                            '[AUTH] INITIAL_SESSION verification failed:',  
                            error  
                        );  
                    }  

                    if (sessionCheckFailed) {  
                        finishInitialAuthCheck();  
                        return;  
                    }  

                    if (latestSession?.user?.id) {  
                        console.warn(  
                            '[AUTH] INITIAL_SESSION is stale. A newer session exists.'  
                        );  

                        finishInitialAuthCheck();  
                        return;  
                    }  

                    await stopDeviceRealtimeListener();  

                    clearPendingValidation();  

                    window._intentionalDeviceLogout = false;  

                    setAppGuestState();  

                    finishInitialAuthCheck();  

                    broadcastAuthChanged(  
                        null,  
                        null,  
                        'SIGNED_OUT'  
                    );  

                    return;  
                }  

                if (  
                    !user?.id ||  
                    liveSession.user.id !== user.id  
                ) {  
                    console.warn(  
                        '[AUTH] INITIAL_SESSION identity mismatch. Ignoring stale event.',  
                        {  
                            eventUserId: user?.id || null,  
                            liveUserId: liveSession.user.id  
                        }  
                    );  

                    finishInitialAuthCheck();  
                    return;  
                }  

                await validateAndAcceptSession(  
                    liveSession,  
                    'INITIAL_SESSION'  
                );  

                finishInitialAuthCheck();  
                return;  
            }  

            // ------------------------------------------------  
            // 6. SIGNED_IN / USER_UPDATED / OTHER AUTH EVENTS  
            // ------------------------------------------------  

            await validateAndAcceptSession(  
                session,  
                event  
            );  
        }  

        // ========================================================  
        // 18. AUTH EVENT QUEUE  
        // ========================================================  

        let authEventQueue = [];  
        let isProcessingAuthEvents = false;  

        async function processNextAuthEvent() {  
            if (isProcessingAuthEvents) return;  

            isProcessingAuthEvents = true;  

            try {  
                while (authEventQueue.length > 0) {  
                    const nextEvent =  
                        authEventQueue.shift();  

                    if (!nextEvent) continue;  

                    try {  
                        await processAuthEvent(  
                            nextEvent.event,  
                            nextEvent.session,  
                            nextEvent.claimGate  
                        );  

                    } catch (error) {  
                        console.error(  
                            '[AUTH] Event processing error:',  
                            nextEvent.event,  
                            error  
                        );  

                        const failedUserId =  
                            nextEvent.session?.user?.id;  

                        // Never accept a user directly in this  
                        // recovery branch. Device validation must  
                        // still succeed first.  

                        try {  
                            const {  
                                data,  
                                error: sessionError  
                            } = await window.supabaseClient.auth.getSession();  

                            if (sessionError) {  
                                console.warn(  
                                    '[AUTH] Cannot verify session after event error.'  
                                );  

                                continue;  
                            }  

                            const latestSession =  
                                data?.session || null;  

                            if (!latestSession?.user?.id) {  
                                if (  
                                    nextEvent.event === 'INITIAL_SESSION' ||  
                                    nextEvent.event === 'SIGNED_OUT'  
                                ) {  
                                    clearPendingValidation();  
                                    setAppGuestState();  

                                    window.resolveAuthReady();  
                                }  

                                continue;  
                            }  

                            if (  
                                failedUserId &&  
                                latestSession.user.id !== failedUserId  
                            ) {  
                                console.warn(  
                                    '[AUTH] Preserving newer session after stale event error.'  
                                );  

                                continue;  
                            }  

                            // SIGNED_IN recovery must never bypass  
                            // the exact claim gate captured for that event.  
                            if (nextEvent.event === 'SIGNED_IN') {  
                                let claimAllowed = false;  

                                try {  
                                    const gate = nextEvent.claimGate;  

                                    if (  
                                        gate?.promise &&  
                                        typeof gate.promise.then === 'function'  
                                    ) {  
                                        claimAllowed =  
                                            await gate.promise;  
                                    }  
                                } catch (gateError) {  
                                    console.error(  
                                        '[AUTH] SIGNED_IN recovery claim gate failed:',  
                                        gateError  
                                    );  
                                }  

                                if (claimAllowed !== true) {  
                                    if (failedUserId) {  
                                        rejectedSignInUserIds.add(  
                                            failedUserId  
                                        );  
                                    }  

                                    console.error(  
                                        '[AUTH] SIGNED_IN recovery rejected: claim gate not passed.'  
                                    );  

                                    await rejectInactiveDeviceSession(  
                                        'SIGNED_IN recovery: device claim gate failed.'  
                                    );  

                                    continue;  
                                }  
                            }  

                            // Preserve an already accepted session  
                            // if an unrelated auth-event operation failed.  
                            if (  
                                window._state.currentUserId === latestSession.user.id &&  
                                window._state.currentUser?.id === latestSession.user.id  
                            ) {  
                                console.warn(  
                                    '[AUTH] Existing accepted state preserved after event error.'  
                                );  

                                scheduleAcceptedDeviceRecheck(  
                                    latestSession  
                                );  

                                continue;  
                            }  

                            // Keep user unaccepted until a fresh  
                            // device validation succeeds.  
                            beginPendingDeviceValidation(  
                                latestSession,  
                                nextEvent.event  
                            );  

                        } catch (verificationError) {  
                            console.error(  
                                '[AUTH] Recovery verification failed:',  
                                verificationError  
                            );  
                        }  
                    }  
                }  

            } finally {  
                isProcessingAuthEvents = false;  

                if (authEventQueue.length > 0) {  
                    setTimeout(() => {  
                        processNextAuthEvent();  
                    }, 0);  
                }  
            }  
        }  

        // ========================================================  
        // 19. SUPABASE AUTH LISTENER  
        // ========================================================  

        window.supabaseClient.auth.onAuthStateChange(  
            (event, session) => {  
                console.log(  
                    '[AUTH EVENT]',  
                    event,  
                    session?.user?.id || 'NO USER'  
                );  

                authEventQueue.push({  
                    event,  
                    session,  

                    // Capture exact gate at SIGNED_IN event time.  
                    claimGate:  
                        event === 'SIGNED_IN'  
                            ? window._activeDeviceClaimGate  
                            : null  
                });  

                // Process outside Supabase callback.  
                setTimeout(() => {  
                    processNextAuthEvent();  
                }, 0);  
            }  
        );  

        // ========================================================  
        // 20. PENDING VALIDATION RECOVERY EVENTS  
        // ========================================================  

        async function retryPendingDeviceValidation(reason) {  
            if (  
                !pendingValidationRecord ||  
                window._intentionalDeviceLogout === true  
            ) {  
                return;  
            }  

            const generation =  
                pendingValidationGeneration;  

            clearPendingValidationTimer();  

            await runPendingDeviceValidation(  
                generation,  
                reason  
            );  
        }  

        window.addEventListener('online', () => {  
            retryPendingDeviceValidation('NETWORK_ONLINE');  
        });  

        window.addEventListener('focus', () => {  
            retryPendingDeviceValidation('WINDOW_FOCUS');  
        });  

        window.addEventListener('pageshow', () => {  
            retryPendingDeviceValidation('PAGE_SHOW');  
        });  

        document.addEventListener(  
            'visibilitychange',  
            () => {  
                if (  
                    document.visibilityState === 'visible'  
                ) {  
                    retryPendingDeviceValidation(  
                        'VISIBILITY_CHANGE'  
                    );  
                }  
            }  
        );  

        // ========================================================  
        // 21. FOREGROUND ACTIVE DEVICE VALIDATION  
        // ========================================================  

        let foregroundValidationPromise = null;  
        let foregroundValidationKey = null;  

        async function validateDeviceOnForeground(reason) {  
            if (!window._authReadyResolved) return;  

            if (  
                window._intentionalDeviceLogout === true  
            ) {  
                return;  
            }  

            // Pending session is handled separately.  
            if (pendingValidationRecord) {  
                await retryPendingDeviceValidation(  
                    'PENDING_' + reason  
                );  

                return;  
            }  

            const claimGate =  
                window._activeDeviceClaimGate;  

            if (claimGate?.promise) {  
                try {  
                    const claimAllowed =  
                        await claimGate.promise;  

                    if (claimAllowed !== true) return;  

                } catch (_) {  
                    return;  
                }  
            }  

            if (  
                window._intentionalDeviceLogout === true  
            ) {  
                return;  
            }  

            let session = null;  

            try {  
                const {  
                    data,  
                    error  
                } = await window.supabaseClient.auth.getSession();  

                if (error) {  
                    console.warn(  
                        '[DEVICE] Foreground session check failed:',  
                        error  
                    );  

                    return;  
                }  

                session = data?.session || null;  

            } catch (error) {  
                console.error(  
                    '[DEVICE] Foreground session retrieval failed:',  
                    error  
                );  

                return;  
            }  

            if (!session?.user?.id) return;  

            const userId = session.user.id;  
            const deviceId = window.getDeviceId();  

            if (!deviceId) return;  

            const validationKey =  
                userId + ':' + deviceId;  

            // Foreground validation applies only to an  
            // already accepted application session.  
            if (  
                window._state.currentUserId !== userId ||  
                window._state.currentUser?.id !== userId  
            ) {  
                return;  
            }  

            if (  
                foregroundValidationPromise &&  
                foregroundValidationKey === validationKey  
            ) {  
                return await foregroundValidationPromise;  
            }  

            if (foregroundValidationPromise) {  
                try {  
                    await foregroundValidationPromise;  
                } catch (_) {}  

                if (  
                    window._intentionalDeviceLogout === true ||  
                    window._state.currentUserId !== userId ||  
                    window._state.currentUser?.id !== userId  
                ) {  
                    return;  
                }  

                const {  
                    data: latestData,  
                    error: latestError  
                } = await window.supabaseClient.auth.getSession();  

                if (  
                    latestError ||  
                    latestData?.session?.user?.id !== userId  
                ) {  
                    return;  
                }  

                if (foregroundValidationPromise) {  
                    if (  
                        foregroundValidationKey === validationKey  
                    ) {  
                        return await foregroundValidationPromise;  
                    }  

                    return;  
                }  
            }  

            const currentPromise = (async () => {  
                try {  
                    const deviceActive =  
                        await isCurrentDeviceActive();  

                    const sessionCurrent =  
                        await isAuthSessionCurrent(userId);  

                    if (  
                        !sessionCurrent ||  
                        window._state.currentUserId !== userId ||  
                        window._state.currentUser?.id !== userId ||  
                        window._intentionalDeviceLogout === true  
                    ) {  
                        console.warn(  
                            '[DEVICE] Foreground validation ignored: account/session changed.'  
                        );  

                        return;  
                    }  

                    if (deviceActive === null) {  
                        console.warn(  
                            '[DEVICE] Foreground validation skipped: RPC unavailable.',  
                            reason  
                        );  

                        return;  
                    }  

                    if (deviceActive === false) {  
                        console.warn(  
                            '[DEVICE] Foreground validation rejected current device:',  
                            reason  
                        );  

                        await rejectInactiveDeviceSession(  
                            reason + ': device is no longer active.'  
                        );  

                        return;  
                    }  

                    console.log(  
                        '[DEVICE] Foreground validation passed:',  
                        reason  
                    );  

                } catch (error) {  
                    console.error(  
                        '[DEVICE] Foreground validation error:',  
                        error  
                    );  
                }  
            })();  

            foregroundValidationPromise = currentPromise;  
            foregroundValidationKey = validationKey;  

            try {  
                await currentPromise;  

            } finally {  
                if (  
                    foregroundValidationPromise === currentPromise  
                ) {  
                    foregroundValidationPromise = null;  
                    foregroundValidationKey = null;  
                }  
            }  
        }  

        // App returns from background.  
        document.addEventListener(  
            'visibilitychange',  
            () => {  
                if (  
                    document.visibilityState === 'visible'  
                ) {  
                    validateDeviceOnForeground(  
                        'VISIBILITY_CHANGE'  
                    );  
                }  
            }  
        );  

        // Browser window becomes active again.  
        window.addEventListener('focus', () => {  
            validateDeviceOnForeground('WINDOW_FOCUS');  
        });  

        // Browser restores page from back-forward cache.  
        window.addEventListener('pageshow', () => {  
            validateDeviceOnForeground('PAGE_SHOW');  
        });  

        console.log(  
            '[DEVICE] Foreground active-device validation initialized.'  
        );  

    } catch (error) {  
        console.error(  
            '[CONFIG] Supabase initialization failed:',  
            error  
        );  

        window._state.isAuthChecking = false;  
        window.resolveAuthReady();  
    }  
}  

// ============================================================  
// 22. GLOBAL ERROR HANDLERS  
// ============================================================  

window.addEventListener('error', function (event) {  
    console.error(  
        '[GLOBAL ERROR]',  
        event.error || event.message  
    );  
});  

window.addEventListener('unhandledrejection', function (event) {  
    console.error(  
        '[UNHANDLED PROMISE]',  
        event.reason  
    );  
});  

console.log(  
    `[CONFIG] Auth engine initialized (${  
        window.ENV.isProduction  
            ? 'Production'  
            : 'Development'  
    } mode).`  
);

})();
