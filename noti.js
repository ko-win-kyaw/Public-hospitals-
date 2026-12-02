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

                if (!notification || typeof notification !== 'object') {
                    return;
                }

                const title = getNotificationTitle(notification);
                const body = safeText(notification.message);

                const EMOTION_LOGO_URL =
                    'https://i.ibb.co/hkJzg6r/Gallery-1791712750655.jpg';

                const options = {
                    body,
                    icon: EMOTION_LOGO_URL,
                    badge: EMOTION_LOGO_URL,
                    tag: `emotion-noti-${
                        safeText(notification.id) || Date.now()
                    }`,
                    renotify: true,
                    requireInteraction: false,
                    silent: false,
                    data: {
                        notificationId: safeText(notification.id),
                        userId: safeText(notification.user_id),
                        createdAt: safeText(notification.created_at)
                    }
                };

                let nativeNotification = null;

                try {
                    nativeNotification = new Notification(
                        title,
                        options
                    );
                } catch (error) {
                    // Unsupported browser/PWA context.
                    // In-app toast remains available.
                    console.info(
                        '[NOTI] Native notification unavailable:',
                        error?.message || error
                    );
                    return;
                }

                nativeNotification.onclick = function () {
                    try {
                        window.focus();
                    } catch (_) {}

                    try {
                        if (typeof window.showTab === 'function') {
                            void window.showTab('notiTab');
                        }
                    } catch (error) {
                        console.warn(
                            '[NOTI] Notification click handling failed:',
                            error
                        );
                    }

                    try {
                        nativeNotification.close();
                    } catch (_) {}
                };

                setTimeout(() => {
                    try {
                        nativeNotification.close();
                    } catch (_) {}
                }, 8000);

            } catch (error) {
                console.warn(
                    '[NOTI] Browser notification error:',
                    error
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

