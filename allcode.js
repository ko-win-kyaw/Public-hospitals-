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

        // Device Lock is enforced by claimCurrentActiveDevice()
        // and the database claim_active_device() RPC.
        // Do not revoke other Supabase sessions on every login.
        console.log(
            '[AUTH] Device claim successful; other sessions are not forcibly revoked.'
        );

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
                await window.supabaseClient.auth.signOut({
                    scope: 'local'
                });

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
                '[AUTH] Local sign-out failed:',
                signOutError
            );

            console.warn(
                '[AUTH] Retrying local sign-out.'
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

        const state = getState();

        // Only an explicit SIGNED_OUT event may clear
        // the authenticated UI from this event handler.
        if (event === 'SIGNED_OUT') {
            lastAuthUserId = null;

            state.currentUser = null;
            state.currentUserId = null;
            state.currentUserData = null;
            state.isAdmin = false;

            updateGuestUI();
            window.forceDismissAuthModals();

            return;
        }

        // Unknown / incomplete events must not turn
        // an already authenticated user into Guest.
        if (!user && !profile) {
            console.warn(
                '[AUTH UI] Incomplete auth event ignored:',
                event
            );
            return;
        }

        const authenticatedUserId =
            user?.id ||
            profile?.id ||
            null;

        if (!authenticatedUserId) {
            console.warn(
                '[AUTH UI] Auth event without valid user ID:',
                event
            );
            return;
        }

        const cachedProfile = state.currentUserData;

        const uiProfile =
            profile?.id === authenticatedUserId
                ? profile
                : cachedProfile?.id === authenticatedUserId
                    ? cachedProfile
                    : user || profile;

        lastAuthUserId = authenticatedUserId;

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
        const state = window._state;

        // Preserve an already accepted user when the
        // device RPC is temporarily unavailable.
        if (
            state.currentUserId === user.id &&
            state.currentUser?.id === user.id
        ) {
            console.warn(
                '[DEVICE] RPC unavailable; preserving existing accepted session:',
                eventType
            );

            scheduleAcceptedDeviceRecheck(session);

            return false;
        }

        // A user who has not yet passed device validation
        // must remain pending, not be accepted.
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
                latestSession = data?.session || null;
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
    // 2. SIGNED_IN DEVICE CLAIM GATE
    //
    // Startup SIGNED_IN:
    // Supabase may emit SIGNED_IN while restoring
    // an existing persisted session before INITIAL_SESSION.
    //
    // Startup restoration must pass active-device RPC.
    //
    // New login:
    // Claim gate remains mandatory.
    // ------------------------------------------------

    if (event === 'SIGNED_IN') {
        const isAlreadyAccepted =
            state.currentUserId === user.id &&
            state.currentUser?.id === user.id;

        const hasValidClaimGate =
            !!claimGate?.promise &&
            typeof claimGate.promise.then === 'function';

        if (!hasValidClaimGate) {

            // Previously accepted session.
            if (isAlreadyAccepted) {
                console.log(
                    '[AUTH] SIGNED_IN: existing accepted session; revalidating device.'
                );

                await validateAndAcceptSession(
                    session,
                    'SIGNED_IN'
                );

                return;
            }

            // IMPORTANT:
            // Supabase startup session restoration can emit
            // SIGNED_IN before INITIAL_SESSION.
            //
            // Do not mistake this for a new login.
            // Device validation is still mandatory.
            const isStartupSessionRestore =
                state.isAuthChecking === true &&
                window._authReadyResolved !== true;

            if (isStartupSessionRestore) {
                console.log(
                    '[AUTH] SIGNED_IN: startup session restoration; validating existing device.'
                );

                await validateAndAcceptSession(
                    session,
                    'SIGNED_IN'
                );

                return;
            }

            // A genuine new login without a claim gate
            // must still be rejected.
            console.error(
                '[AUTH] SIGNED_IN rejected: no claim gate and no valid startup restoration.'
            );

            rejectedSignInUserIds.add(user.id);

            await rejectInactiveDeviceSession(
                'SIGNED_IN: missing claim gate for an unaccepted session.'
            );

            return;
        }

        let claimAllowed = false;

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

                scheduleAcceptedDeviceRecheck(session);
                return;
            }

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
                    latestSession = data?.session || null;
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

(function () {
    'use strict';

    // ============================================================
    // GLOBAL HELPERS
    // ============================================================

    function getSupabase() {
        const sb = window.supabaseClient;

        if (
            sb &&
            typeof sb.from === 'function' &&
            sb.auth &&
            typeof sb.auth.getUser === 'function'
        ) {
            return sb;
        }

        return null;
    }

    function toast(message, type = 'info') {
        try {
            if (
                typeof window.safeShowToast ===
                'function'
            ) {
                window.safeShowToast(
                    message,
                    type
                );
                return;
            }
        } catch (_) {}

        console.log(
            `[${type}]`,
            message
        );
    }

    function safeText(
        value,
        fallback = ''
    ) {
        if (
            value === null ||
            value === undefined
        ) {
            return fallback;
        }

        return String(value);
    }

    function isValidUUID(value) {
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            String(value || '')
        );
    }

    // ============================================================
    // MODULE 4: SERVICE WORKER REGISTRATION
    // Web Push foundation — does not replace Realtime or Toast.
    // ============================================================

    let emotionSWRegistrationPromise = null;

    async function registerEmotionServiceWorker() {
        if (!('serviceWorker' in navigator)) {
            console.warn(
                '[NOTI] Service Worker is not supported.'
            );
            return null;
        }

        if (!window.isSecureContext) {
            console.warn(
                '[NOTI] Service Worker requires HTTPS or localhost.'
            );
            return null;
        }

        // Reuse an existing registration attempt.
        if (emotionSWRegistrationPromise) {
            return emotionSWRegistrationPromise;
        }

        const registrationPromise = (async () => {
            try {
                const registration =
                    await navigator.serviceWorker.register(
                        '/sw.js',
                        { scope: '/' }
                    );

                console.log(
                    '[NOTI] Service Worker registered:',
                    registration.scope
                );

                return registration;

            } catch (error) {
                console.error(
                    '[NOTI] Service Worker registration failed:',
                    error
                );

                return null;
            }
        })();

        emotionSWRegistrationPromise = registrationPromise;

        try {
            const registration = await registrationPromise;

            // A failed attempt must not permanently block retries.
            if (!registration &&
                emotionSWRegistrationPromise === registrationPromise) {
                emotionSWRegistrationPromise = null;
            }

            return registration;

        } catch (error) {
            // Defensive fallback in case the promise itself rejects.
            if (
                emotionSWRegistrationPromise ===
                registrationPromise
            ) {
                emotionSWRegistrationPromise = null;
            }

            console.error(
                '[NOTI] Unexpected Service Worker error:',
                error
            );

            return null;
        }
    }
    window.emotionRegisterServiceWorker = registerEmotionServiceWorker;

    // ============================================================
    // MODULE 1: LIVE PAGE
    // ============================================================

    function initLivePage() {
        let liveStreamChannel = null;
        let liveChatChannel = null;
        let liveInitialized = false;

        function getStreamId() {
            try {
                return new URLSearchParams(
                    window.location.search
                ).get('streamId');
            } catch (_) {
                return null;
            }
        }

        function getElement(id) {
            return document.getElementById(id);
        }

        async function cleanupLiveRealtime() {
            const sb = getSupabase();

            const channels = [
                liveStreamChannel,
                liveChatChannel
            ].filter(Boolean);

            liveStreamChannel = null;
            liveChatChannel = null;
            liveInitialized = false;

            if (!sb) {
                return;
            }

            for (const channel of channels) {
                try {
                    await sb.removeChannel(
                        channel
                    );
                } catch (e) {
                    console.warn(
                        '[LIVE] Channel cleanup failed:',
                        e
                    );
                }
            }
        }

        window.cleanupLiveRealtime =
            cleanupLiveRealtime;

        function appendLiveChat(data) {
            const box =
                getElement('liveChatMsgs');

            if (!box || !data) {
                return;
            }

            const div =
                document.createElement('div');

            div.className =
                'live-chat-bubble';

            const userSpan =
                document.createElement('span');

            userSpan.className =
                'live-chat-user';

            userSpan.textContent =
                `${safeText(
                    data.user_name,
                    'User'
                )}:`;

            const textNode =
                document.createTextNode(
                    ` ${safeText(
                        data.text
                    )}`
                );

            div.appendChild(userSpan);
            div.appendChild(textNode);

            box.appendChild(div);

            while (
                box.children.length > 100
            ) {
                box.removeChild(
                    box.firstElementChild
                );
            }

            box.scrollTop =
                box.scrollHeight;
        }

        async function monitorStream() {
            const sb = getSupabase();
            const streamId = getStreamId();

            if (
                !sb ||
                !isValidUUID(streamId)
            ) {
                return;
            }

            const {
                data,
                error
            } = await sb
                .from('livestreams')
                .select(
                    'id,status,title,playback_url,thumbnail_url,viewers'
                )
                .eq('id', streamId)
                .maybeSingle();

            if (error) {
                console.warn(
                    '[LIVE] Stream load failed:',
                    error.message
                );
                return;
            }

            if (!data) {
                toast(
                    'Live stream မတွေ့ပါ',
                    'warning'
                );
                return;
            }

            if (data.status === 'ended') {
                toast(
                    'ဒီ Live stream ပြီးဆုံးသွားပါပြီ',
                    'info'
                );

                setTimeout(() => {
                    window.location.href =
                        'user.html';
                }, 500);

                return;
            }

            const viewCount =
                getElement('viewCount');

            if (viewCount) {
                viewCount.textContent =
                    String(
                        Number(
                            data.viewers
                        ) || 0
                    );
            }

            if (liveStreamChannel) {
                try {
                    await sb.removeChannel(
                        liveStreamChannel
                    );
                } catch (_) {}

                liveStreamChannel = null;
            }

            liveStreamChannel = sb
                .channel(
                    `live-stream-${streamId}`
                )
                .on(
                    'postgres_changes',
                    {
                        event: 'UPDATE',
                        schema: 'public',
                        table: 'livestreams',
                        filter:
                            `id=eq.${streamId}`
                    },
                    payload => {
                        const next =
                            payload?.new;

                        if (!next) {
                            return;
                        }

                        const countEl =
                            getElement(
                                'viewCount'
                            );

                        if (countEl) {
                            countEl.textContent =
                                String(
                                    Number(
                                        next.viewers
                                    ) || 0
                                );
                        }

                        if (
                            next.status ===
                            'ended'
                        ) {
                            cleanupLiveRealtime()
                                .finally(
                                    () => {
                                        window.location.href =
                                            'user.html';
                                    }
                                );
                        }
                    }
                )
                .subscribe(status => {
                    if (
                        status ===
                        'CHANNEL_ERROR'
                    ) {
                        console.warn(
                            '[LIVE] Stream realtime channel error'
                        );
                    }

                    if (
                        status ===
                        'TIMED_OUT'
                    ) {
                        console.warn(
                            '[LIVE] Stream realtime channel timeout'
                        );
                    }
                });
        }

        async function loadLiveChat() {
            const sb = getSupabase();
            const streamId = getStreamId();

            if (
                !sb ||
                !isValidUUID(streamId)
            ) {
                return;
            }

            const box =
                getElement('liveChatMsgs');

            if (!box) {
                return;
            }

            const {
                data,
                error
            } = await sb
                .from('live_chats')
                .select(
                    'id,stream_id,user_id,user_name,text,created_at'
                )
                .eq(
                    'stream_id',
                    streamId
                )
                .order(
                    'created_at',
                    {
                        ascending: false
                    }
                )
                .limit(50);

            if (error) {
                console.warn(
                    '[LIVE] Chat load failed:',
                    error.message
                );
            } else {
                box.textContent = '';

                const messages =
                    Array.isArray(data)
                        ? data.reverse()
                        : [];

                messages.forEach(
                    appendLiveChat
                );
            }

            if (liveChatChannel) {
                try {
                    await sb.removeChannel(
                        liveChatChannel
                    );
                } catch (_) {}

                liveChatChannel = null;
            }

            liveChatChannel = sb
                .channel(
                    `live-chat-${streamId}`
                )
                .on(
                    'postgres_changes',
                    {
                        event: 'INSERT',
                        schema: 'public',
                        table: 'live_chats',
                        filter:
                            `stream_id=eq.${streamId}`
                    },
                    payload => {
                        if (
                            payload?.new
                        ) {
                            appendLiveChat(
                                payload.new
                            );
                        }
                    }
                )
                .subscribe(status => {
                    if (
                        status ===
                        'CHANNEL_ERROR'
                    ) {
                        console.warn(
                            '[LIVE] Chat realtime channel error'
                        );
                    }

                    if (
                        status ===
                        'TIMED_OUT'
                    ) {
                        console.warn(
                            '[LIVE] Chat realtime channel timeout'
                        );
                    }
                });
        }

        window.monitorStream =
            monitorStream;

        window.loadLiveChat =
            loadLiveChat;

        window.sendLiveMsg =
            async function () {
                const sb = getSupabase();
                const streamId =
                    getStreamId();

                if (
                    !sb ||
                    !isValidUUID(streamId)
                ) {
                    return;
                }

                const input =
                    getElement(
                        'liveMsgIn'
                    );

                if (!input) {
                    return;
                }

                const value =
                    input.value.trim();

                if (!value) {
                    return;
                }

                if (value.length > 500) {
                    toast(
                        'စာလုံးရေ ၅၀၀ ထက် မကျော်ရပါ',
                        'warning'
                    );
                    return;
                }

                const {
                    data: {
                        user
                    }
                } =
                    await sb.auth.getUser();

                if (!user) {
                    toast(
                        'Login ဝင်ထားရန်လိုအပ်ပါသည်',
                        'warning'
                    );
                    return;
                }

                const userName =
                    safeText(
                        user.user_metadata
                            ?.full_name,
                        'User'
                    ).slice(
                        0,
                        100
                    );

                input.value = '';

                const {
                    error
                } = await sb
                    .from('live_chats')
                    .insert({
                        stream_id:
                            streamId,
                        user_id:
                            user.id,
                        user_name:
                            userName,
                        text:
                            value
                    });

                if (error) {
                    input.value =
                        value;

                    toast(
                        'Message ပို့၍မရပါ',
                        'error'
                    );

                    console.warn(
                        '[LIVE] send message failed:',
                        error.message
                    );
                }
            };

        window.exitLive =
            async function () {
                if (
                    !confirm(
                        'Live မှ ထွက်မည်လား?'
                    )
                ) {
                    return;
                }

                await cleanupLiveRealtime();

                window.location.href =
                    'user.html';
            };

        function startLivePageWhenReady() {
            const startLivePage = async () => {
                const streamId = getStreamId();

                if (!isValidUUID(streamId)) {
                    return;
                }

                if (liveInitialized) {
                    return;
                }

                liveInitialized = true;

                const results = await Promise.allSettled([
                    monitorStream(),
                    loadLiveChat()
                ]);

                results.forEach((result, index) => {
                    if (result.status === 'rejected') {
                        console.warn(
                            index === 0
                                ? '[LIVE] Stream initialization failed:'
                                : '[LIVE] Chat initialization failed:',
                            result.reason
                        );
                    }
                });
            };

            if (document.readyState === 'loading') {
                document.addEventListener(
                    'DOMContentLoaded',
                    () => {
                        void startLivePage();
                    },
                    { once: true }
                );
            } else {
                void startLivePage();
            }
        }
        startLivePageWhenReady();
        window.addEventListener(
            'pagehide',
            () => {
                cleanupLiveRealtime();
            }
        );
        console.log('✅ Live Module Initialized');
    }
    function initNotificationPage() {
        // --------------------------------------------------------
        // GLOBAL STATE
        // --------------------------------------------------------

        // --------------------------------------------------------
// GLOBAL STATE
// --------------------------------------------------------

let notificationRealtimeChannel = null;
let notificationRealtimeUserId = null;

// External cleanup တစ်ခုဖြစ်တိုင်း pending attempts အားလုံးကို invalidate လုပ်မည်။
let notificationRealtimeGeneration = 0;

// Subscription တစ်ခုချင်းစီအတွက် token သီးခြားထားမည်။
let notificationRealtimeStartToken = 0;

// Different-user subscription attempts run in sequence.
let notificationRealtimeStartQueue = Promise.resolve();

// Same-user concurrent calls share the same Promise.
const notificationRealtimeStartPromises = new Map();

let notiTabInitialized = false;
        
        function getNotiSupabase() {
            return getSupabase();
        }

        // ========================================================
        // GLOBAL REALTIME CLEANUP
        // ========================================================

        async function cleanupNotificationRealtime(
    internalCleanup = false
) {
    const sb = getNotiSupabase();

    // External cleanup invalidates pending subscription attempts.
    if (!internalCleanup) {
        notificationRealtimeGeneration++;
        notificationRealtimeStartToken++;
    }

    const oldChannel = notificationRealtimeChannel;

    // Clear shared state immediately.
    notificationRealtimeChannel = null;
    notificationRealtimeUserId = null;

    window.__emotionNotiRealtime = {
        userId: null,
        hasChannel: false
    };

    // Always wait for the previous cleanup, even when
    // oldChannel is already null.
    const previousCleanup =
        window.__emotionNotiCleanupPromise ||
        Promise.resolve();

    const cleanupTask = Promise.resolve(previousCleanup)
        .catch(() => {})
        .then(async () => {
            if (!oldChannel) {
                return;
            }

            if (!sb) {
                console.warn(
                    '[NOTI] Cannot remove old channel: Supabase unavailable.'
                );
                return;
            }

            try {
                await sb.removeChannel(oldChannel);
            } catch (error) {
                console.warn(
                    '[NOTI] Realtime cleanup failed:',
                    error
                );
            }
        });

    window.__emotionNotiCleanupPromise = cleanupTask;

    await cleanupTask;
}


        // Keep old public API name for compatibility.
        window.notiCleanupRealtime =
            cleanupNotificationRealtime;
        
        // ========================================================
        // HEADER BELL BINDING (NEW)
        //
        // The Notification tab is reached through the header
        // bell, not through the bottom nav.
        //
        //     #btnHeaderNoti
        //
        // spa.js only binds .bottom-nav .nav-item elements,
        // so it never touches the bell.
        //
        // This module therefore binds the bell directly and
        // switches to notiTab via window.showTab().
        //
        // The binding is idempotent: repeated calls are safe.
        // ========================================================

        function bindHeaderNotiButton() {
    const bell = document.getElementById('btnHeaderNoti');

    if (!bell) {
        console.warn(
            '[NOTI] #btnHeaderNoti not found.'
        );
        return;
    }

    if (bell.dataset.notiBound === 'true') {
        return;
    }

    bell.addEventListener('click', async event => {
        event.preventDefault();
        event.stopPropagation();

        let permissionPromise = Promise.resolve('unsupported');

        // Start the permission request immediately within the click gesture.
        if ('Notification' in window) {
            const permission = window.Notification.permission;

            console.log('[NOTI DEBUG]', {
                permission,
                secureContext: window.isSecureContext,
                userAgent: navigator.userAgent
            });

            if (permission === 'default') {
                try {
                    permissionPromise =
                        window.Notification.requestPermission();
                } catch (error) {
                    console.warn(
                        '[NOTI] Permission request failed:',
                        error
                    );

                    permissionPromise = Promise.resolve('default');
                }
            } else {
                permissionPromise = Promise.resolve(permission);
            }
        }

        // Open the in-app notification tab without waiting for Push.
        try {
            if (typeof window.showTab === 'function') {
                await window.showTab('notiTab');
            } else if (typeof window.initNotiTab === 'function') {
                await window.initNotiTab();
            } else {
                console.error(
                    '[NOTI] Cannot open tab: showTab/initNotiTab missing.'
                );
                return;
            }
        } catch (error) {
            console.error(
                '[NOTI] Cannot open notification tab:',
                error
            );
            return;
        }

        // Push registration is optional for viewing in-app notifications.
        try {
            const permission = await permissionPromise;

            if (
                permission === 'granted' &&
                typeof window.emotionAutoSubscribePush === 'function'
            ) {
                // Do not block tab navigation on Push registration.
                void window.emotionAutoSubscribePush();
            } else if (
                permission === 'denied'
            ) {
                console.info(
                    '[NOTI] Browser notification permission is denied.'
                );
            }
        } catch (error) {
            console.warn(
                '[NOTI] Push permission/subscription step failed:',
                error
            );
        }
    });

    bell.dataset.notiBound = 'true';

    console.log(
        '[NOTI] Header notification bell bound.'
    );
}

        
        
        // ========================================================
        // REMOVE PRODUCTION TEST NOTIFICATION UI
        //
        // The HTML Test Notification button is only meaningful in
        // local development. It must not be shown in production.
        //
        // This helper removes the button WITHOUT touching the
        // notification list, unread count, or bell badge.
        // ========================================================

        function removeProductionTestNotificationUI() {
            const testButton = document.getElementById(
                'btnTestNotification'
            );

            if (!testButton) {
                return;
            }

            const hostname = window.location.hostname.toLowerCase();

            const isLocalDevelopment =
                hostname === 'localhost' ||
                hostname === '127.0.0.1' ||
                hostname === '[::1]' ||
                hostname.endsWith('.localhost');

            // Keep the test button only on local development.
            if (!isLocalDevelopment) {
                testButton.remove();
            }
        }

        // Remove once on initialization.
        removeProductionTestNotificationUI();

        // ========================================================
        // NOTIFICATION ICON
        // ========================================================

        function getNotificationIcon(
            notification
        ) {
            const message =
                safeText(
                    notification?.message
                );

            if (
                message.includes('🖼️')
            ) {
                return '🖼️';
            }

            if (
                message.includes('❤️')
            ) {
                return '❤️';
            }

            if (
                message.includes('😆')
            ) {
                return '😆';
            }

            if (
                message.includes('🔁')
            ) {
                return '🔁';
            }

            if (
                message.includes('👤')
            ) {
                return '👤';
            }

            if (
                message.includes('💬')
            ) {
                return '💬';
            }

            return '🔔';
        }

        // ========================================================
        // NOTIFICATION TITLE
        // ========================================================

        function getNotificationTitle(
            notification
        ) {
            const message =
                safeText(
                    notification?.message
                );

            if (
                message.includes('🖼️')
            ) {
                return 'ပုံအသစ်ရရှိပါသည်';
            }

            if (
                message.includes('❤️') ||
                message.includes('😆')
            ) {
                return 'Reaction အသစ်ရရှိပါသည်';
            }

            if (
                message.includes('🔁')
            ) {
                return 'Share အသစ်ရရှိပါသည်';
            }

            if (
                message.includes('👤')
            ) {
                return 'Follower အသစ်ရရှိပါသည်';
            }

            if (
                message.includes('💬')
            ) {
                return 'Message အသစ်';
            }

            return 'အကြောင်းကြားစာအသစ်';
        }

        // ========================================================
        // BROWSER NOTIFICATION (SYSTEM NOTIFICATION)
        // --------------------------------------------------------
        // Shows a native browser notification when a new
        // notification arrives, even if the tab is in the
        // background.
        //
        // Requirements:
        //   - Notification.permission === 'granted'
        //   - Document is hidden OR notification requested
        //
        // Notes:
        //   - Browsers still show native notifications when
        //     the tab is in the background.
        //   - When the tab is fully closed, the realtime
        //     channel is gone, so the notification must be
        //     delivered server-side (Web Push) — out of scope.
        // ========================================================

        async function requestNotificationPermission() {
            if (!('Notification' in window)) {
                return 'unsupported';
            }

            if (Notification.permission === 'denied') {
                return 'denied';
            }

            let permission = Notification.permission;

            if (permission === 'default') {
                try {
                    permission = await Notification.requestPermission();
                } catch (error) {
                    console.warn(
                        '[EmotioN Push] Permission request failed:',
                        error
                    );

                    return 'default';
                }
            }

            if (
                permission === 'granted' &&
                typeof window.emotionAutoSubscribePush === 'function'
            ) {
                void window.emotionAutoSubscribePush();
            }

            return permission;
        }

        
async function showBrowserNotification(notification) {
    try {
        if (
            typeof Notification === 'undefined' ||
            Notification.permission !== 'granted'
        ) {
            return;
        }

        if (
            !notification ||
            typeof notification !== 'object' ||
            !isValidUUID(notification.id)
        ) {
            return;
        }

        const registered =
            await registerEmotionServiceWorker();

        if (!registered) {
            return;
        }

        // Wait for an active Service Worker.
        const registration =
            await navigator.serviceWorker.ready;

        if (
            !registration ||
            !registration.active ||
            typeof registration.showNotification !== 'function'
        ) {
            console.warn(
                '[NOTI] Active Service Worker unavailable.'
            );
            return;
        }

        const notificationId = String(notification.id);
        const title = getNotificationTitle(notification);
        const body = safeText(notification.message);

        const EMOTION_LOGO_URL =
            'https://i.ibb.co/hkJzg6r/Gallery-1791712750655.jpg';

        await registration.showNotification(title, {
            body,
            icon: EMOTION_LOGO_URL,
            badge: EMOTION_LOGO_URL,

            tag: `emotion-noti-${notificationId}`,
            renotify: false,

            requireInteraction: false,
            silent: false,

            data: {
                notificationId,
                userId: safeText(notification.user_id),
                createdAt: safeText(notification.created_at),
                url: '/user.html?tab=notiTab'
            }
        });

    } catch (error) {
        console.warn(
            '[NOTI] Service Worker notification failed:',
            error?.message || error
        );
    }
}

        
// ========================================================
        // TIME FORMAT
        // ========================================================

        function formatNotificationTime(
            timestamp
        ) {
            if (!timestamp) {
                return 'ခုနက';
            }

            const date =
                new Date(timestamp);

            if (
                Number.isNaN(
                    date.getTime()
                )
            ) {
                return 'ခုနက';
            }

            return (
                date.toLocaleTimeString(
                    [],
                    {
                        hour: '2-digit',
                        minute: '2-digit'
                    }
                ) +
                ' | ' +
                date.toLocaleDateString()
            );
        }

        // ========================================================
        // UNREAD COUNT
        // ========================================================

        function updateUnreadCount(
            notifications
        ) {
            const countEl =
                document.getElementById(
                    'unreadCount'
                );

            if (!countEl) {
                return;
            }

            const list =
                Array.isArray(
                    notifications
                )
                    ? notifications
                    : [];

            const unread =
                list.filter(
                    notification =>
                        notification &&
                        notification.is_read ===
                            false
                ).length;

            countEl.textContent =
                unread > 0
                    ? `${unread} စောင်မဖတ်ရသေး`
                    : 'အားလုံးဖတ်ပြီးပြီ';
        }

        function updateUnreadCountFromDOM() {
            const list =
                document.getElementById(
                    'notifList'
                );

            if (!list) {
                return;
            }

            const unread =
                list.querySelectorAll(
                    '.notif-item.unread'
                ).length;

            const countEl =
                document.getElementById(
                    'unreadCount'
                );

            if (!countEl) {
                return;
            }

            countEl.textContent =
                unread > 0
                    ? `${unread} စောင်မဖတ်ရသေး`
                    : 'အားလုံးဖတ်ပြီးပြီ';
        }

        // ========================================================
        // BELL BADGE (UNREAD INDICATOR)
        // --------------------------------------------------------
        // Reflects the unread count on the header bell (#btnHeaderNoti).
        //
        // We deliberately do NOT add a new DOM element. We only
        // append a small badge element inside the bell and update
        // its data.
        // ========================================================

        function updateBellBadge(
            unreadCount
        ) {
            const bell =
                document.getElementById(
                    'btnHeaderNoti'
                );

            if (!bell) {
                return;
            }

            const count =
                Number(unreadCount) || 0;

            let badge =
                bell.querySelector(
                    '.noti-bell-badge'
                );

            if (count <= 0) {
                if (badge) {
                    badge.remove();
                }
                return;
            }

            if (!badge) {
                badge =
                    document.createElement(
                        'span'
                    );

                badge.className =
                    'noti-bell-badge';

                badge.style.cssText =
                    'position:absolute;' +
                    'top:0;' +
                    'right:0;' +
                    'min-width:16px;' +
                    'height:16px;' +
                    'border-radius:8px;' +
                    'background:#e74c3c;' +
                    'color:#fff;' +
                    'font-size:10px;' +
                    'font-weight:bold;' +
                    'line-height:16px;' +
                    'text-align:center;' +
                    'padding:0 4px;' +
                    'box-sizing:border-box;' +
                    'pointer-events:none;';

                /*
                 * The bell itself must be a positioning
                 * context so the badge anchors correctly.
                 */
                if (
                    getComputedStyle(bell).position ===
                    'static'
                ) {
                    bell.style.position =
                        'relative';
                }

                bell.appendChild(badge);
            }

            badge.textContent =
                count > 99
                    ? '99+'
                    : String(count);
        }

        function updateBellBadgeFromDOM() {
            const list =
                document.getElementById(
                    'notifList'
                );

            if (!list) {
                return;
            }

            const unread =
                list.querySelectorAll(
                    '.notif-item.unread'
                ).length;

            updateBellBadge(unread);
        }

        // ========================================================
        // RENDER ONE NOTIFICATION
        // ========================================================

        function renderNotification(
            notification,
            prepend = true
        ) {
            const list =
                document.getElementById(
                    'notifList'
                );

            if (
                !list ||
                !notification
            ) {
                return;
            }

            const notificationId =
                safeText(
                    notification.id
                );

            if (!notificationId) {
                return;
            }

            let existing = null;

            try {
                existing =
                    list.querySelector(
                        `[data-notification-id="${CSS.escape(
                            notificationId
                        )}"]`
                    );
            } catch (_) {
                // Fallback for environments where
                // CSS.escape is unavailable.
                existing =
                    Array.from(
                        list.children
                    ).find(
                        child =>
                            child.dataset
                                ?.notificationId ===
                            notificationId
                    ) || null;
            }

            if (existing) {
                return;
            }

            const isUnread =
                notification.is_read ===
                false;

            const item =
                document.createElement(
                    'div'
                );

            item.className =
                `notif-item${
                    isUnread
                        ? ' unread'
                        : ''
                }`;

            item.dataset.notificationId =
                notificationId;

            // ----------------------------------------------------
            // ICON
            // ----------------------------------------------------

            const icon =
                document.createElement(
                    'div'
                );

            icon.className =
                'notif-icon';

            icon.textContent =
                getNotificationIcon(
                    notification
                );

            // ----------------------------------------------------
            // CONTENT
            // ----------------------------------------------------

            const content =
                document.createElement(
                    'div'
                );

            content.className =
                'notif-content';

            const title =
                document.createElement(
                    'div'
                );

            title.className =
                'notif-title';

            title.textContent =
                getNotificationTitle(
                    notification
                );

            const body =
                document.createElement(
                    'div'
                );

            body.className =
                'notif-body';

            body.textContent =
                safeText(
                    notification.message
                );

            const time =
                document.createElement(
                    'span'
                );

            time.className =
                'notif-time';

            time.textContent =
                formatNotificationTime(
                    notification.created_at
                );

            content.appendChild(
                title
            );

            content.appendChild(
                body
            );

            content.appendChild(
                time
            );

            item.appendChild(
                icon
            );

            item.appendChild(
                content
            );

            // ----------------------------------------------------
            // UNREAD DOT
            // ----------------------------------------------------

            if (isUnread) {
                const dot =
                    document.createElement(
                        'div'
                    );

                dot.className =
                    'unread-dot';

                item.appendChild(
                    dot
                );
            }

            // ----------------------------------------------------
            // CLICK
            // ----------------------------------------------------

            item.addEventListener(
                'click',
                () => {
                    handleNotificationClick(
                        notification,
                        item
                    );
                }
            );

            if (prepend) {
                list.prepend(item);
            } else {
                list.appendChild(item);
            }

            // ----------------------------------------------------
            // KEEP MAXIMUM 20 IN UI
            // ----------------------------------------------------

            while (
                list.children.length >
                20
            ) {
                list.removeChild(
                    list.lastElementChild
                );
            }

            // ----------------------------------------------------
            // BELL BADGE
            // ----------------------------------------------------

            updateBellBadgeFromDOM();
        }

        // ========================================================
        // FETCH NOTIFICATIONS
        // --------------------------------------------------------
        // We now request the structured routing fields as well:
        //   type, target_id, target_type, actor_user_id,
        //   target_comment_id, target_post_type
        //
        // Older records may still have NULL values, and the
        // router below falls back to the message-prefix
        // contract in that case.
        // ========================================================

        async function fetchNotifications(
            userId
        ) {
            const sb =
                getNotiSupabase();

            if (
                !sb ||
                !isValidUUID(userId)
            ) {
                return [];
            }

            const {
                data,
                error
            } = await sb
                .from('notifications')
                .select(
                    'id,user_id,message,is_read,created_at,type,target_id,target_type,actor_user_id,target_comment_id,target_post_type'
                )
                .eq(
                    'user_id',
                    userId
                )
                .order(
                    'created_at',
                    {
                        ascending:
                            false
                    }
                )
                .limit(20);

            if (error) {
                console.warn(
                    '[NOTI] Fetch failed:',
                    error.message
                );

                return [];
            }

            return Array.isArray(data)
                ? data
                : [];
        }

        // ========================================================
        // REFRESH NOTIFICATION LIST
        // ========================================================

        async function refreshNotificationList(userId) {
            const list = document.getElementById('notifList');

            if (!list || !isValidUUID(userId)) {
                return;
            }

            const requestToken =
                (window.__emotionNotiListRequestToken || 0) + 1;

            window.__emotionNotiListRequestToken = requestToken;

            try {
                const notifications =
                    await fetchNotifications(userId);

                // Ignore an older request.
                if (
                    requestToken !==
                    window.__emotionNotiListRequestToken
                ) {
                    return;
                }

                const sb = getNotiSupabase();

                if (!sb) {
                    return;
                }

                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (
                    error ||
                    !data?.user ||
                    data.user.id !== userId
                ) {
                    return;
                }

                // Check again after the asynchronous auth lookup.
                if (
                    requestToken !==
                    window.__emotionNotiListRequestToken
                ) {
                    return;
                }

                list.textContent = '';

                if (!notifications.length) {
                    const empty = document.createElement('div');

                    empty.className = 'empty-state';
                    empty.textContent =
                        '🔔 အကြောင်းကြားစာ မရှိသေးပါ';

                    list.appendChild(empty);

                    updateUnreadCount([]);
                    updateBellBadge(0);

                    return;
                }

                notifications.forEach(notification => {
                    renderNotification(notification, false);
                });

                updateUnreadCount(notifications);

                const unread = notifications.filter(
                    notification =>
                        notification &&
                        notification.is_read === false
                ).length;

                updateBellBadge(unread);

            } catch (error) {
                console.warn(
                    '[NOTI] Notification refresh failed:',
                    error
                );
            }
        }

        // ========================================================
        // MARK AS READ
        // ========================================================

        async function markNotificationAsRead(
            notification,
            item
        ) {
            const sb =
                getNotiSupabase();

            if (
                !sb ||
                !notification ||
                !notification.id
            ) {
                return;
            }

            if (
                notification.is_read
            ) {
                return;
            }

            notification.is_read =
                true;

            if (item) {
                item.classList.remove(
                    'unread'
                );

                const dot =
                    item.querySelector(
                        '.unread-dot'
                    );

                if (dot) {
                    dot.remove();
                }
            }

            updateUnreadCountFromDOM();
            updateBellBadgeFromDOM();

            const {
                error
            } = await sb
                .from('notifications')
                .update({
                    is_read: true
                })
                .eq(
                    'id',
                    notification.id
                )
                .eq(
                    'user_id',
                    notification.user_id
                );

            if (error) {
                console.warn(
                    '[NOTI] Mark read failed:',
                    error.message
                );

                notification.is_read =
                    false;

                if (item) {
                    item.classList.add(
                        'unread'
                    );

                    if (
                        !item.querySelector(
                            '.unread-dot'
                        )
                    ) {
                        const dot =
                            document.createElement(
                                'div'
                            );

                        dot.className =
                            'unread-dot';

                        item.appendChild(
                            dot
                        );
                    }
                }

                updateUnreadCountFromDOM();
                updateBellBadgeFromDOM();
            }
        }

        // ========================================================
        // NOTIFICATION CLICK — EXACT POST DEEP LINK
        // ========================================================

        async function handleNotificationClick(
            notification,
            item
        ) {
            if (!notification) return;

            // Prevent rapid double-clicks while routing.
            if (item?.dataset?.routing === 'true') {
                return;
            }

            if (item) {
                item.dataset.routing = 'true';
            }

            try {
                await markNotificationAsRead(
                    notification,
                    item
                );

                const type = safeText(
                    notification.type
                ).trim().toLowerCase();

                const targetType = safeText(
                    notification.target_type
                ).trim().toLowerCase();

                const targetId = safeText(
                    notification.target_id
                ).trim();

                const actorUserId = safeText(
                    notification.actor_user_id
                ).trim();

                const targetPostType = safeText(
                    notification.target_post_type
                ).trim().toLowerCase();

                const commentId = safeText(
                    notification.target_comment_id
                ).trim();

                const validPostTypes = [
                    'feed',
                    'profile',
                    'page'
                ];

                // ------------------------------------------------
                // POST: reaction / comment / reply / share
                // ------------------------------------------------

                if (
                    [
                        'reaction',
                        'comment',
                        'comment_reply',
                        'share'
                    ].includes(type) &&
                    isValidUUID(targetId)
                ) {
                    if (
                        typeof window.loadNotificationPost !==
                        'function'
                    ) {
                        toast(
                            'Post loader မရှိသေးပါ။ feed.js ကို စစ်ဆေးပါ',
                            'error'
                        );
                        return;
                    }

                    // Prefer the explicit post type saved in the
                    // notification. target_type="post" is legacy
                    // metadata and does not identify a post type.
                    let postType = validPostTypes.includes(
                        targetPostType
                    )
                        ? targetPostType
                        : (
                            validPostTypes.includes(targetType)
                                ? targetType
                                : null
                        );

                    // Show the feed container before loading the post.
                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('feedTab');
                    }

                    // Fetch the exact post through the dedicated RPC.
                    // If the type is unknown, the loader must reject
                    // ambiguous results rather than guess.
                    const loaded =
                        await window.loadNotificationPost(
                            targetId,
                            postType
                        );

                    if (!loaded) {
                        toast(
                            'မူရင်း Post ကို ရှာမတွေ့ပါ၊ သို့မဟုတ် Post အမျိုးအစား မသေချာပါ',
                            'warning'
                        );
                        return;
                    }

                    // Resolve the actual rendered type. This is
                    // important for legacy notifications where the
                    // database row did not record target_post_type.
                    const cards = Array.from(
                        document.querySelectorAll(
                            '#newsFeed .post-card[data-post-id]'
                        )
                    ).filter(card =>
                        safeText(
                            card.dataset.postId
                        ).toLowerCase() ===
                        targetId.toLowerCase()
                    );

                    const matchingCards = postType
                        ? cards.filter(card =>
                            card.dataset.postType === postType
                        )
                        : cards;

                    if (matchingCards.length !== 1) {
                        toast(
                            'ဖွင့်ရမည့် Post ကို တိတိကျကျ မခွဲခြားနိုင်ပါ',
                            'warning'
                        );
                        return;
                    }

                    const actualPostType =
                        matchingCards[0].dataset.postType;

                    if (
                        !validPostTypes.includes(actualPostType)
                    ) {
                        toast(
                            'Post အမျိုးအစား မမှန်ကန်ပါ',
                            'warning'
                        );
                        return;
                    }

                    // Open the exact comment only after the post
                    // has been fetched and rendered.
                    if (
                        type === 'comment' ||
                        type === 'comment_reply'
                    ) {
                        if (!isValidUUID(commentId)) {
                            toast(
                                'ဒီ notification မှာ Comment ID မရှိပါ',
                                'warning'
                            );
                            return;
                        }

                        if (
                            typeof window.openCommentDeepLink !==
                            'function'
                        ) {
                            toast(
                                'Comment deep-link function မရှိပါ။ comment.js ကို စစ်ဆေးပါ',
                                'error'
                            );
                            return;
                        }

                        const commentOpened =
                            await window.openCommentDeepLink({
                                postId: targetId,
                                commentId: commentId,
                                postType: actualPostType
                            });

                        if (!commentOpened) {
                            toast(
                                'Post ကို ဖွင့်ပြီးပါပြီ၊ သို့သော် သက်ဆိုင်ရာ Comment ကို မဖွင့်နိုင်ပါ',
                                'warning'
                            );
                        }
                    }

                    return;
                }

                // ------------------------------------------------
                // SUPPORT MESSAGE -> EXACT SUPPORT THREAD
                // ------------------------------------------------
                if (
                    targetType === 'support_thread' &&
                    isValidUUID(targetId)
                ) {
                    const url = new URL(window.location.href);

                    // Remove other chat routes so they cannot override Support.
                    url.searchParams.delete('roomId');
                    url.searchParams.delete('privateConversationId');
                    url.searchParams.delete('privateUserId');
                    url.searchParams.delete('adminSupportInbox');

                    url.searchParams.set('supportThreadId', targetId);
                    url.searchParams.set('chat', '1');

                    window.history.pushState(
                        { supportThreadId: targetId },
                        '',
                        url.toString()
                    );

                    if (typeof window.showTab === 'function') {
                        await window.showTab('chatTab');
                    } else if (typeof window.initChatTab === 'function') {
                        await window.initChatTab();
                    }

                    return;
                }

                // ------------------------------------------------
                // PRIVATE MESSAGE
                // ------------------------------------------------

                if (
                    (
                        type === 'message' ||
                        targetType === 'conversation' ||
                        targetType === 'chat'
                    ) &&
                    isValidUUID(targetId)
                ) {
                    const url = new URL(
                        window.location.href
                    );

                    url.searchParams.set(
                        'privateConversationId',
                        targetId
                    );

                    url.searchParams.set('chat', '1');

                    if (isValidUUID(actorUserId)) {
                        url.searchParams.set(
                            'privateUserId',
                            actorUserId
                        );
                    } else {
                        url.searchParams.delete(
                            'privateUserId'
                        );
                    }

                    window.history.pushState(
                        {
                            privateConversationId: targetId,
                            privateUserId:
                                isValidUUID(actorUserId)
                                    ? actorUserId
                                    : null
                        },
                        '',
                        url.toString()
                    );

                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('chatTab');
                    } else if (
                        typeof window.initChatTab === 'function'
                    ) {
                        await window.initChatTab();
                    }

                    return;
                }

                // ------------------------------------------------
                // FOLLOW → PROFILE
                // ------------------------------------------------

                if (
                    type === 'follow' &&
                    targetType === 'profile' &&
                    isValidUUID(targetId)
                ) {
                    window.location.href =
                        'user.html?id=' +
                        encodeURIComponent(targetId);

                    return;
                }

                // ------------------------------------------------
                // PAGE TARGET
                // ------------------------------------------------

                if (
                    targetType === 'page' &&
                    type !== 'share' &&
                    isValidUUID(targetId)
                ) {
                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('pageTab');
                    }

                    if (
                        typeof window.selectPage === 'function'
                    ) {
                        await window.selectPage(targetId);
                    }

                    return;
                }

                // ------------------------------------------------
                // LEGACY NOTIFICATIONS
                // ------------------------------------------------

                const message = safeText(
                    notification.message
                );

                if (
                    message.startsWith('💬') ||
                    message.startsWith('🖼️')
                ) {
                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('chatTab');
                    }

                    return;
                }

                if (
                    message.startsWith('❤️') ||
                    message.startsWith('😆') ||
                    message.startsWith('👍') ||
                    message.startsWith('😂')
                ) {
                    toast(
                        'ဒီ notification အဟောင်းမှာ Post ID မရှိလို့ မူရင်း Post ကို ဖွင့်မရပါ',
                        'warning'
                    );
                    return;
                }

                if (message.startsWith('🔁')) {
                    toast(
                        'ဒီ Share notification အဟောင်းမှာ မူရင်း Post ID မရှိပါ',
                        'warning'
                    );
                    return;
                }

                toast(
                    'ဒီ notification အတွက် သွားရမည့်နေရာကို မသတ်မှတ်နိုင်သေးပါ',
                    'info'
                );
            } catch (error) {
                console.error(
                    '[NOTI] Notification routing failed:',
                    error
                );

                toast(
                    'Notification ကို ဖွင့်ရာတွင် အမှားဖြစ်သွားပါသည်',
                    'error'
                );
            } finally {
                if (item) {
                    delete item.dataset.routing;
                }
            }
        }

        
        // ========================================================
        // GLOBAL NOTIFICATION REALTIME
        //
        // ONE CHANNEL PER AUTHENTICATED USER
        // ========================================================

        async function subscribeNotifications(userId) {
    const sb = getNotiSupabase();

    if (!sb || !isValidUUID(userId)) {
        return false;
    }

    if (
        notificationRealtimeChannel &&
        notificationRealtimeUserId === userId &&
        notificationRealtimeChannel.state === 'joined'
    ) {
        return true;
    }

    const requestGeneration =
        notificationRealtimeGeneration;

    // Reuse only a pending attempt from the current generation.
    const existingEntry =
        notificationRealtimeStartPromises.get(userId);

    if (
        existingEntry &&
        existingEntry.generation === requestGeneration
    ) {
        return existingEntry.promise;
    }

    const startTask = notificationRealtimeStartQueue
        .catch(() => false)
        .then(async () => {
            if (
                requestGeneration !==
                notificationRealtimeGeneration
            ) {
                return false;
            }

            if (
                notificationRealtimeChannel &&
                notificationRealtimeUserId === userId &&
                notificationRealtimeChannel.state === 'joined'
            ) {
                return true;
            }

            const myStartToken =
                ++notificationRealtimeStartToken;

            const myGeneration =
                requestGeneration;

            const isCurrentAttempt = () =>
                myGeneration === notificationRealtimeGeneration &&
                myStartToken === notificationRealtimeStartToken;

            let channel = null;
            let timeoutId = null;

            try {
                await cleanupNotificationRealtime(true);

                if (!isCurrentAttempt()) {
                    return false;
                }

                if (!navigator.onLine) {
                    return false;
                }

                const {
                    data: authData,
                    error: authError
                } = await sb.auth.getUser();

                if (
                    authError ||
                    !authData?.user ||
                    authData.user.id !== userId
                ) {
                    return false;
                }

                if (!isCurrentAttempt()) {
                    return false;
                }

                channel = sb
                    .channel(`notifications-${userId}`)
                    .on(
                        'postgres_changes',
                        {
                            event: 'INSERT',
                            schema: 'public',
                            table: 'notifications',
                            filter: `user_id=eq.${userId}`
                        },
                        payload => {
                            if (
                                !isCurrentAttempt() ||
                                notificationRealtimeChannel !== channel ||
                                notificationRealtimeUserId !== userId
                            ) {
                                return;
                            }

                            const notification = payload?.new;

                            if (
                                !notification ||
                                !isValidUUID(notification.id) ||
                                notification.user_id !== userId
                            ) {
                                return;
                            }

                            renderNotification(notification, true);
                            updateUnreadCountFromDOM();
                            updateBellBadgeFromDOM();

                            const message = safeText(
                                notification.message
                            );

                            if (message) {
                                toast(message, 'info');
                                void showBrowserNotification(notification);
                            }

                            console.log(
                                '[NOTI] New notification:',
                                notification.id
                            );
                        }
                    );

                notificationRealtimeChannel = channel;
                notificationRealtimeUserId = userId;

                window.__emotionNotiRealtime = {
                    userId,
                    hasChannel: false
                };

                const subscribed = await new Promise(resolve => {
                    let settled = false;

                    const finish = value => {
                        if (settled) return;

                        settled = true;

                        if (timeoutId !== null) {
                            clearTimeout(timeoutId);
                            timeoutId = null;
                        }

                        resolve(value);
                    };

                    timeoutId = setTimeout(() => {
                        console.warn(
                            '[NOTI] Realtime subscription timed out.'
                        );
                        finish(false);
                    }, 15000);

                    channel.subscribe(status => {
                        if (settled) return;

                        if (
                            !isCurrentAttempt() ||
                            notificationRealtimeChannel !== channel ||
                            notificationRealtimeUserId !== userId
                        ) {
                            finish(false);
                            return;
                        }

                        if (status === 'SUBSCRIBED') {
                            window.__emotionNotiRealtime = {
                                userId,
                                hasChannel: true
                            };

                            console.log(
                                '[NOTI] Global Realtime subscribed:',
                                userId
                            );

                            finish(true);
                            return;
                        }

                        if (
                            status === 'CHANNEL_ERROR' ||
                            status === 'TIMED_OUT' ||
                            status === 'CLOSED'
                        ) {
                            console.warn(
                                '[NOTI] Realtime channel status:',
                                status
                            );
                            finish(false);
                        }
                    });
                });

                if (
                    !subscribed ||
                    !isCurrentAttempt() ||
                    notificationRealtimeChannel !== channel
                ) {
                    if (
                        isCurrentAttempt() &&
                        notificationRealtimeChannel === channel
                    ) {
                        await cleanupNotificationRealtime(true);
                    }

                    return false;
                }

                return true;

            } catch (error) {
                console.warn(
                    '[NOTI] Realtime subscribe failed:',
                    error
                );

                if (
                    isCurrentAttempt() &&
                    channel &&
                    notificationRealtimeChannel === channel
                ) {
                    await cleanupNotificationRealtime(true);
                }

                return false;

            } finally {
                if (timeoutId !== null) {
                    clearTimeout(timeoutId);
                    timeoutId = null;
                }
            }
        });

    notificationRealtimeStartQueue =
        startTask.catch(() => false);

    // Store both generation and Promise.
    notificationRealtimeStartPromises.set(userId, {
        generation: requestGeneration,
        promise: startTask
    });

    try {
        return await startTask;
    } finally {
        const currentEntry =
            notificationRealtimeStartPromises.get(userId);

        // An older request must never delete a newer request's entry.
        if (
            currentEntry &&
            currentEntry.promise === startTask
        ) {
            notificationRealtimeStartPromises.delete(userId);
        }
    }
}

        
                        
        // ========================================================
        // INITIALIZE GLOBAL NOTIFICATION REALTIME
        // ========================================================

        async function initGlobalNotificationRealtime() {
            const sb = getNotiSupabase();

            if (!sb) {
                console.warn(
                    '[NOTI] Supabase client is unavailable.'
                );
                return false;
            }

            try {
                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (error) {
                    console.warn(
                        '[NOTI] Auth lookup failed:',
                        error.message
                    );

                    await cleanupNotificationRealtime();
                    return false;
                }

                const user = data?.user;

                if (!user || !isValidUUID(user.id)) {
                    await cleanupNotificationRealtime();
                    return false;
                }

                return await subscribeNotifications(user.id);

            } catch (error) {
                console.error(
                    '[NOTI] Global realtime initialization failed:',
                    error
                );

                return false;
            }
        }

        // ========================================================
        // INIT NOTIFICATION TAB
        //
        // UI initialization only.
        // Realtime subscription is GLOBAL and independent.
        // ========================================================

        window.initNotiTab = async function () {
            const sb = getNotiSupabase();

            if (!sb) {
                console.warn(
                    '[NOTI] Supabase client မရှိပါ'
                );
                return;
            }

            try {
                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (error) {
                    console.warn(
                        '[NOTI] Notification tab auth check failed:',
                        error.message
                    );
                    return;
                }

                const user = data?.user;

                if (!user || !isValidUUID(user.id)) {
                    await cleanupNotificationRealtime();

                    notiTabInitialized = false;

                    // Invalidate pending list requests.
                    window.__emotionNotiListRequestToken =
                        (window.__emotionNotiListRequestToken || 0) + 1;

                    const list =
                        document.getElementById('notifList');

                    if (list) {
                        list.textContent = '';

                        const empty =
                            document.createElement('div');

                        empty.className = 'empty-state';
                        empty.textContent =
                            'Login ဝင်ထားရန်လိုအပ်ပါသည်';

                        list.appendChild(empty);
                    }

                    updateUnreadCount([]);
                    updateBellBadge(0);

                    return;
                }

                await subscribeNotifications(user.id);

                // Verify that the user is still the same.
                const {
                    data: verifyData,
                    error: verifyError
                } = await sb.auth.getUser();

                if (
                    verifyError ||
                    !verifyData?.user ||
                    verifyData.user.id !== user.id
                ) {
                    return;
                }

                await refreshNotificationList(user.id);

                notiTabInitialized = true;

            } catch (error) {
                console.error(
                    '[NOTI] Notification tab initialization failed:',
                    error
                );
            }
        };

        // ========================================================
        // TEST NOTIFICATION (DEVELOPMENT ONLY)
        //
        // IMPORTANT:
        // The notifications table does not grant client INSERT
        // policy under RLS. In production this helper will fail
        // silently or show a permission error.
        //
        // It is therefore restricted to local development
        // hosts. On production the function is a no-op.
        //
        // Use the real app flow (react / comment / follow /
        // chat) to test notifications in production.
        // ========================================================

        window.testSelfNotification =
            async function () {
                const host =
                    window.location.hostname;

                const isDev =
                    host === 'localhost' ||
                    host === '127.0.0.1';

                if (!isDev) {
                    console.warn(
                        '[NOTI] testSelfNotification() is disabled in production.'
                    );
                    return;
                }

                const sb =
                    getNotiSupabase();

                if (!sb) {
                    return;
                }

                const {
                    data: {
                        user
                    }
                } =
                    await sb.auth.getUser();

                if (!user) {
                    toast(
                        'Login ဝင်ထားရန်လိုအပ်ပါသည်',
                        'warning'
                    );
                    return;
                }

                const {
                    data,
                    error
                } = await sb
                    .from('notifications')
                    .insert({
                        user_id:
                            user.id,
                        message:
                            '🔔 Test notification အောင်မြင်ပါသည်',
                        is_read:
                            false
                    })
                    .select(
                        'id,user_id,message,is_read,created_at'
                    )
                    .single();

                if (error) {
                    toast(
                        'Test notification မအောင်မြင်ပါ',
                        'error'
                    );

                    console.warn(
                        '[NOTI] Test failed:',
                        error.message
                    );

                    return;
                }

                console.log(
                    '[NOTI] Test success:',
                    data
                );

                toast(
                    '🔔 Test notification အောင်မြင်ပါသည်',
                    'success'
                );
            };

        // ========================================================
        // NETWORK RECOVERY & NOTIFICATION RESYNC (NEW)
        //
        // - Reconnect Realtime when internet returns.
        // - Refresh notification list after reconnect.
        // - Resync on returning to the foreground.
        // - Never insert notification rows from the client.
        // - Does not change Supabase RLS or table permissions.
        //
        // This block lives INSIDE initNotificationPage() so
        // it can call the canonical functions directly:
        //
        //   cleanupNotificationRealtime()
        //   subscribeNotifications()
        //   refreshNotificationList()
        //
        // It reads window.__emotionNotiRealtime for state.
        // ========================================================

        let recoveryInProgress = false;
        let lastRecoveryAt = 0;
        let visibilityRecoveryTimer = null;

        async function recoverNotifications(reason) {
            if (!navigator.onLine || recoveryInProgress) {
                return;
            }

            const now = Date.now();

            if (now - lastRecoveryAt < 1500) {
                return;
            }

            recoveryInProgress = true;
            lastRecoveryAt = now;

            try {
                const sb = getNotiSupabase();

                if (!sb) {
                    return;
                }

                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (error || !data?.user) {
                    await cleanupNotificationRealtime();
                    return;
                }

                const userId = data.user.id;

                if (!isValidUUID(userId)) {
                    await cleanupNotificationRealtime();
                    return;
                }

                console.info(
                    '[NOTI] Network recovery:',
                    reason,
                    userId
                );

                const currentChannel =
                    notificationRealtimeChannel;

                const currentUserId =
                    notificationRealtimeUserId;

                const channelIsHealthy =
                    !!currentChannel &&
                    currentUserId === userId &&
                    currentChannel.state === 'joined';

                if (channelIsHealthy) {
                    const list =
                        document.getElementById('notifList');

                    if (
                        list &&
                        window._currentTab === 'notiTab'
                    ) {
                        await refreshNotificationList(userId);
                    }

                    return;
                }

                await cleanupNotificationRealtime();

                if (!navigator.onLine) {
                    return;
                }

                // Recheck the authenticated user before reconnecting.
                const {
                    data: verifyData,
                    error: verifyError
                } = await sb.auth.getUser();

                if (
                    verifyError ||
                    !verifyData?.user ||
                    verifyData.user.id !== userId
                ) {
                    return;
                }

                await subscribeNotifications(userId);

                const list =
                    document.getElementById('notifList');

                if (
                    list &&
                    window._currentTab === 'notiTab'
                ) {
                    await refreshNotificationList(userId);
                }

            } catch (error) {
                console.error(
                    '[NOTI] Recovery failed:',
                    error
                );

            } finally {
                recoveryInProgress = false;
            }
        }

        // Bind once across re-initializations.
        if (!window.__emotionNotiNetworkHooksBound) {
            window.__emotionNotiNetworkHooksBound = true;

            window.addEventListener('online', () => {
                recoverNotifications('online');
            });

            window.addEventListener('offline', () => {
                console.warn('[NOTI] Internet disconnected; waiting for reconnection.');
            });

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    /*
                     * Debounce: only run recovery after the tab has been
                     * visible for 500ms. This filters out rapid tab
                     * switches and prevents the channel-close race.
                     */
                    if (visibilityRecoveryTimer) {
                        clearTimeout(visibilityRecoveryTimer);
                    }

                    visibilityRecoveryTimer = setTimeout(() => {
                        recoverNotifications('app-visible');
                    }, 500);
                } else {
                    /*
                     * Clear any pending recovery when the tab becomes
                     * hidden. This prevents a stale timer from firing
                     * while the page is in the background.
                     */
                    if (visibilityRecoveryTimer) {
                        clearTimeout(visibilityRecoveryTimer);
                        visibilityRecoveryTimer = null;
                    }
                }
            });

            // Initial network state is handled by the normal auth/init flow.
        }

        // ========================================================
        // AUTH LIFECYCLE
        // ========================================================

        window.addEventListener(
            'app:auth-changed',
            event => {
                const authEvent =
                    event?.detail?.event;

                // ------------------------------------------------
                // SIGNED OUT
                // ------------------------------------------------

                if (
                    authEvent ===
                    'SIGNED_OUT'
                ) {
                    cleanupNotificationRealtime();

                    notiTabInitialized =
                        false;

                    // ------------------------------------------------
                    // Clear the bell badge on sign-out.
                    // ------------------------------------------------
                    updateBellBadge(0);

                    return;
                }

                // ------------------------------------------------
                // SIGNED IN
                // USER UPDATED
                // ------------------------------------------------

                if (
                    authEvent ===
                        'SIGNED_IN' ||
                    authEvent ===
                        'USER_UPDATED' ||
                    authEvent ===
                        'INITIAL_SESSION'
                ) {
                    // Start global realtime after the central auth engine
                    // has validated the current device.
                    initGlobalNotificationRealtime();

                    // Auto-subscribe only after central auth validation.
                    if (
                        typeof window.emotionAutoSubscribePush ===
                        'function'
                    ) {
                        void window.emotionAutoSubscribePush();
                    }

                    if (
                        window._currentTab ===
                        'notiTab'
                    ) {
                        window.initNotiTab();
                    }
                }
            }
        );

        // ========================================================
        // INITIAL GLOBAL AUTH CHECK
        //
        // Handles both cases:
        // 1. noti.js loads before DOMContentLoaded.
        // 2. noti.js loads after DOMContentLoaded.
        //
        // Always wait for the central auth engine when available.
        // ========================================================

        let initialNotificationAuthCheckStarted = false;

        async function runInitialNotificationAuthCheck() {
            if (initialNotificationAuthCheckStarted) {
                return;
            }

            initialNotificationAuthCheckStarted = true;

            try {
                // Wait until the central auth engine has completed
                // session restoration and active-device validation.
                const authReady = window.authReadyPromise;

                if (
                    authReady &&
                    typeof authReady.then === 'function'
                ) {
                    await authReady;
                }

                // Do not continue if the page has no Supabase client.
                if (!getNotiSupabase()) {
                    console.warn(
                        '[NOTI] Initial auth check skipped: Supabase unavailable.'
                    );
                    return;
                }

                await initGlobalNotificationRealtime();

            } catch (error) {
                console.warn(
                    '[NOTI] Initial auth wait failed:',
                    error
                );

                // Allow a later explicit retry if initialization failed.
                initialNotificationAuthCheckStarted = false;
            }
        }

        // Run at the correct document lifecycle stage.
        if (document.readyState === 'loading') {
            document.addEventListener(
                'DOMContentLoaded',
                () => {
                    void runInitialNotificationAuthCheck();
                },
                { once: true }
            );
        } else {
            void runInitialNotificationAuthCheck();
        }
