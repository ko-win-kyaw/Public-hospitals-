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
async function attachPostTreeRoots(
    posts,
    client = window.supabaseClient
) {
    if (!Array.isArray(posts) || posts.length === 0) {
        return posts;
    }

    if (!client) {
        return posts;
    }

    const postIds = [
        ...new Set(
            posts
                .filter(post =>
                    post?.id &&
                    isValidUUID(post.id)
                )
                .map(post => post.id)
        )
    ];

    if (postIds.length === 0) {
        return posts;
    }

    try {
        const { data, error } = await client.rpc(
            'get_post_tree_root_map',
            { p_post_ids: postIds }
        );

        if (error) {
            console.warn(
                '[ROOT MAP] Lookup failed:',
                error
            );
            return posts;
        }

        const rootMap = new Map();

        (Array.isArray(data) ? data : []).forEach(row => {
            rootMap.set(
                `${row.post_id}:${row.post_type}`,
                row
            );
        });

        return posts.map(post => {
            const root = rootMap.get(
                `${post.id}:${post.post_type}`
            );

            return root
                ? {
                    ...post,
                    engagement_root_id: root.root_post_id,
                    engagement_root_type: root.root_post_type
                }
                : post;
        });

    } catch (error) {
        console.warn('[ROOT MAP] Unexpected error:', error);
        return posts;
    }
}

window.attachPostTreeRoots = attachPostTreeRoots;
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
        'get_feed_posts_with_source_v2',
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
        const normalizedPosts = rpcPosts
            .map(post => mapPostData(post))
            .filter(Boolean);

        // -----------------------------------------
        // ATTACH ROOT POST IDENTITY
        // -----------------------------------------
        return await attachPostTreeRoots(
            normalizedPosts,
            window.supabaseClient
        );
    } catch (err) {

        console.error(
            '❌ Unexpected fetchPosts exception:',
            err
        );

        return null;
    }
}

window.fetchPosts = fetchPosts;

// ============================================================
// DATABASE-WIDE FEED SEARCH FETCH
// Uses search_feed_posts_v1 RPC only.
// Keeps the existing Feed fetch function unchanged.
// ============================================================
async function fetchSearchedFeedPosts(
    searchText,
    limit = 10,
    offset = 0
) {
    const client = window.supabaseClient;

    const query = String(searchText || '').trim();

    if (!client || !query) {
        return query ? null : [];
    }

    const safeLimit = Math.min(
        Math.max(Number.parseInt(limit, 10) || 10, 1),
        50
    );

    const safeOffset = Math.max(
        Number.parseInt(offset, 10) || 0,
        0
    );

    try {
        const { data, error } = await client.rpc(
            'search_feed_posts_v1',
            {
                p_search_text: query,
                p_limit: safeLimit,
                p_offset: safeOffset
            }
        );

        if (error) {
            console.error(
                '[FEED SEARCH] RPC failed:',
                error
            );
            return null;
        }

        let rpcPosts = Array.isArray(data)
            ? data
            : [];

        if (rpcPosts.length === 0) {
            return [];
        }

        // Safe public profile enrichment
        const userIds = [
            ...new Set(
                rpcPosts
                    .map(post => post?.user_id)
                    .filter(isValidUUID)
            )
        ];

        if (userIds.length > 0) {
            const {
                data: profilesData,
                error: profilesError
            } = await client.rpc(
                'get_public_profiles',
                {
                    p_user_ids: userIds
                }
            );

            if (profilesError) {
                console.warn(
                    '[FEED SEARCH] Profile lookup failed:',
                    profilesError.message
                );
            } else if (Array.isArray(profilesData)) {
                const profileMap = {};

                profilesData.forEach(profile => {
                    if (
                        profile?.id &&
                        isValidUUID(profile.id)
                    ) {
                        profileMap[profile.id] = profile;
                    }
                });

                rpcPosts = rpcPosts.map(post => ({
                    ...post,
                    profiles:
                        profileMap[post.user_id] || {}
                }));
            }
        }

        // Reuse the existing canonical mapper
        const normalizedPosts = rpcPosts
            .map(post => mapPostData(post))
            .filter(Boolean);

        // Reuse existing reaction-root identity logic
        return await attachPostTreeRoots(
            normalizedPosts,
            client
        );

    } catch (error) {
        console.error(
            '[FEED SEARCH] Unexpected error:',
            error
        );

        return null;
    }
}

