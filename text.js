
/**
 * MODULE 2: FEED MODULE (feed.js)
 * Enterprise-Grade, Optimized, Secure & Highly Performant Feed Architecture
 */

const FEED_CACHE_KEY = 'app_cached_feed_v1';

// ================================================================
// ✅ GLOBAL UTILITIES & HELPERS (Top-level scoped)
// ================================================================
function safeSanitize(input) {
    if (!input || typeof input !== 'string') return '';
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
        return window.DOMPurify.sanitize(input, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
    }
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isValidUUID(id) {
    return typeof id === 'string' && UUID_REGEX.test(id);
}

function getStoredViewData(key) {
    try {
        const data = localStorage.getItem(key);
        return data ? JSON.parse(data) : {};
    } catch (e) {
        return {};
    }
}

function setStoredViewData(key, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
        console.warn('LocalStorage View write failed:', e);
    }
}

function toBoolean(value) {
    if (value === true || value === 1) return true;
    if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        return v === 'true' || v === '1' || v === 'yes';
    }
    return false;
}

// ================================================================
// ✅ OBSERVERS & LOCKS MANAGEMENT
// ================================================================
window._activeObservers = window._activeObservers instanceof Map ? window._activeObservers : new Map();
window._followLocks = window._followLocks instanceof Set ? window._followLocks : new Set();

window.cleanupAllActiveObservers = function () {
    if (!(window._activeObservers instanceof Map)) return;
    window._activeObservers.forEach((observer) => {
        try {
            if (observer && typeof observer.disconnect === 'function') {
                observer.disconnect();
            }
        } catch (_) {}
    });
    window._activeObservers.clear();
};

// ================================================================
// ✅ POST DATA MAPPER (DB Payload -> UI Model Normalization)
// ================================================================
function mapPostData(p) {
    if (!p || !isValidUUID(p.id)) {
        return null;
    }

    const profile = p.profiles || {};

    const authorDisplayName =
        p.author_display_name ||
        profile.display_name ||
        profile.username ||
        'User';

    const authorAvatarUrl =
        p.author_avatar_url ||
        profile.avatar_url ||
        null;

    const authorBadges =
        p.author_badges ||
        '';

    const authorIsCrown =
        toBoolean(
            p.author_is_crown ??
            profile.is_crown
        );

    const authorIsGold =
        toBoolean(
            p.author_is_gold ??
            profile.is_gold
        );

    const authorHasBadge =
        toBoolean(
            p.author_has_badge ??
            profile.has_badge
        );

    
    const authorIsAdmin =
        toBoolean(
            p.author_is_admin
        );

    const authorIsSeniorAdmin =
        toBoolean(
            p.author_is_senior_admin
        );

    // Dynamic Media Normalization
    let mediaUrls = [];
    let rawMedia = p.media_urls || p.media_url || p.images || p.image_url || [];

    if (typeof rawMedia === 'string') {
        try {
            const parsed = JSON.parse(rawMedia);
            rawMedia = Array.isArray(parsed) ? parsed : [parsed];
        } catch (_) {
            rawMedia = rawMedia.trim() ? [rawMedia.trim()] : [];
        }
    }

    if (Array.isArray(rawMedia)) {
        mediaUrls = rawMedia.map(item => {
            if (!item) return null;
            if (typeof item === 'string') {
                const trimmed = item.trim();
                if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
                    try {
                        const parsedItem = JSON.parse(trimmed);
                        return parsedItem.url || parsedItem.src || null;
                    } catch (_) {
                        return trimmed;
                    }
                }
                return trimmed;
            }
            if (typeof item === 'object') {
                return item.url || item.direct_url || item.src || null;
            }
            return null;
        }).filter(url => url && typeof url === 'string' && url.trim() !== '');
    }

    const bunnyVid = p.bunny_video_id || p.bunny_id || null;
    let computedMediaType = p.media_type;
    if (!computedMediaType) {
        if (bunnyVid) computedMediaType = 'video';
        else if (mediaUrls.length > 0) {
            const first = mediaUrls[0];
            computedMediaType = /\.(mp4|webm|mov|m4v|avi|ogg|mkv|3gp|m3u8)$/i.test(first) ? 'video' : 'image';
        } else {
            computedMediaType = 'text';
        }
    }

    return {
        ...p,

        id: p.id,
        user_id: p.user_id || null,

        post_type:
            p.post_type || 'feed',

        page_id: p.page_id || null,

        content:
            typeof p.content === 'string'
                ? safeSanitize(p.content)
                : '',

        media_urls: mediaUrls,
        media_type: computedMediaType,
        bunny_video_id: bunnyVid,
        video_url: p.video_url || (computedMediaType === 'video' && mediaUrls.length > 0 ? mediaUrls[0] : null),

        created_at:
            p.created_at || null,

        is_pinned:
            toBoolean(p.is_pinned),

        like_count:
            Number(p.like_count || 0),

        haha_count:
            Number(p.haha_count || 0),

        comment_count:
            Number(p.comment_count || 0),

        share_count:
            Number(p.share_count || 0),

        views_count:
            Number(p.views_count || 0),

        reactions_count:
            Number(p.reactions_count || 0),

        user_reaction_type:
            p.user_reaction_type || null,

        // ---------------------------------------
        // AUTHOR
        // ---------------------------------------
        author_display_name:
            safeSanitize(authorDisplayName),

        author_avatar_url:
            authorAvatarUrl,

        author_badges:
            authorBadges,

        author_is_crown:
            authorIsCrown,

        author_is_gold:
            authorIsGold,

        author_has_badge:
            authorHasBadge,

        author_is_admin:
            authorIsAdmin,

        author_is_senior_admin:
            authorIsSeniorAdmin
    };
}

// ============================================================
// ✅ DATA FETCHING ENGINE (Secure RPC Only)
// ============================================================
async function fetchPosts(limit = 10, offset = 0) {
    try {

        if (!window.supabaseClient) {
            console.warn(
                '⚠️ Supabase client မရရှိသေးပါ။'
            );
            return null;
        }

        // -----------------------------------------
        // AUTH USER
        // -----------------------------------------
        let userId =
            window._state?.currentUserId ||
            null;

        if (
            !userId ||
            typeof userId !== 'string' ||
            !isValidUUID(userId)
        ) {
            userId = null;
        }

        // -----------------------------------------
        // SECURE FEED RPC ONLY
        // -----------------------------------------
        const {
            data,
            error
        } = await window.supabaseClient.rpc(
        'get_feed_posts_with_source',
            {
                p_user_id: userId,
                p_limit: limit,
                p_offset: offset
            }
        );

        if (error) {

            console.error(
                '❌ get_posts_with_reactions RPC failed:',
                error
            );

            // IMPORTANT:
            // DO NOT fallback to:
            // .from('posts')
            //
            // Direct posts SELECT will eventually be
            // restricted for browser clients.
            return null;
        }

        let rpcPosts =
            Array.isArray(data)
                ? data
                : [];

        if (rpcPosts.length === 0) {
            return [];
        }

        // -----------------------------------------
        // COLLECT AUTHOR IDS
        // -----------------------------------------
        const userIds = [
            ...new Set(
                rpcPosts
                    .map(post => post?.user_id)
                    .filter(isValidUUID)
            )
        ];

        // -----------------------------------------
        // SAFE PROFILE FIELDS ONLY
        //
        // NEVER request:
        // is_admin
        // is_senior_admin
        // role
        // phone
        // phone_hash
        // device_info
        // audio_fingerprint
        // -----------------------------------------
        if (userIds.length > 0) {

            const {
                data: profilesData,
                error: profilesError
            } = await window.supabaseClient
                .rpc(
                    'get_public_profiles',
                    {
                        p_user_ids: userIds
                    }
                );

            if (
                profilesError
            ) {

                console.warn(
                    '⚠️ Safe profile lookup failed:',
                    profilesError.message
                );

            } else if (
                Array.isArray(profilesData)
            ) {

                const profileMap = {};

                profilesData.forEach(profile => {
                    if (
                        profile?.id &&
                        isValidUUID(profile.id)
                    ) {
                        profileMap[profile.id] =
                            profile;
                    }
                });

                rpcPosts = rpcPosts.map(post => ({
                    ...post,

                    profiles:
                        profileMap[post.user_id] ||
                        {}
                }));
            }
        }

        // -----------------------------------------
        // NORMALIZE
        // -----------------------------------------
        return rpcPosts
            .map(post => mapPostData(post))
            .filter(Boolean);

    } catch (err) {

        console.error(
            '❌ Unexpected fetchPosts exception:',
            err
        );

        return null;
    }
}

window.fetchPosts = fetchPosts;

/* ================================================================
 * PAGE FEED FETCH
 *
 * Canonical Page-feed data layer.
 *
 * Contract
 * ------------------------------------------------
 * Success:
 *     NormalizedPost[]
 *
 * Empty:
 *     []
 *
 * Failure:
 *     null
 *
 * IMPORTANT
 * ------------------------------------------------
 * This function owns Page-feed database querying.
 * page.js must NOT query posts directly.
 * ================================================================ */

async function fetchPageFeed(
    pageId,
    limit = 20,
    offset = 0
) {
    const client =
        typeof window.getSupabaseClient === 'function'
            ? window.getSupabaseClient()
            : window.supabaseClient;

    if (!client || !pageId) {
        return null;
    }

    try {
        /* --------------------------------------------------------
         * Validate Page ID
         * -------------------------------------------------------- */
        if (!isValidUUID(pageId)) {
            console.warn(
                '[FEED] fetchPageFeed: invalid pageId'
            );
            return [];
        }

        /* --------------------------------------------------------
         * Pagination
         *
         * DB contract:
         *     p_limit  1..50
         *     p_offset >= 0
         * -------------------------------------------------------- */
        const safeLimit = Math.min(
            Math.max(
                Number.parseInt(limit, 10) || 20,
                1
            ),
            50
        );

        const safeOffset = Math.max(
            Number.parseInt(offset, 10) || 0,
            0
        );

        /* --------------------------------------------------------
         * Page Feed RPC
         *
         * IMPORTANT:
         * DB uses auth.uid() as the authoritative viewer.
         * Do NOT trust/pass a frontend user id for access control.
         * -------------------------------------------------------- */
        const {
            data,
            error
        } = await client.rpc(
            'get_page_posts_with_reactions',
            {
                p_page_id: pageId,
                p_limit: safeLimit,
                p_offset: safeOffset
            }
        );

        if (error) {
            console.error(
                '[FEED] fetchPageFeed RPC failed:',
                error
            );

            return null;
        }

        /* --------------------------------------------------------
         * Normalize RPC result
         * -------------------------------------------------------- */
        let rpcPosts =
            Array.isArray(data)
                ? data
                : [];

        if (rpcPosts.length === 0) {
            return [];
        }

        /* --------------------------------------------------------
         * Safe public-profile enrichment
         * -------------------------------------------------------- */
        const userIds = [
            ...new Set(
                rpcPosts
                    .map(
                        post =>
                            post?.user_id
                    )
                    .filter(isValidUUID)
            )
        ];

        if (userIds.length > 0) {
            const {
                data: profilesData,
                error: profilesError
            } =
                await client.rpc(
                    'get_public_profiles',
                    {
                        p_user_ids: userIds
                    }
                );

            if (profilesError) {
                console.warn(
                    '[FEED] Safe profile lookup failed:',
                    profilesError.message
                );
            } else if (
                Array.isArray(profilesData)
            ) {
                const profileMap = {};

                profilesData.forEach(
                    profile => {
                        if (
                            profile?.id &&
                            isValidUUID(profile.id)
                        ) {
                            profileMap[
                                profile.id
                            ] = profile;
                        }
                    }
                );

                rpcPosts =
                    rpcPosts.map(post => ({
                        ...post,
                        profiles:
                            profileMap[
                                post.user_id
                            ] || {}
                    }));
            }
        }

        /* --------------------------------------------------------
         * Canonical post normalization
         * -------------------------------------------------------- */
        return rpcPosts
            .map(post =>
                mapPostData(post)
            )
            .filter(Boolean);

    } catch (err) {
        console.error(
            '[FEED] Unexpected fetchPageFeed exception:',
            err
        );

        return null;
    }
}

window.fetchPageFeed =
    fetchPageFeed;

async function loadFeedPosts(refresh = false, options = {}) {
    const feed = document.getElementById('newsFeed');
    if (!feed) return;

    if (window._isFeedLoading && window._feedLoadPromise) {
        return window._feedLoadPromise;
    }

    window._isFeedLoading = true;

    window._feedLoadPromise = (async () => {
        try {
            window._state = window._state || {};
            const state = window._state;

            if (refresh) {
                state.currentPage = 0;
                state.hasMorePosts = true;
                state.isLoadingMore = false;

                if (
                    typeof window.cleanupAllActiveObservers ===
                    'function'
                ) {
                    window.cleanupAllActiveObservers();
                }

                // ============================================================
                // Cache-first UI rendering has been removed.
                //
                // Flow:
                // - Wait for auth readiness.
                // - Fetch fresh RPC data.
                // - Render complete server UI only.
                //
                // FEED_CACHE_KEY remains for server → cache writing.
                // ============================================================
            }

            if (
                state.isLoadingMore ||
                (!state.hasMorePosts && !refresh)
            ) {
                return;
            }

            state.isLoadingMore = true;

            if (
                typeof window.updateHeaderDisplayName ===
                'function'
            ) {
                window.updateHeaderDisplayName();
            }

            const perPage =
                state.postsPerPage || 10;

            const offset =
                state.currentPage * perPage;

            const postsData =
                await fetchPosts(
                    perPage,
                    offset
                );

            // ============================================================
            // FETCH FAILED
            // null = RPC / unexpected fetch failure
            // ============================================================
            if (postsData === null) {
                state.isLoadingMore = false;
                return;
            }

            // ============================================================
            // EMPTY FIRST PAGE
            // ============================================================
            if (
                postsData.length === 0 &&
                state.currentPage === 0
            ) {
                const emptyDiv =
                    document.createElement('div');

                emptyDiv.className =
                    'feed-empty-state';

                emptyDiv.style.cssText =
                    'text-align:center;' +
                    'padding:40px;' +
                    'color:#666;' +
                    'font-size:14px;';

                emptyDiv.textContent =
                    '📭 ပို့စ်များ မရှိသေးပါ';

                feed.replaceChildren(emptyDiv);

                state.isLoadingMore = false;
                state.hasMorePosts = false;

                return;
            }

            // ============================================================
            // FIRST PAGE
            // Save fresh server data to cache,
            // then clear existing feed before rendering.
            // ============================================================
            if (
                state.currentPage === 0 &&
                postsData.length > 0
            ) {
                try {
                    localStorage.setItem(
                        FEED_CACHE_KEY,
                        JSON.stringify(postsData)
                    );
                } catch (_) {}

                feed.replaceChildren();
            }

            // ============================================================
            // FIX #1
            // FOLLOWING STATE PRELOAD MUST NOT BLOCK FEED RENDERING
            //
            // If this optional preload fails during startup,
            // posts must still render normally.
            // ============================================================
            const currentUserId =
                state.currentUserId ||
                state.currentUserData?.id ||
                null;

            if (
                currentUserId &&
                isValidUUID(currentUserId) &&
                postsData.length > 0 &&
                typeof window.preloadFollowingStates ===
                    'function'
            ) {
                try {
                    await window.preloadFollowingStates(
                        currentUserId,
                        postsData
                    );
                } catch (followErr) {
                    console.warn(
                        '⚠️ Following state preload skipped:',
                        followErr?.message ||
                        followErr
                    );
                }
            }

            // ============================================================
            // PAGINATION
            // ============================================================
            if (postsData.length < perPage) {
                state.hasMorePosts = false;
            }

            state.currentPage++;

            // ============================================================
            // FIX #2
            // ONE BAD POST MUST NOT BLOCK THE WHOLE FEED
            //
            // Each post is rendered independently.
            // ============================================================
            const fragment =
                document.createDocumentFragment();

            postsData.forEach(post => {
                try {
                    const card =
                        (
                            typeof window.createPostElement ===
                            'function'
                        )
                            ? window.createPostElement(post)
                            : createPostElement(post);

                    if (card) {
                        fragment.appendChild(card);
                    }

                } catch (postErr) {
                    console.error(
                        '❌ Post render failed:',
                        post?.id ||
                        'UNKNOWN_POST',
                        postErr
                    );
                }
            });

            // ============================================================
            // RENDER FEED
            // ============================================================
            feed.appendChild(fragment);

            // ============================================================
            // INFINITE SCROLL
            // ============================================================
            if (
                state.hasMorePosts &&
                typeof window.setupInfiniteScroll ===
                    'function'
            ) {
                window.setupInfiniteScroll();
            }

        } catch (err) {
            console.error(
                'Feed error:',
                err
            );

        } finally {
            if (window._state) {
                window._state.isLoadingMore = false;
            }

            window._isFeedLoading = false;
            window._feedLoadPromise = null;
        }
    })();

    return window._feedLoadPromise;
}

window.loadFeedPosts = loadFeedPosts;
// ============================================================

/**
 * EmotioN — Notification Exact Post Loader
 * Requires existing: mapPostData(), createPostElement()
 * Feed container: #newsFeed
 */
async function loadNotificationPost(postId, postType = null) {
    const client = window.supabaseClient;

    if (!client) {
        console.error('[NOTIFICATION POST] Supabase client unavailable');
        return false;
    }

    if (
        typeof isValidUUID !== 'function' ||
        !isValidUUID(postId)
    ) {
        console.warn('[NOTIFICATION POST] Invalid post ID');
        return false;
    }

    const allowedTypes = ['feed', 'profile', 'page'];

    if (
        postType !== null &&
        !allowedTypes.includes(String(postType).toLowerCase())
    ) {
        console.warn('[NOTIFICATION POST] Invalid post type');
        return false;
    }

    const container = document.getElementById('newsFeed');

    if (!container) {
        console.error('[NOTIFICATION POST] #newsFeed not found');
        return false;
    }

    try {
        const { data, error } = await client.rpc(
            'get_notification_post_with_reactions',
            {
                p_post_id: postId,
                p_post_type: postType
                    ? String(postType).toLowerCase()
                    : null
            }
        );

        if (error) {
            console.error('[NOTIFICATION POST] RPC failed:', error);
            return false;
        }

        if (!Array.isArray(data) || data.length === 0) {
            console.warn('[NOTIFICATION POST] Post unavailable');
            return false;
        }

        // Without a type, never guess if IDs resolve ambiguously.
        if (data.length !== 1) {
            console.warn(
                '[NOTIFICATION POST] Ambiguous post ID; post type required'
            );
            return false;
        }

        const rawPost = data[0];

        // Normalize UUID comparison so uppercase/lowercase variants
        // resolve to the same post.
        const normalizedPostId = String(postId).toLowerCase();
        const normalizedRawPostId = String(rawPost?.id || '').toLowerCase();

        if (
            normalizedRawPostId !== normalizedPostId ||
            !allowedTypes.includes(rawPost.post_type) ||
            (postType && rawPost.post_type !== String(postType).toLowerCase())
        ) {
            console.warn('[NOTIFICATION POST] Unexpected RPC result');
            return false;
        }

        // Reuse the existing canonical post normalizer.
        const post = mapPostData(rawPost);

        if (!post) {
            console.error('[NOTIFICATION POST] Post normalization failed');
            return false;
        }

        // Reuse an existing card when already rendered.
        const selector =
            '.post-card[data-post-id="' + postId + '"]' +
            '[data-post-type="' + rawPost.post_type + '"]';

        let card = container.querySelector(selector);

        if (!card) {
            if (typeof window.createPostElement !== 'function') {
                console.error(
                    '[FEED NOTIFICATION] createPostElement is unavailable.'
                );
                return false;
            }

            card = window.createPostElement(post);

            if (!(card instanceof HTMLElement)) {
                console.error(
                    '[FEED NOTIFICATION] Post element creation failed.'
                );
                return false;
            }

            card.dataset.postId = postId;
            card.dataset.postType = rawPost.post_type;
            container.prepend(card);
        }

        window.dispatchEvent(new CustomEvent(
            'emotion:notification-post-loaded',
            {
                detail: {
                    postId,
                    postType: rawPost.post_type,
                    card
                }
            }
        ));

        requestAnimationFrame(() => {
            card.scrollIntoView({
                behavior: 'smooth',
                block: 'center'
            });

            card.classList.add('notification-post-highlight');

            window.setTimeout(() => {
                card.classList.remove('notification-post-highlight');
            }, 2500);
        });

        return true;
    } catch (err) {
        console.error('[NOTIFICATION POST] Unexpected error:', err);
        return false;
    }
}

window.loadNotificationPost = loadNotificationPost;

// ================================================================

// ================================================================
// MODULE MAIN IIFE (UI Components & Event Handlers)
// ================================================================
(function () {
    'use strict';

    const _reactionLocks = new Set();
    const _followLocks = window._followLocks;
    const _followingAuthorIds =
        window._followingAuthorIds instanceof Map
            ? window._followingAuthorIds
            : (window._followingAuthorIds = new Map());
    const _activeObservers = window._activeObservers;
    let _infiniteScrollObserver = null;

    const LIKE_ACTIVE_COLOR = '#9b59b6';
    const HAHA_ACTIVE_COLOR = '#f39c12';
    const REACTION_INACTIVE_COLOR = '#65676b';

    if (!window._state) window._state = {};
    if (window._state.currentPage === undefined) window._state.currentPage = 0;
    if (window._state.hasMorePosts === undefined) window._state.hasMorePosts = true;
    if (window._state.isLoadingMore === undefined) window._state.isLoadingMore = false;
    if (window._state.postsPerPage === undefined) window._state.postsPerPage = 10;

    function formatTime(timestamp) {
        if (!timestamp) return "";
        let cleanTimestamp = String(timestamp);
        if (cleanTimestamp.includes('T')) {
            const parts = cleanTimestamp.split('.');
            if (parts.length > 1) {
                const subParts = parts[1].split(/[\+\-Z]/);
                const ms = subParts[0].substring(0, 3);
                const tzMatch = parts[1].match(/[\+\-Z].*$/);
                const tz = tzMatch ? tzMatch[0] : '';
                cleanTimestamp = parts[0] + '.' + ms + tz;
            }
        }
        let date = new Date(cleanTimestamp);
        if (isNaN(date.getTime())) {
            date = new Date(timestamp);
            if (isNaN(date.getTime())) return "";
        }
        const diff = Math.floor((new Date() - date) / 1000);
        if (diff < 60) return "ခုနကတင်";
        if (diff < 3600) return Math.floor(diff / 60) + " မိနစ်ခန့်က";
        if (diff < 86400) return Math.floor(diff / 3600) + " နာရီခန့်က";
        if (diff < 172800) return "မနေ့က";
        return date.toLocaleDateString('my-MM', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    window.formatTime = formatTime;

    function isValidUrl(url) {
        if (!url || typeof url !== 'string') return false;
        try {
            const parsed = new URL(url);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch (_) {
            return false;
        }
    }

    function _toast(message, type = 'info') {
        const toastFn = window.safeShowToast || window.showToastMessage || window.showToast;
        if (typeof toastFn === 'function') toastFn(message, type);
    }

    if (typeof window.createBadgeSpan !== 'function') {
        window.createBadgeSpan = function(icon, title = '') {
            const span = document.createElement('span');
            const lowerTitle = String(title).toLowerCase();

            let badgeClass = 'badge-bg';
            if (lowerTitle.includes('senior') || lowerTitle.includes('diamond') || icon === '🔑') badgeClass = 'senior-admin-bg';
            else if (lowerTitle.includes('crown') || icon === '👑') badgeClass = 'crown-bg';
            else if (lowerTitle.includes('gold') || icon === '⚡') badgeClass = 'gold-bg';
            else if (lowerTitle.includes('admin') || icon === '🇲🇲') badgeClass = 'admin-bg';

            span.className = `badge-clip ${badgeClass} badge-emoji`;
            span.title = safeSanitize(title);
            span.textContent = `${icon}`;
            return span;
        };
    }

    function getUserNameColor(profile, isHeader = false) {
        if (isHeader) {
            return 'linear-gradient(90deg, #f3b64d, #fff1b8, #f3b64d)';
        }

        if (!profile) {
            return '#1a1a2e';
        }

        if (profile.is_senior_admin === true) {
            return '#00d2ff';
        }

        if (profile.is_admin === true) {
            return '#e63946';
        }

        if (
            profile.has_badge === true ||
            profile.is_crown === true ||
            profile.is_gold === true
        ) {
            return '#8a2be2';
        }

        return '#1a1a2e';
    }
    window.getUserNameColor = getUserNameColor;

    function getDeviceId() {
        try {
            let deviceId = localStorage.getItem('app_device_id_v1');
            if (!deviceId || typeof deviceId !== 'string' || deviceId.trim() === '') {
                deviceId = 'dev_' + Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
                localStorage.setItem('app_device_id_v1', deviceId);
            }
            return deviceId;
        } catch (e) {
            return 'dev_fallback_' + Math.random().toString(36).substring(2, 10);
        }
    }

    // ============================================================
    // VIEW TRACKING ENGINE (Batched Async Syncing)
    // ============================================================
    const VIEW_BUFFER_KEY = 'pending_post_views_v1';
    const BATCH_INTERVAL_MS = 3 * 60 * 1000;

    function recordViewToBuffer(postId) {
        const pending = getStoredViewData(VIEW_BUFFER_KEY);
        pending[postId] = (pending[postId] || 0) + 1;
        setStoredViewData(VIEW_BUFFER_KEY, pending);
    }

    async function flushViewsToSupabase() {
        const client = window.supabaseClient;

        if (!client || typeof client.rpc !== 'function') {
            return;
        }

        // Snapshot only the views pending at the start of this flush.
        const currentBuffer = getStoredViewData(VIEW_BUFFER_KEY);
        const snapshot = {};

        for (const [postId, rawCount] of Object.entries(currentBuffer)) {
            const count = Number(rawCount);

            if (
                isValidUUID(postId) &&
                Number.isFinite(count) &&
                count > 0
            ) {
                snapshot[postId] = Math.floor(count);
            }
        }

        const postIds = Object.keys(snapshot);

        if (postIds.length === 0) {
            return;
        }

        const userId = isValidUUID(window._state?.currentUserId)
            ? window._state.currentUserId
            : null;

        const deviceId = getDeviceId();
        const processedIds = new Set();

        try {
            const { error } = await client.rpc(
                'increment_post_views_batch',
                {
                    p_post_ids: postIds,
                    p_user_id: userId,
                    p_device_id: deviceId
                }
            );

            if (!error) {
                // The batch RPC accepted the entire snapshot.
                postIds.forEach(id => processedIds.add(id));
            } else {
                // Fallback per post. Retain every failed item.
                console.warn(
                    '[FEED VIEWS] Batch failed; using per-post fallback.',
                    error
                );

                const results = await Promise.allSettled(
                    postIds.map(postId =>
                        client.rpc('increment_post_view', {
                            p_post_id: postId,
                            p_user_id: userId,
                            p_device_id: deviceId
                        })
                    )
                );

                results.forEach((result, index) => {
                    if (
                        result.status === 'fulfilled' &&
                        !result.value?.error
                    ) {
                        processedIds.add(postIds[index]);
                    } else {
                        console.warn(
                            '[FEED VIEWS] Retaining unprocessed view:',
                            postIds[index]
                        );
                    }
                });
            }
        } catch (error) {
            console.error('[FEED VIEWS] Flush failed:', error);
            return;
        }

        if (processedIds.size === 0) {
            return;
        }

        /*
         * Remove only the snapshot that was successfully processed.
         * Any additional views recorded while the RPC was running
         * remain in localStorage for the next flush.
         */
        const latestBuffer = getStoredViewData(VIEW_BUFFER_KEY);

        for (const postId of processedIds) {
            const oldCount = Number(snapshot[postId]) || 0;
            const latestCount = Number(latestBuffer[postId]) || 0;
            const remaining = latestCount - oldCount;

            if (remaining > 0) {
                latestBuffer[postId] = remaining;
            } else {
                delete latestBuffer[postId];
            }
        }

        if (Object.keys(latestBuffer).length > 0) {
            setStoredViewData(VIEW_BUFFER_KEY, latestBuffer);
        } else {
            try {
                localStorage.removeItem(VIEW_BUFFER_KEY);
            } catch (error) {
                console.warn(
                    '[FEED VIEWS] Could not clear empty buffer:',
                    error
                );
            }
        }
    }

    // ================================================================
    // VIEW FLUSH LIFECYCLE
    // ================================================================
    // Avoid multiple intervals if this module is evaluated more than
    // once (HMR / hot reload / duplicated script include).
    // ================================================================
    if (!window._feedViewFlushInterval) {
        window._feedViewFlushInterval = setInterval(
            flushViewsToSupabase,
            BATCH_INTERVAL_MS
        );
    }

    // ================================================================
    // FLUSH WHEN PAGE BECOMES HIDDEN
    // ================================================================
    // Bind exactly once across re-initializations.
    // ================================================================
    if (!window._feedViewVisibilityBound) {
        window._feedViewVisibilityBound = true;

        document.addEventListener(
            'visibilitychange',
            () => {
                if (
                    document.visibilityState ===
                    'hidden'
                ) {
                    flushViewsToSupabase();
                }
            }
        );
    }

    // ============================================================
    // ✅ FIX: trackPostView — View tracking ONLY
    //
    // - Video-specific observer ကို လုံးဝ ဖယ်ရှားလိုက်ပါပြီ
    // - Video auto-play logic လုံးဝ မရှိတော့ပါ
    // - User ကိုယ်တိုင် play control ကို နှိပ်မှ video play ဖြစ်မည်
    // - View count ကို IntersectionObserver တစ်ခုတည်းနဲ့သာ စောင့်ကြည့်တယ်
    // ============================================================
    function trackPostView(postCard, postId) {
        if (!postCard || !isValidUUID(postId)) return;

        if (_activeObservers.has(postId)) {
            _activeObservers.get(postId).disconnect();
            _activeObservers.delete(postId);
        }

        const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting && entry.intersectionRatio >= 0.75) {
                    const countElement = postCard.querySelector('.post-view-count');

                    if (countElement) {
                        const currentCount = Number(countElement.dataset.count);

                        const nextCount =
                            (Number.isFinite(currentCount) && currentCount >= 0
                                ? currentCount
                                : 0) + 1;

                        countElement.dataset.count = String(nextCount);
                        countElement.textContent = `${nextCount} Views`;
                    }

                    recordViewToBuffer(postId);

                    observer.unobserve(entry.target);
                    _activeObservers.delete(postId);
                }
            });
        }, { threshold: 0.75 });

        observer.observe(postCard);
        _activeObservers.set(postId, observer);
    }

    // ============================================================
    // TOGGLE FOLLOW & PRELOAD STATES
    // ============================================================
    async function toggleFollowStatus(currentUserId, targetUserId, isCurrentlyFollowing = false, buttonElement = null) {
        if (!currentUserId || !targetUserId || currentUserId === targetUserId || !isValidUUID(currentUserId) || !isValidUUID(targetUserId)) return;

        const lockKey = `${currentUserId}_${targetUserId}`;
        if (_followLocks.has(lockKey)) return;
        _followLocks.add(lockKey);

        const btn = buttonElement && buttonElement.nodeType === 1 ? buttonElement : null;
        if (btn) btn.disabled = true;

        try {
            const client =
                typeof window.getSupabaseClient === 'function'
                    ? window.getSupabaseClient()
                    : window.supabaseClient;

            if (!client || typeof client.rpc !== 'function') {
                throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
            }

            const authenticatedUserId = window._state?.currentUserId;

            if (
                !isValidUUID(authenticatedUserId) ||
                authenticatedUserId !== currentUserId
            ) {
                throw new Error('AUTH_REQUIRED');
            }

            if (
                !isValidUUID(targetUserId) ||
                targetUserId === authenticatedUserId
            ) {
                throw new Error('INVALID_FOLLOW_TARGET');
            }

            // Canonical RPC: the server determines the authenticated follower.
            const { data, error } = await client.rpc(
                'toggle_follow',
                {
                    p_following_id: targetUserId
                }
            );

            if (error) {
                console.error('[FOLLOW] toggle_follow failed:', error);
                throw error;
            }

            const result = Array.isArray(data) ? data[0] : data;

            const isFollowingResult =
                typeof result === 'boolean'
                    ? result
                    : typeof result?.is_following === 'boolean'
                        ? result.is_following
                        : null;

            if (isFollowingResult === null) {
                throw new Error('INVALID_FOLLOW_RESPONSE');
            }

            _followingAuthorIds.set(targetUserId, isFollowingResult);
            if (btn) {
                btn.innerText = isFollowingResult ? '−' : '+';
                btn.style.backgroundColor = isFollowingResult ? '#ef4444' : '#3b82f6';
                btn.dataset.isFollowing = isFollowingResult ? 'true' : 'false';
            }

            window.dispatchEvent(new CustomEvent('followStatusChanged', {
                detail: { targetUserId, isFollowing: isFollowingResult }
            }));

        } catch (err) {
            _toast(`❌ Follow/Unfollow မအောင်မြင်ပါ: ${err.message}`, 'error');
        } finally {
            setTimeout(() => _followLocks.delete(lockKey), 400);
            if (btn) btn.disabled = false;
        }
    }
    window.toggleFollowStatus = toggleFollowStatus;

    async function preloadFollowingStates(currentUserId, postsData) {
        if (!isValidUUID(currentUserId) || !Array.isArray(postsData) || postsData.length === 0) return;
        const authorIds = Array.from(new Set(postsData.map(p => p.user_id).filter(id => isValidUUID(id) && id !== currentUserId)));
        if (authorIds.length === 0) return;

        try {
            const { data } = await window.supabaseClient.from('followers').select('following_id').eq('follower_id', currentUserId).in('following_id', authorIds);
            authorIds.forEach(id => _followingAuthorIds.set(id, false));
            (data || []).forEach(row => { if (row?.following_id) _followingAuthorIds.set(row.following_id, true); });
        } catch (_) {}
    }
    window.preloadFollowingStates = preloadFollowingStates;

    // ============================================================
    // ✅ NEW: getCachedFollowingStatus
    //
    // ရှိပြီးသား _followingAuthorIds ကို read-only access ပေးတာပဲ။
    // DB operation အသစ် မရှိပါ။
    //
    // profile.js ရဲ့ initProfileFollowButton() က
    // ဒီ function ကိုခေါ်ပြီး current follow state ကို ရယူတယ်။
    // ============================================================
    function getCachedFollowingStatus(targetUserId) {
        if (!isValidUUID(targetUserId)) {
            return null;
        }

        if (!_followingAuthorIds.has(targetUserId)) {
            return null;
        }

        return _followingAuthorIds.get(targetUserId) === true;
    }

    window.getCachedFollowingStatus =
        getCachedFollowingStatus;

    async function handleCreatePost() {
    const btnPost =
        document.getElementById('btnPost');

    const postContent =
        document.getElementById('postContent');

    const rawContentText =
        postContent
            ? postContent.value.trim()
            : '';

    const selectedFiles =
        typeof window.getSelectedFiles ===
        'function'
            ? window.getSelectedFiles()
            : [];

    // ---------------------------------------------
    // BASIC VALIDATION
    // ---------------------------------------------
    if (
        !rawContentText &&
        selectedFiles.length === 0
    ) {
        _toast(
            'စာသား သို့မဟုတ် မီဒီယာဖိုင် ထည့်သွင်းပါ။',
            'warning'
        );
        return;
    }

    // ---------------------------------------------
    // AUTH CHECK
    // ---------------------------------------------
    const userId =
        window._state?.currentUserId || null;

    if (!isValidUUID(userId)) {
        _toast(
            'အကောင့်ဝင်ထားခြင်း မရှိပါ။',
            'error'
        );
        return;
    }

    if (!window.supabaseClient) {
        _toast(
            'Server connection မရရှိသေးပါ။',
            'error'
        );
        return;
    }

    // ---------------------------------------------
    // CREATE ENGINE CHECK
    // ---------------------------------------------
    if (
        typeof window.createNewPost !==
        'function'
    ) {
        console.error(
            '[FEED] createNewPost() is unavailable.'
        );

        _toast(
            'Post creation system မရရှိသေးပါ။',
            'error'
        );

        return;
    }

    // ---------------------------------------------
    // DOUBLE CLICK PROTECTION
    // ---------------------------------------------
    if (btnPost?.disabled) {
        return;
    }

    if (btnPost) {
        btnPost.disabled = true;
        btnPost.innerText = 'တင်နေသည်...';
    }

    try {

        // -----------------------------------------
        // SINGLE POST CREATION ENGINE
        //
        // upload.js owns:
        //   - media upload
        //   - post creation
        //
        // feed.js owns:
        //   - validation
        //   - button state
        //   - feed refresh
        // -----------------------------------------
        const result =
            await window.createNewPost(
                rawContentText,
                'feed',
                null
            );

        if (
            !result ||
            result.success !== true
        ) {
            throw new Error(
                result?.error ||
                'Post တင်၍ မရပါ။'
            );
        }

        // -----------------------------------------
        // SUCCESS UI
        // -----------------------------------------
        _toast(
            'Post အောင်မြင်စွာ တင်ပြီးပါပြီ',
            'success'
        );

        if (postContent) {
            postContent.value = '';
        }

        if (
            typeof window.cleanupMediaPreviews ===
            'function'
        ) {
            window.cleanupMediaPreviews();
        }

        // -----------------------------------------
        // REMOVE STALE FEED CACHE
        // -----------------------------------------
        localStorage.removeItem(
            FEED_CACHE_KEY
        );

        // -----------------------------------------
        // SINGLE FEED RELOAD
        // -----------------------------------------
        if (
            typeof window.loadFeedPosts ===
            'function'
        ) {
            await window.loadFeedPosts(true);
        }

    } catch (err) {

        console.error(
            '❌ handleCreatePost:',
            err
        );

        _toast(
            err?.message ||
            'Post တင်၍ မရပါ။',
            'error'
        );

    } finally {

        if (btnPost) {
            btnPost.disabled = false;
            btnPost.innerText = 'တင်မည်';
        }
    }
}