// Bind the header notification bell once.
        bindHeaderNotiButton();
        console.log(
            '✅ Notification Module Initialized'
        );
    }

    // ============================================================
    // INITIALIZE BOTH MODULES
    // ============================================================

    initLivePage();
    initNotificationPage();

})();

/* =========================================================
   EmotioN Web Push — Client Subscription
   Additive patch: preserves existing notification handlers

   NOTE:
   The two older Web Push blocks (installEmotionWebPush and
   the standalone duplicate) were removed because they
   defined enablePushNotifications twice, overwrote
   window.emotionEnablePushNotifications, and duplicated the
   /api/push/public-key and push_subscriptions logic.

   This single canonical implementation remains.
   ========================================================= */
(function installEmotionWebPush() {
    'use strict';

    if (window.__emotionWebPushInstalled) return;
    window.__emotionWebPushInstalled = true;

    const PUSH_DEFAULT_URL = "/user.html?tab=notiTab";

    function urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - base64String.length % 4) % 4);
        const base64 = (base64String + padding)
            .replace(/-/g, '+')
            .replace(/_/g, '/');

        const raw = atob(base64);
        const output = new Uint8Array(raw.length);

        for (let i = 0; i < raw.length; i++) {
            output[i] = raw.charCodeAt(i);
        }

        return output;
    }

    function pushStatus(message) {
        const element = document.getElementById(
            "emotionPushStatus"
        );

        if (element) {
            element.textContent = message;
        }
    }

    async function enablePushNotifications() {
    if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window)
    ) {
        throw new Error(
            'Web Push is not supported by this browser.'
        );
    }

    if (
        !('Notification' in window) ||
        Notification.permission !== 'granted'
    ) {
        throw new Error(
            'Notification permission has not been granted.'
        );
    }

    const sb = window.supabaseClient;

    if (!sb || !sb.auth) {
        throw new Error(
            'Supabase client is not ready.'
        );
    }

    // Verify user, session and active device together.
    async function getVerifiedPushContext(expectedUserId, expectedDeviceId) {
        const {
            data: authData,
            error: authError
        } = await sb.auth.getUser();

        if (authError) {
            throw authError;
        }

        const {
            data: sessionData,
            error: sessionError
        } = await sb.auth.getSession();

        if (sessionError) {
            throw sessionError;
        }

        const currentUser = authData?.user;
        const session = sessionData?.session;

        if (
            !currentUser ||
            !session?.access_token ||
            !session.user ||
            session.user.id !== currentUser.id
        ) {
            throw new Error(
                'Authentication session is unavailable.'
            );
        }

        if (
            expectedUserId &&
            currentUser.id !== expectedUserId
        ) {
            throw new Error('AUTH_CONTEXT_CHANGED');
        }

        if (typeof window.getDeviceId !== 'function') {
            throw new Error(
                'Device ID helper is unavailable.'
            );
        }

        const currentDeviceId = window.getDeviceId();

        if (
            typeof currentDeviceId !== 'string' ||
            !/^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)
        ) {
            throw new Error('Invalid device ID.');
        }

        if (
            expectedDeviceId &&
            currentDeviceId !== expectedDeviceId
        ) {
            throw new Error('AUTH_CONTEXT_CHANGED');
        }

        const {
            data: isActive,
            error: deviceError
        } = await sb.rpc('is_current_device_active', {
            p_device_id: currentDeviceId
        });

        if (deviceError || isActive !== true) {
            throw new Error('DEVICE_NOT_ACTIVE');
        }

        return {
            userId: currentUser.id,
            deviceId: currentDeviceId,
            accessToken: session.access_token
        };
    }

    // Capture and verify the initial account/device.
    const initialContext =
        await getVerifiedPushContext(null, null);

    const userId = initialContext.userId;
    const deviceId = initialContext.deviceId;

    // Keep one stable credential per device.
    const credentialStorageKey =
        'emotion_device_credential_v1_' + deviceId;

    let deviceCredential =
        localStorage.getItem(credentialStorageKey);

    if (
        !deviceCredential ||
        !/^[A-Za-z0-9_-]{43}$/.test(deviceCredential)
    ) {
        const randomBytes = new Uint8Array(32);

        window.crypto.getRandomValues(randomBytes);

        let binary = '';

        for (const byte of randomBytes) {
            binary += String.fromCharCode(byte);
        }

        deviceCredential = btoa(binary)
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');

        localStorage.setItem(
            credentialStorageKey,
            deviceCredential
        );
    }

    // Register or retry the EmotioN Service Worker.
    if (
        typeof window.emotionRegisterServiceWorker !== 'function'
    ) {
        throw new Error(
            'Service Worker registration helper is unavailable.'
        );
    }

    const registered =
        await window.emotionRegisterServiceWorker();

    if (!registered) {
        throw new Error(
            'Service Worker registration failed. Please retry.'
        );
    }

    // Wait for the active registration with a timeout.
    // Always clear the timer, including when ready succeeds.
    let timeoutId = null;
    let registration;

    try {
        registration = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                    reject(
                        new Error(
                            'Service Worker activation timed out.'
                        )
                    );
                }, 15000);
            })
        ]);
    } finally {
        if (timeoutId !== null) {
            clearTimeout(timeoutId);
            timeoutId = null;
        }
    }

    if (
        !registration ||
        !registration.pushManager ||
        !registration.active
    ) {
        throw new Error(
            'Active Service Worker or PushManager is unavailable.'
        );
    }

    // Verify the account/device again before creating a subscription.
    await getVerifiedPushContext(userId, deviceId);

    // Get the public VAPID key.
    const keyResponse = await fetch(
        '/api/push/public-key',
        {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin'
        }
    );

    if (!keyResponse.ok) {
        throw new Error(
            'Could not load VAPID public key (' +
            keyResponse.status + ').'
        );
    }

    const keyData = await keyResponse.json();

    if (!keyData.success || !keyData.publicKey) {
        throw new Error(
            'VAPID public key is missing.'
        );
    }

    let subscription =
        await registration.pushManager.getSubscription();

    if (!subscription) {
        subscription =
            await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey:
                    urlBase64ToUint8Array(keyData.publicKey)
            });
    }

    const subscriptionJSON = subscription.toJSON();

    if (
        !subscriptionJSON.endpoint ||
        !subscriptionJSON.keys ||
        !subscriptionJSON.keys.p256dh ||
        !subscriptionJSON.keys.auth
    ) {
        throw new Error(
            'Push subscription data is incomplete.'
        );
    }

    // Final verification immediately before server registration.
    // Use the latest valid access token for the same account/device.
    const finalContext =
        await getVerifiedPushContext(userId, deviceId);

    const registerResponse = await fetch(
        '/api/push/register',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${finalContext.accessToken}`
            },
            body: JSON.stringify({
                device_id: finalContext.deviceId,
                device_credential: deviceCredential,
                subscription: {
                    endpoint: subscriptionJSON.endpoint,
                    keys: {
                        p256dh: subscriptionJSON.keys.p256dh,
                        auth: subscriptionJSON.keys.auth
                    }
                }
            })
        }
    );

    let registerData;

    try {
        registerData = await registerResponse.json();
    } catch {
        throw new Error(
            'Invalid push registration response.'
        );
    }

    if (!registerResponse.ok || !registerData.success) {
        throw new Error(
            registerData?.error ||
            'Push registration failed (' +
            registerResponse.status + ').'
        );
    }

    console.info(
        '[EmotioN Push] Device-bound subscription registered.'
    );

    return true;
}

 
    // ----------------------------------------------------------
    // Send a test notification to this account's devices
    // ----------------------------------------------------------

    async function sendPushTestNotification() {
        const sb = window.supabaseClient;

        if (!sb || !sb.auth) {
            throw new Error("Supabase client is not ready.");
        }

        const {
            data: { session },
            error
        } = await sb.auth.getSession();

        if (error || !session?.access_token) {
            throw new Error("Please sign in again.");
        }

        const response = await fetch("/api/push/send", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.access_token}`
            },
            body: JSON.stringify({
                title: "EmotioN Test",
                body: "Web Push notification စမ်းသပ်ခြင်း။",
                url: PUSH_DEFAULT_URL
            })
        });

        let result;

        try {
            result = await response.json();
        } catch {
            throw new Error(
                "The Push API returned an invalid response."
            );
        }

        if (!response.ok || result.success !== true) {
            throw new Error(
                result.error || "Push test failed."
            );
        }

        pushStatus(
            `Push test: delivered ${result.delivered}, ` +
            `removed ${result.removed}, failed ${result.failed}.`
        );

        return result;
    }

    // Expose callable functions for the notification UI.
    window.emotionEnablePushNotifications =
        enablePushNotifications;

    window.emotionSendPushTest =
        sendPushTestNotification;

    // ============================================================
    // EmotioN AUTO PUSH SUBSCRIPTION
    // Automatically subscribe when permission is already granted.
    // ============================================================

    const emotionAutoPushPromises = new Map();

    let emotionAutoPushQueue = Promise.resolve();

    async function emotionAutoSubscribePush() {
        if (
            typeof Notification === 'undefined' ||
            Notification.permission !== 'granted'
        ) {
            return false;
        }

        try {
            const supabase = window.supabaseClient;

            if (
                !supabase ||
                !supabase.auth ||
                typeof supabase.auth.getUser !== 'function' ||
                typeof window.getDeviceId !== 'function'
            ) {
                return false;
            }

            const {
                data,
                error
            } = await supabase.auth.getUser();

            if (error || !data?.user?.id) {
                return false;
            }

            const userId = data.user.id;
            const deviceId = window.getDeviceId();

            if (
                typeof deviceId !== 'string' ||
                !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)
            ) {
                return false;
            }

            if (
                typeof window.emotionEnablePushNotifications !==
                'function'
            ) {
                return false;
            }

            // Deduplicate by the exact account/device pair.
            const contextKey = `${userId}:${deviceId}`;

            const existingPromise =
                emotionAutoPushPromises.get(contextKey);

            if (existingPromise) {
                return await existingPromise;
            }

            const task = emotionAutoPushQueue
                .catch(() => undefined)
                .then(async () => {
                    try {
                        // Recheck identity after waiting in the queue.
                        const {
                            data: latestData,
                            error: latestError
                        } = await supabase.auth.getUser();

                        if (
                            latestError ||
                            latestData?.user?.id !== userId
                        ) {
                            return false;
                        }

                        const latestDeviceId =
                            window.getDeviceId();

                        if (latestDeviceId !== deviceId) {
                            return false;
                        }

                        // The canonical function performs its own
                        // session and active-device verification.
                        return await window
                            .emotionEnablePushNotifications();

                    } catch (error) {
                        console.warn(
                            '[EmotioN Push] Auto-subscribe failed:',
                            error
                        );

                        return false;
                    }
                });

            // Keep the queue usable even if an operation rejects.
            emotionAutoPushQueue = task.then(
                () => undefined,
                () => undefined
            );

            emotionAutoPushPromises.set(
                contextKey,
                task
            );

            try {
                return await task;
            } finally {
                // An older request must not delete a newer entry.
                if (
                    emotionAutoPushPromises.get(contextKey) === task
                ) {
                    emotionAutoPushPromises.delete(contextKey);
                }
            }

        } catch (error) {
            console.warn(
                '[EmotioN Push] Auto-subscribe context failed:',
                error
            );

            return false;
        }
    }

    window.emotionAutoSubscribePush =
        emotionAutoSubscribePush;

    // ============================================================
    // AUTO SUBSCRIBE AFTER LOGIN / SESSION RESTORE
    // ============================================================

    function installEmotionPushAutoSubscription() {
        if (window.__emotionPushAutoInstalled) {
            return;
        }

        window.__emotionPushAutoInstalled = true;

        // Retry only when the network reconnects.
        // emotionAutoSubscribePush() independently verifies
        // that the current device is active.
        window.addEventListener('online', () => {
            void emotionAutoSubscribePush();
        });

        // Handle an existing session after the page loads.
        // Wait for the central auth initialization first.
        const start = async () => {
            try {
                if (
                    window.authReadyPromise &&
                    typeof window.authReadyPromise.then === 'function'
                ) {
                    await window.authReadyPromise;
                }

                void emotionAutoSubscribePush();

            } catch (error) {
                console.warn(
                    '[EmotioN Push] Initial auth wait failed:',
                    error
                );
            }
        };

        if (document.readyState === 'loading') {
            document.addEventListener(
                'DOMContentLoaded',
                start,
                { once: true }
            );
        } else {
            void start();
        }
    }

    installEmotionPushAutoSubscription();
})();