window.fetchSearchedFeedPosts =
    fetchSearchedFeedPosts;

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
            'get_page_posts_with_captions',
            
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
        const normalizedPosts = rpcPosts
            .map(post =>
                mapPostData(post)
            )
            .filter(Boolean);

        /* --------------------------------------------------------
         * Attach Root Post Identity
         * -------------------------------------------------------- */
        return await attachPostTreeRoots(
            normalizedPosts,
            client
        );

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


// ================================================================
// FEED POST SEARCH — DATABASE-WIDE
// ================================================================
let _feedSearchQuery = '';
let _feedSearchPage = 0;
let _feedSearchHasMore = false;
let _feedSearchLoading = false;
let _feedSearchPending = false;
let _feedSearchRequestId = 0;
let _feedSearchDebounceTimer = null;

function normalizeFeedSearchText(value) {
    return String(value ?? '')
        .normalize('NFKC')
        .toLocaleLowerCase();
}

async function loadFeedSearchResults(refresh = false) {
    const feed = document.getElementById('newsFeed');
    const status = document.getElementById('feedPostSearchStatus');
    const query = _feedSearchQuery.trim();

    if (!feed || !query) return;

    if (_feedSearchLoading) {
        if (refresh) _feedSearchPending = true;
        return;
    }

    if (refresh) {
        _feedSearchRequestId++;
        _feedSearchPage = 0;
        _feedSearchHasMore = true;
    }

    if (!_feedSearchHasMore) return;

    const requestId = _feedSearchRequestId;
    const perPage = 10;
    const offset = _feedSearchPage * perPage;

    _feedSearchLoading = true;

    if (status) {
        status.textContent = 'ရှာဖွေနေပါသည်...';
    }

    try {
        const postsData = await fetchSearchedFeedPosts(
            query,
            perPage,
            offset
        );

        // Ignore an outdated response if the query changed.
        if (
            requestId !== _feedSearchRequestId ||
            query !== _feedSearchQuery.trim()
        ) {
            return;
        }

        if (postsData === null) {
            if (status) {
                status.textContent =
                    'ရှာဖွေမှု မအောင်မြင်ပါ။ ခဏနေ ပြန်ကြိုးစားပါ။';
            }
            return;
        }

        if (refresh) {
            feed.replaceChildren();
        }

        if (postsData.length === 0 && _feedSearchPage === 0) {
            const emptyDiv = document.createElement('div');
            emptyDiv.className = 'feed-empty-state';
            emptyDiv.style.cssText =
                'text-align:center;padding:40px;color:#666;font-size:14px;';
            emptyDiv.textContent = '🔎 ရှာဖွေမှုနှင့် ကိုက်ညီသော Post မတွေ့ပါ။';
            feed.replaceChildren(emptyDiv);

            _feedSearchHasMore = false;

            if (status) {
                status.textContent = 'ရှာဖွေမှု ပြီးဆုံးပါပြီ။';
            }
            return;
        }

        const fragment = document.createDocumentFragment();

        postsData.forEach(post => {
            try {
                const card =
                    typeof window.createPostElement === 'function'
                        ? window.createPostElement(post)
                        : createPostElement(post);

                if (card) fragment.appendChild(card);
            } catch (postErr) {
                console.error(
                    '[FEED SEARCH] Post render failed:',
                    post?.id || 'UNKNOWN_POST',
                    postErr
                );
            }
        });

        feed.appendChild(fragment);

        _feedSearchPage++;
        _feedSearchHasMore = postsData.length === perPage;

        if (status) {
            status.textContent =
                `${feed.querySelectorAll('.post-card').length} ခု ပြထားသည်။`;
        }

        if (
            _feedSearchHasMore &&
            typeof window.setupInfiniteScroll === 'function'
        ) {
            window.setupInfiniteScroll();
        }

    } catch (error) {
        console.error('[FEED SEARCH] Load failed:', error);

        if (status) {
            status.textContent =
                'ရှာဖွေမှု မအောင်မြင်ပါ။ ခဏနေ ပြန်ကြိုးစားပါ။';
        }

    } finally {
        _feedSearchLoading = false;

        if (_feedSearchPending) {
            _feedSearchPending = false;

            if (_feedSearchQuery.trim()) {
                setTimeout(() => {
                    loadFeedSearchResults(true);
                }, 0);
            }
        }
    }
}
function ensureFeedPostSearchBar() {
    const feed = document.getElementById('newsFeed');

    if (!feed || !feed.parentNode) return;
    if (document.getElementById('feedPostSearchBar')) return;

    const wrapper = document.createElement('div');
    wrapper.id = 'feedPostSearchBar';
    wrapper.style.cssText =
        'box-sizing:border-box;width:100%;margin:0 0 12px;padding:10px;' +
        'background:var(--card-bg,#fff);border:1px solid rgba(128,128,128,.25);' +
        'border-radius:12px;';

    const row = document.createElement('div');
    row.style.cssText =
        'display:flex;align-items:center;gap:8px;width:100%;';

    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = '🔎 Feed Post အားလုံးကို ရှာရန်...';
    input.setAttribute('aria-label', 'Feed Post များ ရှာရန်');
    input.autocomplete = 'off';
    input.style.cssText =
        'box-sizing:border-box;flex:1;min-width:0;height:42px;padding:0 12px;' +
        'border:1px solid #cbd5e1;border-radius:9px;background:transparent;' +
        'color:inherit;font-size:15px;';

    const clearButton = document.createElement('button');
    clearButton.type = 'button';
    clearButton.textContent = 'ရှင်းရန်';
    clearButton.style.cssText =
        'height:42px;padding:0 12px;border:0;border-radius:9px;' +
        'background:#64748b;color:#fff;font-size:13px;font-weight:600;';

    const status = document.createElement('div');
    status.id = 'feedPostSearchStatus';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText =
        'margin-top:6px;font-size:12px;color:#64748b;';

    input.addEventListener('input', () => {
        _feedSearchQuery = input.value;

        if (_feedSearchDebounceTimer) {
            clearTimeout(_feedSearchDebounceTimer);
        }

        if (!_feedSearchQuery.trim()) {
            _feedSearchRequestId++;
            _feedSearchPending = false;
            _feedSearchPage = 0;
            _feedSearchHasMore = false;

            loadFeedPosts(true);
            return;
        }

        _feedSearchDebounceTimer = setTimeout(() => {
            loadFeedSearchResults(true);
        }, 350);
    });

    clearButton.addEventListener('click', () => {
        input.value = '';
        _feedSearchQuery = '';

        if (_feedSearchDebounceTimer) {
            clearTimeout(_feedSearchDebounceTimer);
        }

        _feedSearchRequestId++;
        _feedSearchPending = false;
        _feedSearchPage = 0;
        _feedSearchHasMore = false;

        if (status) {
            status.textContent = '';
        }

        loadFeedPosts(true);
        input.focus();
    });

    row.append(input, clearButton);
    wrapper.append(row, status);

    feed.parentNode.insertBefore(wrapper, feed);
}