window.handleCreatePost =
    handleCreatePost;

// ================================================================
// TOGGLE PIN POST
// ================================================================

window.togglePinPost = async function(postId) {
    if (!isValidUUID(postId)) return;

    try {
        if (!window.supabaseClient) {
            throw new Error('Database မချိတ်ဆက်နိုင်ပါ');
        }

        const { data, error } =
            await window.supabaseClient.rpc(
                'secure_toggle_pin',
                {
                    p_post_id: postId
                }
            );

        if (error) throw error;

        _toast(
            '📌 Pin ပြောင်းလဲပြီးပါပြီ',
            'success'
        );

        window.loadFeedPosts(true);

    } catch (err) {
        console.error('Pin toggle error:', err);

        _toast(
            `❌ Pin ပြုလုပ်၍ မရပါ: ${err.message}`,
            'error'
        );
    }
};

    // ============================================================
    // ✅ FIX: deletePost — /api/delete-video Server Endpoint ကိုသုံး
    //
    // - Direct table access (.from('posts').delete()) လုံးဝ ဖယ်ရှား
    // - secure_delete_post RPC ကို ဖယ်ရှား
    // - /api/delete-video server endpoint ကိုသာ ခေါ်တယ်
    // - Video observer cleanup လည်း ဖယ်ရှား (video observer မရှိတော့)
    // - cleanupPending နဲ့ videoDeleted ကို Toast မှာ စစ်ဆေးတယ်
    //
    // ✅ COMPOSITE KEY FIX:
    // - posts table သည် (id, post_type) ကို Composite PK အဖြစ် သုံးထားသည်။
    // - ထို့ကြောင့် postId တစ်ခုတည်းဖြင့် Post တစ်ခုကို မသတ်မှတ်နိုင်ပါ။
    // - postType ကိုပါ လက်ခံပြီး API သို့ ပေးပို့ရမည်။
    // ============================================================
    window.deletePost = async function(postId, postType) {
        if (
            !isValidUUID(postId) ||
            !['feed', 'profile', 'page'].includes(postType) ||
            !confirm('ဒီ ပို့စ်ကို ဖျက်ရန် သေချာပါသလား။')
        ) return;

        try {
            if (!window.supabaseClient) {
                throw new Error('Database မချိတ်ဆက်နိုင်ပါ');
            }

            const { data: sessionData, error: sessionError } =
                await window.supabaseClient.auth.getSession();

            if (sessionError) throw sessionError;

            const accessToken = sessionData?.session?.access_token;

            if (!accessToken) {
                throw new Error(
                    'Login session မရှိတော့ပါ။ ပြန်ဝင်ပြီး ကြိုးစားပါ။'
                );
            }

            const response = await fetch('/api/delete-video', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${accessToken}`
                },
                body: JSON.stringify({ postId, postType })
            });

            let result;

            try {
                result = await response.json();
            } catch {
                throw new Error('Server မှ မှန်ကန်သော Response မရရှိပါ။');
            }

            if (
                !response.ok ||
                result?.success !== true ||
                result?.postDeleted !== true
            ) {
                throw new Error(
                    result?.error || 'Post ဖျက်ခြင်း မအောင်မြင်ပါ။'
                );
            }

            // ============================================================
            // ✅ TOAST — cleanupPending နှင့် videoDeleted ကို စစ်ဆေး
            // ============================================================
            if (result.cleanupPending === true) {
                _toast(
                    '🗑️ Post ဖျက်ပြီးပါပြီ (Video cleanup ကို နောက်မှ လုပ်ဆောင်ပါမည်)',
                    'success'
                );
            } else if (result.videoDeleted === true) {
                _toast(
                    '🗑️ Post နှင့် Video ဖျက်ပြီးပါပြီ',
                    'success'
                );
            } else {
                _toast(
                    '🗑️ Post ဖျက်ပြီးပါပြီ',
                    'success'
                );
            }

            if (_activeObservers.has(postId)) {
                try {
                    _activeObservers.get(postId).disconnect();
                } catch (_) {}
                _activeObservers.delete(postId);
            }

            document.querySelector(`[data-post-id="${postId}"]`)?.remove();
        } catch (err) {
            console.error('Delete post error:', err);
            _toast(`❌ Delete ပြုလုပ်၍ မရပါ: ${err.message}`, 'error');
        }
    };

    /* ================================================================
     * EMOTION — CANONICAL SHARE ENGINE
     * ------------------------------------------------
     * Rules:
     *   page    -> feed OR profile
     *   feed    -> profile
     *   profile -> profile
     *
     * DB source of truth:
     *   share_post_to_destination(
     *       p_post_id,
     *       p_source_post_type,
     *       p_destination
     *   )
     *
     * One user can share one original post only once:
     *   UNIQUE (sharer_id, post_id)
     * ================================================================ */
    const _feedShareLocks = new Set();

    function getFeedShareUrl(postId) {
        if (!isValidUUID(postId)) {
            throw new Error('INVALID_POST_ID');
        }

        return `${window.location.origin}/user.html?post=${encodeURIComponent(postId)}`;
    }

    async function copyFeedShareLink(url) {
        if (!url) {
            throw new Error('INVALID_SHARE_URL');
        }

        /* ------------------------------------------------------------
         * Preferred clipboard API
         * ------------------------------------------------------------ */
        if (
            navigator.clipboard &&
            typeof navigator.clipboard.writeText === 'function'
        ) {
            await navigator.clipboard.writeText(url);
            return true;
        }

        /* ------------------------------------------------------------
         * Legacy fallback
         * ------------------------------------------------------------ */
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        textarea.style.top = '0';

        document.body.appendChild(textarea);

        try {
            textarea.focus();
            textarea.select();

            const copied = document.execCommand('copy');

            if (!copied) {
                throw new Error('CLIPBOARD_COPY_FAILED');
            }

            return true;

        } finally {
            textarea.remove();
        }
    }

    /* ================================================================
     * SHARE DESTINATION POLICY
     * ================================================================ */
    function getShareDestinations(postType) {
        const type = String(postType || 'feed')
            .trim()
            .toLowerCase();

        if (type === 'page') {
            return ['feed', 'profile'];
        }

        if (type === 'feed' || type === 'profile') {
            return ['profile'];
        }

        return [];
    }

    /* ================================================================
     * DESTINATION LABEL
     * ================================================================ */
    function getShareDestinationLabel(destination) {
        return destination === 'feed'
            ? 'Feed'
            : 'Profile';
    }

    function showUnfollowConfirmDialog(displayName, triggerButton) {
    const existing = document.getElementById(
        'emotionUnfollowConfirm'
    );

    // Modal တစ်ခုရှိပြီးသားဆိုရင် နောက်တစ်ခု မဖွင့်ပါ။
    if (existing) {
        return Promise.resolve(false);
    }

    return new Promise((resolve) => {
        let finished = false;

        const overlay = document.createElement('div');
        overlay.id = 'emotionUnfollowConfirm';
        overlay.style.cssText =
            'position:fixed;inset:0;width:100%;height:100%;' +
            'background:rgba(0,0,0,0.55);' +
            'display:flex;align-items:center;justify-content:center;' +
            'z-index:1000000;padding:16px;box-sizing:border-box;';

        const dialog = document.createElement('div');
        dialog.style.cssText =
            'background:#fff;color:#1a1a2e;' +
            'border-radius:14px;padding:22px;' +
            'max-width:340px;width:100%;' +
            'box-shadow:0 10px 40px rgba(0,0,0,0.3);';

        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby',
            'emotionUnfollowTitle');
        dialog.setAttribute('aria-describedby',
            'emotionUnfollowSubtitle');

        const title = document.createElement('div');
        title.id = 'emotionUnfollowTitle';
        title.textContent = 'Unfollow လုပ်မှာ သေချာလား?';
        title.style.cssText =
            'font-size:16px;font-weight:700;margin-bottom:8px;';

        const subtitle = document.createElement('div');
        subtitle.id = 'emotionUnfollowSubtitle';
        subtitle.textContent =
            `${displayName || 'ဒီသူ'} ကို Unfollow လုပ်တော့မယ်။`;
        subtitle.style.cssText =
            'font-size:13px;color:#666;margin-bottom:20px;' +
            'line-height:1.6;overflow-wrap:anywhere;';

        const buttonWrap = document.createElement('div');
        buttonWrap.style.cssText =
            'display:flex;gap:10px;';

        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.textContent = 'မလုပ်တော့';
        cancelButton.style.cssText =
            'flex:1;min-height:44px;padding:10px;' +
            'border:1px solid #ddd;border-radius:8px;' +
            'background:#f5f5f5;color:#333;' +
            'font-size:14px;cursor:pointer;';

        const confirmButton = document.createElement('button');
        confirmButton.type = 'button';
        confirmButton.textContent = 'Unfollow';
        confirmButton.style.cssText =
            'flex:1;min-height:44px;padding:10px;' +
            'border:none;border-radius:8px;' +
            'background:#ef4444;color:#fff;' +
            'font-size:14px;font-weight:600;cursor:pointer;';

        const cleanup = (confirmed) => {
            if (finished) return;

            finished = true;

            document.removeEventListener(
                'keydown',
                onKeyDown
            );

            overlay.remove();

            if (triggerButton && triggerButton.isConnected) {
                requestAnimationFrame(() => {
                    triggerButton.focus();
                });
            }

            resolve(confirmed);
        };

        const close = () => cleanup(false);

        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
                return;
            }

            // Focus ကို Dialog အတွင်းမှာ ထိန်းထားပါ။
            if (event.key === 'Tab') {
                event.preventDefault();

                if (event.shiftKey) {
                    confirmButton.focus();
                } else {
                    cancelButton.focus();
                }
            }
        };

        cancelButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            close();
        });

        confirmButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            cleanup(true);
        });

        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) {
                close();
            }
        });

        buttonWrap.appendChild(cancelButton);
        buttonWrap.appendChild(confirmButton);

        dialog.appendChild(title);
        dialog.appendChild(subtitle);
        dialog.appendChild(buttonWrap);

        overlay.appendChild(dialog);

        document.addEventListener('keydown', onKeyDown);
        document.body.appendChild(overlay);

        requestAnimationFrame(() => {
            cancelButton.focus();
        });
    });
}
    /* ================================================================
     * DESTINATION PICKER
     *
     * Returns:
     *   'feed'
     *   'profile'
     *   null = cancelled
     *
     * No database operation happens here.
     * ================================================================ */
    function showShareDestinationPicker(postType) {
        const destinations = getShareDestinations(postType);

        if (!destinations.length) {
            return Promise.reject(
                new Error('SHARE_DESTINATION_NOT_ALLOWED')
            );
        }

        return new Promise((resolve) => {
            let finished = false;

            const existing = document.getElementById(
                'emotionShareDestinationPicker'
            );

            if (existing) {
                existing.remove();
            }

            const overlay = document.createElement('div');
            overlay.id = 'emotionShareDestinationPicker';
            overlay.className = 'emotion-share-picker-overlay';
            overlay.setAttribute('role', 'presentation');

            const dialog = document.createElement('div');
            dialog.className = 'emotion-share-picker';
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
            dialog.setAttribute(
                'aria-label',
                'Share destination'
            );

            const title = document.createElement('div');
            title.className = 'emotion-share-picker-title';
            title.textContent = 'Share to';

            const subtitle = document.createElement('div');
            subtitle.className = 'emotion-share-picker-subtitle';
            subtitle.textContent =
                'Choose one destination for this post.';

            const buttons = document.createElement('div');
            buttons.className = 'emotion-share-picker-buttons';

            const close = () => {
                if (finished) return;
                finished = true;

                document.removeEventListener(
                    'keydown',
                    onKeyDown
                );

                overlay.remove();
                resolve(null);
            };

            const choose = (destination) => {
                if (finished) return;

                if (!destinations.includes(destination)) {
                    return;
                }

                finished = true;

                document.removeEventListener(
                    'keydown',
                    onKeyDown
                );

                overlay.remove();
                resolve(destination);
            };

            destinations.forEach((destination) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className =
                    'emotion-share-destination-btn';
                button.dataset.destination = destination;
                button.textContent =
                    getShareDestinationLabel(destination);

                button.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    choose(destination);
                });

                buttons.appendChild(button);
            });

            const cancelButton = document.createElement('button');
            cancelButton.type = 'button';
            cancelButton.className =
                'emotion-share-picker-cancel';
            cancelButton.textContent = 'Cancel';

            cancelButton.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                close();
            });

            dialog.appendChild(title);
            dialog.appendChild(subtitle);
            dialog.appendChild(buttons);
            dialog.appendChild(cancelButton);

            overlay.appendChild(dialog);

            overlay.addEventListener('click', (event) => {
                if (event.target === overlay) {
                    close();
                }
            });

            const onKeyDown = (event) => {
                if (event.key === 'Escape') {
                    close();
                }
            };

            document.addEventListener(
                'keydown',
                onKeyDown
            );

            document.body.appendChild(overlay);

            const firstButton =
                buttons.querySelector('button');

            if (firstButton) {
                requestAnimationFrame(() => {
                    firstButton.focus();
                });
            }
        });
    }

    /* ================================================================
     * CANONICAL DB SHARE CALL
     * ================================================================ */
    async function registerFeedPostShare(
        postId,
        sourcePostType,
        destination
    ) {
        if (!isValidUUID(postId)) {
            throw new Error('INVALID_POST_ID');
        }

        const sourceType = String(
            sourcePostType || ''
        )
            .trim()
            .toLowerCase();

        const target = String(
            destination || ''
        )
            .trim()
            .toLowerCase();

        const allowed =
            getShareDestinations(sourceType);

        if (!allowed.includes(target)) {
            throw new Error(
                'SHARE_DESTINATION_NOT_ALLOWED'
            );
        }

        const client =
            typeof window.getSupabaseClient === 'function'
                ? window.getSupabaseClient()
                : window.supabaseClient;

        if (
            !client ||
            typeof client.rpc !== 'function'
        ) {
            throw new Error(
                'SUPABASE_CLIENT_UNAVAILABLE'
            );
        }

        const { data, error } = await client.rpc(
            'share_post_to_destination',
            {
                p_post_id: postId,
                p_source_post_type: sourceType,
                p_destination: target
            }
        );

        if (error) {
            console.error(
                '[SHARE] share_post_to_destination failed:',
                error
            );
            throw error;
        }

        /*
         * Supabase RPC normally returns jsonb directly.
         * Keep this tolerant in case the client receives
         * a one-row array from an altered RPC wrapper.
         */
        const result =
            Array.isArray(data)
                ? data[0]
                : data;

        if (
            !result ||
            result.success !== true
        ) {
            const message =
                result &&
                typeof result.message === 'string'
                    ? result.message
                    : 'SHARE_FAILED';

            throw new Error(message);
        }

        return result;
    }

    /* ================================================================
     * UPDATE SHARE COUNT
     * ================================================================ */
    function updatePostShareCount(postId, shareCount) {
        if (!isValidUUID(postId)) {
            return;
        }

        const count =
            Number.isFinite(Number(shareCount))
                ? Number(shareCount)
                : 0;

        const cards = document.querySelectorAll(
            `.post-card[data-post-id="${CSS.escape(postId)}"]`
        );

        cards.forEach((card) => {
            const countNodes = card.querySelectorAll(
                '.shares-stat-text .share-count'
            );

            countNodes.forEach((node) => {
                node.textContent = String(count);
            });
        });
    }

    /* ================================================================
     * SHARE BUTTON STATE
     * ================================================================ */
    function restoreShareButton(button) {
        if (!button) return;

        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.classList.remove(
            'is-sharing'
        );
    }

    /* ================================================================
     * MAIN SHARE ENTRY
     * ================================================================ */
    window.sharePost = async function (
        postId,
        postContent = '',
        button = null,
        postType = 'feed'
    ) {
        if (!isValidUUID(postId)) {
            console.warn(
                '[SHARE] Invalid post id:',
                postId
            );
            return false;
        }

        const sourceType = String(
            postType || 'feed'
        )
            .trim()
            .toLowerCase();

        const destinations =
            getShareDestinations(sourceType);

        if (!destinations.length) {
            console.warn(
                '[SHARE] Unsupported source type:',
                sourceType
            );
            return false;
        }

        /*
         * One frontend lock per original post.
         * DB UNIQUE constraint remains the real protection.
         */
        if (_feedShareLocks.has(postId)) {
            return false;
        }

        _feedShareLocks.add(postId);

        if (button) {
            button.disabled = true;
            button.setAttribute(
                'aria-busy',
                'true'
            );
            button.classList.add(
                'is-sharing'
            );
        }

        try {
            /* --------------------------------------------------------
             * 1. User MUST choose destination first.
             * -------------------------------------------------------- */
            const destination =
                await showShareDestinationPicker(
                    sourceType
                );

            /*
             * User cancelled.
             * No RPC.
             * No share_count change.
             * No clipboard action.
             */
            if (!destination) {
                return false;
            }

            /* --------------------------------------------------------
             * 2. Atomic server-side share
             * -------------------------------------------------------- */
            const result = await registerFeedPostShare(
                postId,
                sourceType,
                destination
            );

            /*
             * DB is the source of truth.
             */
            updatePostShareCount(
                postId,
                result.share_count
            );

            /*
             * Mark current button as completed.
             * This is UX only.
             */
            if (button) {
                button.dataset.shared = 'true';
                button.classList.add(
                    'is-shared'
                );
            }

            /* --------------------------------------------------------
             * 3. Preserve existing link-share behavior,
             *    but only AFTER the internal share succeeds.
             * -------------------------------------------------------- */
            try {
                const url = getFeedShareUrl(postId);
                await copyFeedShareLink(url);
            } catch (copyError) {
                /*
                 * Clipboard failure must NOT undo
                 * a successful database share.
                 */
                console.warn(
                    '[SHARE] Link copy failed after successful share:',
                    copyError
                );
            }

            /*
             * Optional app-level notification hook.
             * Use existing toast system if present.
             */
            if (
                typeof window.showToast === 'function'
            ) {
                window.showToast(
                    `Shared to ${getShareDestinationLabel(destination)}`
                );
            }

            return true;

        } catch (error) {
            console.error(
                '[SHARE] Failed:',
                error
            );

            /*
             * Already-shared is expected DB protection,
             * not a system crash.
             */
            const message =
                error &&
                typeof error.message === 'string'
                    ? error.message
                    : '';

            if (
                message === 'ALREADY_SHARED' ||
                message.toLowerCase().includes(
                    'already'
                )
            ) {
                if (
                    typeof window.showToast ===
                    'function'
                ) {
                    window.showToast(
                        'You already shared this post.'
                    );
                }
            } else if (
                typeof window.showToast === 'function'
            ) {
                window.showToast(
                    'Unable to share this post.'
                );
            }

            return false;

        } finally {
            _feedShareLocks.delete(postId);
            restoreShareButton(button);
        }
    };

    // ============================================================
    // ✅ REMOVED: window.handlePostReaction — Duplicate Handler ကို ဖယ်လိုက်ပါပြီ
    // ============================================================
    // အကြောင်းရင်း:
    // - reaction.js က canonical version ကို window.handlePostReaction အဖြစ် export လုပ်ပြီးသား
    // - feed.js က ထပ် overwrite လုပ်ရင် reaction.js ရဲ့ canonical logic ကို ဖျက်လိုက်သလို ဖြစ်သွားမယ်
    // - DB → feed.js initial state → reaction.js click → RPC → DB result → UI ဆိုတဲ့
    //   single-source-of-truth flow ကို ဖျက်ဆီးမယ်
    // - ဒါကြောင့် handlePostReaction ကို feed.js မှာ လုံးဝ မထားတော့ပါ။
    // - reaction.js ထဲက window.handlePostReaction ကသာ တစ်ခုတည်း တာဝန်ယူပါမယ်။
    // ============================================================

    // ============================================================
    // ✅ SAFE REACTION BRIDGE
    // window.handlePostReaction မရှိသေးရင် crash မဖြစ်စေရန် guard
    // ============================================================
    function invokePostReaction(postId, reactionType, container, activeBtn, otherBtn) {
        const handler =
            window.handlePostReaction ||
            window.togglePostReaction;

        if (typeof handler !== 'function') {
            _toast('⚠️ Reaction စနစ် တင်ယူနေဆဲ ဖြစ်ပါသည်', 'warning');
            return null;
        }

        try {
            return handler(postId, reactionType, container, activeBtn, otherBtn);
        } catch (err) {
            console.error('[FEED] reaction handler failed:', err);
            return null;
        }
    }
    window.invokePostReaction = invokePostReaction;

    // ============================================================
    // LIGHTBOX MODULE (Enhanced Mobile Experience)
    // ============================================================
    let _lightboxImages = [];
    let _lightboxCurrentIndex = 0;
    let _lightboxModal = null;
    let _lightboxVideo = null;
    let _lightboxKeydownHandler = null;

    window.openMediaLightbox = function(url, isVideo = false, allUrls = null, currentIndex = 0) {
        if (!isValidUrl(url)) return;

        if (!allUrls) {
            const activeEl = document.activeElement;
            const postCard = activeEl ? activeEl.closest('[data-post-id]') : document.querySelector('[data-post-id]');
            if (postCard) {
                const imgElements = postCard.querySelectorAll('.post-media-container img');
                if (imgElements.length > 0) {
                    allUrls = Array.from(imgElements).map(img => img.src).filter(isValidUrl);
                    currentIndex = allUrls.indexOf(url);
                }
            }
        }

        if (allUrls && Array.isArray(allUrls) && allUrls.length > 0) {
            _lightboxImages = allUrls.filter(isValidUrl);
            _lightboxCurrentIndex = currentIndex >= 0 ? currentIndex : 0;
        } else {
            _lightboxImages = [url];
            _lightboxCurrentIndex = 0;
        }

        if (isVideo) {
            openVideoLightbox(url);
            return;
        }

        openImageSlideshow();
    };

    function openImageSlideshow() {
        let modal = document.getElementById('mediaLightboxModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'mediaLightboxModal';
            modal.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.95);display:flex;align-items:center;justify-content:center;z-index:999999;touch-action:manipulation;';

            const closeBtn = document.createElement('span');
            closeBtn.textContent = '×';
            closeBtn.style.cssText = 'position:absolute;top:20px;right:25px;color:#fff;font-size:40px;font-weight:bold;cursor:pointer;z-index:1000000;padding:10px;';
            closeBtn.onclick = () => closeLightbox();

            // ✅ FIX: Phone screen သေးလို့ prevBtn (‹) ဖျက်လိုက်ပါပြီ
            // Swipe (လက်နဲ့ ဆွဲ) နဲ့ ဘယ်ဘက် ကြည့်နိုင်ဆဲဖြစ်ပါတယ်
            // (navigateLightbox(-1) က touch handler ထဲမှာ ရှိပါတယ်)

            // ✅ FIX: Phone screen သေးလို့ nextBtn (›) ဖျက်လိုက်ပါပြီ
            // Swipe (လက်နဲ့ ဆွဲ) နဲ့ ညာဘက် ကြည့်နိုင်ဆဲဖြစ်ပါတယ်
            // (navigateLightbox(1) က touch handler ထဲမှာ ရှိပါတယ်)

            const counter = document.createElement('div');
            counter.id = 'lightboxCounter';
            counter.style.cssText = 'position:absolute;bottom:30px;left:50%;transform:translateX(-50%);color:#fff;font-size:16px;background:rgba(0,0,0,0.7);padding:8px 16px;border-radius:20px;z-index:1000000;';

            const contentWrap = document.createElement('div');
            contentWrap.id = 'mediaModalContent';
            contentWrap.style.cssText = 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;position:relative;';

            modal.appendChild(closeBtn);
            // ✅ FIX: prevBtn နဲ့ nextBtn ကို append မလုပ်တော့ပါ
            modal.appendChild(counter);
            modal.appendChild(contentWrap);

            document.body.appendChild(modal);
        }

        if (_lightboxKeydownHandler) {
            document.removeEventListener('keydown', _lightboxKeydownHandler);
        }
        _lightboxKeydownHandler = (e) => {
            if (!_lightboxModal) return;
            if (e.key === 'ArrowLeft') navigateLightbox(-1);
            if (e.key === 'ArrowRight') navigateLightbox(1);
            if (e.key === 'Escape') closeLightbox();
        };
        document.addEventListener('keydown', _lightboxKeydownHandler);

        if (!modal.dataset.touchBound) {
            modal.dataset.touchBound = 'true';
            let touchStartX = 0;
            let touchEndX = 0;
            modal.addEventListener('touchstart', (e) => {
                touchStartX = e.changedTouches[0].screenX;
            }, { passive: true });
            modal.addEventListener('touchend', (e) => {
                touchEndX = e.changedTouches[0].screenX;
                const diff = touchStartX - touchEndX;
                if (Math.abs(diff) > 50) {
                    if (diff > 0) navigateLightbox(1);
                    else navigateLightbox(-1);
                }
            }, { passive: true });
        }

        _lightboxModal = modal;
        modal.style.display = 'flex';
        renderLightboxImage();
    }

    function renderLightboxImage() {
        const container = document.getElementById('mediaModalContent');
        if (!container) return;

        container.replaceChildren();

        const img = document.createElement('img');
        img.src = _lightboxImages[_lightboxCurrentIndex];
        img.style.cssText = 'max-width:95%;max-height:95%;object-fit:contain;border-radius:4px;';
        img.alt = `Image ${_lightboxCurrentIndex + 1} of ${_lightboxImages.length}`;
        container.appendChild(img);

        const counter = document.getElementById('lightboxCounter');
        if (counter && _lightboxImages.length > 1) {
            counter.textContent = `${_lightboxCurrentIndex + 1} / ${_lightboxImages.length}`;
            counter.style.display = 'block';
        } else if (counter) {
            counter.style.display = 'none';
        }
    }

    function navigateLightbox(direction) {
        if (!_lightboxImages || _lightboxImages.length <= 1) return;
        _lightboxCurrentIndex = (_lightboxCurrentIndex + direction + _lightboxImages.length) % _lightboxImages.length;
        renderLightboxImage();
    }

    function openVideoLightbox(url) {
        let modal = document.getElementById('mediaLightboxModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'mediaLightboxModal';
            modal.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.95);display:flex;align-items:center;justify-content:center;z-index:999999;touch-action:manipulation;';

            const closeBtn = document.createElement('span');
            closeBtn.textContent = '×';
            closeBtn.style.cssText = 'position:absolute;top:20px;right:25px;color:#fff;font-size:40px;font-weight:bold;cursor:pointer;z-index:1000000;padding:10px;';
            closeBtn.onclick = () => closeLightbox();

            const contentWrap = document.createElement('div');
            contentWrap.id = 'mediaModalContent';
            contentWrap.style.cssText = 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;';

            modal.appendChild(closeBtn);
            modal.appendChild(contentWrap);
            document.body.appendChild(modal);
        }

        _lightboxModal = modal;
        const container = document.getElementById('mediaModalContent');
        container.replaceChildren();

        if (url.includes('iframe.mediadelivery.net')) {
            const iframe = document.createElement('iframe');
            iframe.src = url + '?autoplay=true&loop=false&muted=false';
            iframe.style.cssText = 'width:95%;height:95%;border:none;max-width:100%;max-height:100%;';
            iframe.allow = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen';
            iframe.allowFullscreen = true;
            container.appendChild(iframe);
        } else {
            const video = document.createElement('video');
            video.src = url;
            video.controls = true;
            video.autoplay = true;
            video.playsInline = true;
            video.style.cssText = 'max-width:95%;max-height:95%;object-fit:contain;border-radius:8px;';
            _lightboxVideo = video;
            container.appendChild(video);

            video.play().catch(() => {});
        }

        modal.style.display = 'flex';
    }

    function closeLightbox() {
        if (_lightboxKeydownHandler) {
            document.removeEventListener('keydown', _lightboxKeydownHandler);
            _lightboxKeydownHandler = null;
        }

        if (_lightboxModal) {
            if (_lightboxVideo) {
                _lightboxVideo.pause();
                _lightboxVideo.src = '';
                _lightboxVideo = null;
            }

            _lightboxModal.remove();
            _lightboxModal = null;
            _lightboxImages = [];
            _lightboxCurrentIndex = 0;
        }
    }
    window.closeLightbox = closeLightbox;

    // ============================================================
    // UI HEADER DISPLAY & BADGES
    // ============================================================
    function updateHeaderDisplayName() {
        const headerDisplayNameEl = document.getElementById('userNameDisplay') || document.getElementById('headerDisplayName') || document.querySelector('.header-display-name');
        if (!headerDisplayNameEl) return;

        const uploadStateUser = (window._uploadState && window._uploadState.currentUserData) ? window._uploadState.currentUserData : null;
        const stateUser = window._state?.currentUserData || null;

        if (!uploadStateUser && !stateUser) {
            headerDisplayNameEl.textContent = 'User Name';
            return;
        }

        const displayName = (uploadStateUser?.display_name) || (stateUser?.display_name) || (uploadStateUser?.username) || (stateUser?.username) || 'User';

        headerDisplayNameEl.textContent = displayName;
        headerDisplayNameEl.style.background = getUserNameColor(null, true);
        headerDisplayNameEl.style.webkitBackgroundClip = 'text';
        headerDisplayNameEl.style.backgroundClip = 'text';
        headerDisplayNameEl.style.webkitTextFillColor = 'transparent';
        headerDisplayNameEl.style.color = 'transparent';
        headerDisplayNameEl.style.fontWeight = '800';
        headerDisplayNameEl.style.letterSpacing = '0.5px';
        headerDisplayNameEl.style.textShadow = '0 0 10px rgba(255, 215, 0, 0.65), 0 0 22px rgba(255, 180, 0, 0.45)';
        headerDisplayNameEl.style.filter = 'drop-shadow(0 0 6px rgba(255, 215, 0, 0.55))';
    }
    window.updateHeaderDisplayName = updateHeaderDisplayName;

    window.loadNewsFeed = loadFeedPosts;

    // ============================================================
    // AUTH STATE CHANGE — INITIAL LOGIN FIX
    // ============================================================
    let _lastFeedAuthUserId = null;
    let _authFeedReloadTimer = null;
    let _feedAuthInitialized = false;

    window.addEventListener('authStateChanged', (e) => {
        const detail = e.detail || {};
        const user = detail.user || null;
        const nextUserId = user?.id || null;
        const eventType = detail.event || 'UNKNOWN';
        const shouldForceReload = detail.forceFeedReload === true;

        console.log(
            '🔐 Auth Changed:',
            eventType,
            nextUserId || 'Guest',
            'Reload:',
            shouldForceReload
        );

        if (window._state) {
            window._state.currentUser = user;
            window._state.currentUserId = nextUserId;
        }

        if (typeof window.updateHeaderDisplayName === 'function') {
            window.updateHeaderDisplayName();
        }

        // First auth event: remember the initial state.
        if (!_feedAuthInitialized) {
            _feedAuthInitialized = true;
            _lastFeedAuthUserId = nextUserId;

            console.log(
                '[FEED AUTH] Initial auth event received:',
                eventType,
                nextUserId || 'GUEST'
            );

            // INITIAL_SESSION only initializes state.
            if (eventType !== 'SIGNED_IN' && eventType !== 'SIGNED_OUT') {
                return;
            }

            // SIGNED_IN / SIGNED_OUT must continue to refresh Feed.
        }

        if (!shouldForceReload) {
            return;
        }

        if (nextUserId === _lastFeedAuthUserId &&
            eventType !== 'SIGNED_IN') {
            console.log('⏭️ Feed reload skipped: same authenticated user');
            return;
        }

        _lastFeedAuthUserId = nextUserId;

        clearTimeout(_authFeedReloadTimer);

        _authFeedReloadTimer = setTimeout(() => {
            if (typeof window.loadFeedPosts !== 'function') {
                console.warn('[FEED AUTH] loadFeedPosts unavailable');
                return;
            }

            console.log('🔄 Auth change requires feed refresh');

            window.loadFeedPosts(true);
        }, 150);
    });

    window.addEventListener('followStatusChanged', (e) => {
        const detail = e.detail || {};
        const { targetUserId, isFollowing } = detail;
        if (isValidUUID(targetUserId) && typeof isFollowing === 'boolean') {
            _followingAuthorIds.set(targetUserId, isFollowing);
        }
    });

    // ================================================================
    // INFINITE SCROLL
    // ================================================================
    function setupInfiniteScroll() {
        const feed = document.getElementById(
            'newsFeed'
        );

        if (!feed) {
            return;
        }

        // ------------------------------------------------------------
        // Disconnect previous observer
        // ------------------------------------------------------------
        if (_infiniteScrollObserver) {
            try {
                _infiniteScrollObserver.disconnect();
            } catch (err) {
                console.warn(
                    '[Feed] Failed to disconnect old observer:',
                    err
                );
            }
            _infiniteScrollObserver = null;
        }

        if (
            typeof IntersectionObserver !== 'function'
        ) {
            console.warn(
                '[Feed] IntersectionObserver unavailable.'
            );
            return;
        }

        // ------------------------------------------------------------
        // Create exactly one observer
        // ------------------------------------------------------------
        _infiniteScrollObserver = new IntersectionObserver(
            (entries) => {
                const entry = entries[0];

                if (
                    !entry ||
                    !entry.isIntersecting
                ) {
                    return;
                }

                const state = window._state || {};

                if (
                    state.hasMorePosts !== true
                ) {
                    return;
                }

                if (
                    state.isLoadingMore === true
                ) {
                    return;
                }

                loadFeedPosts(false);
            },
            {
                root: null,
                // Start loading before user
                // reaches the absolute bottom.
                rootMargin: '500px 0px',
                threshold: 0
            }
        );

        // ------------------------------------------------------------
        // Observe current last post
        // ------------------------------------------------------------
        const lastPost = feed.lastElementChild;

        if (lastPost) {
            _infiniteScrollObserver.observe(
                lastPost
            );
        }
    }

    window.setupInfiniteScroll = setupInfiniteScroll;

    // ============================================================
    // POST ELEMENT BUILDER
    // ============================================================
    function renderPostMedia(post) {
        const mediaWrapper = document.createElement('div');
        mediaWrapper.className = 'post-media-wrapper';

        // ============================================================
        // ✅ FIX: Bunny video ကို media_urls မရှိလည်း render လုပ်ခွင့်ပြု
        //
        // Bunny video ရဲ့ အဓိက identifier က bunny_video_id ဖြစ်တာကြောင့်
        // media_urls: [] ဖြစ်နေရင်တောင် video render လုပ်ရမယ်။
        // ============================================================
        if (
            !post ||
            (
                (!post.media_urls ||
                 post.media_urls.length === 0) &&
                !post.bunny_video_id &&
                !post.video_url
            )
        ) {
            return mediaWrapper;
        }

        const hasBunnyVideo = !!post.bunny_video_id;
        const hasVideoUrl = !!(post.video_url || (Array.isArray(post.media_urls) && post.media_urls[0] && /\.(mp4|webm|mov|m4v|avi|ogg|mkv|3gp|m3u8)$/i.test(post.media_urls[0])));
        const isVideoPost = post.media_type === 'video' || hasBunnyVideo || hasVideoUrl;

        if (isVideoPost) {
            const videoWrap = document.createElement('div');
            videoWrap.style.cssText = 'position:relative; background:#000; border-radius:8px; overflow:hidden; margin-top:8px; padding-top:56.25%; cursor:pointer;';

            videoWrap.addEventListener('click', () => {
                if (post.bunny_video_id) {
                    const embedUrl = `https://iframe.mediadelivery.net/embed/${window.BUNNY_LIBRARY_ID || '740651'}/${post.bunny_video_id}`;
                    window.openMediaLightbox(embedUrl, true);
                } else if (post.video_url || (Array.isArray(post.media_urls) && post.media_urls[0])) {
                    window.openMediaLightbox(post.video_url || post.media_urls[0], true);
                }
            });

            const zoomIcon = document.createElement('div');
            zoomIcon.textContent = '⛶';
            zoomIcon.style.cssText = 'position:absolute;top:10px;right:10px;color:white;background:rgba(0,0,0,0.5);border-radius:50%;width:36px;height:36px;display:flex;align-items:center;justify-content:center;font-size:18px;z-index:10;pointer-events:none;opacity:0;transition:opacity 0.3s;';
            videoWrap.appendChild(zoomIcon);

            videoWrap.addEventListener('mouseenter', () => { zoomIcon.style.opacity = '1'; });
            videoWrap.addEventListener('mouseleave', () => { zoomIcon.style.opacity = '0'; });

            if (post.bunny_video_id) {
                const LIBRARY_ID = window.BUNNY_LIBRARY_ID || '740651';
                const iframe = document.createElement('iframe');
                iframe.src = `https://iframe.mediadelivery.net/embed/${LIBRARY_ID}/${post.bunny_video_id}?autoplay=false&loop=false&muted=false&preload=true`;
                iframe.loading = 'eager';
                iframe.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; border:none;';
                iframe.allow = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;';
                iframe.allowFullscreen = true;
                videoWrap.appendChild(iframe);
            } else if (post.video_url || (Array.isArray(post.media_urls) && post.media_urls[0])) {
                const videoSrc = post.video_url || post.media_urls[0];
                const video = document.createElement('video');
                video.controls = true;
                video.setAttribute('playsinline', 'true');
                video.setAttribute('preload', 'metadata');
                video.muted = true;
                video.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; object-fit:contain;';

                // ✅ FIX: Do NOT auto-play. User must click native play control.

                video.onerror = () => {
                    videoWrap.innerHTML = '';
                    const errorDiv = document.createElement('div');
                    errorDiv.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:8px; color:#fff; background:#333;';
                    errorDiv.innerHTML = '<div style="font-size:36px;">🎬</div><div style="font-size:12px;">Video Load Failed</div>';
                    videoWrap.appendChild(errorDiv);
                };

                if (videoSrc.includes('.m3u8')) {
                    if (video.canPlayType('application/vnd.apple.mpegurl')) {
                        video.src = videoSrc;
                    } else if (window.Hls && window.Hls.isSupported()) {
                        const hls = new window.Hls({
                            maxBufferLength: 30,
                            maxMaxBufferLength: 60,
                            enableWorker: true,
                            lowLatencyMode: false
                        });
                        hls.loadSource(videoSrc);
                        hls.attachMedia(video);
                        hls.on(window.Hls.Events.ERROR, (event, data) => {
                            console.error('HLS Error:', data);
                            if (data.fatal) {
                                switch (data.type) {
                                    case window.Hls.ErrorTypes.NETWORK_ERROR:
                                        hls.startLoad();
                                        break;
                                    case window.Hls.ErrorTypes.MEDIA_ERROR:
                                        hls.recoverMediaError();
                                        break;
                                    default:
                                        hls.destroy();
                                        videoWrap.innerHTML = '';
                                        const errorDiv = document.createElement('div');
                                        errorDiv.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:8px; color:#fff; background:#333;';
                                        errorDiv.innerHTML = '<div style="font-size:36px;">🎬</div><div style="font-size:12px;">HLS Playback Error</div>';
                                        videoWrap.appendChild(errorDiv);
                                        break;
                                }
                            }
                        });
                    } else {
                        videoWrap.innerHTML = '';
                        const errorDiv = document.createElement('div');
                        errorDiv.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:8px; color:#fff; background:#333;';
                        errorDiv.innerHTML = '<div style="font-size:36px;">🎬</div><div style="font-size:12px;">HLS Not Supported</div>';
                        videoWrap.appendChild(errorDiv);
                    }
                } else {
                    video.src = videoSrc;
                }

                videoWrap.appendChild(video);
            }

            mediaWrapper.appendChild(videoWrap);
            return mediaWrapper;
        }

        if (post.media_urls && (Array.isArray(post.media_urls) ? post.media_urls.length > 0 : !!post.media_urls)) {
            let mediaList = post.media_urls;
            if (typeof mediaList === 'string') {
                try {
                    mediaList = JSON.parse(mediaList);
                } catch (e) {
                    mediaList = [mediaList];
                }
            }

            if (Array.isArray(mediaList) && mediaList.length > 0) {
                const validMedia = mediaList.filter(isValidUrl);
                if (validMedia.length > 0) {
                    const mediaContainer = document.createElement('div');
                    mediaContainer.className = 'post-media-container post-media-grid';

                    const gridCols = validMedia.length === 1 ? '1fr' : validMedia.length === 2 ? '1fr 1fr' : 'repeat(auto-fit, minmax(120px, 1fr))';
                    mediaContainer.style.cssText = `display: grid; gap: 6px; grid-template-columns: ${gridCols}; margin-top: 8px;`;

                    validMedia.forEach((url, index) => {
                        const imgWrap = document.createElement('div');
                        imgWrap.style.cssText = 'position:relative; background:#e9ecef; border-radius:8px; overflow:hidden; min-height:150px; cursor:pointer;';

                        const mediaImg = document.createElement('img');
                        mediaImg.src = url;
                        mediaImg.alt = 'Post media image';
                        mediaImg.loading = 'lazy';
                        mediaImg.style.cssText = 'width:100%; height:200px; object-fit:cover; border-radius:8px; cursor:pointer; transition:opacity 0.3s; opacity:0;';

                        mediaImg.onload = () => { mediaImg.style.opacity = '1'; };
                        mediaImg.onerror = () => {
                            imgWrap.textContent = '⚠️ Picture load failed';
                            imgWrap.style.cssText = 'display:flex; align-items:center; justify-content:center; font-size:12px; color:#888; background:#f8f9fa; height:150px; border-radius:8px;';
                        };

                        mediaImg.onclick = () => {
                            window.openMediaLightbox(url, false, validMedia, index);
                        };
                        imgWrap.appendChild(mediaImg);
                        mediaContainer.appendChild(imgWrap);
                    });
                    mediaWrapper.appendChild(mediaContainer);
                }
            }
        }

        return mediaWrapper;
    }
    window.renderPostMedia = renderPostMedia;

    function createPostElement(post) {
        const container = document.createElement('div');
        container.className = 'post-card';
        // ✅ FIX: Pin အရောင်ပြောင်းတဲ့ လိုင်းကို ဖယ်ရှားလိုက်ပါပြီ
        // if (post.is_pinned) container.classList.add('pinned-post');
        container.dataset.postId = post.id;
        container.dataset.postType = post.post_type || 'feed';

        const header = document.createElement('div');
        header.className = 'post-header';
        header.style.cssText = 'display:flex; justify-content:space-between; align-items:flex-start; position:relative; padding-right:56px; margin-bottom:10px;';

        const leftHeader = document.createElement('div');
        leftHeader.style.cssText = 'display:flex; align-items:center; gap:12px; flex:1; min-width:0;';

        const profile = {
            display_name: post.author_display_name,
            avatar_url: post.author_avatar_url,
            is_crown: post.author_is_crown,
            is_gold: post.author_is_gold,
            has_badge: post.author_has_badge,
            is_admin: post.author_is_admin,
            is_senior_admin: post.author_is_senior_admin
        };

        const userId = post.user_id;

        // ============================================================
        // ORIGINAL PAGE ATTRIBUTION
        // ============================================================
        const originalPageName =
            post.original_post_type === 'page' &&
            post.source_post_id
                ? String(post.original_page_name || '').trim()
                : '';

        const originalPageAvatar =
            post.original_post_type === 'page' &&
            post.source_post_id
                ? String(post.original_page_avatar_url || '').trim()
                : '';

        const originalPageId =
            post.original_post_type === 'page' &&
            post.source_post_id
                ? post.original_page_id || null
                : null;

        const displayName = profile.display_name || `User ${String(userId || '').slice(0, 8)}`;
        const fallbackAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=264653&color=fff&bold=true`;
        const avatarUrl = (typeof isValidUrl === 'function' && isValidUrl(profile.avatar_url)) ? profile.avatar_url : fallbackAvatar;

        const uploadStateUser = (window._uploadState && window._uploadState.currentUserData) ? window._uploadState.currentUserData : {};
        const stateUser = window._state?.currentUserData || {};
        const currentUser = Object.assign({}, stateUser, uploadStateUser);

        const currentUserId = window._state?.currentUserId || currentUser.id || null;
        const isOwnPost = !!(currentUserId && userId && currentUserId === userId);
        const isFollowingAuthor = _followingAuthorIds.get(userId) === true;

        const avatarWrapper = document.createElement('div');
        avatarWrapper.className = 'relative inline-block';
        avatarWrapper.style.cssText = 'position:relative; display:inline-block; flex-shrink:0;';

        const img = document.createElement('img');
        img.className = 'post-avatar';
        img.src = avatarUrl;
        img.onerror = () => { img.src = fallbackAvatar; };
        avatarWrapper.appendChild(img);

        if (!isOwnPost && isValidUUID(currentUserId) && isValidUUID(userId)) {
            const followBtn = document.createElement('button');
            followBtn.type = 'button';
            followBtn.className = `follow-toggle-btn absolute bottom-0 right-0 w-5 h-5 rounded-full flex items-center justify-center text-white text-xs font-bold border-2 border-white ${isFollowingAuthor ? 'bg-red-500' : 'bg-blue-500'}`;
            followBtn.style.cssText = 'position:absolute; bottom:-2px; right:-2px; width:20px; height:20px; border-radius:50%; display:flex; align-items:center; justify-content:center; color:#fff; font-size:12px; font-weight:bold; border:2px solid #fff; cursor:pointer; padding:0; line-height:1; z-index:5;';
            followBtn.style.backgroundColor = isFollowingAuthor ? '#ef4444' : '#3b82f6';
            followBtn.innerText = isFollowingAuthor ? '−' : '+';
            followBtn.title = isFollowingAuthor ? 'Unfollow' : 'Follow';

            followBtn.dataset.currentUserId = currentUserId;
            followBtn.dataset.targetUserId = userId;
            followBtn.dataset.isFollowing = isFollowingAuthor ? 'true' : 'false';
          followBtn.addEventListener('click', async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();

    const button = ev.currentTarget;

    // Pending operation ရှိနေရင် ထပ်မလုပ်ပါ။
    if (button.dataset.followPending === 'true') {
        return;
    }

    const cid = button.dataset.currentUserId;
    const tid = button.dataset.targetUserId;
    const isFollowingNow =
        button.dataset.isFollowing === 'true';

    if (typeof window.toggleFollowStatus !== 'function') {
        return;
    }

    // Follow ကို အရင်လို ချက်ချင်းလုပ်ပါ။
    if (!isFollowingNow) {
        button.dataset.followPending = 'true';

        try {
            await window.toggleFollowStatus(
                cid,
                tid,
                false,
                button
            );
        } finally {
            delete button.dataset.followPending;
        }

        return;
    }

    // Unfollow အတွက် Confirmation လိုအပ်သည်။
    button.dataset.followPending = 'true';

    try {
        const displayName = button.closest('.post-card')
            ?.querySelector('.post-user-name')
            ?.textContent?.trim();

        const confirmed = await showUnfollowConfirmDialog(
            displayName,
            button
        );

        if (!confirmed) {
            return;
        }

        // Modal ဖွင့်ထားစဉ် DOM ပြောင်းသွားလျှင်
        // stale button မှတစ်ဆင့် RPC မခေါ်ပါ။
        if (!button.isConnected) {
            return;
        }

        if (
            button.dataset.currentUserId !== cid ||
            button.dataset.targetUserId !== tid ||
            button.dataset.isFollowing !== 'true'
        ) {
            return;
        }

        await window.toggleFollowStatus(
            cid,
            tid,
            true,
            button
        );

    } finally {
        delete button.dataset.followPending;
    }
});

            

            avatarWrapper.appendChild(followBtn);
        }

        leftHeader.appendChild(avatarWrapper);

        const info = document.createElement('div');
        info.className = 'post-user-info';

        const authorRow = document.createElement('div');
        authorRow.className = 'post-author-row';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'post-user-name';

        if (profile.has_badge || profile.is_crown || profile.is_gold || profile.is_admin || profile.is_senior_admin) {
            nameSpan.classList.add('badge-account');
        }

        const userColor = getUserNameColor(profile, false);
        nameSpan.style.color = userColor;

        const userNameText = document.createElement('span');
        userNameText.className = 'user-name-text';
        userNameText.textContent = displayName;
        nameSpan.style.cursor = 'pointer';
        nameSpan.setAttribute('role', 'button');
        nameSpan.setAttribute('tabindex', '0');
        nameSpan.setAttribute('aria-label', `${displayName} Profile`);
        const openAuthorProfile = () => {
            if (
                userId &&
                typeof window.openFriendProfile === 'function'
            ) {
                window.openFriendProfile(userId);
            }
        };
        nameSpan.addEventListener('click', (event) => {
            event.stopPropagation();
            openAuthorProfile();
        });
        nameSpan.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                openAuthorProfile();
            }
        });
        nameSpan.appendChild(userNameText);

        authorRow.appendChild(nameSpan);

        const safeCreateBadge = (icon, label) => {
            if (typeof window.createBadgeSpan === 'function') {
                return window.createBadgeSpan(icon, label);
            }
            const span = document.createElement('span');
            span.className = 'badge-clip badge-emoji';
            span.textContent = `${icon}`;
            return span;
        };

        if (profile.is_senior_admin) {
            authorRow.appendChild(safeCreateBadge('🔑', 'Senior Admin'));
        }
        if (profile.is_admin) {
            authorRow.appendChild(safeCreateBadge('🇲🇲', 'ADMIN'));
        }
        if (profile.is_crown) {
            authorRow.appendChild(safeCreateBadge('👑', 'CROWN'));
        }
        if (profile.is_gold) {
            authorRow.appendChild(safeCreateBadge('⚡', 'GOLD'));
        }
        if (profile.has_badge) {
            authorRow.appendChild(safeCreateBadge('💰', 'VERIFIED'));
        }

        info.appendChild(authorRow);

        const timeEl = document.createElement('div');
        timeEl.className = 'post-time';
        timeEl.textContent = (post.is_pinned ? '📌 Pinned • ' : '') + (typeof formatTime === 'function' ? formatTime(post.created_at) : post.created_at);
        info.appendChild(timeEl);

        leftHeader.appendChild(info);
        header.appendChild(leftHeader);

        const isAdmin = !!(window._state?.isAdmin || currentUser.is_admin || currentUser.role === 'admin' || currentUser.is_senior_admin || currentUser.role === 'senior_admin');
        const isOwner = !!(currentUserId && post.user_id === currentUserId);

        if (isAdmin || isOwner) {
            const menuWrap = document.createElement('div');
            menuWrap.className = 'post-admin-actions';
            menuWrap.style.cssText = 'position:absolute; top:0; right:0; display:flex; gap:6px; z-index:5; flex-shrink:0;';

            if (isAdmin) {
                const pinBtn = document.createElement('button');
                pinBtn.type = 'button';
                pinBtn.style.cssText = 'background:none; border:none; cursor:pointer; font-size:14px; color:#555; padding:2px;';
                pinBtn.title = post.is_pinned ? 'Unpin Post' : 'Pin Post';
                pinBtn.textContent = post.is_pinned ? '📌' : '📍';
                pinBtn.onclick = () => window.togglePinPost(post.id);
                menuWrap.appendChild(pinBtn);
            }

            if (isAdmin || isOwner) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.style.cssText = 'background:none; border:none; cursor:pointer; font-size:14px; color:#e63946; padding:2px;';
                delBtn.title = 'Delete Post';
                delBtn.textContent = '🗑️';
                delBtn.onclick = () => window.deletePost(post.id, post.post_type);
                menuWrap.appendChild(delBtn);
            }

            header.appendChild(menuWrap);
        }

        container.appendChild(header);

        // ============================================================
        // ORIGINAL PAGE ATTRIBUTION
        // Show original Page on posts shared from a Page to Feed.
        // ============================================================
        if (originalPageName && originalPageId) {
            const sourceRow = document.createElement('div');

            sourceRow.className = 'original-page-attribution';
            sourceRow.style.cssText = [
                'display:flex',
                'align-items:center',
                'gap:10px',
                'padding:10px 12px',
                'margin:0 0 10px',
                'border:1px solid #e5e7eb',
                'border-radius:10px',
                'background:#faf5ff',
                'min-width:0'
            ].join(';');

            const pageAvatar = document.createElement('img');

            pageAvatar.alt = '';
            pageAvatar.loading = 'lazy';
            pageAvatar.style.cssText = [
                'width:38px',
                'height:38px',
                'border-radius:50%',
                'object-fit:cover',
                'flex-shrink:0',
                'border:1px solid #e5e7eb'
            ].join(';');

            const fallbackPageAvatar =
                'https://ui-avatars.com/api/?name=' +
                encodeURIComponent(originalPageName) +
                '&background=800080&color=fff&bold=true';

            const validPageAvatar =
                typeof isValidUrl === 'function' &&
                isValidUrl(originalPageAvatar);

            pageAvatar.src = validPageAvatar
                ? originalPageAvatar
                : fallbackPageAvatar;

            pageAvatar.onerror = () => {
                pageAvatar.onerror = null;
                pageAvatar.src = fallbackPageAvatar;
            };

            const pageInfo = document.createElement('button');

            pageInfo.type = 'button';
            pageInfo.className = 'original-page-link';
            pageInfo.style.cssText = [
                'display:flex',
                'flex-direction:column',
                'align-items:flex-start',
                'text-align:left',
                'min-width:0',
                'flex:1',
                'padding:0',
                'border:0',
                'background:transparent',
                'cursor:pointer'
            ].join(';');

            pageInfo.setAttribute(
                'aria-label',
                `မူရင်း Page ${originalPageName} ကိုဖွင့်ရန်`
            );

            pageInfo.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();

                if (typeof window.openPageProfile === 'function') {
                    window.openPageProfile(originalPageId);
                } else {
                    console.warn(
                        'Page navigation handler မတွေ့ပါ။',
                        originalPageId
                    );
                }
            });

            const sourceLabel = document.createElement('span');

            sourceLabel.textContent = 'မူရင်း Page';
            sourceLabel.style.cssText = [
                'font-size:11px',
                'color:#6b7280',
                'line-height:1.4'
            ].join(';');

            const pageName = document.createElement('span');

            pageName.textContent = originalPageName;
            pageName.style.cssText = [
                'font-size:14px',
                'font-weight:700',
                'color:#800080',
                'line-height:1.5',
                'overflow-wrap:anywhere'
            ].join(';');

            pageInfo.appendChild(sourceLabel);
            pageInfo.appendChild(pageName);

            sourceRow.appendChild(pageAvatar);
            sourceRow.appendChild(pageInfo);

            container.appendChild(sourceRow);
        }

        if (post.content) {
            const contentDiv = document.createElement('div');
            contentDiv.className = 'post-content';
            contentDiv.textContent = post.content;
            container.appendChild(contentDiv);
        }

        const mediaElement = renderPostMedia(post);
        if (mediaElement && mediaElement.childNodes.length > 0) {
            container.appendChild(mediaElement);
        }

        // ============================================================
        // ✅ FIX: STATS section — Added .post-view-count element
        //
        // flushViewsToSupabase() က ဒီ element ကို update လုပ်တယ်။
        // Refresh မလုပ်ဘဲ View count ကို တန်း update လုပ်နိုင်တယ်။
        // ============================================================
        const stats = document.createElement('div');
        stats.className = 'post-stats';

        const likeCount = post.like_count || 0;
        const hahaCount = post.haha_count || 0;
        const commentCount = post.comment_count || 0;
        const shareCount = post.share_count || 0;
        const viewsCount = post.views_count || 0;
        const userReaction = post.user_reaction_type;

        const reactStatText = document.createElement('div');
        reactStatText.className = 'reactions-stat-text';

        const likeSpan = document.createElement('span');
        likeSpan.className = `like-count-${post.id}`;
        likeSpan.textContent = likeCount;

        const hahaSpan = document.createElement('span');
        hahaSpan.className = `haha-count-${post.id}`;
        hahaSpan.textContent = hahaCount;

        reactStatText.append('👍 ', likeSpan, '   😂 ', hahaSpan);

        const commentStatText = document.createElement('div');
        commentStatText.className = 'comments-stat-text';

        const commentSpan = document.createElement('span');
        commentSpan.className = `comment-count-${post.id}`;
        commentSpan.textContent = commentCount;

        commentStatText.append('💬 ', commentSpan);

        const shareStatText = document.createElement('div');
        shareStatText.className = 'shares-stat-text';

        const shareSpan =
            document.createElement('span');

        shareSpan.className =
            `share-count share-count-${post.id}`;

        shareSpan.textContent =
            String(shareCount);

        shareStatText.append(
            '🔗 ',
            shareSpan
        );

        // ✅ FIX: View count element with data-count attribute
        // flushViewsToSupabase() က ဒီ element ကို selector နဲ့ ရှာပြီး update လုပ်တယ်
        const viewStatText = document.createElement('span');
        viewStatText.className = 'post-view-count';
        viewStatText.dataset.count = String(viewsCount);
        viewStatText.textContent = `${viewsCount} Views`;

        stats.appendChild(reactStatText);
        stats.appendChild(commentStatText);
        stats.appendChild(shareStatText);
        stats.appendChild(viewStatText);
        container.appendChild(stats);

        const actions = document.createElement('div');
        actions.className = 'post-actions';

        const likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.id = `btn-like-${post.id}`;
        likeBtn.className =
            `btn-like-${post.id}${
                userReaction === 'like'
                    ? ' active active-like'
                    : ''
            }`;
        likeBtn.style.color = userReaction === 'like' ? LIKE_ACTIVE_COLOR : REACTION_INACTIVE_COLOR;
        likeBtn.textContent = '👍 Like';

        const hahaBtn = document.createElement('button');
        hahaBtn.type = 'button';
        hahaBtn.id = `btn-haha-${post.id}`;
        hahaBtn.className =
            `btn-haha-${post.id}${
                userReaction === 'haha'
                    ? ' active active-haha'
                    : ''
            }`;
        hahaBtn.style.color = userReaction === 'haha' ? HAHA_ACTIVE_COLOR : REACTION_INACTIVE_COLOR;
        hahaBtn.textContent = '😂 Haha';

        // ✅ FIX: window.handlePostReaction မရှိသေးရင် crash မဖြစ်စေရန် safe bridge
        likeBtn.addEventListener('click', () => invokePostReaction(post.id, 'like', container, likeBtn, hahaBtn));
        hahaBtn.addEventListener('click', () => invokePostReaction(post.id, 'haha', container, hahaBtn, likeBtn));

        const commentBtn = document.createElement('button');
        commentBtn.type = 'button';
        commentBtn.textContent = '💬 Comment';
        commentBtn.setAttribute('data-action', 'toggle-comment');
        commentBtn.setAttribute('data-post-id', post.id);

        // ================================================================
        // SHARE BUTTON
        // ================================================================
        const shareBtn = document.createElement('button');
        shareBtn.type = 'button';
        shareBtn.className = 'post-action-btn feed-share-button';
        shareBtn.dataset.action = 'share';
        shareBtn.dataset.postId = post.id;
        shareBtn.setAttribute(
            'aria-label',
            'Share'
        );
        shareBtn.setAttribute(
            'title',
            'Share'
        );

        const shareIconSpan = document.createElement('span');
        shareIconSpan.className = 'post-action-icon';
        shareIconSpan.textContent = '↪️ Share';

        shareBtn.appendChild(
            shareIconSpan
        );

        shareBtn.addEventListener(
            'click',
            function (event) {
                event.preventDefault();
                event.stopPropagation();
                window.sharePost(
                    post.id,
                    post.content || '',
                    shareBtn,
                    post.post_type || 'feed'
                );
            }
        );

        actions.appendChild(likeBtn);
        actions.appendChild(hahaBtn);
        actions.appendChild(commentBtn);
        actions.appendChild(shareBtn);

        container.appendChild(actions);

        // ============================================================
        // ✅ FIX: Comment Section DOM Structure Alignment with comment.js
        // comment.js ရဲ့ Fetch/Render Selector နဲ့ တိတိကျကျ ကိုက်ညီအောင် ပြင်ဆင်ခြင်း
        // ============================================================
        const commentSection = document.createElement('div');
        commentSection.id = `comment-section-${post.id}`;
        commentSection.className = 'comment-section';
        commentSection.dataset.postType = post.post_type || 'feed';
        commentSection.dataset.postId = post.id;
        commentSection.style.cssText = 'display:none; padding:10px; margin-top:8px; border-top:1px solid #eee;';

        const commentList = document.createElement('div');
        commentList.id = `comments-list-${post.id}`; // ✅ FIX: comments-list (s ပါအောင် ပြန်ပြင်)
        commentList.className = 'comments-list';
        commentSection.appendChild(commentList);

        const commentInputWrap = document.createElement('div');
        commentInputWrap.style.cssText = 'display:flex; gap:6px; margin-top:8px;';

        const commentInput = document.createElement('input');
        commentInput.type = 'text';
        commentInput.id = `comment-input-${post.id}`;
        commentInput.className = 'comment-input';
        commentInput.placeholder = 'Comment ရေးရန်...';
        commentInput.style.cssText = 'flex:1; padding:8px; border:1px solid #ccc; border-radius:15px; font-size:12px;';

        const commentSubmitBtn = document.createElement('button');
        commentSubmitBtn.type = 'button';
        commentSubmitBtn.id = `btn-send-comment-${post.id}`;
        commentSubmitBtn.className = 'btn-send-comment';
        commentSubmitBtn.setAttribute('data-action', 'send-comment');
        commentSubmitBtn.setAttribute('data-post-id', post.id);
        commentSubmitBtn.dataset.postId = post.id;
        commentSubmitBtn.textContent = 'ပို့မည်';
        commentSubmitBtn.style.cssText = 'background:var(--purple, #9b59b6); color:white; border:none; padding:6px 12px; border-radius:12px; font-size:12px; cursor:pointer;';

        commentInputWrap.appendChild(commentInput);
        commentInputWrap.appendChild(commentSubmitBtn);
        commentSection.appendChild(commentInputWrap);
        container.appendChild(commentSection);

        trackPostView(container, post.id);
        return container;
    }
    window.createPostElement = createPostElement;

    /* ================================================================
       EMOTION FEED DEEP-LINK
       Open one specific feed post from a notification.
       Uses the dedicated RPC and the existing safe profile RPC.
    ================================================================ */

    function getDeepLinkPostId() {
        try {
            const params = new URLSearchParams(window.location.search);
            const postId = params.get('post');

            if (!postId) return null;

            return typeof isValidUUID === 'function' &&
                isValidUUID(postId)
                ? postId
                : null;
        } catch (error) {
            console.warn('[FEED DEEP LINK] Invalid URL:', error);
            return null;
        }
    }

    async function fetchSingleFeedPost(postId) {
        if (
            !window.supabaseClient ||
            !isValidUUID(postId)
        ) {
            return null;
        }

        
        // 1. Fetch exactly one feed post.
        const { data, error } = await window.supabaseClient.rpc(
            'get_feed_post_with_source',
            {
                p_post_id: postId,
                
            }
        );

        if (error) {
            console.error(
                '[FEED DEEP LINK] Post RPC failed:',
                error
            );
            throw error;
        }

        const rows = Array.isArray(data) ? data : [];

        const normalizedPostId = String(postId).toLowerCase();

        const post = rows.find(
            item =>
                String(item?.id || '').toLowerCase() === normalizedPostId
        );

        if (!post) return null;

        // 2. Enrich author using the existing safe profile RPC.
        if (isValidUUID(post.user_id)) {
            const {
                data: profiles,
                error: profileError
            } = await window.supabaseClient.rpc(
                'get_public_profiles',
                {
                    p_user_ids: [post.user_id]
                }
            );

            if (profileError) {
                // A profile lookup failure must not expose protected fields
                // or prevent the post from being rendered.
                console.warn(
                    '[FEED DEEP LINK] Profile lookup failed:',
                    profileError.message
                );
            } else if (Array.isArray(profiles)) {
                const profile = profiles.find(
                    item => item?.id === post.user_id
                );

                if (profile) {
                    post.profiles = profile;
                }
            }
        }

        // 3. Reuse the canonical DB -> UI mapper.
        return mapPostData(post);
    }

    function showFeedDeepLinkMessage(message) {
        const feed = document.getElementById('newsFeed');
        if (!feed) return;

        const notice = document.createElement('div');
        notice.className = 'feed-deep-link-message';
        notice.textContent = message;
        notice.setAttribute('role', 'status');

        feed.replaceChildren(notice);
    }

    function createFeedDeepLinkBackBar() {
        const bar = document.createElement('div');
        bar.className = 'feed-deep-link-back';

        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '← Feed သို့ ပြန်သွားမည်';

        button.addEventListener('click', () => {
            const url = new URL(window.location.href);
            url.searchParams.delete('post');

            // Update the URL without reloading the whole application.
            window.history.pushState({}, '', url.pathname + url.search + url.hash);

            if (typeof window.loadFeedPosts === 'function') {
                window.loadFeedPosts(true);
            }
        });

        bar.appendChild(button);
        return bar;
    }

    let feedDeepLinkPromise = null;

    async function renderFeedDeepLink() {
        const postId = getDeepLinkPostId();

        if (!postId) return false;

        // Prevent concurrent duplicate fetch/render operations.
        if (feedDeepLinkPromise) {
            return feedDeepLinkPromise;
        }

        feedDeepLinkPromise = (async () => {
            const feed = document.getElementById('newsFeed');

            if (!feed) {
                console.error(
                    '[FEED DEEP LINK] #newsFeed element not found.'
                );
                return true;
            }

            showFeedDeepLinkMessage('Post ကို ဖွင့်နေပါတယ်…');

            try {
                const post = await fetchSingleFeedPost(postId);

                // URL may have changed while the RPC was running.
                if (getDeepLinkPostId() !== postId) return true;

                if (!post) {
                    showFeedDeepLinkMessage(
                        'ဒီ Post ကို ရှာမတွေ့ပါ၊ ဖျက်ထားနိုင်ပါတယ်။'
                    );
                    return true;
                }

                if (typeof window.createPostElement !== 'function') {
                    throw new Error('createPostElement is not available');
                }

                const postElement = window.createPostElement(post);

                if (!postElement) {
                    throw new Error('Post element could not be created');
                }

                feed.replaceChildren(
                    createFeedDeepLinkBackBar(),
                    postElement
                );

                requestAnimationFrame(() => {
                    postElement.scrollIntoView({
                        behavior: 'auto',
                        block: 'start'
                    });
                });

                return true;
            } catch (error) {
                console.error(
                    '[FEED DEEP LINK] Render failed:',
                    error
                );

                showFeedDeepLinkMessage(
                    'Post ကို ဖွင့်မရသေးပါ။ အင်တာနက်နှင့် Login အခြေအနေကို စစ်ပြီး ပြန်ကြိုးစားပါ။'
                );

                return true;
            }
        })();

        try {
            return await feedDeepLinkPromise;
        } finally {
            feedDeepLinkPromise = null;
        }
    }

    window.handleFeedDeepLink = renderFeedDeepLink;

    // Handle browser Back/Forward navigation involving ?post=...
    window.addEventListener('popstate', () => {
        if (getDeepLinkPostId()) {
            renderFeedDeepLink();
        } else if (typeof window.loadFeedPosts === 'function') {
            window.loadFeedPosts(true);
        }
    });

    // ================================================================
    // FEED EVENT DELEGATION
    //
    // Note:
    // The previous version of this function was incomplete,
    // so feed-level actions (reaction / comment / share /
    // pin / delete / follow / open-original-post) never
    // reached the correct handlers.
    //
    // This version completes the delegation without
    // duplicating any listeners that already exist on
    // their own buttons.
    //
    // IMPORTANT:
    // - Reaction buttons already attach their own click
    //   listeners directly (via createPostElement).
    //   This delegation acts as a SAFE BACKUP only.
    // - Comment toggle is owned by comment.js via
    //   its own document-level delegation. We therefore
    //   do NOT bind a second toggle here.
    // - Share button already attaches its own listener
    //   directly. This delegation remains available for
    //   externally created share buttons that carry
    //   [data-action="share"].
    // - Pin / Delete / Follow / Open-original-post
    //   handlers are exposed here for external markup.
    // ================================================================
    function setupFeedEventDelegation() {
        const feed = document.getElementById('newsFeed');
        if (!feed) return;

        // Prevent duplicate event delegation
        if (feed.dataset.delegated === 'true') return;

        feed.dataset.delegated = 'true';

        feed.addEventListener('click', function (event) {
            const target = event.target;

            if (!target) return;

            // ----------------------------------------------------------
            // Reaction button
            // ----------------------------------------------------------
            const reactionBtn = target.closest('[data-action="reaction"]');

            if (reactionBtn) {
                event.preventDefault();
                event.stopPropagation();

                const postId = reactionBtn.dataset.postId;

                if (postId && typeof window.handlePostReaction === 'function') {
                    window.handlePostReaction(postId, reactionBtn);
                }

                return;
            }

            // ----------------------------------------------------------
            // Comment button
            // ----------------------------------------------------------
            const commentBtn = target.closest('[data-action="comment"]');

            if (commentBtn) {
                event.preventDefault();
                event.stopPropagation();

                const postId = commentBtn.dataset.postId;

                if (
                    postId &&
                    typeof window.openCommentSection === 'function'
                ) {
                    window.openCommentSection(postId);
                }

                return;
            }

            // ----------------------------------------------------------
            // Share button
            // ----------------------------------------------------------
            const shareBtn = target.closest('[data-action="share"]');

            if (shareBtn) {
                event.preventDefault();
                event.stopPropagation();

                const postCard = shareBtn.closest(
                    '.post-card[data-post-id]'
                );

                if (!postCard) {
                    return;
                }

                const postId =
                    postCard.dataset.postId ||
                    shareBtn.dataset.postId;

                const postType =
                    postCard.dataset.postType ||
                    'feed';

                if (
                    postId &&
                    typeof window.sharePost === 'function'
                ) {
                    window.sharePost(
                        postId,
                        '',
                        shareBtn,
                        postType
                    );
                }

                return;
            }

            // ----------------------------------------------------------
            // Pin button
            // ----------------------------------------------------------
            const pinBtn = target.closest('[data-action="pin"]');

            if (pinBtn) {
                event.preventDefault();
                event.stopPropagation();

                const postId = pinBtn.dataset.postId;

                if (postId && typeof window.togglePinPost === 'function') {
                    window.togglePinPost(postId, pinBtn);
                }

                return;
            }

            // ----------------------------------------------------------
            // Delete button
            //
            // ✅ COMPOSITE KEY FIX:
            // posts table သည် (id, post_type) ကို Composite PK အဖြစ်
            // သုံးထားသည်။ postId တစ်ခုတည်းဖြင့် မလုံလောက်ပါ။
            // postType ကိုပါ ရယူပြီး deletePost() သို့ ပေးပို့ရမည်။
            // ----------------------------------------------------------
            const deleteBtn = target.closest('[data-action="delete"]');

            if (deleteBtn) {
                event.preventDefault();
                event.stopPropagation();

                const postId = deleteBtn.dataset.postId;
                const postType = deleteBtn.dataset.postType;

                if (postId && postType &&
                    typeof window.deletePost === 'function') {
                    window.deletePost(postId, postType);
                }

                return;
            }

            // ----------------------------------------------------------
            // Follow button
            // ----------------------------------------------------------
            const followBtn = target.closest('[data-action="follow"]');

            if (followBtn) {
                event.preventDefault();
                event.stopPropagation();

                const currentUserId = window._state?.currentUserId;
                const targetUserId =
                    followBtn.dataset.targetUserId ||
                    followBtn.dataset.userId;

                const isFollowing =
                    followBtn.dataset.isFollowing === 'true';

                if (
                    isValidUUID(currentUserId) &&
                    isValidUUID(targetUserId) &&
                    typeof window.toggleFollowStatus === 'function'
                ) {
                    window.toggleFollowStatus(
                        currentUserId,
                        targetUserId,
                        isFollowing,
                        followBtn
                    );
                }

                return;
            }

            // ----------------------------------------------------------
            // Original/shared post link
            // ----------------------------------------------------------
            const originalPostLink = target.closest(
                '[data-action="open-original-post"]'
            );

            if (originalPostLink) {
                event.preventDefault();
                event.stopPropagation();

                const postId = originalPostLink.dataset.postId;

                if (postId) {
                    window.location.href = `/user.html?post=${encodeURIComponent(postId)}`;
                }

                return;
            }
        });
    }

    // ================================================================
    // FEED INITIALIZATION
    // ================================================================
    let _feedAppInitialized = false;
    let _feedCreateButtonBound = false;

    function initAppFeed() {
        if (_feedAppInitialized) {
            return;
        }

        _feedAppInitialized = true;

        setupFeedEventDelegation();

        // ------------------------------------------------------------
        // Bind create-post button exactly once
        //
        // IMPORTANT:
        // HTML ID is #btnPost (lowercase b).
        // 'BtnPost' will never resolve on case-sensitive DOM.
        // ------------------------------------------------------------
        const createPostBtn = document.getElementById(
            'btnPost'
        );

        if (
            createPostBtn &&
            !_feedCreateButtonBound
        ) {
            _feedCreateButtonBound = true;
            createPostBtn.addEventListener(
                'click',
                handleCreatePost
            );
        }

        if (typeof window.updateHeaderDisplayName === 'function') {
            window.updateHeaderDisplayName();
        }

        // ============================================================
        waitForAuthThenLoadFeed();
    }

    // ============================================================
    // ✅ FIX: waitForAuthThenLoadFeed
    //
    // - Gate feed loading behind auth readiness.
    // - Prevents the initial "fresh RPC then auth-refresh" double render.
    // - Ensures the feed is loaded only once, after user identity
    //   (or guest state) is fully resolved by config.js.
    // ============================================================
    function waitForAuthThenLoadFeed() {
        let started = false;

        const startFeed = async () => {
            if (started) return;
            started = true;

            if (
                window._state?.isAuthChecking === true ||
                window._authReadyResolved !== true
            ) {
                started = false;
                return;
            }

            if (getDeepLinkPostId()) {
                await window.handleFeedDeepLink();
                return;
            }

            if (typeof window.loadFeedPosts === 'function') {
                window.loadFeedPosts(true);
            }
        };

        if (
            window._authReadyResolved === true &&
            window._state?.isAuthChecking !== true
        ) {
            void startFeed();
            return;
        }

        if (window.authReadyPromise) {
            window.authReadyPromise
                .then(() => {
                    setTimeout(() => {
                        void startFeed();
                    }, 0);
                })
                .catch(error => {
                    console.error(
                        '[FEED] Auth readiness failed:',
                        error
                    );

                    // Do not bypass the auth gate on failure.
                    // A later auth-ready event can retry.
                });

            return;
        }

        if (window._state?.isAuthChecking === true) {
            setTimeout(waitForAuthThenLoadFeed, 50);
            return;
        }

        // Auth state must be resolved by config.js before loading.
        console.warn(
            '[FEED] Auth readiness is not confirmed; waiting for auth initialization.'
        );
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAppFeed);
    } else {
        initAppFeed();
    }

})();

console.log('✅ Feed Module Fully Standardized and Ready.');

// ================================================================
// functions/js/chat.js
// EmotioN SPA - CHAT MODULE
// ================================================================

(function () {
    'use strict';

    // ============================================================
    // GLOBAL HELPERS (Safety Fallbacks)
    // ============================================================

    function getSupabase() {
        const sb = window.supabaseClient;
        if (sb && typeof sb.from === 'function' && sb.auth && typeof sb.auth.getUser === 'function') {
            return sb;
        }
        return null;
    }

    function toast(message, type = 'info') {
        try {
            if (typeof window.safeShowToast === 'function') {
                window.safeShowToast(message, type);
                return;
            }
        } catch (_) {}
        console.log(`[${type}]`, message);
    }

    function safeText(value, fallback = '') {
        if (value === null || value === undefined) {
            return fallback;
        }
        return String(value);
    }

    function isValidUUID(value) {
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            String(value || '')
        );
    }

    function safeImageUrl(value) {
        const raw = String(value || '').trim();
        if (!raw) return null;
        try {
            const url = new URL(raw, window.location.origin);
            if (url.protocol === 'https:' || (url.protocol === 'http:' && window.location.protocol !== 'https:')) {
                return url.href;
            }
            if (url.protocol === 'blob:') {
                return url.href;
            }
            return null;
        } catch (_) {
            return null;
        }
    }

    // ============================================================
    // MODULE 3
    // CHAT TAB
    // ============================================================

    function initChatPage() {
        // ============================================================
        // CHAT STATE
        // ============================================================

        let chatCurrentUser = null;

        // Admin Chat only
        let chatChannel = null;
        let chatRoomId = null;

        // Private Chat only
        let privateConversationId = null;
        let privateOtherUserId = null;
        let privateMessageChannel = null;

        let chatInitialized = false;

        const seenMessageIds = new Set();
        const seenPrivateMessageIds = new Set();

        const MAX_RENDERED_MESSAGES = 100;
        const PRIVATE_MESSAGE_PAGE_LIMIT = 50;
        const FOLLOWER_PAGE_LIMIT = 20;
        const SEARCH_DEBOUNCE_MS = 300;

        let followerSearchTimer = null;
        let followerSearchRequestId = 0;
        let followerCursorName = null;
        let followerCursorId = null;
        let followerHasMore = true;
        let followerSearchLoading = false;

        let privateMessageCursorCreatedAt = null;
        let privateMessageCursorId = null;
        let privateMessageHasMore = true;
        let privateMessageLoading = false;

        let _adminChatRoomId = null;
        let _adminChatRoomPromise = null;

        let _myPresenceChannel = null;
        let _chatPresenceChannel = null;
        let _chatPresenceUsers = new Set();

        // ============================================================
        // CHAT IMAGE FULLSCREEN VIEWER STATE
        //
        // When the user taps a chat image, it opens in a
        // fullscreen overlay so the whole picture is visible.
        //
        // The overlay is created once and reused.
        // Close:
        //   - tap the backdrop
        //   - tap the close button
        //   - press Escape
        //
        // IMPORTANT:
        // The overlay is owned by chat.js so it does not
        // conflict with the existing feed lightbox.
        // ============================================================

        let chatImageOverlay = null;

        function getChatImageOverlay() {
            if (chatImageOverlay && document.body.contains(chatImageOverlay)) {
                return chatImageOverlay;
            }

            chatImageOverlay = document.createElement('div');
            chatImageOverlay.id = 'chatImageOverlay';
            chatImageOverlay.setAttribute('role', 'dialog');
            chatImageOverlay.setAttribute('aria-modal', 'true');
            chatImageOverlay.setAttribute('aria-label', 'Chat image viewer');

            chatImageOverlay.style.cssText =
                'position:fixed;' +
                'inset:0;' +
                'background:rgba(0,0,0,0.95);' +
                'display:none;' +
                'align-items:center;' +
                'justify-content:center;' +
                'z-index:999999;' +
                'padding:10px;' +
                'touch-action:manipulation;';

            const img = document.createElement('img');
            img.id = 'chatImageOverlayImg';
            img.alt = 'Chat image';
            img.style.cssText =
                'max-width:95vw;' +
                'max-height:95vh;' +
                'width:auto;' +
                'height:auto;' +
                'object-fit:contain;' +
                'border-radius:6px;' +
                'box-shadow:0 0 25px rgba(0,0,0,0.6);' +
                'user-select:none;' +
                '-webkit-user-drag:none;';

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.setAttribute('aria-label', 'Close image viewer');
            closeBtn.textContent = '×';
            closeBtn.style.cssText =
                'position:absolute;' +
                'top:14px;' +
                'right:18px;' +
                'width:44px;' +
                'height:44px;' +
                'border:0;' +
                'border-radius:50%;' +
                'background:rgba(255,255,255,0.15);' +
                'color:#fff;' +
                'font-size:28px;' +
                'line-height:1;' +
                'cursor:pointer;' +
                'display:flex;' +
                'align-items:center;' +
                'justify-content:center;' +
                'padding:0;' +
                'z-index:1000000;';

            closeBtn.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                closeChatImageOverlay();
            });

            chatImageOverlay.addEventListener('click', event => {
                if (event.target === chatImageOverlay) {
                    closeChatImageOverlay();
                }
            });

            chatImageOverlay.appendChild(img);
            chatImageOverlay.appendChild(closeBtn);
            document.body.appendChild(chatImageOverlay);

            return chatImageOverlay;
        }

        function openChatImageOverlay(url) {
            const safeUrl = safeImageUrl(url);
            if (!safeUrl) return;

            const overlay = getChatImageOverlay();
            const img = overlay.querySelector('#chatImageOverlayImg');
            if (!img) return;

            img.src = safeUrl;
            overlay.style.display = 'flex';

            /*
             * Prevent background scroll while the
             * overlay is open.
             */
            try {
                document.body.style.overflow = 'hidden';
            } catch (_) {}
        }

        function closeChatImageOverlay() {
            if (!chatImageOverlay) return;

            chatImageOverlay.style.display = 'none';

            const img = chatImageOverlay.querySelector('#chatImageOverlayImg');
            if (img) {
                img.removeAttribute('src');
            }

            try {
                document.body.style.overflow = '';
            } catch (_) {}
        }

        window.openChatImageOverlay = openChatImageOverlay;
        window.closeChatImageOverlay = closeChatImageOverlay;

        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            if (!chatImageOverlay) return;
            if (chatImageOverlay.style.display !== 'flex') return;

            closeChatImageOverlay();
        });

        // ============================================================
        // HELPERS
        // ============================================================

        function getChatSupabase() {
            return getSupabase();
        }

        function getChatBox() {
            return document.getElementById('chatBox');
        }

        // ============================================================
        // RECENT PRIVATE CHATS
        // ============================================================

        async function loadRecentPrivateChats() {
            const sb = getChatSupabase();
            const box = getChatBox();

            if (!sb || !box || !chatCurrentUser?.id) return;

            // Do not display the list inside an active conversation.
            if (privateConversationId || chatRoomId) return;

            // Remove only the previous recent-chat section.
            const previous = document.getElementById(
                'emotionRecentPrivateChats'
            );

            if (previous) previous.remove();

            const section = document.createElement('section');
            section.id = 'emotionRecentPrivateChats';
            section.style.cssText =
                'width:100%;box-sizing:border-box;padding:12px;margin-bottom:12px;';

            const heading = document.createElement('h3');
            heading.textContent = '💬 မကြာသေးမီက Chat များ';
            heading.style.cssText =
                'margin:0 0 12px;font-size:17px;font-weight:700;';

            section.appendChild(heading);

            const loading = document.createElement('div');
            loading.textContent = 'Chat စာရင်းကို ရယူနေပါသည်...';
            loading.style.cssText =
                'padding:12px;text-align:center;opacity:.75;';

            section.appendChild(loading);

            // Insert at the beginning without replacing existing DOM.
            box.prepend(section);

            try {
                const { data, error } = await sb.rpc(
                    'get_recent_private_chats',
                    { p_limit: 20 }
                );

                if (error) throw error;

                // The user may have opened a conversation while loading.
                if (
                    privateConversationId ||
                    chatRoomId ||
                    !section.isConnected
                ) {
                    section.remove();
                    return;
                }

                loading.remove();

                if (!Array.isArray(data) || data.length === 0) {
                    const empty = document.createElement('p');
                    empty.textContent = 'မကြာသေးမီက Chat မရှိသေးပါ။';
                    empty.style.cssText =
                        'padding:12px;text-align:center;opacity:.75;';

                    section.appendChild(empty);
                    return;
                }

                for (const item of data) {
                    if (!item?.conversation_id || !item?.other_user_id) {
                        continue;
                    }

                    const button = document.createElement('button');
                    button.type = 'button';
                    button.style.cssText = [
                        'display:flex',
                        'align-items:center',
                        'gap:12px',
                        'width:100%',
                        'padding:10px',
                        'margin:0 0 8px',
                        'border:1px solid #ddd',
                        'border-radius:12px',
                        'background:transparent',
                        'color:inherit',
                        'text-align:left',
                        'cursor:pointer',
                        'box-sizing:border-box'
                    ].join(';');

                    const avatar = document.createElement('img');

                    const avatarURL = String(item.avatar_url || '');

                    if (
                        avatarURL.startsWith('https://') &&
                        avatarURL.length < 2048
                    ) {
                        avatar.src = avatarURL;
                    } else {
                        avatar.src =
                            'https://ui-avatars.com/api/?name=User';
                    }

                    avatar.alt = '';
                    avatar.loading = 'lazy';
                    avatar.referrerPolicy = 'no-referrer';
                    avatar.style.cssText =
                        'width:46px;height:46px;min-width:46px;' +
                        'border-radius:50%;object-fit:cover;';

                    const details = document.createElement('div');
                    details.style.cssText =
                        'flex:1;min-width:0;overflow:hidden;';

                    const name = document.createElement('div');
                    name.textContent = item.display_name || 'User';
                    name.style.cssText =
                        'font-weight:700;font-size:15px;' +
                        'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

                    const preview = document.createElement('div');

                    const isOwnMessage =
                        item.last_message_sender_id === chatCurrentUser.id;

                    const message = String(item.last_message || '');

                    preview.textContent = message
                        ? (isOwnMessage ? 'သင်: ' : '') + message
                        : 'စာမပို့ရသေးပါ';

                    preview.style.cssText =
                        'font-size:13px;opacity:.8;margin-top:4px;' +
                        'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

                    const time = document.createElement('div');

                    if (item.last_message_at) {
                        const date = new Date(item.last_message_at);

                        time.textContent = Number.isNaN(date.getTime())
                            ? ''
                            : date.toLocaleString();
                    } else {
                        time.textContent = '';
                    }

                    time.style.cssText =
                        'font-size:11px;opacity:.65;margin-top:4px;';

                    details.append(name, preview, time);
                    button.append(avatar, details);

                    button.addEventListener('click', async () => {
                        if (button.disabled) return;

                        button.disabled = true;

                        try {
                            await openPrivateFollowerChat(
                                item.other_user_id
                            );
                        } finally {
                            button.disabled = false;
                        }
                    });

                    section.appendChild(button);
                }

            } catch (error) {
                console.error(
                    '[CHAT] Failed to load recent private chats:',
                    error
                );

                if (section.isConnected) {
                    loading.textContent =
                        'Chat စာရင်း ရယူမရပါ။ နောက်တစ်ကြိမ် ပြန်စမ်းကြည့်ပါ။';
                }
            }
        }

        function getMessageInput() {
            return document.getElementById('msgIn');
        }

        function getCurrentUser() {
            return chatCurrentUser;
        }

        function privateChatToast(message, type = 'info') {
            toast(message, type);
        }

        // ============================================================
        // PRIVATE CHAT URL CONTEXT
        // ============================================================

        function getChatURLContext() {
            try {
                const params = new URLSearchParams(window.location.search);
                const roomId = params.get('roomId');
                const privateId = params.get('privateConversationId');
                const privateUserId = params.get('privateUserId');

                return {
                    roomId: isValidUUID(roomId) ? roomId : null,
                    privateConversationId: isValidUUID(privateId) ? privateId : null,
                    privateUserId: isValidUUID(privateUserId) ? privateUserId : null,
                    type: safeText(params.get('type')),
                    subject: safeText(params.get('subject'))
                };
            } catch (_) {
                return {
                    roomId: null,
                    privateConversationId: null,
                    privateUserId: null,
                    type: '',
                    subject: ''
                };
            }
        }

        // ============================================================
        // CLEAR MESSAGE DOM
        // ============================================================

        function clearChatDOM() {
            const box = getChatBox();
            if (box) {
                box.textContent = '';
            }
            seenMessageIds.clear();
            seenPrivateMessageIds.clear();
        }

        // ============================================================
        // PRIVATE CHAT — OTHER USER PROFILE HEADER
        // ============================================================

        let privateHeaderRequestId = 0;

        function renderPrivateHeaderProfile(profile) {
            const roomName = document.getElementById('roomName');
            if (!roomName) return;

            // Private Chat ကိုပြသသည့်အခါ Support Header ကို ဖျောက်ပါ။
            const supportHeader = document.getElementById(
                'emotionSupportHeaderProfile'
            );

            if (supportHeader) {
                supportHeader.style.display = 'none';
            }

            let header = document.getElementById('emotionPrivateHeaderProfile');

            if (!header) {
                header = document.createElement('button');
                header.id = 'emotionPrivateHeaderProfile';
                header.type = 'button';
                header.setAttribute('aria-label', 'Open chat user profile');

                header.style.cssText = [
                    'display:none',
                    'align-items:center',
                    'gap:10px',
                    'min-width:0',
                    'max-width:100%',
                    'padding:0',
                    'border:0',
                    'background:transparent',
                    'color:inherit',
                    'cursor:pointer',
                    'text-align:left'
                ].join(';');

                const avatar = document.createElement('img');
                avatar.id = 'emotionPrivateHeaderAvatar';
                avatar.alt = '';
                avatar.width = 38;
                avatar.height = 38;
                avatar.style.cssText =
                    'width:38px;height:38px;border-radius:50%;object-fit:cover;flex-shrink:0';

                const details = document.createElement('span');
                details.style.cssText =
                    'display:flex;flex-direction:column;min-width:0';

                const name = document.createElement('span');
                name.id = 'emotionPrivateHeaderName';
                name.style.cssText =
                    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600';

                const username = document.createElement('span');
                username.id = 'emotionPrivateHeaderUsername';
                username.style.cssText =
                    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;opacity:.8';

                details.append(name, username);
                header.append(avatar, details);

                roomName.insertAdjacentElement('afterend', header);

                header.addEventListener('click', () => {
                    const userId = header.dataset.userId;

                    if (!userId || !isValidUUID(userId)) {
                        console.warn(
                            '[EmotionChat] Invalid private profile ID:',
                            userId
                        );
                        return;
                    }

                    if (typeof window.openFriendProfile === 'function') {
                        window.openFriendProfile(userId);
                    } else {
                        console.error(
                            '[EmotionChat] openFriendProfile() is unavailable.'
                        );
                    }
                });
            }

            if (!profile || !isValidUUID(profile.id)) {
                header.style.display = 'none';
                roomName.style.display = '';
                roomName.textContent = 'Private Chat';
                delete header.dataset.userId;
                return;
            }

            const displayName = String(
                profile.display_name || profile.username || 'User'
            );

            const avatar = document.getElementById('emotionPrivateHeaderAvatar');
            const name = document.getElementById('emotionPrivateHeaderName');
            const username = document.getElementById('emotionPrivateHeaderUsername');

            if (avatar) {
                avatar.src = profile.avatar_url || '';
                avatar.alt = displayName;
            }

            if (name) name.textContent = displayName;

            if (username) {
                username.textContent = profile.username
                    ? '@' + profile.username
                    : '';
            }

            header.dataset.userId = profile.id;
            header.style.display = 'flex';
            roomName.style.display = 'none';
        }

        // ============================================================
        // PRIVATE HEADER CLEANUP
        // Prevent previous private profile/avatar from carrying over.
        // ============================================================

        function clearPrivateHeaderProfile() {
            // Invalidate any pending private-profile request.
            privateHeaderRequestId++;

            const header = document.getElementById(
                'emotionPrivateHeaderProfile'
            );

            // Private Header ကို ရှင်းလင်းချိန်တွင်
            // ယခင် Support Header ကိုလည်း ဖျောက်ပါ။
            const supportHeader = document.getElementById(
                'emotionSupportHeaderProfile'
            );

            if (supportHeader) {
                supportHeader.style.display = 'none';
            }

            const avatar = document.getElementById(
                'emotionPrivateHeaderAvatar'
            );

            const name = document.getElementById(
                'emotionPrivateHeaderName'
            );

            const username = document.getElementById(
                'emotionPrivateHeaderUsername'
            );

            if (header) {
                header.style.display = 'none';
                delete header.dataset.userId;
            }

            if (avatar) {
                avatar.removeAttribute('src');
                avatar.alt = '';
            }

            if (name) {
                name.textContent = '';
            }

            if (username) {
                username.textContent = '';
            }
        }

        async function loadPrivateHeaderProfile(userId) {
            const requestId = ++privateHeaderRequestId;

            if (!userId || !isValidUUID(userId)) {
                renderPrivateHeaderProfile(null);
                return;
            }

            const client = getChatSupabase();

            if (!client || typeof client.rpc !== 'function') {
                renderPrivateHeaderProfile(null);
                console.warn('[CHAT] Supabase client unavailable for private header.');
                return;
            }

            try {
                const { data, error } = await client.rpc(
                    'get_public_profile',
                    { p_user_id: userId }
                );

                if (requestId !== privateHeaderRequestId) return;

                if (error) throw error;

                const profile = Array.isArray(data)
                    ? (data[0] || null)
                    : (data || null);

                if (!profile || profile.id !== userId) {
                    renderPrivateHeaderProfile(null);
                    console.warn('[CHAT] Private chat public profile not found.');
                    return;
                }

                renderPrivateHeaderProfile(profile);
            } catch (error) {
                if (requestId !== privateHeaderRequestId) return;

                console.error('[CHAT] Private header profile load failed:', error);
                renderPrivateHeaderProfile(null);
            }
        }

        // ============================================================
        // PRIVATE CHAT SEARCH UI
        // ============================================================

        function getFollowerSearchWrap() {
            return document.getElementById('emotionFollowerSearchWrap');
        }

        function ensureFollowerSearchUI() {
            const chatBox = getChatBox();
            if (!chatBox) return null;

            let wrapper = getFollowerSearchWrap();

            if (!wrapper) {
                wrapper = document.createElement('div');
                wrapper.id = 'emotionFollowerSearchWrap';

                wrapper.innerHTML = `
                    <div style="position:relative;padding:0;background:transparent;">
                        <input id="emotionFollowerSearchInput"
                            type="search"
                            autocomplete="off"
                            maxlength="100"
                            placeholder="Search..."
                            aria-label="Follower ကိုရှာရန်"
                            style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid rgba(128,128,128,.3);border-radius:20px;outline:none;background:white;color:#333;">
                        <div id="emotionFollowerSearchResults"
                            style="display:none;position:absolute;z-index:9999;left:0;right:0;top:48px;max-height:300px;overflow-y:auto;border-radius:12px;background:#fff;border:1px solid rgba(128,128,128,.25);box-shadow:0 5px 20px rgba(0,0,0,.18);">
                        </div>
                    </div>
                    <div hidden></div>
                `;
            }

            // Locate existing chat header.
            const roomName = document.getElementById('roomName');
            const profileHeader =
                document.getElementById('emotionPrivateHeaderProfile') ||
                document.getElementById('emotionSupportHeaderProfile');

            const headerRow = roomName?.parentElement;

            if (headerRow) {
                // Keep search beside the profile header.
                if (profileHeader && profileHeader.parentElement === headerRow) {
                    profileHeader.insertAdjacentElement('afterend', wrapper);
                } else if (roomName.parentElement === headerRow) {
                    roomName.insertAdjacentElement('afterend', wrapper);
                }
            }

            // Move existing Admin Chat button into Support Tools.
            const adminButton =
                document.getElementById('adminBtn');

            const supportTools =
                document.getElementById('emotionSupportTools');

            if (adminButton && supportTools &&
                adminButton.parentElement !== supportTools) {
                supportTools.appendChild(adminButton);
            }

            bindFollowerSearchEvents();
            bindAdminChatButtonEvents();

            return wrapper;
        }

        

function bindAdminChatButtonEvents() {
    const adminChatBtn = document.getElementById('adminBtn');

    if (!adminChatBtn || adminChatBtn.dataset.bound === '1') {
        return;
    }

    adminChatBtn.dataset.bound = '1';

    adminChatBtn.addEventListener('click', async () => {
        if (typeof window.openAdminChatRoom !== 'function') {
            toast('Admin Chat system မရသေးပါ။', 'error');
            return;
        }

        adminChatBtn.disabled = true;

        try {
            const opened = await window.openAdminChatRoom();

            if (opened === false) {
                console.warn('[CHAT] Admin Chat Inbox was not opened.');
            }
        } catch (err) {
            console.error('[CHAT] Admin Chat Inbox failed:', err);
            toast('Admin Chat ဖွင့်မရပါ။', 'error');
        } finally {
            adminChatBtn.disabled = false;
        }
    });
}

        // ============================================================
        // FOLLOWER SEARCH EVENTS
        // ============================================================

        function bindFollowerSearchEvents() {
            const input = document.getElementById('emotionFollowerSearchInput');
            const results = document.getElementById('emotionFollowerSearchResults');

            if (!input || !results || input.dataset.bound === '1') return;
            input.dataset.bound = '1';

            input.addEventListener('input', () => {
                clearTimeout(followerSearchTimer);
                const query = safeText(input.value).trim();
                const requestId = ++followerSearchRequestId;

                if (!query) {
                    resetFollowerSearchCursor();
                    results.replaceChildren();
                    results.style.display = 'none';

                    followerSearchTimer = setTimeout(() => {
                        if (requestId !== followerSearchRequestId) return;
                        searchMyFollowers('', false);
                    }, SEARCH_DEBOUNCE_MS);
                    return;
                }

                followerSearchTimer = setTimeout(() => {
                    if (requestId !== followerSearchRequestId) return;
                    searchMyFollowers(query, false);
                }, SEARCH_DEBOUNCE_MS);
            });

            results.addEventListener('click', event => {
                const item = event.target.closest('[data-follower-user-id]');
                if (!item) return;

                const userId = item.dataset.followerUserId;
                if (isValidUUID(userId)) {
                    openPrivateFollowerChat(userId);
                }
            });

            document.addEventListener('click', event => {
                if (event.target === input || results.contains(event.target)) return;
                results.style.display = 'none';
            });
        }

        function resetFollowerSearchCursor() {
            followerCursorName = null;
            followerCursorId = null;
            followerHasMore = true;
            followerSearchLoading = false;
        }

        // ============================================================
        // SEARCH MY FOLLOWERS
        // ============================================================

        async function searchMyFollowers(query = '', append = false) {
            if (followerSearchLoading) return;
            const sb = getChatSupabase();
            if (!sb) return;

            if (!append) resetFollowerSearchCursor();
            followerSearchLoading = true;

            const results = document.getElementById('emotionFollowerSearchResults');

            try {
                const { data, error } = await sb.rpc('search_my_followers', {
                    p_query: safeText(query).trim(),
                    p_limit: FOLLOWER_PAGE_LIMIT,
                    p_after_name: append ? followerCursorName : null,
                    p_after_id: append ? followerCursorId : null
                });

                if (error) {
                    console.error('[CHAT] search_my_followers failed:', error);
                    if (!append) renderFollowerSearchMessage('Follower ရှာမတွေ့ပါ။', true);
                    return;
                }

                const rows = Array.isArray(data) ? data : [];
                renderFollowerResults(rows, append);

                if (rows.length < FOLLOWER_PAGE_LIMIT) followerHasMore = false;

                if (rows.length) {
                    const last = rows[rows.length - 1];
                    followerCursorName = safeText(last.display_name);
                    followerCursorId = last.user_id || null;
                }

                if (!rows.length && !append) {
                    renderFollowerSearchMessage(
                        query ? 'ရှာဖွေထားသော Follower မတွေ့ပါ။' : 'Follower မရှိသေးပါ။',
                        false
                    );
                }

                if (results) results.style.display = 'block';
            } catch (error) {
                console.error('[CHAT] follower search error:', error);
                if (!append) renderFollowerSearchMessage('Follower ရှာဖွေမှု မအောင်မြင်ပါ။', true);
            } finally {
                followerSearchLoading = false;
            }
        }

        function renderFollowerSearchMessage(message, isError = false) {
            const results = document.getElementById('emotionFollowerSearchResults');
            if (!results) return;

            results.replaceChildren();
            const div = document.createElement('div');
            div.style.padding = '14px';
            div.style.textAlign = 'center';
            div.style.color = isError ? '#c00' : '#666';
            div.textContent = message;
            results.appendChild(div);
            results.style.display = 'block';
        }

        // ============================================================
        // RENDER FOLLOWERS
        // ============================================================

        function renderFollowerResults(rows, append = false) {
            const results = document.getElementById('emotionFollowerSearchResults');
            if (!results) return;

            if (!append) results.replaceChildren();

            const fragment = document.createDocumentFragment();

            rows.forEach(user => {
                if (!user?.user_id || !isValidUUID(user.user_id)) return;

                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.followerUserId = user.user_id;
                button.style.cssText = 'width:100%;display:flex;align-items:center;gap:10px;padding:10px 12px;border:0;background:transparent;cursor:pointer;';

                const avatar = document.createElement('img');
                const avatarUrl = safeImageUrl(user.avatar_url);
                if (avatarUrl) avatar.src = avatarUrl;
                avatar.alt = '';
                avatar.width = 40;
                avatar.height = 40;
                avatar.loading = 'lazy';
                avatar.style.cssText = 'width:40px;height:40px;border-radius:50%;object-fit:cover;';

                const info = document.createElement('div');
                info.style.minWidth = '0';

                const name = document.createElement('div');
                name.style.fontWeight = '600';
                name.style.textAlign = 'left';
                name.textContent = safeText(user.display_name).trim() || safeText(user.username).trim() || 'User';

                info.appendChild(name);

                if (user.username) {
                    const username = document.createElement('div');
                    username.style.fontSize = '12px';
                    username.style.opacity = '.65';
                    username.style.textAlign = 'left';
                    username.textContent = '@' + safeText(user.username);
                    info.appendChild(username);
                }

                button.appendChild(avatar);
                button.appendChild(info);
                fragment.appendChild(button);
            });

            results.appendChild(fragment);
            results.style.display = 'block';
        }

        // ============================================================
        // OPEN PRIVATE FOLLOWER CHAT
        // ============================================================

        async function openPrivateFollowerChat(otherUserId) {
            if (!isValidUUID(otherUserId)) return;

            const sb = getChatSupabase();
            if (!sb) return;

            try {
                const { data: { user } } = await sb.auth.getUser();

                if (!user?.id) {
                    privateChatToast('Login ဝင်ထားရန်လိုအပ်ပါသည်', 'warning');
                    return;
                }

                if (user.id === otherUserId) return;

                const { data: conversationId, error } = await sb.rpc('get_or_create_private_chat', {
                    p_other_user_id: otherUserId
                });

                if (error) {
                    console.error('[CHAT] get_or_create_private_chat failed:', error);
                    if (String(error.message || '').includes('FOLLOWER_ONLY_CHAT')) {
                        privateChatToast('ကိုယ့်ကို Follow မထားတဲ့ User နဲ့ Chat မလုပ်နိုင်ပါ', 'warning');
                    } else {
                        privateChatToast('Private Chat ဖွင့်မရပါ', 'error');
                    }
                    return;
                }

                if (!isValidUUID(conversationId)) {
                    console.error('[CHAT] Invalid conversation id:', conversationId);
                    return;
                }

                privateConversationId = conversationId;
                privateOtherUserId = otherUserId;
                chatRoomId = null;

                // Clear the previous participant's header before loading
                // the new participant's public profile.
                clearPrivateHeaderProfile();

                await loadPrivateHeaderProfile(privateOtherUserId);

                await cleanupAdminChatRealtime();
                resetPrivateMessageState();

                const url = new URL(window.location.href);

                // Remove incompatible routes before opening Private Chat.
                url.searchParams.delete('roomId');
                url.searchParams.delete('supportThreadId');
                url.searchParams.delete('adminSupportInbox');

                url.searchParams.set('privateConversationId', conversationId);
                url.searchParams.set('privateUserId', otherUserId);
                url.searchParams.set('chat', '1');

                window.history.pushState(
                    {
                        privateConversationId: conversationId,
                        privateUserId: otherUserId
                    },
                    '',
                    url.toString()
                );

                await loadPrivateMessages();
                subscribePrivateMessages(conversationId);
                hideFollowerSearchResults();
            } catch (error) {
                console.error('[CHAT] open private chat failed:', error);
                privateChatToast('Private Chat ဖွင့်ရာတွင် ပြဿနာရှိပါသည်', 'error');
            }
        }

        function hideFollowerSearchResults() {
            const results = document.getElementById('emotionFollowerSearchResults');
            if (results) results.style.display = 'none';

            const input = document.getElementById('emotionFollowerSearchInput');
            if (input) input.value = '';
        }

        function resetPrivateMessageState() {
            privateMessageCursorCreatedAt = null;
            privateMessageCursorId = null;
            privateMessageHasMore = true;
            privateMessageLoading = false;
            seenPrivateMessageIds.clear();

            const box = getChatBox();
            if (box) box.textContent = '';

            unsubscribePrivateMessages();
        }

        // ============================================================
        // LOAD PRIVATE MESSAGES
        // Protect against stale responses when switching conversations.
        // ============================================================

        async function loadPrivateMessages() {
            if (!privateConversationId || privateMessageLoading || !privateMessageHasMore) {
                return;
            }

            const sb = getChatSupabase();
            if (!sb) return;

            // Capture the current conversation and pagination state.
            const conversationId = privateConversationId;
            const cursorCreatedAt = privateMessageCursorCreatedAt;
            const cursorId = privateMessageCursorId;

            privateMessageLoading = true;

            try {
                const { data, error } = await sb.rpc('get_private_messages', {
                    p_conversation_id: conversationId,
                    p_before_created_at: cursorCreatedAt,
                    p_before_id: cursorId,
                    p_limit: PRIVATE_MESSAGE_PAGE_LIMIT
                });

                // Ignore responses belonging to a previous conversation.
                if (conversationId !== privateConversationId) return;

                if (error) {
                    console.error('[CHAT] get_private_messages failed:', error);
                    return;
                }

                const rows = Array.isArray(data) ? data : [];
                const ordered = rows.slice().reverse();

                ordered.forEach(message => {
                    // Recheck before appending each message.
                    if (conversationId !== privateConversationId) return;

                    // Do not render a message from another conversation.
                    if (message.conversation_id !== conversationId) return;

                    appendPrivateMessage(message, false);
                });

                // The conversation might have changed during rendering.
                if (conversationId !== privateConversationId) return;

                if (rows.length < PRIVATE_MESSAGE_PAGE_LIMIT) {
                    privateMessageHasMore = false;
                }

                if (rows.length) {
                    const oldest = rows[rows.length - 1];
                    privateMessageCursorCreatedAt = oldest.created_at || null;
                    privateMessageCursorId = oldest.id || null;
                }

                scrollChatToBottom();

            } catch (error) {
                if (conversationId === privateConversationId) {
                    console.error('[CHAT] private history error:', error);
                }
            } finally {
                // Do not let an old request change the new conversation's state.
                if (conversationId === privateConversationId) {
                    privateMessageLoading = false;
                }
            }
        }

        // ============================================================
        // APPEND PRIVATE MESSAGE
        // ============================================================

        function appendPrivateMessage(data, scroll = true) {
            const box = getChatBox();
            if (!box || !data) return;

            const messageId = safeText(data.id);
            if (messageId && seenPrivateMessageIds.has(messageId)) return;
            if (messageId) seenPrivateMessageIds.add(messageId);

            const isMe = data.sender_id === chatCurrentUser?.id;
            const div = document.createElement('div');
            div.className = `msg ${isMe ? 'sent' : 'received'}`;
            div.dataset.privateMessageId = messageId;

            if (data.img) {
                const imageUrl = safeImageUrl(data.img);
                if (imageUrl) {
                    const img = document.createElement('img');
                    img.src = imageUrl;
                    img.alt = 'chat image';
                    img.loading = 'lazy';
                    img.decoding = 'async';
                    /*
                     * Fullscreen viewer for chat images.
                     *
                     * CSP-safe: no inline onclick.
                     */
                    img.style.cursor = 'zoom-in';
                    img.addEventListener('click', event => {
                        event.preventDefault();
                        event.stopPropagation();
                        openChatImageOverlay(imageUrl);
                    });
                    div.appendChild(img);
                }
            }

            if (data.text) {
                const text = document.createElement('p');
                text.textContent = safeText(data.text);
                div.appendChild(text);
            }

            if (data.created_at) {
                const time = document.createElement('span');
                time.className = 'msg-time';
                const date = new Date(data.created_at);
                if (!Number.isNaN(date.getTime())) {
                    time.textContent = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                }
                div.appendChild(time);
            }

            box.appendChild(div);

            while (box.children.length > MAX_RENDERED_MESSAGES) {
                box.removeChild(box.firstElementChild);
            }

            if (scroll) scrollChatToBottom();
        }

        function scrollChatToBottom() {
            const box = getChatBox();
            if (!box) return;
            requestAnimationFrame(() => {
                box.scrollTop = box.scrollHeight;
            });
        }

        // ============================================================
        // PRIVATE CHAT REALTIME
        // ============================================================

        function unsubscribePrivateMessages() {
            const sb = getChatSupabase();
            const oldChannel = privateMessageChannel;
            privateMessageChannel = null;

            if (oldChannel && sb) {
                sb.removeChannel(oldChannel).catch(error => {
                    console.warn('[CHAT] Private channel cleanup failed:', error);
                });
            }
        }

        function subscribePrivateMessages(conversationId) {
            const sb = getChatSupabase();
            if (!sb || !isValidUUID(conversationId)) return;

            unsubscribePrivateMessages();

            privateMessageChannel = sb
                .channel(`private-messages-${conversationId}`)
                .on('postgres_changes', {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'private_messages',
                    filter: `conversation_id=eq.${conversationId}`
                }, payload => {
                    const message = payload?.new;
                    if (!message) return;
                    if (message.conversation_id !== privateConversationId) return;
                    appendPrivateMessage(message, true);
                })
                .subscribe(status => {
                    if (status === 'CHANNEL_ERROR') console.warn('[CHAT] Private realtime channel error');
                    if (status === 'TIMED_OUT') console.warn('[CHAT] Private realtime timeout');
                });
        }

                // ============================================================
        // PRIVATE MESSAGE SEND
        // ============================================================

        async function sendPrivateMessage(text = null, imageUrl = null) {
            if (!privateConversationId) {
                privateChatToast('Private Chat မဖွင့်ရသေးပါ', 'warning');
                return null;
            }

            const sb = getChatSupabase();
            if (!sb) return null;

            const cleanText = safeText(text).trim();
            const cleanImage = safeText(imageUrl).trim();

            if (!cleanText && !cleanImage) return null;

            if (cleanText.length > 5000) {
                privateChatToast('Message စာလုံးရေ များလွန်းပါတယ်', 'warning');
                return null;
            }

            const { data, error } = await sb.rpc('send_private_message', {
                p_conversation_id: privateConversationId,
                p_text: cleanText || null,
                p_img: cleanImage || null,
                p_device_id: window.getDeviceId()
            });

            if (error) {
                console.error('[CHAT] send_private_message failed:', error);
                const errorMessage = String(error.message || '');

                if (errorMessage.includes('INACTIVE_DEVICE')) {
                    privateChatToast(
                        'ဒီဖုန်းက လက်ရှိအသုံးပြုခွင့်မရှိတော့ပါ။ ပြန်လည် Login ဝင်ပါ။',
                        'error'
                    );
                } else if (errorMessage.includes('NOT_CONVERSATION_MEMBER')) {
                    privateChatToast('ဒီ Chat ကို အသုံးပြုခွင့်မရှိပါ', 'error');
                } else {
                    privateChatToast('Message ပို့၍မရပါ', 'error');
                }
                return null;
            }

            if (data) appendPrivateMessage(data, true);
            return data;
        }


        async function sendPrivateText() {
            const input = getMessageInput();
            if (!input) return;

            const value = safeText(input.value).trim();
            if (!value) return;

            input.value = '';
            const result = await sendPrivateMessage(value, null);

            if (!result) input.value = value;
        }

        // ============================================================
        // PUBLIC SEND BUTTON
        // ============================================================

        window.sendMsg = async function () {
            if (privateConversationId) {
                await sendPrivateText();
                return;
            }
            await sendAdminMessage();
        };

        // ============================================================
        // ADMIN MESSAGE
        // ============================================================

        async function sendAdminMessage() {
            const sb = getChatSupabase();
            if (!sb || !chatCurrentUser || !chatRoomId) return;

            const input = getMessageInput();
            if (!input) return;

            const value = safeText(input.value).trim();
            if (!value) return;

            if (value.length > 5000) {
                toast('Message စာလုံးရေ များလွန်းပါတယ်', 'warning');
                return;
            }

            input.value = '';

            const { error } = await sb.from('messages').insert({
                room_id: chatRoomId,
                user_id: chatCurrentUser.id,
                author: safeText(chatCurrentUser.user_metadata?.full_name, 'User').slice(0, 100),
                text: value
            });

            if (error) {
                input.value = value;
                toast('Message ပို့၍မရပါ', 'error');
                console.warn('[CHAT] Admin message send failed:', error.message);
            }
        }

        // ============================================================
        // CHAT IMAGE UPLOAD
        // ============================================================

        window.uploadChatImg = async function (input) {
            try {
                if (!input) return;
                const file = input.files?.[0];
                if (!file) return;

                if (!file.type?.startsWith('image/')) {
                    throw new Error('Image file သာ ပို့နိုင်ပါတယ်။');
                }

                if (typeof window.uploadImage !== 'function') {
                    throw new Error('Upload engine မရရှိသေးပါ။');
                }

                const result = await window.uploadImage(file, 1, 0, {});

                if (!result?.success || !result?.url) {
                    throw new Error(result?.error || 'Image upload မအောင်မြင်ပါ။');
                }

                if (privateConversationId) {
                    const sent = await sendPrivateMessage(null, result.url);
                    if (!sent) throw new Error('Private Chat image message မပို့နိုင်ပါ။');
                    privateChatToast('ပုံပို့ပြီးပါပြီ။', 'success');
                    return;
                }

                if (chatRoomId && chatCurrentUser) {
                    const sb = getChatSupabase();
                    if (!sb) throw new Error('Supabase connection မရရှိပါ။');

                    const { error } = await sb.from('messages').insert({
                        room_id: chatRoomId,
                        user_id: chatCurrentUser.id,
                        author: safeText(chatCurrentUser.user_metadata?.full_name, 'User').slice(0, 100),
                        img: result.url
                    });

                    if (error) throw new Error(error.message || 'Admin Chat image message မပို့နိုင်ပါ။');
                    toast('ပုံပို့ပြီးပါပြီ။', 'success');
                }
            } catch (error) {
                console.error('[CHAT] Image upload failed:', error);
                toast(error?.message || 'Image ပို့၍မရပါ။', 'error');
            } finally {
                try { input.value = ''; } catch (_) {}
            }
        };

        // ============================================================
        // ADMIN CHAT ROOM RESOLVER
        // ============================================================

        async function getAdminChatRoomId() {
            if (_adminChatRoomId) return _adminChatRoomId;
            if (_adminChatRoomPromise) return _adminChatRoomPromise;

            _adminChatRoomPromise = (async () => {
                try {
                    const sb = getChatSupabase();
                    if (!sb) {
                        console.error('[AdminChat] Supabase client unavailable.');
                        return null;
                    }

                    const { data, error } = await sb.from('rooms').select('id,name').order('name', { ascending: true });
                    if (error) {
                        console.error('[AdminChat] Room lookup failed:', error);
                        return null;
                    }

                    const rooms = Array.isArray(data) ? data : [];
                    let room = rooms.find(row => String(row?.name || '').trim().toLowerCase() === 'admin chat');

                    if (!room?.id) {
                        room = rooms.find(row => {
                            const name = String(row?.name || '').trim().toLowerCase();
                            return name === 'admin' || name === 'app feedback';
                        });
                    }

                    if (!room?.id) {
                        console.error('[AdminChat] Admin Chat room not found.', rooms);
                        return null;
                    }

                    _adminChatRoomId = room.id;
                    console.log('[AdminChat] Room resolved:', { id: room.id, name: room.name });
                    return room.id;
                } catch (error) {
                    console.error('[AdminChat] Room resolver exception:', error);
                    return null;
                } finally {
                    _adminChatRoomPromise = null;
                }
            })();

            return _adminChatRoomPromise;
        }

        window.getAdminChatRoomId = getAdminChatRoomId;

        
    // ============================================================
    // DEDICATED ADMIN INBOX OPEN
    // ============================================================

        window.openAdminChatRoom = async function () {
    try {
        // Support Extension ထဲက Admin Permission Checker ကို
        // Public function အဖြစ် ခေါ်နိုင်မှသာ ဆက်လုပ်ပါ။
        if (typeof window.checkEmotionAdminPermission !== 'function') {
            throw new Error('Admin Permission Checker မရှိပါ။');
        }

        const allowed = await window.checkEmotionAdminPermission();

        if (!allowed) {
            toast('Admin ခွင့်ပြုချက် လိုအပ်ပါသည်။', 'error');
            return false;
        }

        if (typeof window.setEmotionChatRoute !== 'function') {
    throw new Error('Admin Chat Route Bridge မရှိပါ။');
}

window.setEmotionChatRoute({ adminInbox: true });
        if (typeof window.showTab === 'function') {
            window.showTab('chatTab');
        } else if (typeof window.initChatTab === 'function') {
            await window.initChatTab();
        }

        return true;

    } catch (error) {
        console.error('[AdminInbox] Open failed:', error);
        toast('Admin Chat ဖွင့်မရပါ။', 'error');
        return false;
    }
};

        // ============================================================
        // ADMIN REALTIME CLEANUP
        // ============================================================

        async function cleanupAdminChatRealtime() {
            const sb = getChatSupabase();
            const oldChannel = chatChannel;
            chatChannel = null;
            chatInitialized = false;

            if (oldChannel && sb) {
                try { await sb.removeChannel(oldChannel); } catch (error) {
                    console.warn('[CHAT] Admin channel cleanup failed:', error);
                }
            }
            seenMessageIds.clear();
        }

        // ============================================================
        // PRIVATE REALTIME CLEANUP
        // ============================================================

        async function cleanupPrivateChatRealtime() {
            const sb = getChatSupabase();
            const oldChannel = privateMessageChannel;
            privateMessageChannel = null;

            if (oldChannel && sb) {
                try { await sb.removeChannel(oldChannel); } catch (error) {
                    console.warn('[CHAT] Private channel cleanup failed:', error);
                }
            }

            privateConversationId = null;
            privateOtherUserId = null;
            privateMessageCursorCreatedAt = null;
            privateMessageCursorId = null;
            privateMessageHasMore = true;
            privateMessageLoading = false;
            seenPrivateMessageIds.clear();
        }

        // ============================================================
        // ADMIN CHAT MESSAGE RENDER
        // ============================================================

        function appendMessage(data) {
            const box = getChatBox();
            if (!box || !chatCurrentUser?.id || !data) return;

            if (chatRoomId && data.room_id && String(data.room_id) !== String(chatRoomId)) return;

            const messageId = safeText(data.id);
            if (messageId && seenMessageIds.has(messageId)) return;
            if (messageId) seenMessageIds.add(messageId);

            const isMe = String(data.user_id || '') === String(chatCurrentUser.id || '');
            const div = document.createElement('div');
            div.className = `msg ${isMe ? 'sent' : 'received'}`;

            if (!isMe && data.author) {
                const sender = document.createElement('span');
                sender.className = 'sender-name';
                sender.textContent = safeText(data.author, 'User');
                div.appendChild(sender);
            }

            if (data.img) {
                const imageUrl = safeImageUrl(data.img);
                if (imageUrl) {
                    const img = document.createElement('img');
                    img.src = imageUrl;
                    img.alt = 'chat image';
                    img.loading = 'lazy';
                    img.decoding = 'async';
                    /*
                     * Fullscreen viewer for chat images.
                     *
                     * CSP-safe: no inline onclick.
                     */
                    img.style.cursor = 'zoom-in';
                    img.addEventListener('click', event => {
                        event.preventDefault();
                        event.stopPropagation();
                        openChatImageOverlay(imageUrl);
                    });
                    div.appendChild(img);
                }
            }

            if (data.text) {
                const text = document.createElement('p');
                text.textContent = safeText(data.text);
                div.appendChild(text);
            }

            if (data.created_at) {
                const time = document.createElement('span');
                time.className = 'msg-time';
                const date = new Date(data.created_at);
                if (!Number.isNaN(date.getTime())) {
                    time.textContent = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                }
                div.appendChild(time);
            }

            box.appendChild(div);

            while (box.children.length > MAX_RENDERED_MESSAGES) {
                box.removeChild(box.firstElementChild);
            }
            scrollChatToBottom();
        }

        // ============================================================
        // ADMIN FETCH & SUBSCRIBE
        // ============================================================

        async function fetchInitialMessages() {
            const sb = getChatSupabase();

            if (!sb || !chatRoomId || !chatCurrentUser?.id) return;

            const { data, error } = await sb
                .from('messages')
                .select('id, room_id, user_id, author, text, img, created_at')
                .eq('room_id', chatRoomId)
                .order('created_at', { ascending: true })
                .limit(100);

            if (error) {
                console.error('[CHAT] Message load failed:', error);
                return;
            }

            const rows = Array.isArray(data) ? data : [];

            console.log('[CHAT] Messages loaded:', rows.length);
            console.log(
                '[CHAT] Badge applications:',
                rows.filter(m =>
                    /Gold Account|Senior Badge|Crown Badge|badge_application|လျှောက်ထား/.test(
                        String(m.text || '')
                    )
                ).length
            );

            rows.forEach(message => appendMessage(message));
        }

        async function loadRoomInfo() {
            const sb = getChatSupabase();
            if (!sb || !chatRoomId) return;

            const { data, error } = await sb.from('rooms').select('name').eq('id', chatRoomId).maybeSingle();
            if (error) {
                console.warn('[CHAT] Room info failed:', error.message);
                return;
            }

            const roomName = document.getElementById('roomName');
            if (roomName) roomName.textContent = safeText(data?.name, 'Admin Chat');
        }

        async function subscribeAdminChat() {
            const sb = getChatSupabase();
            if (!sb || !chatRoomId || !chatCurrentUser?.id) return;

            await cleanupAdminChatRealtime();
            clearChatDOM();
            await fetchInitialMessages();

            chatChannel = sb.channel(`admin-chat-${chatRoomId}`)
                .on('postgres_changes', {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'messages',
                    filter: `room_id=eq.${chatRoomId}`
                }, payload => {
                    if (payload?.new) appendMessage(payload.new);
                })
                .subscribe(status => {
                    if (status === 'SUBSCRIBED') console.log('[CHAT] Admin realtime connected.');
                    if (status === 'CHANNEL_ERROR') console.error('[CHAT] Admin realtime CHANNEL_ERROR.');
                    if (status === 'TIMED_OUT') console.error('[CHAT] Admin realtime TIMED_OUT.');
                    if (status === 'CLOSED') console.warn('[CHAT] Admin realtime CLOSED.');
                });

            chatInitialized = true;
        }

        // ============================================================
        // AUTH & INIT CHAT TAB
        // ============================================================

        async function checkChatAuth() {
            const sb = getChatSupabase();
            if (!sb) return false;

            const { data: { user } } = await sb.auth.getUser();
            if (!user) {
                chatCurrentUser = null;
                await cleanupAdminChatRealtime();
                await cleanupPrivateChatRealtime();
                clearChatDOM();
                return false;
            }

            chatCurrentUser = user;
            return true;
        }

        window.initChatTab = async function () {
            const sb = getChatSupabase();
            if (!sb) {
                console.warn('[CHAT] Supabase client မရှိပါ');
                return;
            }

            const authenticated = await checkChatAuth();
            if (!authenticated) return;
            if (!chatCurrentUser?.id) {
                console.warn('[CHAT] initChatTab: no authenticated user after checkChatAuth.');
                return;
            }
            

            const context = getChatURLContext();

            if (context.privateConversationId) {
                clearPrivateHeaderProfile();

                await cleanupAdminChatRealtime();

                const changed =
                    privateConversationId !== context.privateConversationId;

                privateConversationId = context.privateConversationId;
                privateOtherUserId = context.privateUserId;
                chatRoomId = null;

                ensureFollowerSearchUI();

                // Display the other participant's public profile in the header.
                await loadPrivateHeaderProfile(privateOtherUserId);

                if (changed) {
                    resetPrivateMessageState();
                    await loadPrivateMessages();
                    subscribePrivateMessages(privateConversationId);
                }

                return;
            }

            if (context.roomId) {
                clearPrivateHeaderProfile();

                await cleanupPrivateChatRealtime();

                const roomChanged =
                    String(chatRoomId || '') !== String(context.roomId);

                chatRoomId = context.roomId;

                ensureFollowerSearchUI();
                await loadRoomInfo();

                // Subscribe again whenever the room changes.
                if (roomChanged || !chatInitialized || !chatChannel) {
                    await subscribeAdminChat();
                }

                const input = getMessageInput();
                if (input && context.subject && !safeText(input.value).trim()) {
                    input.value = context.subject;
                }
                return;
            }

            clearPrivateHeaderProfile();

            await cleanupAdminChatRealtime();
            await cleanupPrivateChatRealtime();
            chatRoomId = null;
            ensureFollowerSearchUI();
            clearChatDOM();

            const roomName = document.getElementById('roomName');
            if (roomName) roomName.textContent = 'Private Chat';

            await loadRecentPrivateChats();

            await searchMyFollowers('', false);
            chatInitialized = false;
        };

        // ============================================================
        // ONLINE PRESENCE
        // ============================================================

        async function initMyOnlinePresence() {
            if (!window.supabaseClient || _myPresenceChannel) return;

            try {
                const { data: { user } = {} } = await window.supabaseClient.auth.getUser();
                if (!user?.id) return;

                _myPresenceChannel = window.supabaseClient.channel('emotion-online-users', {
                    config: { presence: { key: user.id } }
                });

                _myPresenceChannel.subscribe(async status => {
                    if (status === 'SUBSCRIBED') {
                        try {
                            await _myPresenceChannel.track({ online_at: new Date().toISOString() });
                        } catch (error) {
                            console.warn('[Presence] track failed:', error);
                        }
                    }
                });
            } catch (error) {
                console.warn('[Presence] init failed:', error);
            }
        }

        window.initMyOnlinePresence = initMyOnlinePresence;

        async function initChatPresenceViewer() {
            if (!window.supabaseClient || _chatPresenceChannel) return;

            _chatPresenceChannel = window.supabaseClient.channel('emotion-online-users-viewer', {
                config: { presence: { key: `viewer-${crypto.randomUUID()}` } }
            });

            const sync = () => {
                const state = _chatPresenceChannel.presenceState();
                _chatPresenceUsers = new Set(Object.keys(state || {}));
            };

            _chatPresenceChannel
                .on('presence', { event: 'sync' }, sync)
                .on('presence', { event: 'join' }, sync)
                .on('presence', { event: 'leave' }, sync);

            await _chatPresenceChannel.subscribe();
        }

        window.initChatPresenceViewer = initChatPresenceViewer;

        async function cleanupOnlinePresence() {
            if (window.supabaseClient && _myPresenceChannel) {
                try { await window.supabaseClient.removeChannel(_myPresenceChannel); } catch (_) {}
                _myPresenceChannel = null;
            }

            if (window.supabaseClient && _chatPresenceChannel) {
                try { await window.supabaseClient.removeChannel(_chatPresenceChannel); } catch (_) {}
                _chatPresenceChannel = null;
            }

            _chatPresenceUsers = new Set();
        }

        window.cleanupOnlinePresence = cleanupOnlinePresence;

        // ============================================================
        // CHAT UI EVENT BINDINGS — CSP SAFE, BIND ONCE
        // ============================================================

        function bindChatControls() {
            // Send button
            const sendButton =
                document.getElementById('btnSendMessage');

            if (
                sendButton &&
                sendButton.dataset.chatSendBound !== '1'
            ) {
                sendButton.dataset.chatSendBound = '1';

                sendButton.addEventListener('click', event => {
                    event.preventDefault();

                    if (typeof window.sendMsg !== 'function') {
                        toast('Chat စနစ် အဆင်သင့်မဖြစ်သေးပါ။', 'warning');
                        return;
                    }

                    Promise.resolve(window.sendMsg()).catch(error => {
                        console.error('[CHAT] Send button failed:', error);
                    });
                });
            }

            // Enter sends a message
            const messageInput =
                document.getElementById('msgIn');

            if (
                messageInput &&
                messageInput.dataset.chatEnterBound !== '1'
            ) {
                messageInput.dataset.chatEnterBound = '1';

                messageInput.addEventListener('keydown', event => {
                    if (
                        event.key !== 'Enter' ||
                        event.isComposing
                    ) {
                        return;
                    }

                    event.preventDefault();

                    if (typeof window.sendMsg !== 'function') {
                        return;
                    }

                    Promise.resolve(window.sendMsg()).catch(error => {
                        console.error('[CHAT] Enter send failed:', error);
                    });
                });
            }

            // Chat image input
            const fileInput =
                document.getElementById('fileIn');

            if (
                fileInput &&
                fileInput.dataset.chatUploadBound !== '1'
            ) {
                fileInput.dataset.chatUploadBound = '1';

                fileInput.addEventListener('change', event => {
                    const input = event.currentTarget;

                    if (typeof window.uploadChatImg !== 'function') {
                        toast('Chat ပုံတင်စနစ် မရရှိသေးပါ။', 'error');
                        input.value = '';
                        return;
                    }

                    Promise.resolve(
                        window.uploadChatImg(input)
                    ).catch(error => {
                        console.error('[CHAT] Image handler failed:', error);
                    });
                });
            }

            console.log('[CHAT] UI controls bound.');
        }

        // ============================================================
        // AUTH LIFECYCLE & PAGE HIDE
        // ============================================================

        window.addEventListener('app:auth-changed', event => {
            const authEvent = event?.detail?.event;

            if (authEvent === 'SIGNED_OUT') {
                chatCurrentUser = null;
                cleanupAdminChatRealtime();
                cleanupPrivateChatRealtime();
                cleanupOnlinePresence();
                clearChatDOM();
            }

            if (authEvent === 'SIGNED_IN' || authEvent === 'INITIAL_SESSION' || authEvent === 'USER_UPDATED') {
                initMyOnlinePresence();
                initChatPresenceViewer();
                if (window._currentTab === 'chatTab') {
                    window.initChatTab();
                }
            }
        });

        window.addEventListener('pagehide', () => {
            cleanupAdminChatRealtime();
            cleanupPrivateChatRealtime();
            cleanupOnlinePresence();
        });

        bindChatControls();

        console.log('✅ Chat Module Initialized');
    }

    // ============================================================
    // BOOTSTRAP
    // ============================================================

    window.initChatPage = initChatPage;

    if (!window.__emotionChatModuleBooted) {
        window.__emotionChatModuleBooted = true;
        initChatPage();
    }

})();


/* ================================================================
 * EmotioN — ADMIN SUPPORT + ANNOUNCEMENTS
 * Add AFTER the existing chat.js IIFE.
 *
 * Requires these RPCs:
 * - is_current_user_admin()
 * - create_admin_support_thread()
 * - list_my_admin_support_threads()
 * - list_admin_support_threads()
 * - get_admin_support_messages()
 * - send_admin_support_message()
 * - list_published_announcements()
 * - mark_announcement_read()
 * - publish_announcement()
 *
 * Existing Private Chat and upload.js are not rewritten.
 * ================================================================ */
(function () {
    'use strict';

    if (window.__emotionSupportExtensionInstalled) return;
    window.__emotionSupportExtensionInstalled = true;

    const sb = () => window.supabaseClient || null;
    const $ = id => document.getElementById(id);
    const MAX_MESSAGES = 100;
    const MAX_THREAD_LIST = 50;

    let currentUser = null;
    let isAdmin = false;
    let activeThreadId = null;
    let supportChannel = null;
    let supportRequestId = 0;
    let supportBusy = false;
    let seenSupportIds = new Set();
    let originalInitChatTab = window.initChatTab;
    let originalSendMsg = window.sendMsg;
    let originalOpenAdminChat = window.openAdminChat;
    let originalUploadChatImg = window.uploadChatImg;

    function notify(message, type = 'info') {
        if (typeof window.safeShowToast === 'function') {
            window.safeShowToast(message, type);
        } else {
            console.log('[EmotionSupport]', message);
        }
    }

    function text(value, fallback = '') {
        return value == null ? fallback : String(value);
    }

    function validUUID(value) {
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
            .test(String(value || ''));
    }

    function escapeText(value) {
        return text(value);
    }

    function getURL() {
        return new URL(window.location.href);
    }

    function getRoute() {
        const url = getURL();
        const thread = url.searchParams.get('supportThreadId');
        const inbox = url.searchParams.get('adminSupportInbox') === '1';
        const adminInbox = url.searchParams.get('adminInbox') === '1';

        return {
            threadId: validUUID(thread) ? thread : null,
            inbox,
            adminInbox
        };
    }

    function setRoute({
        threadId = null,
        inbox = false,
        adminInbox = false
    } = {}) {
        const url = getURL();

        url.searchParams.delete('roomId');
        url.searchParams.delete('privateConversationId');
        url.searchParams.delete('privateUserId');
        url.searchParams.delete('supportThreadId');
        url.searchParams.delete('adminSupportInbox');
        url.searchParams.delete('adminInbox');

        url.searchParams.set('chat', '1');

        if (threadId) {
            url.searchParams.set('supportThreadId', threadId);
        }

        if (inbox) {
            url.searchParams.set('adminSupportInbox', '1');
        }

        if (adminInbox) {
            url.searchParams.set('adminInbox', '1');
        }

        window.history.pushState(
            {
                supportThreadId: threadId,
                adminSupportInbox: inbox,
                adminInbox
            },
            '',
            url.toString()
        );
    }

        // ============================================================
    // PUBLIC ROUTE BRIDGE — PRIMARY CHAT IIFE
    // ============================================================

    window.setEmotionChatRoute = function (options = {}) {
        setRoute(options);
    };
    
async function getUserAndRole() {
    const client = sb();

    if (!client) {
        throw new Error('Supabase connection မရရှိပါ။');
    }

    const { data, error } = await client.auth.getUser();

    if (error) throw error;

    if (!data?.user?.id) {
        throw new Error('Login ဝင်ထားရန် လိုအပ်ပါသည်။');
    }

    currentUser = data.user;

    // ============================================================
    // ADMIN PERMISSION CHECK
    // ============================================================

    const roleResult = await client.rpc('is_current_user_admin');

    if (roleResult.error) {
        console.error(
            '[AdminChat] Admin role check failed:',
            roleResult.error
        );

        throw new Error('Admin ခွင့်ပြုချက်ကို စစ်ဆေး၍မရပါ။');
    }

    isAdmin = roleResult.data === true;

    // Diagnostic log — Admin Permission အခြေအနေ
    console.log('[AdminChat] Permission Check:', {
        userId: currentUser.id,
        roleData: roleResult.data,
        roleDataType: typeof roleResult.data,
        isAdmin: isAdmin,
        roleError: roleResult.error
    });

    // ============================================================
    // SENIOR ADMIN PERMISSION CHECK
    // ============================================================

    const seniorResult = await client.rpc(
        'is_current_user_senior_admin'
    );

    if (seniorResult.error) {
        console.warn(
            '[EmotionSupport] Senior Admin role check failed:',
            seniorResult.error
        );

        window.__emotionSeniorAdmin = false;
    } else {
        window.__emotionSeniorAdmin = seniorResult.data === true;
    }

    console.log('[AdminChat] Senior Admin Check:', {
        seniorData: seniorResult.data,
        isSeniorAdmin: window.__emotionSeniorAdmin,
        seniorError: seniorResult.error
    });

    // ============================================================
    // PUBLIC FEEDBACK BUTTON VISIBILITY
    // ============================================================

    const publicFeedbackBtn = $('emotionPublicFeedbackBtn');

    if (publicFeedbackBtn) {
        publicFeedbackBtn.hidden =
            window.__emotionSeniorAdmin !== true;
    }

    return currentUser;
}

window.checkEmotionAdminPermission = async function () {
    await getUserAndRole();
    return isAdmin === true;
};
    
    function addStylesOnce() {
        if ($('emotionSupportStyles')) return;

        const style = document.createElement('style');
        style.id = 'emotionSupportStyles';
        style.textContent = `
          #emotionSupportTools {
            display:flex;flex-wrap:wrap;gap:8px;padding:8px 10px;
            border-bottom:1px solid rgba(128,128,128,.2);
          }
          .emotion-support-btn {
            border:1px solid rgba(128,128,128,.28);border-radius:18px;
            padding:9px 13px;background:#800080;color:white;
            font-weight:600;cursor:pointer;
          }
          #emotionSupportInbox {
            padding:10px;max-height:38vh;overflow:auto;
            border-bottom:1px solid rgba(128,128,128,.2);
          }
          .emotion-support-thread {
            width:100%;display:block;text-align:left;padding:10px;margin:4px 0;
            border:1px solid rgba(128,128,128,.2);border-radius:10px;
            background:transparent;color:inherit;cursor:pointer;
          }
          #emotionSupportAnnouncements {
            padding:12px;max-height:60vh;overflow:auto;
            border:1px solid rgba(128,128,128,.2);border-radius:12px;
            margin:10px;
          }
          .emotion-announcement {
            border:1px solid rgba(128,128,128,.2);border-radius:10px;
            padding:12px;margin:8px 0;overflow-wrap:anywhere;
          }
          .emotion-announcement button { margin-top:8px; }
          #emotionSupportComposerNote {
            padding:6px 10px;font-size:12px;opacity:.75;
          }
        `;
        document.head.appendChild(style);
    }

    function ensureSupportTools() {
        addStylesOnce();

        const chatBox = $('chatBox');
        if (!chatBox?.parentNode) return;

        let tools = $('emotionSupportTools');
        if (!tools) {
            tools = document.createElement('div');
            tools.id = 'emotionSupportTools';

            const inboxBtn = document.createElement('button');
            inboxBtn.type = 'button';
            inboxBtn.className = 'emotion-support-btn';
            inboxBtn.textContent = '💬 Support Chat';
            inboxBtn.addEventListener('click', () => {
                window.openAdminChat({ type: 'feedback', subject: '' });
            });

            const announcementBtn = document.createElement('button');
            announcementBtn.type = 'button';
            announcementBtn.className = 'emotion-support-btn';
            announcementBtn.textContent = '📢 ကြေညာချက်များ';
            announcementBtn.addEventListener('click', () => {
                openAnnouncements().catch(handleError);
            });

            const publicFeedbackBtn = document.createElement('button');
            publicFeedbackBtn.id = 'emotionPublicFeedbackBtn';
            publicFeedbackBtn.type = 'button';
            publicFeedbackBtn.className = 'emotion-support-btn';
            publicFeedbackBtn.textContent = '📩 Public Feedback';
            publicFeedbackBtn.hidden = true;

            publicFeedbackBtn.addEventListener('click', () => {
                renderSeniorAdminFeedback().catch(handleError);
            });

            tools.append(inboxBtn, announcementBtn, publicFeedbackBtn);
            chatBox.parentNode.insertBefore(tools, chatBox);
        }

        let inbox = $('emotionSupportInbox');
        if (!inbox) {
            inbox = document.createElement('div');
            inbox.id = 'emotionSupportInbox';
            inbox.hidden = true;
            chatBox.parentNode.insertBefore(inbox, chatBox);
        }

        let announcements = $('emotionSupportAnnouncements');
        if (!announcements) {
            announcements = document.createElement('section');
            announcements.id = 'emotionSupportAnnouncements';
            announcements.hidden = true;
            announcements.setAttribute('aria-label', 'Announcements');
            chatBox.parentNode.insertBefore(announcements, chatBox);
        }

        let publicFeedback = $('emotionSupportPublicFeedback');
        if (!publicFeedback) {
            publicFeedback = document.createElement('section');
            publicFeedback.id = 'emotionSupportPublicFeedback';
            publicFeedback.hidden = true;
            publicFeedback.setAttribute(
                'aria-label',
                'Senior Admin Public Feedback'
            );

            chatBox.parentNode.insertBefore(publicFeedback, chatBox);
        }

        // Admin Inbox — Free Feedback + Password Help
        let adminInbox = $('emotionAdminInbox');

        if (!adminInbox) {
            adminInbox = document.createElement('section');
            adminInbox.id = 'emotionAdminInbox';
            adminInbox.hidden = true;
            adminInbox.setAttribute(
                'aria-label',
                'Admin Inbox'
            );

            chatBox.parentNode.insertBefore(adminInbox, chatBox);
        }

        let note = $('emotionSupportComposerNote');
        if (!note) {
            note = document.createElement('div');
            note.id = 'emotionSupportComposerNote';
            note.hidden = true;

            const footer = chatBox.parentNode.querySelector('.footer-wrapper');

            if (footer) {
                chatBox.parentNode.insertBefore(note, footer);
            }
        }

                // Move existing Admin Chat button into Support Tools.
        const adminButton = $('adminBtn');

        if (adminButton && tools) {
            tools.appendChild(adminButton);
            adminButton.style.display = '';
        }
        

        
        // Keep Support Tools immediately before chat messages.
        if (chatBox.parentNode && tools.nextElementSibling !== chatBox) {
            chatBox.parentNode.insertBefore(tools, chatBox);
        }
    }

    function handleError(error) {
        console.error('[EmotionSupport]', error);
        notify(text(error?.message, 'လုပ်ဆောင်မှု မအောင်မြင်ပါ။'), 'error');
    }

    function setSupportMode(mode) {
        ensureSupportTools();

        const route = getRoute();
        const wrapper = $('emotionFollowerSearchWrap');
        const chatBox = $('chatBox');
        const input = $('msgIn');
        const fileInput = $('fileIn');
        const note = $('emotionSupportComposerNote');
        const inbox = $('emotionSupportInbox');
        const announcements = $('emotionSupportAnnouncements');
        const publicFeedback = $('emotionSupportPublicFeedback');
        const adminInbox = $('emotionAdminInbox');

        const isPublicFeedback = mode === 'public-feedback';

        if (wrapper) {
            wrapper.hidden =
                mode === 'thread' ||
                mode === 'announcements' ||
                isPublicFeedback ||
                mode === 'admin-inbox';
        }

        if (inbox) inbox.hidden = mode !== 'inbox';

        if (announcements) {
            announcements.hidden = mode !== 'announcements';
        }

        if (publicFeedback) {
            publicFeedback.hidden = !isPublicFeedback;
        }

        if (adminInbox) {
            adminInbox.hidden = mode !== 'admin-inbox';
        }

        if (chatBox) {
            chatBox.hidden =
                mode === 'inbox' ||
                mode === 'announcements' ||
                mode === 'public-feedback' ||
                mode === 'admin-inbox';
        }

        if (note) {
            note.hidden = mode !== 'thread';
            note.textContent = mode === 'thread'
                ? 'Support Chat — စာသားမက်ဆေ့ချ်များသာ ပံ့ပိုးထားပါသည်။'
                : '';
        }

        if (fileInput) {
            fileInput.disabled = mode === 'thread';

            if (mode === 'thread') {
                fileInput.value = '';
            }
        }

        if (input) {
            input.disabled =
                mode === 'inbox' ||
                mode === 'announcements' ||
                mode === 'public-feedback' ||
                mode === 'admin-inbox' ||
                (mode !== 'thread' && route.inbox);

            input.placeholder = mode === 'thread'
                ? 'Support message ရေးရန်...'
                : 'Message ရေးရန်...';
        }

        const sendButton = $('btnSendMessage');

        if (sendButton) {
            sendButton.disabled =
                mode === 'inbox' ||
                mode === 'announcements' ||
                mode === 'public-feedback' ||
                mode === 'admin-inbox';
        }
    }

    async function cleanupSupportRealtime() {
        const client = sb();
        const old = supportChannel;
        supportChannel = null;

        if (old && client) {
            try {
                await client.removeChannel(old);
            } catch (error) {
                console.warn('[EmotionSupport] Realtime cleanup failed:', error);
            }
        }
    }

    function scrollSupportToBottom() {
        const box = $('chatBox');
        if (!box) return;
        requestAnimationFrame(() => {
            box.scrollTop = box.scrollHeight;
        });
    }

    function appendSupportMessage(message) {
        const box = $('chatBox');
        if (!box || !message?.id || !message?.sender_id) return;
        if (String(message.thread_id) !== String(activeThreadId)) return;

        const id = String(message.id);
        if (seenSupportIds.has(id)) return;
        seenSupportIds.add(id);

        const div = document.createElement('div');
        const mine = String(message.sender_id) === String(currentUser?.id);
        div.className = `msg ${mine ? 'sent' : 'received'}`;
        div.dataset.supportMessageId = id;

        const sender = document.createElement('span');
        sender.className = 'sender-name';
        sender.textContent = mine ? 'သင်' : (isAdmin ? 'User' : 'Admin');
        div.appendChild(sender);

        const body = document.createElement('p');
        body.textContent = escapeText(message.text);
        div.appendChild(body);

        if (message.created_at) {
            const time = document.createElement('span');
            time.className = 'msg-time';
            const date = new Date(message.created_at);
            if (!Number.isNaN(date.getTime())) {
                time.textContent = date.toLocaleString();
            }
            div.appendChild(time);
        }

        box.appendChild(div);

        while (box.children.length > MAX_MESSAGES) {
            box.removeChild(box.firstElementChild);
        }

        scrollSupportToBottom();
    }

    async function loadSupportMessages(threadId, requestId) {
        const client = sb();
        if (!client || requestId !== supportRequestId) return;

        const { data, error } = await client.rpc('get_admin_support_messages', {
            p_thread_id: threadId,
            p_limit: MAX_MESSAGES
        });

        if (error) throw error;
        if (requestId !== supportRequestId || activeThreadId !== threadId) return;

        const rows = Array.isArray(data) ? data.slice().reverse() : [];
        rows.forEach(appendSupportMessage);
        scrollSupportToBottom();
    }

    async function subscribeSupportMessages(threadId, requestId) {
        const client = sb();
        if (!client) return;

        await cleanupSupportRealtime();
        if (requestId !== supportRequestId || activeThreadId !== threadId) return;

        supportChannel = client
            .channel(`emotion-support-${threadId}`)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'admin_support_messages',
                filter: `thread_id=eq.${threadId}`
            }, payload => {
                if (requestId !== supportRequestId) return;
                if (activeThreadId !== threadId) return;
                appendSupportMessage(payload?.new);
            })
            .subscribe(status => {
                if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    console.warn('[EmotionSupport] Realtime status:', status);
                }
            });
    }

    async function openSupportThread(threadId) {
        if (!validUUID(threadId)) {
            throw new Error('Support thread ID မမှန်ပါ။');
        }

        await getUserAndRole();

        const requestId = ++supportRequestId;
        activeThreadId = threadId;
        seenSupportIds.clear();

        // IMPORTANT:
        // ဒီ function ထဲမှာ setRoute() နဲ့ showTab() မခေါ်ရပါ။
        // Route ကို openAdminChat() သို့မဟုတ် initChatTab() က ကိုင်တွယ်မည်။
        await cleanupSupportRealtime();

        if (requestId !== supportRequestId) return false;

        setSupportMode('thread');

        const box = $('chatBox');
        if (box) box.replaceChildren();

        const roomName = $('roomName');
        if (roomName) roomName.textContent = 'EmotioN Support';

        // Load the applicant's public profile using the thread owner ID.
        renderSupportHeaderProfile(null);

        const client = sb();

        if (client) {
            const { data, error } = await client
                .from('admin_support_threads')
                .select('user_id')
                .eq('id', threadId)
                .maybeSingle();

            if (requestId !== supportRequestId) return false;

            if (error) {
                console.error(
                    '[EmotionSupport] Thread owner lookup failed:',
                    error
                );
            } else if (data?.user_id) {
                await loadSupportHeaderProfile(data.user_id);

                if (requestId !== supportRequestId) return false;
            }
        }

                // Move existing Admin Chat button into Support Tools.
        
        
        
        // Realtime နှင့် history နှစ်ခုလုံးတွင် ID ဖြင့် duplicate ကာကွယ်မည်။
        await subscribeSupportMessages(threadId, requestId);
        await loadSupportMessages(threadId, requestId);

        return requestId === supportRequestId;
    }

    function openSupportApplicantProfile(profileId) {
        if (!validUUID(profileId)) {
            console.error(
                '[EmotionSupport] Invalid profile ID:',
                profileId
            );
            return;
        }

        if (typeof window.openFriendProfile === 'function') {
            window.openFriendProfile(profileId);
            return;
        }

        console.error(
            '[EmotionSupport] openFriendProfile() is unavailable.'
        );
    }

    function renderSupportHeaderProfile(profile) {
        const roomName = $('roomName');
        if (!roomName) return;

        // Support Chat ကိုပြသသည့်အခါ Private Header ကို ဖျောက်ပါ။
        const privateHeader = $('emotionPrivateHeaderProfile');

        if (privateHeader) {
            privateHeader.style.display = 'none';
        }

        let header = $('emotionSupportHeaderProfile');

        if (!header) {
            header = document.createElement('button');
            header.id = 'emotionSupportHeaderProfile';
            header.type = 'button';
            header.style.cssText = [
                'display:none',
                'align-items:center',
                'gap:10px',
                'min-width:0',
                'padding:0',
                'border:0',
                'background:transparent',
                'color:inherit',
                'cursor:pointer',
                'text-align:left'
            ].join(';');

            const avatar = document.createElement('img');
            avatar.id = 'emotionSupportHeaderAvatar';
            avatar.alt = '';
            avatar.width = 38;
            avatar.height = 38;
            avatar.style.cssText =
                'width:38px;height:38px;border-radius:50%;object-fit:cover;flex-shrink:0';

            const details = document.createElement('span');
            details.style.cssText =
                'display:flex;flex-direction:column;min-width:0';

            const name = document.createElement('span');
            name.id = 'emotionSupportHeaderName';
            name.style.cssText =
                'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600';

            const username = document.createElement('span');
            username.id = 'emotionSupportHeaderUsername';
            username.style.cssText =
                'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;opacity:.8';

            details.append(name, username);
            header.append(avatar, details);

            roomName.insertAdjacentElement('afterend', header);
        }

        if (!profile) {
            header.style.display = 'none';
            roomName.style.display = '';
            return;
        }

        const avatar = $('emotionSupportHeaderAvatar');
        const name = $('emotionSupportHeaderName');
        const username = $('emotionSupportHeaderUsername');

        const displayName =
            String(profile.display_name || profile.username || 'User');

        if (avatar) {
            avatar.src = profile.avatar_url ||
                'https://cdn-icons-png.flaticon.com/512/3135/3135715.png';
            avatar.alt = displayName;
        }

        if (name) name.textContent = displayName;

        if (username) {
            username.textContent = profile.username
                ? '@' + profile.username
                : '';
        }

        header.style.display = 'flex';
        roomName.style.display = 'none';

        header.onclick = () => {
            openSupportApplicantProfile(profile.id);
        };
    }

    async function loadSupportHeaderProfile(userId) {
        const client = sb();

        if (!client || !validUUID(userId)) {
            renderSupportHeaderProfile(null);
            return null;
        }

        try {
            const { data, error } = await client.rpc(
                'get_public_profile',
                { p_user_id: userId }
            );

            if (error) throw error;

            const profile = Array.isArray(data)
                ? (data[0] || null)
                : (data || null);

            renderSupportHeaderProfile(profile);

            return profile;
        } catch (error) {
            console.error(
                '[EmotionSupport] Public profile load failed:',
                error
            );

            renderSupportHeaderProfile(null);
            return null;
        }
    }

    async function findOrCreateUserThread(type, subject) {
        const client = sb();
        const normalizedSubject = text(subject).trim();
        const list = await client.rpc('list_my_admin_support_threads', {
            p_limit: MAX_THREAD_LIST
        });

        if (list.error) throw list.error;

        const rows = Array.isArray(list.data) ? list.data : [];
        const existing = rows.find(row =>
            row.type === type &&
            text(row.subject).trim() === normalizedSubject &&
            row.status !== 'closed'
        );

        if (existing?.id && validUUID(existing.id)) return existing.id;

        const created = await client.rpc('create_admin_support_thread', {
            p_type: type,
            p_subject: normalizedSubject || (type === 'badge_application' ? 'Badge လျှောက်ထားမှု' : 'User Feedback'),
            p_initial_message: null
        });

        if (created.error) throw created.error;

        const id = typeof created.data === 'string'
            ? created.data
            : created.data?.id;

        if (!validUUID(id)) {
            throw new Error('Support thread ဖန်တီးပြီး ID မရရှိပါ။');
        }

        return id;
    }

    // Compatibility: profile.js and existing UI can continue calling openAdminChat().
    window.openAdminChat = async function (options = {}) {
        try {
            await getUserAndRole();

            // Admin က Support Inbox ကို ဖွင့်မည်။
            if (isAdmin) {
                setRoute({ inbox: true });

                if (typeof window.showTab === 'function') {
                    window.showTab('chatTab');
                } else {
                    await window.initChatTab();
                }

                // showTab က initChatTab မခေါ်တဲ့ app flow အတွက် fallback
                if (getRoute().inbox) {
                    await renderAdminInbox();
                }

                return true;
            }

            // User က ကိုယ့် Support thread ကိုသာ ဖွင့်မည်။
            const requestedType = text(options.type || 'feedback').trim();
            const type = requestedType === 'badge_application'
                ? 'badge_application'
                : 'feedback';

            const subject = text(options.subject).trim().slice(0, 200);
            const threadId = await findOrCreateUserThread(type, subject);

            // Route ကို တစ်ကြိမ်သာ ပြောင်းပါ။
            setRoute({ threadId });

            if (typeof window.showTab === 'function') {
                window.showTab('chatTab');
            } else {
                await window.initChatTab();
            }

            // showTab က initChatTab ကို မခေါ်တဲ့ flow ဖြစ်ရင်သာ
            // ဒီနေရာကနေ thread ကို activate လုပ်မည်။
            if (activeThreadId !== threadId) {
                await openSupportThread(threadId);
            }

            return true;
        } catch (error) {
            handleError(error);
            return false;
        }
    };

    // ✅ Admin Chat Room ကို Support Extension က မလွှမ်းမိုးစေရန်
    // မူလ openAdminChat (Group Chat) ကို openAdminChatRoom အဖြစ် သိမ်းထားမယ်
    
    async function renderAdminInbox() {
        await getUserAndRole();
        if (!isAdmin) throw new Error('Admin ခွင့်ပြုချက် လိုအပ်ပါသည်။');

        ensureSupportTools();
        setSupportMode('inbox');

        const listBox = $('emotionSupportInbox');
        if (!listBox) return;
        listBox.replaceChildren();

        const heading = document.createElement('h3');
        heading.textContent = 'Admin Support Inbox';
        listBox.appendChild(heading);

        const client = sb();
        const { data, error } = await client.rpc('list_admin_support_threads', {
            p_status: null,
            p_limit: MAX_THREAD_LIST
        });

        if (error) throw error;

        const rows = Array.isArray(data) ? data : [];
        if (!rows.length) {
            const empty = document.createElement('p');
            empty.textContent = 'Support thread မရှိသေးပါ။';
            listBox.appendChild(empty);
            return;
        }

        rows.forEach(thread => {
            if (!validUUID(thread.id)) return;

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'emotion-support-thread';

            const name = text(thread.display_name, 'User');
            const subject = text(thread.subject, '(Subject မရှိ)');
            const status = text(thread.status, 'unknown');
            button.textContent = `${name} — ${subject} [${status}]`;

            button.addEventListener('click', () => {
                openSupportThread(thread.id).catch(handleError);
            });

            listBox.appendChild(button);
        });

        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'emotion-support-btn';
        refresh.textContent = '↻ Refresh Inbox';
        refresh.addEventListener('click', () => renderAdminInbox().catch(handleError));
        listBox.appendChild(refresh);
    }

    async function renderSeniorAdminFeedback() {
        await getUserAndRole();

        if (window.__emotionSeniorAdmin !== true) {
            throw new Error(
                'Senior Admin ခွင့်ပြုချက် လိုအပ်ပါသည်။'
            );
        }

        ensureSupportTools();
        setSupportMode('public-feedback');

        const listBox = $('emotionSupportPublicFeedback');
        if (!listBox) return;

        listBox.replaceChildren();

        const heading = document.createElement('h3');
        heading.textContent = '📩 Public App Feedback';
        listBox.appendChild(heading);

        const loading = document.createElement('p');
        loading.textContent = 'Feedback များကို ဖတ်နေပါသည်...';
        listBox.appendChild(loading);

        const client = sb();

        const { data, error } = await client.rpc(
            'list_senior_admin_feedback',
            { p_limit: 100 }
        );

        if (error) {
            listBox.replaceChildren();

            const errorMessage = document.createElement('p');
            errorMessage.textContent =
                'Feedback များကို ဖတ်မရပါ။ ခွင့်ပြုချက်နှင့် Server ကို စစ်ဆေးပါ။';

            listBox.appendChild(errorMessage);
            throw error;
        }

        listBox.replaceChildren();
        listBox.appendChild(heading);

        const rows = Array.isArray(data) ? data : [];

        if (!rows.length) {
            const empty = document.createElement('p');
            empty.textContent = 'Public Feedback မရှိသေးပါ။';
            listBox.appendChild(empty);
        }

        rows.forEach((item) => {
            const card = document.createElement('article');
            card.className = 'emotion-support-thread';

            const date = document.createElement('p');

            const timestamp = item.created_at
                ? new Date(item.created_at)
                : null;

            date.textContent =
                timestamp && !Number.isNaN(timestamp.getTime())
                    ? timestamp.toLocaleString()
                    : 'ရက်စွဲ မသိရှိပါ';

            const message = document.createElement('p');
            message.textContent = String(item.feedback_text || '');

            card.append(date, message);
            listBox.appendChild(card);
        });

        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'emotion-support-btn';
        refresh.textContent = '↻ Refresh Public Feedback';

        refresh.addEventListener('click', () => {
            renderSeniorAdminFeedback().catch(handleError);
        });

        listBox.appendChild(refresh);
    }

    async function renderAdminCenter() {
        await getUserAndRole();

        if (!isAdmin) {
            throw new Error('Admin ခွင့်ပြုချက် လိုအပ်ပါသည်။');
        }

        ensureSupportTools();
        setSupportMode('admin-inbox');

        const listBox = $('emotionAdminInbox');
        if (!listBox) return;

        listBox.replaceChildren();

        const heading = document.createElement('h3');
        heading.textContent = '🛠 Admin Chat';
        listBox.appendChild(heading);

        const client = sb();

        // Password Help — Admin + Senior Admin
        const passwordSection = document.createElement('section');
        const passwordHeading = document.createElement('h4');
        passwordHeading.textContent = '🔐 Password Help Requests';
        passwordSection.appendChild(passwordHeading);

        const passwordLoading = document.createElement('p');
        passwordLoading.textContent = 'Password Help ဖတ်နေပါသည်...';
        passwordSection.appendChild(passwordLoading);
        listBox.appendChild(passwordSection);

        const {
            data: passwordRows,
            error: passwordError
        } = await client.rpc(
            'list_admin_password_help_requests',
            { p_limit: 100 }
        );

        passwordSection.replaceChildren(passwordHeading);

        if (passwordError) {
            const errorMessage = document.createElement('p');
            errorMessage.textContent =
                'Password Help စာရင်း ဖတ်မရပါ။';
            passwordSection.appendChild(errorMessage);
            console.error('[AdminInbox] Password Help:', passwordError);
        } else {
            const rows = Array.isArray(passwordRows)
                ? passwordRows
                : [];

            if (!rows.length) {
                const empty = document.createElement('p');
                empty.textContent = 'Password Help Request မရှိသေးပါ။';
                passwordSection.appendChild(empty);
            }

            rows.forEach(item => {
                const card = document.createElement('article');
                card.className = 'emotion-support-thread';

                const name = document.createElement('p');
                name.textContent =
                    'Name: ' + String(item.display_name || 'Unknown');

                const email = document.createElement('p');
                email.textContent =
                    'Email: ' + String(item.login_email || '');

                const status = document.createElement('p');
                status.textContent =
                    'Status: ' + String(item.status || 'unknown');

                const date = document.createElement('p');
                const timestamp = item.created_at
                    ? new Date(item.created_at)
                    : null;

                date.textContent =
                    timestamp && !Number.isNaN(timestamp.getTime())
                        ? 'Created: ' + timestamp.toLocaleString()
                        : 'Created: Unknown';

                const attempts = document.createElement('p');
                attempts.textContent =
                    'Attempts: ' + String(item.attempt_count ?? 0);

                card.append(name, email, status, date, attempts);
                passwordSection.appendChild(card);
            });
        }

        // Free User Feedback — Senior Admin only
        const feedbackSection = document.createElement('section');
        const feedbackHeading = document.createElement('h4');
        feedbackHeading.textContent = '📩 Free User Feedback';
        feedbackSection.appendChild(feedbackHeading);
        listBox.appendChild(feedbackSection);

        if (window.__emotionSeniorAdmin === true) {
            const loading = document.createElement('p');
            loading.textContent = 'Feedback ဖတ်နေပါသည်...';
            feedbackSection.appendChild(loading);

            const {
                data: feedbackRows,
                error: feedbackError
            } = await client.rpc(
                'list_senior_admin_feedback',
                { p_limit: 100 }
            );

            feedbackSection.replaceChildren(feedbackHeading);

            if (feedbackError) {
                const errorMessage = document.createElement('p');
                errorMessage.textContent =
                    'Public Feedback ဖတ်မရပါ။';
                feedbackSection.appendChild(errorMessage);
                console.error('[AdminInbox] Feedback:', feedbackError);
            } else {
                const rows = Array.isArray(feedbackRows)
                    ? feedbackRows
                    : [];

                if (!rows.length) {
                    const empty = document.createElement('p');
                    empty.textContent = 'Free User Feedback မရှိသေးပါ။';
                    feedbackSection.appendChild(empty);
                }

                rows.forEach(item => {
                    const card = document.createElement('article');
                    card.className = 'emotion-support-thread';

                    const date = document.createElement('p');
                    const timestamp = item.created_at
                        ? new Date(item.created_at)
                        : null;

                    date.textContent =
                        timestamp && !Number.isNaN(timestamp.getTime())
                            ? timestamp.toLocaleString()
                            : 'ရက်စွဲ မသိရှိပါ';

                    const message = document.createElement('p');
                    message.textContent =
                        String(item.feedback_text || '');

                    card.append(date, message);
                    feedbackSection.appendChild(card);
                });
            }
        } else {
            const notice = document.createElement('p');
            notice.textContent =
                'Free User Feedback ကို Senior Admin သာ ကြည့်ရှုနိုင်ပါသည်။';
            feedbackSection.appendChild(notice);
        }

        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'emotion-support-btn';
        refresh.textContent = '↻ Refresh Admin Inbox';

        refresh.addEventListener('click', () => {
            renderAdminCenter().catch(handleError);
        });

        listBox.appendChild(refresh);
    }

    async function sendSupportMessage() {
        if (supportBusy || !activeThreadId) return;

        const input = $('msgIn');
        const value = text(input?.value).trim();

        if (!value) return;

        if (value.length > 5000) {
            notify('Message စာလုံးရေ ၅၀၀၀ ထက် မကျော်ရပါ။', 'warning');
            return;
        }

        const client = sb();
        if (!client) {
            notify('Supabase connection မရရှိပါ။', 'error');
            return;
        }

        supportBusy = true;
        const threadId = activeThreadId;
        const requestId = supportRequestId;

        if (input) input.disabled = true;

        try {
            const { error } = await client.rpc('send_admin_support_message', {
                p_thread_id: threadId,
                p_text: value
            });

            if (error) throw error;

            // Thread ပြောင်းသွားရင် လက်ရှိ thread UI ကို မထိပါနှင့်။
            if (
                requestId !== supportRequestId ||
                activeThreadId !== threadId
            ) {
                return;
            }

            if (input) input.value = '';

            // RPC အောင်မြင်ပြီးနောက် server history မှ ပြန်ဖတ်မည်။
            // Realtime က အရင်ရောက်ခဲ့လျှင် seenSupportIds က duplicate ကာကွယ်ပေးမည်။
            await loadSupportMessages(threadId, requestId);
        } catch (error) {
            // မပို့နိုင်မှသာ ရေးထားတဲ့စာကို ပြန်ထားမည်။
            if (
                input &&
                requestId === supportRequestId &&
                activeThreadId === threadId
            ) {
                input.value = value;
            }

            handleError(error);
        } finally {
            supportBusy = false;

            if (input && getRoute().threadId === activeThreadId) {
                input.disabled = false;
            }
        }
    }

    // Preserve original private/shared-room send behavior outside Support Chat.
    window.sendMsg = async function () {
        const route = getRoute();

        console.log('[EmotionSupport] Send clicked', {
            routeThreadId: route.threadId || null,
            inbox: !!route.inbox,
            adminInbox: !!route.adminInbox,
            activeThreadId: activeThreadId || null,
            supportBusy,
            isAdmin
        });

        // An active Support thread takes priority over a stale Inbox URL.
        if (activeThreadId) {
            await sendSupportMessage();
            return;
        }

        // No active thread: Inbox requires selecting a conversation.
        if (route.inbox || route.adminInbox) {
            notify(
                'Inbox မှ စကားပြောခန်းတစ်ခုကို ရွေးပါ။',
                'info'
            );
            return;
        }

        // A thread URL exists, but its state has not been initialized.
        if (route.threadId) {
            try {
                await openSupportThread(route.threadId);
            } catch (error) {
                console.error(
                    '[EmotionSupport] Open thread failed:',
                    error
                );
                handleError(error);
            }
            return;
        }

        if (typeof originalSendMsg === 'function') {
            return originalSendMsg();
        }

        console.error('[EmotionSupport] No send handler available.');
    };

    // Support Chat must never upload to the old shared messages table.
    window.uploadChatImg = async function (input) {
        const route = getRoute();
        if (route.threadId || route.inbox || route.adminInbox) {
            notify('Support Chat တွင် လောလောဆယ် စာသားမက်ဆေ့ချ်သာ ပို့နိုင်ပါသည်။', 'warning');
            if (input) input.value = '';
            return;
        }

        if (typeof originalUploadChatImg === 'function') {
            return originalUploadChatImg(input);
        }
    };

    async function openAnnouncements() {
        await getUserAndRole();
        ensureSupportTools();
        setSupportMode('announcements');

        const panel = $('emotionSupportAnnouncements');
        if (!panel) return;

        panel.replaceChildren();

        const heading = document.createElement('h3');
        heading.textContent = '📢 EmotioN ကြေညာချက်များ';
        panel.appendChild(heading);

        if (isAdmin) {
            const title = document.createElement('input');
            title.type = 'text';
            title.maxLength = 200;
            title.placeholder = 'ကြေညာချက်ခေါင်းစဉ်';
            title.style.cssText = 'width:100%;box-sizing:border-box;padding:10px;margin:6px 0;';

            const body = document.createElement('textarea');
            body.maxLength = 10000;
            body.rows = 4;
            body.placeholder = 'ကြေညာချက်အကြောင်းအရာ';
            body.style.cssText = 'width:100%;box-sizing:border-box;padding:10px;margin:6px 0;';

            const publish = document.createElement('button');
            publish.type = 'button';
            publish.className = 'emotion-support-btn';
            publish.textContent = 'ကြေညာချက်တင်မည်';

            publish.addEventListener('click', async () => {
                const cleanTitle = title.value.trim();
                const cleanBody = body.value.trim();

                if (!cleanTitle || !cleanBody) {
                    notify('ခေါင်းစဉ်နှင့် အကြောင်းအရာ နှစ်ခုလုံး ဖြည့်ပါ။', 'warning');
                    return;
                }

                publish.disabled = true;
                try {
                    const client = sb();
                    const { error } = await client.rpc('publish_announcement', {
                        p_title: cleanTitle,
                        p_body: cleanBody
                    });
                    if (error) throw error;

                    title.value = '';
                    body.value = '';
                    notify('ကြေညာချက် တင်ပြီးပါပြီ။', 'success');
                    await renderAnnouncementList();
                } catch (error) {
                    handleError(error);
                } finally {
                    publish.disabled = false;
                }
            });

            panel.append(title, body, publish);
        }

        await renderAnnouncementList();
    }

    async function renderAnnouncementList() {
        const client = sb();
        const panel = $('emotionSupportAnnouncements');
        if (!client || !panel) return;

        const { data, error } = await client.rpc('list_published_announcements', {
            p_limit: 50
        });

        if (error) throw error;

        // Preserve the admin composer while refreshing the list.
        let list = $('emotionAnnouncementList');
        if (!list) {
            list = document.createElement('div');
            list.id = 'emotionAnnouncementList';
            panel.appendChild(list);
        }
        list.replaceChildren();

        const rows = Array.isArray(data) ? data : [];
        if (!rows.length) {
            const empty = document.createElement('p');
            empty.textContent = 'ကြေညာချက် မရှိသေးပါ။';
            list.appendChild(empty);
            return;
        }

        rows.forEach(item => {
            if (!validUUID(item.id)) return;

            const card = document.createElement('article');
            card.className = 'emotion-announcement';

            const title = document.createElement('h4');
            title.textContent = text(item.title, 'Announcement');

            const body = document.createElement('p');
            body.style.whiteSpace = 'pre-wrap';
            body.textContent = text(item.body);

            const date = document.createElement('small');
            const created = new Date(item.created_at);
            date.textContent = Number.isNaN(created.getTime())
                ? ''
                : created.toLocaleString();

            card.append(title, body, date);

            if (item.is_read !== true) {
                const readBtn = document.createElement('button');
                readBtn.type = 'button';
                readBtn.className = 'emotion-support-btn';
                readBtn.textContent = 'ဖတ်ပြီးပါပြီ';

                readBtn.addEventListener('click', async () => {
                    readBtn.disabled = true;
                    try {
                        const { error: readError } = await client.rpc('mark_announcement_read', {
                            p_announcement_id: item.id
                        });
                        if (readError) throw readError;

                        item.is_read = true;
                        readBtn.textContent = 'ဖတ်ပြီး';
                        readBtn.disabled = true;
                    } catch (error) {
                        readBtn.disabled = false;
                        handleError(error);
                    }
                });

                card.appendChild(readBtn);
            } else {
                const read = document.createElement('small');
                read.textContent = ' ✓ ဖတ်ပြီး';
                card.appendChild(read);
            }

            list.appendChild(card);
        });
    }

    // Support route ကို extension က အရင်စစ်ပြီး သီးခြားကိုင်တွယ်ပါမယ်။
    window.initChatTab = async function () {
        const route = getRoute();

        // Support route ဖြစ်ရင် မူလ Private/Shared Admin Chat
        // initializer ကို လုံးဝမခေါ်ရပါ။
        if (route.adminInbox || route.threadId || route.inbox) {
            try {
                await getUserAndRole();
                ensureSupportTools();

                // Dedicated Admin Inbox
                if (route.adminInbox) {
                    await getUserAndRole();

                    if (!isAdmin) {
                        setRoute({});
                        throw new Error(
                            'Admin ခွင့်ပြုချက် လိုအပ်ပါသည်။'
                        );
                    }

                    supportRequestId++;
                    activeThreadId = null;

                    await cleanupSupportRealtime();

                    setSupportMode('admin-inbox');

                    await renderAdminCenter();

                    return;
                }

                if (route.inbox) {
                    if (!isAdmin) {
                        activeThreadId = null;
                        supportRequestId++;
                        await cleanupSupportRealtime();
                        setRoute({});
                        throw new Error('Admin Inbox ကို အသုံးပြုခွင့်မရှိပါ။');
                    }

                    supportRequestId++;
                    activeThreadId = null;
                    await cleanupSupportRealtime();
                    setSupportMode('inbox');
                    await renderAdminInbox();
                    return;
                }

                await openSupportThread(route.threadId);
            } catch (error) {
                handleError(error);
            }

            return;
        }

        // Support route မဟုတ်မှသာ မူလ initializer ကို ခေါ်ပါ။
        supportRequestId++;
        activeThreadId = null;
        await cleanupSupportRealtime();

        ensureSupportTools();
        setSupportMode('normal');

        if (typeof originalInitChatTab === 'function') {
            await originalInitChatTab();

            // Restore follower search visibility after the
            // original chat initializer finishes.
            const followerSearchWrap =
                document.getElementById('emotionFollowerSearchWrap');

            if (followerSearchWrap) {
                followerSearchWrap.hidden = false;
            }
        }
    };

    // Initial setup and auth lifecycle.
    function bindSupportExtension() {
        ensureSupportTools();

        window.addEventListener('app:auth-changed', event => {
            const name = event?.detail?.event;

            if (name === 'SIGNED_OUT') {
                activeThreadId = null;
                supportRequestId++;
                seenSupportIds.clear();
                cleanupSupportRealtime();
            }

            if (
                name === 'SIGNED_IN' ||
                name === 'INITIAL_SESSION' ||
                name === 'USER_UPDATED'
            ) {
                if (window._currentTab === 'chatTab') {
                    window.initChatTab().catch(handleError);
                }
            }
        });

        window.addEventListener('popstate', () => {
            if (window._currentTab === 'chatTab') {
                window.initChatTab().catch(handleError);
            }
        });

        // ============================================================
        // CHAT PAGE BACK BUTTON
        // ============================================================

        if (!window.__emotionChatBackBound) {
            window.__emotionChatBackBound = true;

            document.addEventListener('click', function (event) {
                const backButton = event.target.closest('#btnChatBack');

                if (!backButton) return;
                if (window._currentTab !== 'chatTab') return;

                event.preventDefault();

                const url = new URL(window.location.href);

                const hasChatRoute =
                    url.searchParams.has('privateConversationId') ||
                    url.searchParams.has('roomId') ||
                    url.searchParams.has('supportThreadId') ||
                    url.searchParams.get('adminSupportInbox') === '1' ||
                    url.searchParams.get('adminInbox') === '1';

                if (!hasChatRoute) return;

                const state = window.history.state || {};

                const hasManagedHistory =
                    !!(
                        state.privateConversationId ||
                        state.roomId ||
                        state.supportThreadId ||
                        state.adminSupportInbox ||
                        state.adminInbox
                    );

                if (hasManagedHistory) {
                    // Return to the previous Chat route.
                    window.history.back();
                    return;
                }

                // Directly opened Chat route:
                // Return to the Recent Chats list without leaving the app.
                url.searchParams.delete('privateConversationId');
                url.searchParams.delete('privateUserId');
                url.searchParams.delete('roomId');
                url.searchParams.delete('supportThreadId');
                url.searchParams.delete('adminSupportInbox');
                url.searchParams.delete('adminInbox');
                url.searchParams.set('chat', '1');

                window.history.replaceState(
                    { chatHome: true },
                    '',
                    url.toString()
                );

                window.initChatTab().catch(handleError);
            });
        }

        console.log('[EmotionSupport] Support + Announcement extension loaded.');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindSupportExtension, { once: true });
    } else {
        bindSupportExtension();
    }
})();

//profile.js//

// ================================================================
// EmotioN PROFILE SYSTEM
// functions/js/profile.js
//
// RESPONSIBILITIES
// - Profile initialization
// - Public profile loading
// - Avatar / Cover upload
// - Profile avatar / cover persistence
// - Profile wall posts
// - Shared Profile Post (via source_post_id)
// - Photo viewer
// - Profile post access / compatibility
// - Badge application → Admin Chat
// - Feedback → Admin Chat
//
// IMPORTANT
// - DO NOT create another Supabase client
// - DO NOT create another post upload engine
// - DO NOT create another video upload engine
// - Profile media posts use executePostCreation()
// - Avatar/Cover use the shared image upload engine
// - NO badge check is required for Profile
// - Shared Profile Posts are OWNED by the sharer
//   (their own posts row, their own comment thread)
// - Follow system only. No friends logic.
// - Senior tier is ADMIN ONLY.
// ================================================================

(function () {
    'use strict';

    const PROFILE_DEBUG = true;
    const FEED_LIMIT = 10;

    window._state = window._state || {};

    window._state.selectedFiles =
        window._state.selectedFiles || [];

    window._state.viewerImages =
        window._state.viewerImages || [];

    window._state.viewerIndex =
        Number(window._state.viewerIndex || 0);

    let profileInitPromise = null;
    let profileRequestId = 0;

    // ============================================================
    // PROFILE WALL STORES
    //
    // profilePosts        → profile wall posts
    //                       (normal + shared profile posts)
    // profilePostPage     → pagination offset for profile wall
    // profileHasMore      → pagination has more pages
    // profileFeedLoading  → duplicate load lock
    // ============================================================

    let profilePosts = [];
    let profilePostPage = 0;
    let profileHasMore = true;
    let profileFeedLoading = false;

    // ============================================================
    // DEBUG
    // ============================================================

    function log(...args) {
        if (PROFILE_DEBUG) {
            console.log('[PROFILE]', ...args);
        }
    }

    function warn(...args) {
        console.warn('[PROFILE]', ...args);
    }

    function error(...args) {
        console.error('[PROFILE]', ...args);
    }

    // ============================================================
    // SUPABASE CLIENT
    //
    // IMPORTANT:
    // Do not create another Supabase client here.
    // config.js owns the authoritative client.
    // ============================================================

    function getSupabaseClient() {
        const candidates = [
            window.supabaseClient,
            window._supabase,
            window.sb,
            window.supabase
        ];

        for (const client of candidates) {
            if (
                client &&
                typeof client.from === 'function' &&
                typeof client.rpc === 'function'
            ) {
                return client;
            }
        }

        error('Supabase client not found.');
        return null;
    }

    // ============================================================
    // UUID GUARD
    // ============================================================

    const UUID_REGEX =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    function isValidUUID(id) {
        return (
            typeof id === 'string' &&
            UUID_REGEX.test(id)
        );
    }

    
    // These helpers are pure: no side effects, no DB access.
    // ============================================================

    function normalizeProfileShareCount(post) {
        if (!post || typeof post !== 'object') {
            return 0;
        }

        const candidates = [
            post.share_count,
            post.shares_count,
            post.shareCount,
            post.shares
        ];

        for (const value of candidates) {
            const number = Number(value);

            if (
                Number.isFinite(number) &&
                number >= 0
            ) {
                return Math.floor(number);
            }
        }

        return 0;
    }

    function normalizeProfilePostType(value) {
        const type = String(value || '')
            .trim()
            .toLowerCase();

        if (type === 'feed') {
            return 'feed';
        }

        if (type === 'page') {
            return 'page';
        }

        return null;
    }

    // ================================================================
    // PROFILE AUTHOR CACHE
    //
    // Uses canonical get_public_profile() RPC.
    // Keeps createPostElement() unchanged.
    //
    // WHY THIS EXISTS:
    // - posts table does NOT store author badge fields.
    // - get_posts_with_reactions() does NOT return them.
    // - get_public_profile(user_id) is the ONLY canonical source.
    //
    // We intentionally NEVER query profiles.is_admin /
    // profiles.is_senior_admin / profiles.role directly.
    // get_public_profile() already hides those fields for
    // other users through its own security design
    // (CASE WHEN p.id = auth.uid() THEN p.is_admin ELSE false END).
    //
    // For PROFILE WALL we only need the canonical profile of
    // the PROFILE OWNER (who is also the sharer of shared posts).
    // ================================================================

    const _profileAuthorCache = new Map();

    async function getProfileAuthorData(userId) {
        if (!isValidUUID(userId)) {
            return null;
        }

        if (_profileAuthorCache.has(userId)) {
            return _profileAuthorCache.get(userId);
        }

        const client = getSupabaseClient();

        if (!client || typeof client.rpc !== 'function') {
            console.warn(
                '[Profile] Supabase client unavailable for author profile'
            );
            return null;
        }

        try {
            const { data, error } = await client.rpc(
                'get_public_profile',
                {
                    p_user_id: userId
                }
            );

            if (error) {
                console.error(
                    '[Profile] get_public_profile failed:',
                    userId,
                    error
                );
                return null;
            }

            const profile = Array.isArray(data)
                ? (data[0] || null)
                : (data || null);

            if (!profile) {
                return null;
            }

            _profileAuthorCache.set(userId, profile);
            return profile;

        } catch (err) {
            console.error(
                '[Profile] Author profile lookup failed:',
                userId,
                err
            );
            return null;
        }
    }

    /*
     * ============================================================
     * REMOVED: getSourcePostAuthor()
     *
     * The previous implementation performed a per-shared-post
     * lookup:
     *
     *   shared post.source_post_id
     *      ↓
     *   posts table query
     *      ↓
     *   get_public_profile(original author)
     *
     * That produced an N+1 query pattern at 30M-scale.
     *
     * The authoritative RPC
     * get_profile_posts_with_reactions() now returns:
     *
     *   source_author_user_id
     *   source_author_display_name
     *   source_author_avatar_url
     *
     * in the SAME single response.
     *
     * Therefore no client-side source-author resolution
     * is required anymore.
     * ============================================================
     */

    // ============================================================
    // TOAST
    // ============================================================

    function showToastMessage(
        message,
        type = 'success'
    ) {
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

        if (
            typeof window.showToast ===
            'function'
        ) {
            window.showToast(
                message,
                type
            );
            return;
        }

        let container =
            document.getElementById(
                'toast-container'
            );

        if (!container) {
            container =
                document.createElement(
                    'div'
                );

            container.id =
                'toast-container';

            container.style.cssText =
                'position:fixed;' +
                'bottom:90px;' +
                'left:50%;' +
                'transform:translateX(-50%);' +
                'z-index:999999;' +
                'display:flex;' +
                'flex-direction:column;' +
                'align-items:center;' +
                'width:100%;' +
                'pointer-events:none;';

            document.body.appendChild(
                container
            );
        }

        const colors = {
            success: '#4caf50',
            error: '#e53935',
            info: '#3498db',
            warning: '#ff9800'
        };

        const toast =
            document.createElement(
                'div'
            );

        toast.style.cssText =
            `background:${colors[type] || colors.success};` +
            'color:white;' +
            'padding:12px 18px;' +
            'border-radius:10px;' +
            'margin-bottom:8px;' +
            'box-shadow:0 4px 15px rgba(0,0,0,.2);' +
            'font-size:14px;' +
            'text-align:center;' +
            'max-width:90%;' +
            'min-width:200px;' +
            'pointer-events:auto;' +
            'opacity:0;' +
            'transform:translateY(-10px);' +
            'transition:all .3s ease;';

        toast.textContent =
            message;

        container.appendChild(
            toast
        );

        setTimeout(() => {
            toast.style.opacity = '1';
            toast.style.transform =
                'translateY(0)';
        }, 10);

        setTimeout(() => {
            toast.style.opacity = '0';

            setTimeout(() => {
                if (
                    container.contains(
                        toast
                    )
                ) {
                    container.removeChild(
                        toast
                    );
                }
            }, 300);
        }, 3000);
    }

    // ============================================================
    // SAFE TEXT
    // ============================================================

    function sanitizeContent(
        content
    ) {
        if (!content) {
            return '';
        }

        if (
            window.DOMPurify &&
            typeof window.DOMPurify.sanitize ===
                'function'
        ) {
            return window.DOMPurify.sanitize(
                String(content),
                {
                    ALLOWED_TAGS: [],
                    ALLOWED_ATTR: []
                }
            );
        }

        const div =
            document.createElement(
                'div'
            );

        div.textContent =
            String(content);

        return div.textContent;
    }

    function escapeHtml(
        value
    ) {
        return String(
            value ?? ''
        )
            .replace(
                /&/g,
                '&amp;'
            )
            .replace(
                /</g,
                '&lt;'
            )
            .replace(
                />/g,
                '&gt;'
            )
            .replace(
                /"/g,
                '&quot;'
            )
            .replace(
                /'/g,
                '&#039;'
            );
    }

    // ============================================================
    // DISPLAY NAME
    // ============================================================

    function getFormattedDisplayName(
        profile
    ) {
        const container =
            document.createElement(
                'span'
            );

        container.style.cssText =
            'display:inline-flex;' +
            'align-items:center;' +
            'gap:6px;' +
            'font-weight:bold;' +
            'color:purple;';

        const nameSpan =
            document.createElement(
                'span'
            );

        nameSpan.textContent =
            sanitizeContent(
                profile?.display_name ||
                profile?.name ||
                profile?.username ||
                'Unknown User'
            );

        container.appendChild(
            nameSpan
        );

        if (profile?.is_crown) {
            const badge =
                document.createElement(
                    'span'
                );

            badge.className =
                'badge-crown';

            badge.textContent =
                '👑 Crown';

            container.appendChild(
                badge
            );

        } else if (profile?.is_gold) {
            const badge =
                document.createElement(
                    'span'
                );

            badge.className =
                'badge-gold';

            badge.textContent =
                '💰 Gold';

            container.appendChild(
                badge
            );

        } else if (profile?.has_badge) {
            const badge =
                document.createElement(
                    'span'
                );

            badge.className =
                'badge-basic';

            badge.textContent =
                '⭐ Star';

            container.appendChild(
                badge
            );
        }

        return container;
    }

    window.getFormattedDisplayName =
        getFormattedDisplayName;

    // ============================================================
    // EXTRACT IMAGE URL
    //
    // Compatibility helper for the shared upload engine response.
    // ============================================================

    function extractImageUrl(
        result
    ) {
        if (!result) {
            return null;
        }

        if (
            typeof result ===
            'string'
        ) {
            return /^https?:\/\//i.test(
                result
            )
                ? result
                : null;
        }

        const candidates = [
            result.url,
            result.imageUrl,
            result.image_url,
            result.display_url,
            result.data?.url,
            result.data?.image?.url,
            result.data?.display_url,
            result.result?.url,
            result.result?.imageUrl
        ];

        for (
            const url of candidates
        ) {
            if (
                typeof url ===
                    'string' &&
                /^https?:\/\//i.test(
                    url
                )
            ) {
                return url;
            }
        }

        return null;
    }

    // ============================================================
    // IMAGE UPLOAD
    //
    // IMPORTANT:
    //
    // Avatar / Cover DO NOT have their own upload engine.
    //
    // Both use the authoritative upload.js:
    //
    //     window.uploadImage(
    //         file,
    //         1,
    //         0,
    //         { action: 'postImage' }
    //     )
    //
    // Therefore Profile and Cover use the same image policy
    // as Post image uploads.
    //
    // No:
    // - local compression engine
    // - proxyUpload fallback
    // - accessToken handling
    // - badge check
    // - tier-specific Profile rule
    //
    // upload.js remains authoritative.
    // ============================================================

    async function uploadProfileImage(
        file
    ) {
        if (!file) {
            throw new Error(
                'Image file မတွေ့ပါ။'
            );
        }

        const isImage =
            file.type?.startsWith(
                'image/'
            ) ||
            /\.(jpg|jpeg|png|webp|gif)$/i.test(
                file.name || ''
            );

        if (!isImage) {
            throw new Error(
                'Profile / Cover အတွက် image ဖိုင်သာ တင်နိုင်ပါသည်။'
            );
        }

        if (
            typeof window.uploadImage !==
            'function'
        ) {
            error(
                'Shared uploadImage() is unavailable.'
            );

            throw new Error(
                'Image upload system မတွေ့ပါ။ upload.js ကို အရင် load လုပ်ထားရပါမည်။'
            );
        }

        /*
         * IMPORTANT:
         *
         * upload.js signature:
         *
         * uploadImage(
         *     file,
         *     totalImages,
         *     imageIndex,
         *     options
         * )
         *
         * Profile/Cover = one image.
         *
         * We deliberately reuse postImage policy.
         */
        const result =
            await window.uploadImage(
                file,
                1,
                0,
                {
                    action: 'postImage'
                }
            );

        const imageUrl =
            extractImageUrl(
                result
            );

        if (!imageUrl) {
            error(
                '[PROFILE] Shared upload returned no image URL:',
                result
            );

            throw new Error(
                'Image Upload အောင်မြင်သော်လည်း URL မရပါ။'
            );
        }

        return imageUrl;
    }

    // ============================================================
    // SAVE PROFILE IMAGE URL
    // ============================================================

    async function saveProfileImage(field, imageUrl) {
    try {
        const client = window.supabaseClient;

        if (!client) {
            throw new Error('Supabase client is not initialized');
        }

        const uid = window._state?.currentUserId;

        if (!uid) {
            throw new Error('Current user ID is missing');
        }

        if (!['avatar_url', 'profile_url'].includes(field)) {
            throw new Error('Invalid profile image field');
        }

        const payload = {
            [field]: imageUrl,
            updated_at: new Date().toISOString()
        };

        console.log('[PROFILE] Saving image:', {
            field,
            uid,
            clientReady: !!client
        });

        const { data, error } = await client
            .from('profiles')
            .update(payload)
            .eq('id', uid)
            .select(`
                id,
                display_name,
                username,
                avatar_url,
                profile_url,
                is_crown,
                is_gold,
                has_badge,
                followers_count,
                following_count
            `)
            .maybeSingle();

        if (error) {
            console.error('[PROFILE] saveProfileImage UPDATE error:', error);
            throw error;
        }

        if (!data) {
            throw new Error('Profile update returned no data');
        }

        // Keep local state synchronized
        if (window._state?.currentUserData) {
            window._state.currentUserData = {
                ...window._state.currentUserData,
                ...data
            };
        }

        console.log('[PROFILE] Image saved successfully:', data);

        return data;

    } catch (error) {
        console.error('[PROFILE] saveProfileImage failed:', error);
        throw error;
    }
}
    
    // ============================================================
    // DO UPLOAD
    //
    // User Profile avatar / cover only.
    //
    // Page profile upload is owned by page.js.
    // ============================================================

    window.doUpload =
        async function (
            input,
            type
        ) {
            if (
                !input ||
                !input.files ||
                !input.files[0]
            ) {
                return;
            }

            const file =
                input.files[0];

            const state =
                window._state || {};

            try {
                if (
                    !state.currentUserId
                ) {
                    throw new Error(
                        'အကောင့်ဝင်ထားရန်လိုအပ်ပါသည်။'
                    );
                }

                /*
                 * Prevent accidental Page upload through
                 * Profile doUpload().
                 */
                const pageTab =
                    document.getElementById(
                        'pageTab'
                    );

                const profileTab =
                    document.getElementById(
                        'profileTab'
                    );

                const pageVisible =
                    !!(
                        pageTab &&
                        pageTab.style.display !==
                            'none'
                    );

                const profileVisible =
                    !!(
                        profileTab &&
                        profileTab.style.display !==
                            'none'
                    );

                /*
                 * Page tab must never write into profiles.
                 */
                if (
                    pageVisible &&
                    !profileVisible
                ) {
                    throw new Error(
                        'Page Profile upload ကို page.js ကသာ ကိုင်တွယ်ပါသည်။'
                    );
                }

                const field =
                    type === 'avatar'
                        ? 'avatar_url'
                        : type === 'cover'
                            ? 'profile_url'
                            : null;

                if (!field) {
                    throw new Error(
                        'Unknown Profile image type.'
                    );
                }

                showToastMessage(
                    type === 'avatar'
                        ? 'Profile ပုံ တင်နေပါသည်...'
                        : 'Cover ပုံ တင်နေပါသည်...',
                    'info'
                );

                /*
                 * ------------------------------------------------
                 * Shared upload.js engine
                 * ------------------------------------------------
                 */
                const imageUrl =
                    await uploadProfileImage(
                        file
                    );

                /*
                 * ------------------------------------------------
                 * Save URL to profiles
                 * ------------------------------------------------
                 */
                await saveProfileImage(
                    field,
                    imageUrl
                );

                /*
                 * ------------------------------------------------
                 * Update UI immediately
                 * ------------------------------------------------
                 */
                const targetElement =
                    document.getElementById(
                        type === 'avatar'
                            ? 'userAvatar'
                            : 'userCover'
                    );

                if (targetElement) {
                    targetElement.src =
                        imageUrl;
                }

                /*
                 * ------------------------------------------------
                 * Update current viewing profile
                 * ------------------------------------------------
                 */
                if (
                    state.viewingUserId ===
                    state.currentUserId
                ) {
                    state.viewingUserData =
                        state.viewingUserData ||
                        {};

                    state.viewingUserData[
                        field
                    ] =
                        imageUrl;
                }

                /*
                 * ------------------------------------------------
                 * Broadcast profile update
                 * ------------------------------------------------
                 */
                if (
                    typeof window.broadcastAuthChanged ===
                    'function'
                ) {
                    try {
                        window.broadcastAuthChanged(
                            'USER_UPDATED'
                        );
                    } catch (broadcastError) {
                        warn(
                            'broadcastAuthChanged failed:',
                            broadcastError
                        );
                    }
                }

                window.dispatchEvent(
                    new CustomEvent(
                        'profile:updated',
                        {
                            detail: {
                                field,
                                url:
                                    imageUrl
                            }
                        }
                    )
                );

                showToastMessage(
                    type === 'avatar'
                        ? 'Profile ပုံ ပြောင်းပြီးပါပြီ။'
                        : 'Cover ပုံ ပြောင်းပြီးပါပြီ။',
                    'success'
                );

            } catch (err) {
                error(
                    'Profile upload error:',
                    err
                );

                showToastMessage(
                    err?.message ||
                    'Profile image upload မအောင်မြင်ပါ။',
                    'error'
                );

            } finally {
                input.value = '';
            }
        };

    // ============================================================
    // PROFILE FOLLOW BUTTON — SHARED FOLLOW ENGINE
    //
    // Feed ထဲက follow engine (window.toggleFollowStatus,
    // window.preloadFollowingStates, window.getCachedFollowingStatus)
    // ကိုပဲ reuse လုပ်တယ်။
    //
    // Duplicate follow engine မရှိပါ။
    //
    // NOTE:
    // App is follow-based only.
    // No friends logic is used here.
    // ============================================================

    function updateProfileFollowButton(
        button,
        isFollowing,
        targetUserId
    ) {
        if (!button) {
            return;
        }

        // ကိုယ့်အကောင့်ကိုယ် ဖြစ်နေရင် ခလုတ်ကို ဖျောက်ထားမယ်
        if (window._state?.currentUserId === targetUserId) {
            button.style.display = 'none';
            return;
        }

        button.style.display = 'inline-flex';
        button.style.setProperty('display', 'inline-flex', 'important');
        button.style.setProperty('align-items', 'center', 'important');
        button.style.setProperty('justify-content', 'center', 'important');
        button.style.setProperty('text-align', 'center', 'important');
        button.style.setProperty('padding', '0', 'important');
        button.style.setProperty('line-height', '1', 'important');
        button.style.setProperty('box-sizing', 'border-box', 'important');
        button.style.setProperty('font-size', '26px', 'important');
        button.style.setProperty('font-family', 'Arial, sans-serif', 'important');
        button.style.setProperty('vertical-align', 'middle', 'important');

        button.textContent =
            isFollowing
                ? '−'
                : '+';

        button.dataset.isFollowing =
            isFollowing
                ? 'true'
                : 'false';

        button.dataset.targetUserId =
            targetUserId;

        button.title =
            isFollowing
                ? 'Unfollow'
                : 'Follow';

        button.setAttribute(
            'aria-label',
            isFollowing
                ? 'Unfollow'
                : 'Follow'
        );

        button.style.backgroundColor =
            isFollowing
                ? '#ef4444'
                : '#3b82f6';
    }

    async function initProfileFollowButton(
        currentUserId,
        targetUserId,
        isOwnProfile
    ) {
        const button =
            document.getElementById(
                'profileFollowBtn'
            );

        if (!button) {
            return;
        }

        // Own profile → Follow button မပြ
        if (
            isOwnProfile ||
            !isValidUUID(currentUserId) ||
            !isValidUUID(targetUserId) ||
            currentUserId === targetUserId
        ) {
            button.style.display = 'none';
            return;
        }

        button.style.display = 'inline-flex';

        let isFollowing = null;

        // Existing follow cache ကိုအရင်သုံး
        if (
            typeof window.getCachedFollowingStatus ===
            'function'
        ) {
            isFollowing =
                window.getCachedFollowingStatus(
                    targetUserId
                );
        }

        // Cache မရှိသေးရင် existing preload ကိုပဲသုံး
        if (
            isFollowing === null &&
            typeof window.preloadFollowingStates ===
                'function'
        ) {
            await window.preloadFollowingStates(
                currentUserId,
                [
                    {
                        user_id:
                            targetUserId
                    }
                ]
            );

            if (
                typeof window.getCachedFollowingStatus ===
                'function'
            ) {
                isFollowing =
                    window.getCachedFollowingStatus(
                        targetUserId
                    );
            }
        }

        isFollowing =
            isFollowing === true;

        updateProfileFollowButton(
            button,
            isFollowing,
            targetUserId
        );

        // Duplicate listener မဖြစ်အောင်
        if (
            button.dataset.followHandlerInstalled ===
            'true'
        ) {
            return;
        }

        button.dataset.followHandlerInstalled =
            'true';

        button.addEventListener(
            'click',
            function (event) {
                event.preventDefault();
                event.stopPropagation();

                // ကိုယ့်အကောင့်ကို နှိပ်မိရင် ဘာမှမလုပ်ဘူး
                if (window._state?.currentUserId === targetUserId) {
                    return;
                }

                const currentFollowing =
                    button.dataset.isFollowing ===
                    'true';

                if (
                    typeof window.toggleFollowStatus !==
                    'function'
                ) {
                    return;
                }

                window.toggleFollowStatus(
                    currentUserId,
                    targetUserId,
                    currentFollowing,
                    button
                );
            }
        );
    }

    // ============================================================
    // PROFILE INITIALIZATION
    // ============================================================

    async function initProfile() {
        if (
            profileInitPromise
        ) {
            return profileInitPromise;
        }

        profileInitPromise =
            (async () => {
                const requestId =
                    ++profileRequestId;

                try {
                    const client =
                        getSupabaseClient();

                    if (!client) {
                        return;
                    }

                    const state =
                        window._state ||
                        {};

                    const currentUserId =
                        state.currentUserId ||
                        state.currentUser?.id ||
                        null;

                    if (
                        !currentUserId
                    ) {
                        log(
                            'Profile init skipped: no authenticated user.'
                        );

                        return;
                    }

                    state.currentUserId =
                        currentUserId;

                    /*
                     * ------------------------------------------------
                     * Determine target profile
                     * ------------------------------------------------
                     */
                    const params =
                        new URLSearchParams(
                            window.location.search
                        );

                    const targetUid =
                        params.get('id') ||
                        currentUserId;

                    if (
                        !targetUid
                    ) {
                        return;
                    }

                    if (
                        !isValidUUID(
                            targetUid
                        )
                    ) {
                        warn(
                            'Invalid profile user id:',
                            targetUid
                        );

                        return;
                    }

                    const isOwnProfile =
                        targetUid ===
                        currentUserId;

                    /*
                     * ------------------------------------------------
                     * Edit controls
                     * ------------------------------------------------
                     */
                    const avatarEditBtn =
                        document.querySelector(
                            'label[for="avatarIn"]'
                        );

                    const coverEditBtn =
                        document.querySelector(
                            'label[for="coverIn"]'
                        );

                    if (
                        avatarEditBtn
                    ) {
                        avatarEditBtn.style.display =
                            isOwnProfile
                                ? 'flex'
                                : 'none';
                    }

                    if (
                        coverEditBtn
                    ) {
                        coverEditBtn.style.display =
                            isOwnProfile
                                ? 'block'
                                : 'none';
                    }

                    /*
                     * ------------------------------------------------
                     * Public Profile RPC
                     * ------------------------------------------------
                     */
                    const {
                        data:
                            profileResult,
                        error:
                            rpcError
                    } =
                        await client.rpc(
                            'get_public_profile',
                            {
                                p_user_id:
                                    targetUid
                            }
                        );

                    if (
                        requestId !==
                        profileRequestId
                    ) {
                        return;
                    }

                    if (
                        rpcError
                    ) {
                        throw rpcError;
                    }

                    const publicProfile =
                        Array.isArray(
                            profileResult
                        )
                            ? profileResult[0]
                            : profileResult;

                    if (
                        !publicProfile
                    ) {
                        showToastMessage(
                            'ပရိုဖိုင် ရှာမတွေ့ပါ။',
                            'error'
                        );

                        return;
                    }

                    state.viewingUserData =
                        publicProfile;

                    state.viewingUserId =
                        targetUid;

                    /*
                     * ------------------------------------------------
                     * Tier display
                     *
                     * IMPORTANT:
                     * Senior is ADMIN ONLY.
                     * Senior = is_senior_admin / role === 'senior_admin'
                     *
                     * Normal users can NEVER be Senior.
                     * is_crown / is_gold / has_badge are separate
                     * badge tiers and are NOT Senior.
                     *
                     * NOTE:
                     * This is display-only.
                     * It does NOT control Profile/Cover upload.
                     * ------------------------------------------------
                     */
                    const isSeniorMember =
                        !!publicProfile.is_senior_member;

                    const isCrown =
                        publicProfile.is_crown === true;

                    const isGold =
                        publicProfile.is_gold === true;

                    const hasBadge =
                        publicProfile.has_badge === true;

                    const uploadWarning =
                        document.getElementById(
                            'uploadLimitWarningProfile'
                        );

                    if (
                        uploadWarning
                    ) {
                        uploadWarning.textContent =
                            isSeniorMember
                                ? '👋 Senior Member: ဗီဒီယို 150MB / ပုံ 10 ပုံအထိ တင်နိုင်ပါသည် 🌍'
                                : '👋 Normal Member: ဗီဒီယို 50MB / ပုံ 1 ပုံသာ တင်နိုင်ပါသည် 🌍';
                    }

                    /*
                     * ------------------------------------------------
                     * Name
                     * ------------------------------------------------
                     */
                    const nameContainer =
    document.getElementById('pName');

if (nameContainer) {
    nameContainer.innerHTML = '';

    nameContainer.appendChild(
        getFormattedDisplayName(publicProfile)
    );
}

const deleteBtn =
    document.getElementById('btnDeleteAccount');

if (deleteBtn) {
    deleteBtn.style.display = isOwnProfile
        ? 'inline-flex'
        : 'none';

    // Prevent duplicate click handlers.
    deleteBtn.onclick = async function () {

        if (!isOwnProfile) return;

        const confirmed = window.confirm(
            'သင့် EmotioN Account ကို အပြီးတိုင် ဖျက်မှာ သေချာပါသလား။\n\n' +
            'Profile၊ Posts နှင့် သက်ဆိုင်ရာ Data များကို ဖျက်သိမ်းပါမည်။'
        );

        if (!confirmed) return;

        const originalText = deleteBtn.textContent;

        try {
            deleteBtn.disabled = true;
            deleteBtn.textContent = 'ဖျက်နေသည်...';

            const { data, error } =
                await client.auth.getSession();

            if (error || !data?.session?.access_token) {
                throw new Error('Login session မရှိပါ။');
            }

            const response = await fetch(
                '/api/account/delete',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization':
                            `Bearer ${data.session.access_token}`
                    },
                    body: JSON.stringify({
                        confirmation: 'DELETE_MY_ACCOUNT'
                    })
                }
            );

            const result = await response.json();

            if (!response.ok || !result.success) {
                throw new Error(
                    result.error ||
                    'Account ဖျက်ခြင်း မအောင်မြင်ပါ။'
                );
            }

            // Auth account has been deleted.
            await client.auth.signOut({
                scope: 'local'
            });

            window.location.reload();

        } catch (error) {

            console.error(
                '[ACCOUNT DELETE]',
                error
            );

            showToastMessage(
                error.message ||
                'Account ဖျက်ခြင်း မအောင်မြင်ပါ။',
                'error'
            );

            deleteBtn.disabled = false;
            deleteBtn.textContent = originalText;
        }
    };
}


                    
                    

                    /*
                     * ------------------------------------------------
                     * Tier
                     * ------------------------------------------------
                     */
                    const pTier =
                        document.getElementById(
                            'pTier'
                        );

                    if (
                        pTier
                    ) {
                        let tierLabel = 'Normal User';

                        if (isSeniorMember) {
                            tierLabel = 'Senior Member ⭐';
                        } else if (isCrown) {
                            tierLabel = 'Crown Member 👑';
                        } else if (isGold) {
                            tierLabel = 'Gold Tier 💰';
                        } else if (hasBadge) {
                            tierLabel = 'Badge Member ⭐';
                        } else {
                            tierLabel = 'Normal User';
                        }

                        pTier.textContent = tierLabel;
                    }

                    /*
                     * ------------------------------------------------
                     * Stats
                     *
                     * NOTE:
                     * Follow system only.
                     * Following count is stored as following_count.
                     * No friends logic.
                     * ------------------------------------------------
                     */
                    const followerEl =
                        document.getElementById(
                            'userFollowerCount'
                        );

                    const followingEl =
                        document.getElementById(
                            'userFriendCount'
                        );

                    if (
                        followerEl
                    ) {
                        followerEl.textContent =
                            Number(
                                publicProfile.followers_count ??
                                publicProfile.followers ??
                                0
                            ).toLocaleString();
                    }

                    if (
                        followingEl
                    ) {
                        followingEl.textContent =
                            Number(
                                publicProfile.following_count ??
                                publicProfile.following ??
                                0
                            ).toLocaleString();
                    }

                    /*
                     * ------------------------------------------------
                     * Avatar
                     * ------------------------------------------------
                     */
                    const avatar =
                        document.getElementById(
                            'userAvatar'
                        );

                    if (
                        avatar
                    ) {
                        avatar.src =
                            publicProfile.avatar_url ||
                            'https://cdn-icons-png.flaticon.com/512/3135/3135715.png';

                        avatar.alt =
                            publicProfile.display_name ||
                            'User';
                    }

                    /*
                     * ------------------------------------------------
                     * Cover
                     * ------------------------------------------------
                     */
                    const cover =
                        document.getElementById(
                            'userCover'
                        );

                    if (
                        cover
                    ) {
                        cover.src =
                            publicProfile.profile_url ||
                            '';
                    }

                    /*
                     * ------------------------------------------------
                     * Profile Follow Button
                     *
                     * Shared follow engine ကိုပဲသုံး
                     * (feed.js ထဲက toggleFollowStatus / preload)
                     *
                     * IMPORTANT:
                     * loadProfileFeedPosts() မတိုင်မီ ခေါ်ရမည်။
                     * ------------------------------------------------
                     */
                    await initProfileFollowButton(
                        currentUserId,
                        targetUid,
                        isOwnProfile
                    );

                    /*
                     * ------------------------------------------------
                     * Profile Wall
                     * ------------------------------------------------
                     */
                    await loadProfileFeedPosts(
                        true
                    );

                } catch (err) {
                    error(
                        'initProfile failed:',
                        err
                    );

                    showToastMessage(
                        err?.message ||
                        'Profile ဖွင့်၍မရပါ။',
                        'error'
                    );
                }
            })();

        try {
            return await profileInitPromise;
        } finally {
            profileInitPromise =
                null;
        }
    }

    window.initProfile =
        initProfile;

    // ============================================================
    // PROFILE WALL POSTS
    //
    // Loads the PROFILE OWNER's posts only.
    //
    // IMPORTANT:
    // - No post_shares query.
    // - No original post lookup.
    // - Shared Profile Posts are ALREADY rows in posts
    //   with post_type = 'profile' and source_post_id != null.
    // - All wall posts display the SHARER's identity.
    // - All wall posts use their own comment thread.
    //
    // AUTHOR:
    //   author_* fields are always canonical of the
    //   PROFILE OWNER (targetUid), never the original author.
    //
    // SHARED POSTS:
    //   For shared posts we do NOT perform any additional
    //   query. The authoritative RPC returns:
    //
    //     source_author_user_id
    //     source_author_display_name
    //     source_author_avatar_url
    //
    //   alongside the profile post rows. This removes the
    //   previous N+1 pattern at 30M-scale.
    //
    // RPC CONTRACT:
    //   get_profile_posts_with_reactions(
    //     p_limit,
    //     p_profile_user_id,
    //     p_viewer_user_id
    //   )
    //
    //   IMPORTANT:
    //   The database function does NOT accept p_offset.
    //   Do NOT pass p_offset here.
    //
    // PAGINATION:
    //   profilePostPage / profileHasMore
    // ============================================================
    async function loadProfileFeedPosts(reset = true) {
        if (profileFeedLoading) {
            return;
        }

        profileFeedLoading = true;

        try {
            const client = getSupabaseClient();

            if (!client) {
                warn('[PROFILE] Supabase client unavailable');
                return;
            }

            const state = window._state || {};

            const targetUid =
                state.viewingUserId ||
                state.currentUserId ||
                null;

            if (!targetUid) {
                warn('[PROFILE] target user id unavailable');
                return;
            }

            // =========================================================
            // RESET
            // =========================================================

            if (reset) {
                profilePosts = [];
                profilePostPage = 0;
                profileHasMore = true;

                const container =
                    document.getElementById(
                        'newsFeedProfile'
                    );

                if (container) {
                    container.innerHTML =
                        '<div class="loading-status">⏳ ရှာဖွေနေပါသည်...</div>';
                }
            }

            // =========================================================
            // LOAD PROFILE POSTS
            // =========================================================

            const pageSize = 20;

            const viewerUid =
                state.currentUserId || null;

            /*
             * IMPORTANT:
             *
             * The database function signature is:
             *
             *   get_profile_posts_with_reactions(
             *     p_limit          integer,
             *     p_profile_user_id uuid,
             *     p_viewer_user_id uuid
             *   )
             *
             * There is NO p_offset parameter.
             *
             * Passing p_offset causes:
             *   PGRST202
             *   Could not find function ...
             *
             * We therefore intentionally do NOT pass p_offset.
             *
             * We also intentionally do NOT use
             * window._state?.user?.id as a fallback, because
             * that can diverge from state.currentUserId and
             * trigger stale-state bugs.
             */
            const {
                data: postsData,
                error: postsError
            } = await client.rpc(
                'get_profile_posts_with_reactions',
                {
                    p_limit: pageSize,
                    p_profile_user_id: targetUid,
                    p_viewer_user_id: viewerUid
                }
            );

            if (postsError) {
                error(
                    '[PROFILE] get_profile_posts_with_reactions failed:',
                    postsError
                );

                const container =
                    document.getElementById(
                        'newsFeedProfile'
                    );

                if (container) {
                    container.innerHTML = `
                        <p style="
                            padding:20px;
                            color:red;
                            text-align:center;
                        ">
                            ❌ ပို့စ်များဖတ်ရှုရန် မရနိုင်ပါ။
                        </p>
                    `;
                }

                return;
            }

            const ownPosts =
                Array.isArray(postsData)
                    ? postsData
                    : [];

            // =========================================================
            // CANONICAL PROFILE AUTHOR
            //
            // IMPORTANT:
            // Shared Profile Posts must display the SHARER's
            // name/avatar/badge, not the original author's.
            //
            // We reuse the canonical profile that initProfile()
            // already loaded into state.viewingUserData when
            // it matches targetUid. Otherwise we fall back to
            // getProfileAuthorData(targetUid).
            // =========================================================

            const ownAuthor =
                (
                    state.viewingUserData &&
                    state.viewingUserId === targetUid
                )
                    ? state.viewingUserData
                    : await getProfileAuthorData(targetUid);

            const normalizedPosts =
                ownPosts.map(post => {
                    const isShared =
                        isValidUUID(post?.source_post_id);

                    /*
                     * IMPORTANT
                     *
                     * source_author_* fields are now returned
                     * directly by:
                     *
                     * get_profile_posts_with_reactions()
                     *
                     * Therefore:
                     * - NO extra posts query
                     * - NO extra profiles query
                     * - NO source-author cache
                     * - NO N+1 lookup
                     */
                    return {
                        ...post,

                        // =============================================
                        // AUTHOR = PROFILE OWNER / SHARER
                        //
                        // Never use the original author's identity here.
                        // =============================================
                        author_display_name:
                            ownAuthor?.display_name ||
                            post.author_display_name ||
                            'User',

                        author_avatar_url:
                            ownAuthor?.avatar_url ||
                            post.author_avatar_url ||
                            null,

                        author_is_crown:
                            ownAuthor?.is_crown === true,

                        author_is_gold:
                            ownAuthor?.is_gold === true,

                        author_has_badge:
                            ownAuthor?.has_badge === true,

                        author_is_admin:
                            ownAuthor?.is_admin === true,

                        author_is_senior_admin:
                            ownAuthor?.is_senior_admin === true,

                        // =============================================
                        // SHARED PROFILE POST
                        // =============================================
                        is_shared_profile_post:
                            isShared,

                        /*
                         * IMPORTANT:
                         *
                         * post.id
                         * = NEW shared Profile post
                         *
                         * post.source_post_id
                         * = ORIGINAL post
                         */
                        source_post_id:
                            post.source_post_id ||
                            null,

                        original_post_id:
                            post.source_post_id ||
                            post.id,

                        // =============================================
                        // ORIGINAL AUTHOR
                        //
                        // Already returned by DB RPC.
                        // =============================================
                        source_author_user_id:
                            isShared
                                ? (post.source_author_user_id || null)
                                : null,

                        source_author_display_name:
                            isShared
                                ? (post.source_author_display_name || null)
                                : null,

                        source_author_avatar_url:
                            isShared
                                ? (post.source_author_avatar_url || null)
                                : null,

                        // =============================================
                        // COMMENT ENGINE CONTRACT
                        // =============================================
                        post_type:
                            'profile',

                        original_post_type:
                            'profile',

                        // =============================================
                        // SHARE META
                        // =============================================
                        shared_by:
                            isShared
                                ? targetUid
                                : null,

                        shared_at:
                            isShared
                                ? post.created_at
                                : null,

                        share_count:
                            normalizeProfileShareCount(
                                post
                            )
                    };
                });

            // =========================================================
            // ADD TO STORE
            // =========================================================

            if (reset) {
                profilePosts =
                    normalizedPosts;
            } else {
                profilePosts = [
                    ...profilePosts,
                    ...normalizedPosts
                ];
            }

            // =========================================================
            // PAGINATION SAFETY
            //
            // Current RPC has no p_offset / cursor parameter.
            //
            // Therefore we MUST NOT claim that another page exists.
            // Otherwise a second load can fetch the same first page
            // again and duplicate posts.
            //
            // When keyset pagination is introduced later, this block
            // can be replaced without changing the rendering contract.
            // =========================================================

            profileHasMore = false;

            if (ownPosts.length > 0) {
                profilePostPage += 1;
            }

            // =========================================================
            // RENDER
            // =========================================================

            renderProfileFeedPosts(reset);

        } catch (err) {
            error(
                '[PROFILE] loadProfileFeedPosts failed:',
                err
            );
        } finally {
            profileFeedLoading = false;
        }
    }

    window.loadProfileFeedPosts =
        loadProfileFeedPosts;

    // ============================================================
    // PROFILE SHARED POST HEADER
    //
    // Top label rendered above the shared post card:
    //
    //   ┌─────────────────────────────────┐
    //   │  ↗  Shared                      │
    //   ├─────────────────────────────────┤
    //
    // This is intentionally minimal; the
    // "Originally from" attribution is a separate
    // helper below.
    // ============================================================

    function createProfileSharedHeader(post) {
        if (!post?.source_post_id) {
            return null;
        }

        const wrapper =
            document.createElement('div');

        wrapper.className =
            'profile-shared-header';

        const icon =
            document.createElement('span');

        icon.className =
            'profile-shared-icon';

        icon.textContent = '↗';

        const label =
            document.createElement('span');

        label.className =
            'profile-shared-label';

        label.textContent = 'Shared';

        wrapper.appendChild(icon);
        wrapper.appendChild(label);

        return wrapper;
    }

    // ============================================================
    // PROFILE SHARED POST — ORIGINALLY FROM
    //
    // Renders the "Originally from X" attribution line.
    //
    // Clicking the attribution navigates to the ORIGINAL post:
    //
    //   /user.html?post=<source_post_id>
    //
    // IMPORTANT:
    // - We use post.source_post_id (the ORIGINAL post id).
    // - We NEVER use post.id here, because post.id is the
    //   NEW shared profile post id.
    // ============================================================

    function createProfileOriginallyFrom(post) {
        if (
            !post?.source_post_id ||
            !isValidUUID(post.source_post_id)
        ) {
            return null;
        }

        const wrapper =
            document.createElement('div');

        wrapper.className =
            'profile-shared-original';

        const icon =
            document.createElement('span');

        icon.className =
            'profile-shared-original-icon';

        icon.textContent = '📎';

        const prefix =
            document.createElement('span');

        prefix.className =
            'profile-shared-original-prefix';

        prefix.textContent = 'Originally from';

        const link =
            document.createElement('a');

        link.className =
            'profile-shared-original-link';

        const authorName =
            post.source_author_display_name ||
            'Unknown User';

        link.textContent =
            authorName;

        link.href =
            `/user.html?post=${encodeURIComponent(
                post.source_post_id
            )}`;

        link.setAttribute(
            'data-source-post-id',
            post.source_post_id
        );

        /*
         * Use default anchor navigation so the browser
         * can open the original post page.
         *
         * SPA interception is owned by all.js / showTab().
         * We deliberately do not add custom click handlers
         * here to avoid divergence between profile.js and
         * the canonical navigation layer.
         */

        wrapper.appendChild(icon);
        wrapper.appendChild(prefix);
        wrapper.appendChild(link);

        return wrapper;
    }

    // ============================================================
    // RENDER PROFILE FEED POSTS
    //
    // IMPORTANT:
    // - card.dataset.postId  = the NEW PROFILE post ID (post.id).
    //   NEVER source_post_id.
    // - card.dataset.postType = 'profile'.
    //   NEVER 'shared'.
    //
    // This keeps the COMMENT ENGINE pointing at
    // the shared PROFILE post, not the original post.
    //
    // UI DIFFERENTIATION:
    // - Normal profile post → card.dataset.shared = 'false'
    //   + class "profile-original-post"
    // - Shared profile post → card.dataset.shared = 'true'
    //   + class "profile-shared-post"
    //   + "↗ Shared" header prepended
    //   + "📎 Originally from X" link inserted
    // ============================================================

    function renderProfileFeedPosts(reset = true) {
        const container =
            document.getElementById(
                'newsFeedProfile'
            );

        if (!container) {
            console.warn(
                '[Profile] newsFeedProfile not found'
            );
            return;
        }

        if (reset) {
            container.innerHTML = '';
        }

        if (!profilePosts.length) {
            if (reset) {
                container.innerHTML = `
                    <div class="empty-profile-posts">
                        No posts yet.
                    </div>
                `;
            }
            return;
        }

        profilePosts.forEach(post => {
            try {
                if (
                    typeof window.createPostElement !==
                    'function'
                ) {
                    warn(
                        '[PROFILE] createPostElement unavailable'
                    );
                    return;
                }

                const card =
                    window.createPostElement(
                        post
                    );

                if (!card) {
                    return;
                }

                // ====================================================
                // IMPORTANT
                //
                // ALWAYS use the NEW PROFILE POST ID.
                // Never use source_post_id here.
                // ====================================================
                card.dataset.postId =
                    post.id;

                // ====================================================
                // IMPORTANT
                //
                // Shared post is still a PROFILE post.
                // Do NOT use "shared" as post_type.
                // ====================================================
                card.dataset.postType =
                    'profile';

                if (post.page_id) {
                    card.dataset.pageId =
                        post.page_id;
                }

                // ====================================================
                // SHARED / NORMAL POST DIFFERENTIATION
                // ====================================================

                if (
                    post.is_shared_profile_post ===
                    true
                ) {
                    card.dataset.shared =
                        'true';

                    card.classList.add(
                        'profile-shared-post'
                    );

                    // ---------------------------------------------
                    // SHARED HEADER
                    // ---------------------------------------------
                    const sharedHeader =
                        createProfileSharedHeader(
                            post
                        );

                    if (sharedHeader) {
                        card.prepend(sharedHeader);
                    }

                    // ---------------------------------------------
                    // ORIGINALLY FROM LINK
                    //
                    // Insert AFTER the shared header,
                    // but BEFORE the post header.
                    //
                    // We look at the first child that is NOT
                    // the shared header, and insert before it.
                    // ---------------------------------------------
                    const originallyFrom =
                        createProfileOriginallyFrom(
                            post
                        );

                    if (originallyFrom) {
                        const children =
                            card.children;

                        let insertBeforeNode =
                            null;

                        for (
                            let i = 0;
                            i < children.length;
                            i++
                        ) {
                            const node = children[i];

                            if (
                                node ===
                                sharedHeader
                            ) {
                                continue;
                            }

                            insertBeforeNode = node;
                            break;
                        }

                        if (insertBeforeNode) {
                            card.insertBefore(
                                originallyFrom,
                                insertBeforeNode
                            );
                        } else {
                            card.appendChild(
                                originallyFrom
                            );
                        }
                    }

                } else {
                    card.dataset.shared =
                        'false';

                    card.classList.add(
                        'profile-original-post'
                    );
                }

                container.appendChild(card);

            } catch (err) {
                console.error(
                    '[Profile] Failed to render post:',
                    post?.id,
                    err
                );
            }
        });
    }

    window.renderProfileFeedPosts =
        renderProfileFeedPosts;

    // ============================================================
    // OPEN USER PROFILE (SPA — NO PAGE RELOAD)
    //
    // Follow-based user search result click helper.
    //
    // flow:
    //   URL state → user.html?id=USER_ID
    //   showTab('profileTab')
    //
    // ❌ No window.location.href navigation
    // ❌ No full page reload
    // ============================================================

    function openFriendProfile(userId) {
        if (!isValidUUID(userId)) {
            return;
        }

        const url =
            `user.html?id=${encodeURIComponent(userId)}`;

        // URL state ကို update
        window.history.pushState(
            {
                profileUserId: userId
            },
            '',
            url
        );

        if (
            typeof window.showTab === 'function'
        ) {
            /*
             * all.js / showTab() owns SPA
             * Profile initialization.
             *
             * Do NOT call initProfile() again here,
             * otherwise the Profile can be initialized
             * twice (double render, duplicate listeners,
             * double RPC calls).
             */
            window.showTab('profileTab');

            return;
        }

        /*
         * Fallback only when SPA navigation
         * layer is unavailable.
         */
        if (
            typeof window.initProfile === 'function'
        ) {
            window.initProfile();
        }
    }

    window.openFriendProfile =
        openFriendProfile;

    // ============================================================
    // PROFILE SEARCH (DISPLAY_NAME ONLY)
    //
    // HTML (user.html) မှာ ရှိပြီးသား:
    // - #profileSearchInput
    // - #profileSearchResults
    //
    // HTML အသစ် မဆောက်ပါ။
    //
    // NOTE:
    // This uses direct profile table SELECT with ilike.
    // At 30M-scale this should eventually be replaced by
    // a dedicated indexed RPC / search service, but for
    // current workload it remains as-is and is NOT touched
    // in this patch.
    // ============================================================

    let profileSearchTimer = null;

    async function searchProfileUsers(
        keyword,
        results
    ) {
        const client =
            getSupabaseClient();

        if (!client || !results) {
            return;
        }

        try {
            results.style.display =
                'block';

            results.innerHTML =
                '<div style="padding:10px;">ရှာဖွေနေပါသည်...</div>';

            const {
                data,
                error: searchError
            } = await client
                .from('profiles')
                .select(`
                    id,
                    display_name,
                    avatar_url,
                    is_crown,
                    is_gold,
                    has_badge
                `)
                .ilike(
                    'display_name',
                    `%${keyword}%`
                )
                .limit(20);

            if (searchError) {
                throw searchError;
            }

            results.innerHTML = '';

            const users =
                (data || []).filter(
                    user =>
                        isValidUUID(user.id)
                );

            if (!users.length) {
                results.innerHTML =
                    '<div style="padding:10px;">အသုံးပြုသူ မတွေ့ပါ။</div>';
                return;
            }

            users.forEach(user => {
                const item =
                    document.createElement(
                        'div'
                    );

                item.style.cssText =
                    'display:flex;' +
                    'align-items:center;' +
                    'gap:10px;' +
                    'padding:10px;' +
                    'cursor:pointer;';

                const avatar =
                    document.createElement(
                        'img'
                    );

                avatar.src =
                    user.avatar_url ||
                    'https://cdn-icons-png.flaticon.com/512/3135/3135715.png';

                avatar.style.cssText =
                    'width:40px;' +
                    'height:40px;' +
                    'border-radius:50%;' +
                    'object-fit:cover;';

                const name =
                    document.createElement(
                        'span'
                    );

                name.textContent =
                    user.display_name ||
                    'Unknown User';

                item.appendChild(
                    avatar
                );

                item.appendChild(
                    name
                );

                item.addEventListener(
                    'click',
                    function () {
                        openFriendProfile(user.id);
                    }
                );

                results.appendChild(
                    item
                );
            });

        } catch (err) {
            console.error(
                '[PROFILE SEARCH]',
                err
            );

            results.innerHTML =
                '<div style="padding:10px;color:red;">ရှာဖွေ၍ မရပါ။</div>';
        }
    }

    function initProfileSearch() {
        const input =
            document.getElementById(
                'profileSearchInput'
            );

        const results =
            document.getElementById(
                'profileSearchResults'
            );

        if (!input || !results) {
            return;
        }

        if (
            input.dataset.searchInstalled ===
            'true'
        ) {
            return;
        }

        input.dataset.searchInstalled =
            'true';

        input.addEventListener(
            'input',
            function () {
                clearTimeout(
                    profileSearchTimer
                );

                const keyword =
                    input.value.trim();

                if (!keyword) {
                    results.innerHTML = '';
                    results.style.display =
                        'none';
                    return;
                }

                profileSearchTimer =
                    setTimeout(
                        () =>
                            searchProfileUsers(
                                keyword,
                                results
                            ),
                        300
                    );
            }
        );
    }

    // ============================================================
    // LEGACY PROFILE POST HANDLER
    //
    // No second post engine.
    // ============================================================

    window.handleCreatePostProfile =
        async function () {
            warn(
                'Legacy Profile post handler ignored. ' +
                'Use executePostCreation().'
            );

            return false;
        };

    // ============================================================
    // PROFILE POST ACCESS
    //
    // No badge check.
    //
    // Only:
    // - logged-in user
    // - profile belongs to current user
    // ============================================================

    function getProfilePostOwnerId() {
        return (
            window._state?.viewingUserId ||
            window._state?.currentUserId ||
            null
        );
    }

    function canCreateProfilePost() {
        const state =
            window._state || {};

        return !!(
            state.currentUserId &&
            state.viewingUserId &&
            state.currentUserId ===
                state.viewingUserId
        );
    }

    window.canCreateProfilePost =
        canCreateProfilePost;

    // ============================================================
    // PROFILE POST BUTTON GUARD
    //
    // all.js owns executePostCreation().
    // ============================================================

    function installProfilePostGuard() {
        const button =
            document.getElementById(
                'btnPostProfile'
            );

        if (!button) {
            return;
        }

        if (
            button.dataset.profileGuardInstalled ===
            'true'
        ) {
            return;
        }

        button.dataset.profileGuardInstalled =
            'true';

        button.addEventListener(
            'click',
            function (event) {
                if (
                    !canCreateProfilePost()
                ) {
                    event.preventDefault();
                    event.stopImmediatePropagation();

                    showToastMessage(
                        'မိမိ Profile မှာပဲ Post တင်နိုင်ပါသည်။',
                        'error'
                    );

                    return false;
                }

                /*
                 * No upload/post logic here.
                 *
                 * all.js
                 *   ↓
                 * executePostCreation()
                 *
                 * remains authoritative.
                 */
            },
            true
        );
    }

    // ============================================================
    // PHOTO VIEWER
    // ============================================================

    window.openPhotoViewer =
        function (
            urls,
            index = 0
        ) {
            const images =
                Array.isArray(urls)
                    ? urls.filter(
                        url =>
                            typeof url ===
                                'string' &&
                            /^https?:\/\//i.test(
                                url
                            )
                    )
                    : [];

            if (
                !images.length
            ) {
                return;
            }

            window._state.viewerImages =
                images;

            window._state.viewerIndex =
                Math.max(
                    0,
                    Math.min(
                        Number(index) || 0,
                        images.length - 1
                    )
                );

            const modal =
                document.getElementById(
                    'photoViewerModal'
                );

            if (!modal) {
                return;
            }

            modal.style.display =
                'flex';

            updatePhotoViewerContent();
        };

    function updatePhotoViewerContent() {
        const state =
            window._state || {};

        const images =
            state.viewerImages || [];

        const index =
            Number(
                state.viewerIndex || 0
            );

        const img =
            document.getElementById(
                'photoViewerImg'
            );

        const counter =
            document.getElementById(
                'photoViewerCounter'
            );

        if (
            !img ||
            !images.length
        ) {
            return;
        }

        img.src =
            images[index] ||
            images[0];

        if (
            counter        ) {
            counter.textContent =
                `${index + 1} / ${images.length}`;
        }
    }

    window.navigatePhoto =
        function (
            direction
        ) {
            const state =
                window._state || {};

            const images =
                state.viewerImages || [];

            if (
                !images.length
            ) {
                return;
            }

            let index =
                Number(
                    state.viewerIndex || 0
                );

            index +=
                Number(
                    direction || 0
                );

            if (
                index < 0
            ) {
                index =
                    images.length - 1;
            }

            if (
                index >=
                images.length
            ) {
                index = 0;
            }

            state.viewerIndex =
                index;

            updatePhotoViewerContent();
        };

    window.closePhotoViewer =
        function () {
            const modal =
                document.getElementById(
                    'photoViewerModal'
                );

            if (
                modal
            ) {
                modal.style.display =
                    'none';
            }
        };

    // ============================================================
    // LANGUAGE
    // ============================================================

    window.toggleLanguage =
        function () {
            const myan =
                document.getElementById(
                    'policyMyan'
                );

            const eng =
                document.getElementById(
                    'policyEng'
                );

            if (
                !myan ||
                !eng
            ) {
                return;
            }

            const myanVisible =
                myan.style.display !==
                'none';

            myan.style.display =
                myanVisible
                    ? 'none'
                    : 'block';

            eng.style.display =
                myanVisible
                    ? 'block'
                    : 'none';
        };

    // ============================================================
    // UPGRADE
    // ============================================================

    // ================================================================
    // ADMIN CHAT — BADGE / CROWN / GOLD APPLICATION
    // Automatically create a support thread WITH its initial message.
    // ================================================================
    window.requestUpgrade = async function(type) {
        try {
            const tier = String(type || '').trim();
            const tierLower = tier.toLowerCase();

            if (!tier) {
                showToastMessage('Tier အမျိုးအစား မသိရပါ။', 'error');
                return;
            }

            // Senior tier is admin-only.
            if (tierLower === 'senior') {
                showToastMessage(
                    'Senior Badge သည် Admin သာ လျှောက်ထားနိုင်ပါသည်။',
                    'warning'
                );
                return;
            }

            const client = window.supabaseClient;

            if (!client || typeof client.rpc !== 'function') {
                showToastMessage('Server connection မရသေးပါ။', 'error');
                return;
            }

            if (typeof window.openAdminChat !== 'function') {
                showToastMessage('Admin Chat system မရသေးပါ။', 'error');
                return;
            }

            const tierLabel =
                tierLower === 'crown'
                    ? 'Crown Account'
                    : tierLower === 'gold'
                        ? 'Gold Account'
                        : `${tier} Account`;

            const subject = `${tierLabel} လျှောက်ထားခြင်း`;

            // This message must appear automatically without the user
            // typing anything into the chat box.
            const initialMessage =
                `📩 ${tierLabel} လျှောက်ထားမှု\n\n` +
                `အသုံးပြုသူသည် ${tierLabel} ရရှိရန် လျှောက်ထားပါသည်။\n` +
                `ကျေးဇူးပြု၍ လျှောက်ထားမှုကို စစ်ဆေးပေးပါ။`;

            // Create the thread and initial message in one RPC call.
            const { data, error } = await client.rpc(
                'create_admin_support_thread',
                {
                    p_type: 'badge_application',
                    p_subject: subject,
                    p_initial_message: initialMessage
                }
            );

            if (error) {
                console.error(
                    '[BadgeApplication] Thread creation failed:',
                    error
                );

                showToastMessage(
                    error.message || 'Badge လျှောက်ထားမှု ပို့မရပါ။',
                    'error'
                );
                return;
            }

            // This RPC returns the new thread UUID directly.
            const threadId =
                typeof data === 'string'
                    ? data
                    : data?.id || data?.thread_id;

            if (!threadId) {
                console.error(
                    '[BadgeApplication] Missing thread ID:',
                    data
                );

                showToastMessage(
                    'လျှောက်ထားမှု အတည်ပြုမရပါ။',
                    'error'
                );
                return;
            }

            console.info(
                '[BadgeApplication] Thread and initial message created:',
                threadId
            );

            // Open the exact application thread.
            showToastMessage(
                `${tierLabel} လျှောက်ထားမှု ပို့ပြီးပါပြီ။`,
                'success'
            );

            try {
                const opened = await window.openAdminChat({
                    type: 'badge_application',
                    subject,
                    thread_id: threadId,
                    threadId,
                    applicationThreadId: threadId
                });

                if (!opened) {
                    console.warn(
                        '[BadgeApplication] Thread created, but chat did not open:',
                        threadId
                    );
                }
            } catch (openError) {
                // The thread and message have already been created.
                console.error(
                    '[BadgeApplication] Chat opening failed:',
                    openError
                );
            }

        } catch (err) {
            console.error('[BadgeApplication] Unexpected error:', err);

            showToastMessage(
                err?.message || 'Badge လျှောက်ထားရာတွင် အမှားဖြစ်နေပါသည်။',
                'error'
            );
        }
    };

    // ============================================================
    // FEEDBACK
    // ============================================================

    // ================================================================
    // ADMIN CHAT — USER FEEDBACK
    //
    // IMPORTANT:
    // - Admin Chat receives the feedback message.
    // - On success, user must ALWAYS see a success toast,
    //   regardless of whether the chat tab opens or not.
    // ================================================================
    window.submitFeedback = async function() {
        try {
            if (
                !window.supabaseClient ||
                typeof window.supabaseClient.rpc !== 'function'
            ) {
                showToastMessage(
                    'Server connection မရသေးပါ။',
                    'error'
                );
                return;
            }

            if (typeof window.openAdminChat !== 'function') {
                showToastMessage(
                    'Admin Chat system မရသေးပါ။',
                    'error'
                );
                return;
            }

            const input = document.getElementById('feedbackMsg');

            const feedbackText = input
                ? String(input.value || '').trim()
                : '';

            // --------------------------------------------------------
            // Empty feedback protection
            // --------------------------------------------------------
            if (!feedbackText) {
                showToastMessage(
                    'Feedback စာကို အရင်ရေးပေးပါ။',
                    'error'
                );
                return;
            }

            // --------------------------------------------------------
            // Client-side maximum
            // DB ကလည်း 5000 chars အထိ ထပ်ကာကွယ်ထားပါတယ်
            // --------------------------------------------------------
            const safeFeedbackText = feedbackText.slice(0, 5000);

            // --------------------------------------------------------
            // Send actual feedback text to RPC
            // --------------------------------------------------------
            const { data, error } = await window.supabaseClient.rpc(
                'submit_admin_chat_request',
                {
                    p_type: 'feedback',
                    p_subject: 'EmotioN App Feedback',
                    p_feedback_text: safeFeedbackText
                }
            );

            if (error) {
                console.error(
                    '[Feedback] submit_admin_chat_request failed:',
                    error
                );

                showToastMessage(
                    error.message ||
                    'Feedback ပို့မရပါ။',
                    'error'
                );
                return;
            }

            if (!data || !data.id) {
                console.error(
                    '[Feedback] Invalid RPC response:',
                    data
                );

                showToastMessage(
                    'Feedback ပို့မှု အတည်မပြုနိုင်ပါ။',
                    'error'
                );
                return;
            }

            // --------------------------------------------------------
            // Clear input ONLY after successful DB insert
            // --------------------------------------------------------
            if (input) {
                input.value = '';
            }

            // --------------------------------------------------------
            // IMPORTANT:
            // RPC success = feedback IS sent.
            // User MUST see a success toast no matter what
            // happens with the chat tab.
            // --------------------------------------------------------
            showToastMessage(
                'Feedback ပို့ပြီးပါပြီ။ Admin ဆီ ရောက်ရှိသွားပါပြီ။',
                'success'
            );

            // --------------------------------------------------------
            // Open Admin Chat (optional UX enhancement)
            // --------------------------------------------------------
            const opened = await window.openAdminChat({
                type: 'feedback',
                subject: 'EmotioN App Feedback'
            });

            if (!opened) {
                // Not fatal. Feedback already sent.
                console.warn(
                    '[Feedback] Admin Chat could not be opened, but feedback was sent.'
                );
            }

        } catch (err) {
            console.error(
                '[Feedback] Unexpected error:',
                err
            );

            showToastMessage(
                err?.message ||
                'Feedback ပို့ရာတွင် အမှားဖြစ်နေပါသည်။',
                'error'
            );
        }
    };

    // ============================================================
    // BADGE BUTTON WIRING — ADMIN CHAT APPLICATIONS
    //
    // IMPORTANT:
    // - btnApplyGold   → requestUpgrade('gold')
    // - btnApplyCrown  → requestUpgrade('crown')
    // - btnApplySenior → BLOCKED (admin-only, no handler attached)
    // - btnSubmitFeedback → submitFeedback()
    //
    // This is done via a local dispatcher so these buttons
    // work regardless of whether config.js installs a
    // global data-action dispatcher.
    // ============================================================

    function installBadgeApplicationButtons() {
        try {
            // --------------------------------------------------------
            // btnApplyGold
            // --------------------------------------------------------
            const goldBtn =
                document.getElementById('btnApplyGold');

            if (
                goldBtn &&
                goldBtn.dataset.badgeHandlerInstalled !== 'true'
            ) {
                goldBtn.dataset.badgeHandlerInstalled = 'true';

                goldBtn.addEventListener(
                    'click',
                    function (event) {
                        event.preventDefault();
                        event.stopPropagation();

                        if (
                            typeof window.requestUpgrade ===
                            'function'
                        ) {
                            window.requestUpgrade('gold');
                        }
                    }
                );
            }

            // --------------------------------------------------------
            // btnApplyCrown
            // --------------------------------------------------------
            const crownBtn =
                document.getElementById('btnApplyCrown');

            if (
                crownBtn &&
                crownBtn.dataset.badgeHandlerInstalled !== 'true'
            ) {
                crownBtn.dataset.badgeHandlerInstalled = 'true';

                crownBtn.addEventListener(
                    'click',
                    function (event) {
                        event.preventDefault();
                        event.stopPropagation();

                        if (
                            typeof window.requestUpgrade ===
                            'function'
                        ) {
                            window.requestUpgrade('crown');
                        }
                    }
                );
            }

            // --------------------------------------------------------
            // btnApplySenior — ADMIN ONLY
            //
            // Senior badge application is DISABLED.
            //
            // This button must:
            // - NOT call requestUpgrade('senior')
            // - Show a warning toast if somehow clicked
            //
            // The button may also be hidden in HTML, but
            // we still wire this guard for defense-in-depth.
            // --------------------------------------------------------
            const seniorBtn =
                document.getElementById('btnApplySenior');

            if (
                seniorBtn &&
                seniorBtn.dataset.badgeHandlerInstalled !== 'true'
            ) {
                seniorBtn.dataset.badgeHandlerInstalled = 'true';

                seniorBtn.addEventListener(
                    'click',
                    function (event) {
                        event.preventDefault();
                        event.stopPropagation();

                        console.warn(
                            '[BadgeApplication] Senior badge is admin-only. UI click refused.'
                        );

                        showToastMessage(
                            'Senior Badge သည် Admin သာ လျှောက်ထားနိုင်ပါသည်။',
                            'warning'
                        );
                    }
                );
            }

            // --------------------------------------------------------
            // btnSubmitFeedback
            // --------------------------------------------------------
            const feedbackBtn =
                document.getElementById('btnSubmitFeedback');

            if (
                feedbackBtn &&
                feedbackBtn.dataset.badgeHandlerInstalled !== 'true'
            ) {
                feedbackBtn.dataset.badgeHandlerInstalled = 'true';

                feedbackBtn.addEventListener(
                    'click',
                    function (event) {
                        event.preventDefault();
                        event.stopPropagation();

                        if (
                            typeof window.submitFeedback ===
                            'function'
                        ) {
                            window.submitFeedback();
                        }
                    }
                );
            }

            log('Badge application buttons wired.');
        } catch (err) {
            error(
                'installBadgeApplicationButtons failed:',
                err
            );
        }
    }

    // ============================================================
    // AUTH / PROFILE UPDATE LISTENER
    // ============================================================
    //
    // NOTE:
    // The previous "app:auth-changed → initProfile()" listener
    // has been intentionally removed.
    //
    // REASON:
    // When a comment section is open and an auth event fires,
    // re-calling initProfile() would re-render the profile wall
    // and destroy the open comment section.
    //
    // SPA Profile initialization is owned by all.js / showTab().
    // ============================================================

    // ============================================================
    // PROFILE UPDATED EVENT
    // ============================================================

    window.addEventListener(
        'profile:updated',
        function (
            event
        ) {
            const detail =
                event.detail || {};

            if (
                detail.field ===
                'avatar_url'
            ) {
                const avatar =
                    document.getElementById(
                        'userAvatar'
                    );

                if (
                    avatar &&
                    detail.url
                ) {
                    avatar.src =
                        detail.url;
                }
            }

            if (
                detail.field ===
                'profile_url'
            ) {
                const cover =
                    document.getElementById(
                        'userCover'
                    );

                if (
                    cover &&
                    detail.url
                ) {
                    cover.src =
                        detail.url;
                }
            }
        }
    );

    // ============================================================
    // FOLLOW STATUS CHANGED — PROFILE BUTTON SYNC
    //
    // Feed ထဲက +/− ကိုနှိပ်တာဖြစ်ဖြစ်၊
    // Profile ထဲက +/− ကိုနှိပ်တာဖြစ်ဖြစ်
    // same follow state ကိုသုံးပါမယ်။
    // ============================================================

    window.addEventListener(
        'followStatusChanged',
        function (event) {
            const detail =
                event.detail || {};

            const targetUserId =
                detail.targetUserId;

            const isFollowing =
                detail.isFollowing;

            if (
                !isValidUUID(targetUserId) ||
                typeof isFollowing !== 'boolean'
            ) {
                return;
            }

            const button =
                document.getElementById(
                    'profileFollowBtn'
                );

            if (!button) {
                return;
            }

            if (
                button.dataset.targetUserId !==
                targetUserId
            ) {
                return;
            }

            updateProfileFollowButton(
                button,
                isFollowing,
                targetUserId
            );
        }
    );

    // ============================================================
    // PUBLIC API
    // ============================================================

    window.getViewingProfile =
        function () {
            return (
                window._state
                    ?.viewingUserData ||
                null
            );
        };

    window.getViewingProfileId =
        function () {
            return (
                window._state
                    ?.viewingUserId ||
                null
            );
        };

    window.getProfilePostOwnerId =
        getProfilePostOwnerId;

    // ================================================================
    // PROFILE POST — SINGLE AUTHORITATIVE POST ENGINE
    // upload.js owns ALL media limits and upload processing.
    // profile.js only owns Profile UI + permission.
    // ================================================================
    function installProfilePostHandler() {
        const btn = document.getElementById('btnPostProfile');

        if (!btn) {
            console.warn('⚠️ #btnPostProfile not found');
            return;
        }

        if (btn.dataset.postHandlerInstalled === 'true') {
            return;
        }

        btn.dataset.postHandlerInstalled = 'true';

        // Initializer lock ကို profile module ready ဖြစ်တဲ့အချိန် ဖယ်ရှား
        btn.removeAttribute('data-init-pending');

        btn.addEventListener('click', async function () {
            // ----------------------------------------------------------
            // 1. LOGIN CHECK
            // ----------------------------------------------------------
            if (!window._state?.currentUserId) {
                showToastMessage(
                    'အကောင့်ဝင်ရန် လိုအပ်ပါသည်။',
                    'error'
                );
                return;
            }

            // ----------------------------------------------------------
            // 2. PROFILE OWNER CHECK
            // ----------------------------------------------------------
            if (!canCreateProfilePost()) {
                showToastMessage(
                    'မိမိ Profile မှာပဲ Post တင်နိုင်ပါသည်။',
                    'error'
                );
                return;
            }

            // ----------------------------------------------------------
            // 3. DUPLICATE CLICK LOCK
            // ----------------------------------------------------------
            if (btn.dataset.posting === 'true') {
                return;
            }

            btn.dataset.posting = 'true';

            const originalText = btn.textContent;

            try {
                btn.disabled = true;
                btn.textContent = 'တင်နေပါသည်...';

                // ------------------------------------------------------
                // 4. CONTENT
                // ------------------------------------------------------
                const textarea =
                    document.getElementById(
                        'postContentProfile'
                    );

                const textContent =
                    typeof textarea?.value === 'string'
                        ? textarea.value.trim()
                        : '';

                // ------------------------------------------------------
                // 5. AUTHORITATIVE UPLOAD.JS ENGINE
                //
                // IMPORTANT:
                // No image/video validation here.
                // No size validation here.
                // No badge/free restriction here.
                //
                // upload.js handles all of them.
                // ------------------------------------------------------
                const result =
                    await window.createNewPost(
                        textContent,
                        'profile'
                    );

                if (!result?.success) {
                    return;
                }

                // ------------------------------------------------------
                // 6. CLEAR PROFILE POST UI
                // ------------------------------------------------------
                if (textarea) {
                    textarea.value = '';
                }

                if (
                    typeof window.cleanupMediaPreviews ===
                    'function'
                ) {
                    window.cleanupMediaPreviews();
                }

                // ------------------------------------------------------
                // 7. RELOAD PROFILE POSTS ONLY
                //
                // createNewPost() itself does NOT reload feed/navigation.
                // Profile owns its own UI refresh.
                // ------------------------------------------------------
                if (
                    typeof window.loadProfileFeedPosts ===
                    'function'
                ) {
                    await window.loadProfileFeedPosts(true);
                }

                showToastMessage(
                    'Post တင်ပြီးပါပြီ။',
                    'success'
                );

            } catch (err) {

                console.error(
                    '❌ Profile post:',
                    err
                );

                showToastMessage(
                    err?.message ||
                    'Post တင်၍ မရပါ။',
                    'error'
                );

            } finally {

                btn.dataset.posting = 'false';
                btn.disabled = false;
                btn.textContent = originalText;
            }
        });
    }

    // ============================================================
    // PROFILE AVATAR / COVER UPLOAD EVENTS
    // ============================================================
    function bindProfileImageUploads() {
        const bindings = [
            { id: 'avatarIn', type: 'avatar', flag: 'profileAvatarUploadBound' },
            { id: 'coverIn', type: 'cover', flag: 'profileCoverUploadBound' }
        ];

        bindings.forEach(({ id, type, flag }) => {
            const input = document.getElementById(id);

            if (!input || input.dataset[flag] === 'true') {
                return;
            }

            input.addEventListener('change', event => {
                const fileInput = event.currentTarget;

                if (!fileInput.files?.length) {
                    return;
                }

                if (typeof window.doUpload !== 'function') {
                    console.error(
                        '[PROFILE] window.doUpload is unavailable.'
                    );

                    showToastMessage(
                        'Profile Upload စနစ်ကို မတွေ့ပါ။',
                        'error'
                    );
                    return;
                }

                void window.doUpload(fileInput, type);
            });

            input.dataset[flag] = 'true';
        });
    }

    // ============================================================
    // INIT
    // ============================================================

    function initProfileModule() {
        bindProfileImageUploads();
        installProfilePostGuard();
        installProfilePostHandler();
        installBadgeApplicationButtons();
        initProfileSearch();

        /*
         * IMPORTANT:
         *
         * Do NOT automatically call initProfile().
         *
         * all.js / showTab('profileTab') owns SPA
         * Profile initialization.
         */
        log(
            'Profile Module Initialized'
        );
    }

    // ============================================================
    // SPA SAFETY — REBIND ON RETRY
    //
    // profile.js loads BEFORE the profile tab is opened.
    // When the tab opens, avatarIn / coverIn are inserted
    // into the DOM. Therefore we MUST retry binding.
    //
    // This mirrors page.js ensurePageEventsBound().
    // ============================================================

    function ensureProfileEventsBound() {
        bindProfileImageUploads();
    }

    if (
        document.readyState ===
        'loading'
    ) {
        document.addEventListener(
            'DOMContentLoaded',
            initProfileModule,
            {
                once: true
            }
        );
    } else {
        initProfileModule();
    }

    // SPA safety retries
    setTimeout(ensureProfileEventsBound, 300);
    setTimeout(ensureProfileEventsBound, 1000);
    setTimeout(ensureProfileEventsBound, 2000);

    // Auth ready retry
    if (
        window.authReadyPromise &&
        typeof window.authReadyPromise.then === 'function'
    ) {
        window.authReadyPromise
            .then(() => {
                ensureProfileEventsBound();
            })
            .catch(err => {
                warn('authReadyPromise failed:', err);
            });
    }

})();
                //noti.js//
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
//config.js//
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
//auth.js//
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
