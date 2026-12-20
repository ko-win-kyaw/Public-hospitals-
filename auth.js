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