async function loadFeedPosts(refresh = false, options = {}) {
    
    const feed = document.getElementById('newsFeed');
if (!feed) return;

ensureFeedPostSearchBar();
    // Search mode: load database search results.
if (_feedSearchQuery.trim()) {
    return loadFeedSearchResults(true);
}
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

            // Search started while normal Feed was fetching.
// Do not append stale normal Feed results.
if (_feedSearchQuery.trim()) {
    return;
}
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
            'get_notification_post_with_reactions_v2',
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

    
window.editPostText = function(post, card) {
    if (!post || !card || card.dataset.editingText === 'true') {
        return;
    }

    const state = window._state || {};
    const uploadUser = window._uploadState?.currentUserData || {};
    const currentUserId =
        state.currentUserId ||
        state.currentUserData?.id ||
        uploadUser.id ||
        null;

    // Owner only
    if (!currentUserId || currentUserId !== post.user_id) {
        _toast('ကိုယ့် Post ကိုသာ ပြင်ဆင်နိုင်ပါတယ်။', 'error');
        return;
    }

    if (
        !window.supabaseClient ||
        !isValidUUID(post.id) ||
        !['feed', 'profile', 'page'].includes(post.post_type)
    ) {
        _toast('Post အချက်အလက် မမှန်ကန်ပါ။', 'error');
        return;
    }

    card.dataset.editingText = 'true';

    const oldContent = String(post.content ?? '');
    const contentDiv = card.querySelector('.post-content');

    if (contentDiv) {
        contentDiv.hidden = true;
    }

    const editor = document.createElement('div');
    editor.className = 'post-content-editor';
    editor.style.cssText =
        'margin:8px 0;padding:10px;border:1px solid #ddd;' +
        'border-radius:10px;background:#fff;';

    const textarea = document.createElement('textarea');
    textarea.value = oldContent;
    textarea.rows = 5;
    textarea.style.cssText =
        'width:100%;box-sizing:border-box;padding:10px;' +
        'border:1px solid #ccc;border-radius:8px;' +
        'font-size:15px;line-height:1.6;resize:vertical;';

    const actions = document.createElement('div');
    actions.style.cssText =
        'display:flex;justify-content:flex-end;gap:8px;margin-top:8px;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'မလုပ်တော့ပါ';
    cancelBtn.style.cssText =
        'padding:8px 12px;border:1px solid #ccc;' +
        'border-radius:8px;background:#fff;';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'သိမ်းမည်';
    saveBtn.style.cssText =
        'padding:8px 14px;border:0;border-radius:8px;' +
        'background:#800080;color:#fff;font-weight:600;';

    actions.appendChild(cancelBtn);
    actions.appendChild(saveBtn);
    editor.appendChild(textarea);
    editor.appendChild(actions);

    const mediaWrapper = card.querySelector('.post-media-wrapper');
    const stats = card.querySelector('.post-stats');

    card.insertBefore(
        editor,
        contentDiv || mediaWrapper || stats || null
    );

    cancelBtn.onclick = () => {
        editor.remove();

        if (contentDiv) {
            contentDiv.hidden = false;
        }

        card.dataset.editingText = 'false';
    };

    saveBtn.onclick = async () => {
        if (saveBtn.disabled) return;

        const newContent = textarea.value;

        if (newContent === oldContent) {
            cancelBtn.click();
            return;
        }

        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        saveBtn.textContent = 'သိမ်းဆည်းနေသည်...';

        try {
            const { data, error } = await window.supabaseClient
                .from('posts')
                .update({
                    content: newContent
                })
                .eq('id', post.id)
                .eq('post_type', post.post_type)
                .eq('user_id', currentUserId)
                .select('id')
                .maybeSingle();

            if (error) throw error;

            if (!data) {
                throw new Error(
                    'Post ကို ပြင်ဆင်ခွင့်မရှိပါ သို့မဟုတ် Post မတွေ့ပါ။'
                );
            }

            // Update existing post object only
            post.content = newContent;

            let targetContent = contentDiv;

            if (!targetContent && newContent) {
                targetContent = document.createElement('div');
                targetContent.className = 'post-content';
                card.insertBefore(targetContent, editor);
            }

            if (targetContent) {
                renderPostTextBlock(targetContent, newContent);

                if (!newContent) {
                    targetContent.remove();
                }
            }

            editor.remove();
            card.dataset.editingText = 'false';

            _toast('စာသား ပြင်ဆင်ပြီးပါပြီ။', 'success');

        } catch (error) {
            console.error('Edit post text error:', error);

            _toast(
                error?.message || 'စာသားပြင်ဆင်၍ မရပါ။',
                'error'
            );

            saveBtn.disabled = false;
            cancelBtn.disabled = false;
            saveBtn.textContent = 'ထပ်သိမ်းမည်';
        }
    };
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
     * FEED SHARE BOOST COUNT REFRESH
     *
     * get_feed_post_with_reactions returns:
     * Real Share Count + Enabled Boost
     *
     * Feed posts only.
     * ================================================================ */

    async function refreshFeedPostShareCount(postId) {
        if (!isValidUUID(postId)) {
            return false;
        }

        const client =
            typeof window.getSupabaseClient === 'function'
                ? window.getSupabaseClient()
                : window.supabaseClient;

        if (!client || typeof client.rpc !== 'function') {
            return false;
        }

        try {
            const userId =
                window._state?.currentUserId ||
                window._state?.currentUserData?.id ||
                null;

            const safeUserId =
                isValidUUID(userId) ? userId : null;

            const {
                data,
                error
            } = await client.rpc(
                'get_feed_post_with_reactions',
                {
                    p_post_id: postId,
                    p_user_id: safeUserId
                }
            );

            if (error) {
                throw error;
            }

            const post =
                Array.isArray(data) ? data[0] : data;

            if (
                !post ||
                String(post.id).toLowerCase() !==
                    String(postId).toLowerCase()
            ) {
                throw new Error(
                    'Feed post refresh returned no matching post'
                );
            }

            const shareCount =
                Number(post.share_count);

            if (
                !Number.isFinite(shareCount) ||
                shareCount < 0
            ) {
                throw new Error(
                    'Invalid refreshed share count'
                );
            }

            updatePostShareCount(
                postId,
                Math.floor(shareCount)
            );

            return true;

        } catch (error) {
            console.warn(
                '[SHARE] Boosted share count refresh failed:',
                error
            );

            return false;
        }
    }

    /* ================================================================
     * SAFE DISPLAY FALLBACK
     *
     * Share RPC succeeded but refresh failed.
     * Preserve existing Boost and increment displayed count by 1.
     * ================================================================ */

    function incrementDisplayedPostShareCount(postId) {
        if (!isValidUUID(postId)) {
            return;
        }

        const cards = document.querySelectorAll(
            `.post-card[data-post-id="${CSS.escape(postId)}"]`
        );

        cards.forEach((card) => {
            const nodes = card.querySelectorAll(
                '.shares-stat-text .share-count'
            );

            nodes.forEach((node) => {
                const current = Number(
                    String(node.textContent || '')
                        .replace(/,/g, '')
                        .trim()
                );

                if (Number.isFinite(current) && current >= 0) {
                    node.textContent = String(
                        Math.floor(current) + 1
                    );
                }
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
             * ----------------------------------------------------
             * 2.1 SHARE COUNT SYNCHRONIZATION
             *
             * FEED:
             * Refresh boosted count from canonical RPC.
             *
             * PAGE / PROFILE:
             * Keep original real-count behavior.
             * ----------------------------------------------------
             */

            if (sourceType === 'feed') {

                const refreshed =
                    await refreshFeedPostShareCount(postId);

                if (!refreshed) {
                    // Share succeeded. Preserve existing boost
                    // and reflect the newly completed share.
                    incrementDisplayedPostShareCount(postId);
                }

            } else {

                // Page/Profile behavior remains unchanged.
                updatePostShareCount(
                    postId,
                    result.share_count
                );
            }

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
    // AUTH STATE CHANGE — REDUNDANT FEED RELOAD FIX
    // ============================================================

    let _lastFeedAuthUserId = null;
    let _authFeedReloadTimer = null;
    let _feedAuthInitialized = false;

    window.addEventListener('authStateChanged', (e) => {

        const detail = e.detail || {};
        const user = detail.user || null;
        const nextUserId = user?.id || null;
        const eventType = detail.event || 'UNKNOWN';
        const shouldForceReload =
            detail.forceFeedReload === true;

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

        if (
            typeof window.updateHeaderDisplayName === 'function'
        ) {
            window.updateHeaderDisplayName();
        }

        // Remember whether this is the first auth event.
        const isFirstAuthEvent = !_feedAuthInitialized;

        if (isFirstAuthEvent) {
            _feedAuthInitialized = true;
            _lastFeedAuthUserId = nextUserId;

            console.log(
                '[FEED AUTH] Initial auth event received:',
                eventType,
                nextUserId || 'GUEST'
            );

            // INITIAL_SESSION only initializes auth state.
            if (
                eventType !== 'SIGNED_IN' &&
                eventType !== 'SIGNED_OUT'
            ) {
                return;
            }
        }

        // Skip repeated SIGNED_IN for the same user.
        // Do not skip the first SIGNED_IN.
        if (
            !isFirstAuthEvent &&
            eventType === 'SIGNED_IN' &&
            nextUserId &&
            nextUserId === _lastFeedAuthUserId
        ) {
            console.log(
                '⏭️ Feed reload skipped: same authenticated user'
            );
            return;
        }

        // Only reload when config.js explicitly requests it.
        if (!shouldForceReload) {
            return;
        }

        _lastFeedAuthUserId = nextUserId;

        clearTimeout(_authFeedReloadTimer);

        _authFeedReloadTimer = setTimeout(() => {

            if (
                typeof window.loadFeedPosts !== 'function'
            ) {
                console.warn(
                    '[FEED AUTH] loadFeedPosts unavailable'
                );
                return;
            }

            console.log(
                '🔄 Auth change requires feed refresh'
            );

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

            // ----------------------------------------------------
            // DATABASE SEARCH MODE
            // Load next 10 search results
            // ----------------------------------------------------
            if (
                typeof _feedSearchQuery !== 'undefined' &&
                _feedSearchQuery.trim()
            ) {
                if (
                    _feedSearchHasMore &&
                    !_feedSearchLoading
                ) {
                    loadFeedSearchResults(false);
                }

                return;
            }

            // ----------------------------------------------------
            // NORMAL FEED MODE
            // Keep existing pagination
            // ----------------------------------------------------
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

    function renderFeedImageCaptions(post, mediaElement) {
    if (
        !post ||
        !Array.isArray(post.image_captions) ||
        !Array.isArray(post.media_urls) ||
        !mediaElement
    ) return;

    const mediaContainer = mediaElement.querySelector(
        '.post-media-container'
    );

    if (!mediaContainer) return;

    Array.from(mediaContainer.children).forEach((wrapper, index) => {
        const caption = post.image_captions[index];

        if (
            typeof caption !== 'string' ||
            !caption.trim() ||
            !wrapper.querySelector('img')
        ) return;

        const box = document.createElement('div');
        box.className = 'page-image-caption';
        box.style.cssText =
            'padding:8px 9px;background:#fff;color:#333;' +
            'font-size:13px;line-height:1.6;' +
            'overflow-wrap:anywhere;white-space:pre-wrap;';

        const text = document.createElement('div');
        text.textContent = caption;
        text.style.cssText = 'max-height:4.8em;overflow:hidden;';

        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'See more';
        button.style.cssText =
            'display:block;margin-top:4px;padding:0;border:0;' +
            'background:transparent;color:#1877f2;' +
            'font-size:12px;font-weight:600;cursor:pointer;';

        let expanded = false;

        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            expanded = !expanded;
            text.style.maxHeight = expanded ? 'none' : '4.8em';
            button.textContent = expanded ? 'See less' : 'See more';
        });

        box.appendChild(text);
        box.appendChild(button);
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.overflow = 'visible';
        wrapper.appendChild(box);
    });
}

    
function renderPostTextBlock(contentDiv, rawContent) {
    const fullText = String(rawContent ?? '');
    const chars = Array.from(fullText);

    contentDiv.replaceChildren();
    contentDiv.className = 'post-content';
    contentDiv.style.setProperty('font-size', '16px', 'important');
    contentDiv.style.setProperty('line-height', '1.6', 'important');

    if (!fullText) {
        contentDiv.hidden = true;
        return;
    }

    contentDiv.hidden = false;

    const previewLimit = 250;
    const isLong = chars.length > previewLimit;
    let expanded = false;

    const textNode = document.createElement('span');
    textNode.style.cssText =
        'white-space:pre-wrap;overflow-wrap:anywhere;';

    const button = document.createElement('button');
    button.type = 'button';
    button.style.cssText =
        'display:block;margin-top:5px;padding:0;border:0;' +
        'background:transparent;color:#1877f2;' +
        'font-size:13px;font-weight:600;cursor:pointer;';

    function updateText() {
        textNode.textContent =
            isLong && !expanded
                ? chars.slice(0, previewLimit).join('') + '…'
                : fullText;

        if (isLong) {
            button.textContent = expanded
                ? 'လျှော့ပြရန်'
                : 'ဆက်ဖတ်ရန်';
        }
    }

    updateText();
    contentDiv.appendChild(textNode);

    if (isLong) {
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            expanded = !expanded;
            updateText();
        });

        contentDiv.appendChild(button);
    }
}

    
    function createPostElement(post) {
        const container = document.createElement('div');
        container.className = 'post-card';
        // ✅ FIX: Pin အရောင်ပြောင်းတဲ့ လိုင်းကို ဖယ်ရှားလိုက်ပါပြီ
        // if (post.is_pinned) container.classList.add('pinned-post');
        container.dataset.postId = post.id;
        container.dataset.postType = post.post_type || 'feed';

        container.dataset.searchText = String(post.content || '');
                // Root post identity for unified reactions
        if (
            post.engagement_root_id &&
            post.engagement_root_type
        ) {
            container.dataset.engagementRootId =
                post.engagement_root_id;

            container.dataset.engagementRootType =
                post.engagement_root_type;
        }
        
        if (post.source_post_id) {
    container.dataset.sourcePostId =
        String(post.source_post_id);
}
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

            
if (isOwner) {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.style.cssText =
        'background:none;border:none;cursor:pointer;' +
        'font-size:14px;padding:2px;';
    editBtn.title = 'Edit Post';
    editBtn.textContent = '✏️';

    editBtn.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.editPostText(post, container);
    };

    menuWrap.appendChild(editBtn);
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
    renderPostTextBlock(contentDiv, post.content);
    container.appendChild(contentDiv);
}


        const mediaElement = renderPostMedia(post);
if (mediaElement && mediaElement.childNodes.length > 0) {
    renderFeedImageCaptions(post, mediaElement);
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
            'get_feed_post_with_source_v2',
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
