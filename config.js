// ================================================================
// GLOBAL CONFIG & INITIALIZATION (config.js)
// EmotioN Myanmar Production Auth Engine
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
    // Invalidate all pending listener operations.
    deviceRealtimeGeneration++;

    // Remove the current Realtime channel safely.
    await removeCurrentDeviceRealtimeChannel();
}

// Expose the function globally for other modules.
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

    const listenerKey = userId + ':' + deviceId;

    if (
        deviceRealtimeChannel &&
        deviceRealtimeKey === listenerKey
    ) {
        return;
    }

    const generation = ++deviceRealtimeGeneration;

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

    // ========================================================
    // AUTH SESSION DIAGNOSTIC
    // ========================================================

    let session = null;

    try {
        const {
            data,
            error
        } = await window.supabaseClient.auth.getSession();

        if (error) {
            console.error(
                '[DEVICE REALTIME AUTH CHECK] getSession failed:',
                error
            );

            return;
        }

        session = data?.session || null;

    } catch (error) {
        console.error(
            '[DEVICE REALTIME AUTH CHECK] Session retrieval failed:',
            error
        );

        return;
    }

    if (
        !session ||
        !session.access_token ||
        session.user?.id !== userId
    ) {
        console.error(
            '[DEVICE REALTIME AUTH CHECK] Missing session or user mismatch.',
            {
                hasSession: !!session,
                hasAccessToken: !!session?.access_token,
                expectedUserId: userId,
                sessionUserId: session?.user?.id || null
            }
        );

        return;
    }

    // Read JWT role without printing the access token.
    let tokenRole = null;

    try {
        const tokenParts = session.access_token.split('.');

        if (tokenParts.length === 3) {
            const base64Payload = tokenParts[1]
                .replace(/-/g, '+')
                .replace(/_/g, '/');

            const paddedPayload =
                base64Payload +
                '='.repeat(
                    (4 - base64Payload.length % 4) % 4
                );

            const jwtPayload = JSON.parse(
                atob(paddedPayload)
            );

            tokenRole = jwtPayload.role || null;
        }

    } catch (error) {
        console.warn(
            '[DEVICE REALTIME AUTH CHECK] JWT role decoding failed:',
            error
        );
    }

    console.log(
        '[DEVICE REALTIME AUTH CHECK]',
        {
            hasSession: true,
            userId: session.user.id,
            tokenRole: tokenRole,
            expiresAt: session.expires_at || null,
            hasAccessToken: !!session.access_token
        }
    );

    // ========================================================
    // SYNCHRONIZE REALTIME AUTH WITH CURRENT SESSION
    // ========================================================

    try {
        const realtime = window.supabaseClient.realtime;

        if (
            realtime &&
            typeof realtime.setAuth === 'function'
        ) {
            await realtime.setAuth(
                session.access_token
            );

            console.log(
                '[DEVICE REALTIME AUTH] Current session token supplied to Realtime.'
            );

        } else {
            console.warn(
                '[DEVICE REALTIME AUTH] realtime.setAuth() is unavailable.'
            );
        }

    } catch (error) {
        console.error(
            '[DEVICE REALTIME AUTH] Token synchronization failed:',
            error
        );

        return;
    }

    // Verify that the same user session is still current.
    const sessionCurrent =
        await isAuthSessionCurrent(userId);

    if (
        generation !== deviceRealtimeGeneration ||
        !sessionCurrent ||
        window._intentionalDeviceLogout === true ||
        window._state.currentUserId !== userId
    ) {
        console.warn(
            '[DEVICE REALTIME AUTH] Session changed before subscription.'
        );

        return;
    }

    // ========================================================
    // CREATE DEVICE REALTIME CHANNEL
    // ========================================================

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

                    const updatedDevice = payload?.new;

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

    // ========================================================
    // CHECK GENERATION BEFORE SUBSCRIBING
    // ========================================================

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

    // ========================================================
    // SUBSCRIBE & LOG DETAILS
    // ========================================================

    channel.subscribe((status, error) => {
        console.log(
            '[DEVICE REALTIME] Subscription status:',
            status
        );

        if (error) {
            console.error(
                '[DEVICE REALTIME] Subscription error details:',
                error
            );

            console.error(
                '[DEVICE REALTIME] Error message:',
                error.message || null
            );

            try {
                console.error(
                    '[DEVICE REALTIME] Error object:',
                    JSON.stringify(error, null, 2)
                );
            } catch (_) {
                console.error(
                    '[DEVICE REALTIME] Could not serialize error object.'
                );
            }
        }

        if (status === 'SUBSCRIBED') {
            console.log(
                '[DEVICE REALTIME] Device listener successfully subscribed:',
                userId
            );
        }

        if (status === 'CHANNEL_ERROR') {
            console.error(
                '[DEVICE REALTIME] Channel subscription failed.'
            );
        }

        if (status === 'TIMED_OUT') {
            console.warn(
                '[DEVICE REALTIME] Subscription timed out.'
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
