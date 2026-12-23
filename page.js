/**
 * ================================================================
 * EMOTION — PAGE MODULE
 * Production Final
 * ================================================================
 *
 * Responsibilities
 * ----------------------------------------------------------------
 * 1. Load owner's active Page
 * 2. Create one Page through canonical create_page RPC
 * 3. DB generates page_url automatically
 * 4. Search active public Pages
 * 5. Select / render Page
 * 6. Page avatar / cover through shared upload.js
 * 7. Page media preview through shared upload.js
 * 8. Create Page posts through shared createNewPost()
 * 9. Load Page feed through feed.js fetchPageFeed()
 * 10. Page follow / unfollow UI adapter
 * 11. Page follower / following counts
 * 12. Bind all Page UI without inline JavaScript
 *
 * IMPORTANT
 * ----------------------------------------------------------------
 * - No window.doUpload()
 * - No second upload engine
 * - No second post engine
 * - No direct Page-post querying
 * - No guessed Page-follow RPC
 * - No inline event handler
 * - upload.js owns media state / preview / upload / cleanup
 * - feed.js owns Page feed retrieval
 * - server remains authoritative for permissions
 *
 * SCRIPT ORDER
 * ----------------------------------------------------------------
 * config.js
 * upload.js
 * auth.js
 * reaction.js
 * comment.js
 * feed.js
 * profile.js
 * page.js
 * chat.js
 * noti.js
 * spa.js
 *
 * ================================================================
 */

'use strict';


/* ================================================================
 * CONFIG
 * ================================================================ */

const PAGE_FEED_LIMIT = 20;
const PAGE_SEARCH_LIMIT = 20;

const PAGE_NAME_MAX = 100;
const PAGE_BIO_MAX = 1000;
const PAGE_POST_MAX = 6000;

const PAGE_SEARCH_DEBOUNCE = 300;


/* ================================================================
 * CANONICAL PAGE COLUMNS
 * ================================================================ */

const PAGE_COLUMNS = [
    'id',
    'owner_id',
    'page_name',
    'page_url',
    'page_bio',
    'avatar_url',
    'cover_url',
    'is_active',
    'created_at',
    'updated_at'
].join(',');


/* ================================================================
 * STATE
 * ================================================================ */

const PAGE_STATE = {

    pages: [],

    selectedPage: null,

    loadingPages: false,
    loadingFeed: false,
    creatingPage: false,

    uploadingImage: false,

    searchRequestId: 0,
    feedRequestId: 0,

    eventsBound: false,

    initializedUserId: null,
    initializing: false,

    searchTimer: null,

    /*
     * Page follow UI state.
     *
     * IMPORTANT:
     * This does NOT invent a DB contract.
     *
     * If another module exposes:
     *
     *   window.getPageFollowStatus()
     *   window.togglePageFollowStatus()
     *
     * this module uses them.
     */
    followLoading: false,
    followRequestId: 0,

    selectedPageFollowState: {
        following: false,
        owner: false,
        followersCount: 0
    }
};


/* ================================================================
 * LOGGING
 * ================================================================ */

function pageLog(...args) {
    console.log('[PAGE]', ...args);
}

function pageWarn(...args) {
    console.warn('[PAGE]', ...args);
}

function pageError(...args) {
    console.error('[PAGE]', ...args);
}


/* ================================================================
 * TOAST
 * ================================================================ */

function pageToast(
    message,
    type = 'info'
) {
    try {

        if (
            typeof window.showToastMessage ===
            'function'
        ) {

            window.showToastMessage(
                message,
                type
            );

            return;
        }

        console.log(
            `[PAGE:${type}]`,
            message
        );

    } catch (err) {

        console.warn(
            '[PAGE] toast failed:',
            err
        );
    }
}


/* ================================================================
 * UUID
 * ================================================================ */

function isValidPageUUID(value) {

    if (
        typeof value !== 'string'
    ) {
        return false;
    }

    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value
    );
}


/* ================================================================
 * SUPABASE
 * ================================================================ */

function getPageSupabase() {

    if (
        window.supabaseClient &&
        typeof window.supabaseClient.from ===
        'function'
    ) {

        return window.supabaseClient;
    }

    if (
        typeof window.getSupabaseClient ===
        'function'
    ) {

        try {

            const client =
                window.getSupabaseClient();

            if (
                client &&
                typeof client.from ===
                'function'
            ) {

                return client;
            }

        } catch (err) {

            pageWarn(
                'getSupabaseClient() failed:',
                err
            );
        }
    }

    if (
        window._supabase &&
        typeof window._supabase.from ===
        'function'
    ) {

        return window._supabase;
    }

    return null;
}


/* ================================================================
 * CURRENT USER
 * ================================================================ */

function getCurrentPageUserId() {

    const userId =
        window._state?.currentUserId ||
        window._state?.user?.id ||
        window._state?.currentUser?.id ||
        null;

    return isValidPageUUID(userId)
        ? userId
        : null;
}


/* ================================================================
 * DOM
 * ================================================================ */

function pageEl(id) {
    return document.getElementById(id);
}


function setPageText(
    id,
    value
) {

    const el =
        pageEl(id);

    if (!el) {
        return;
    }

    el.textContent =
        value == null
            ? ''
            : String(value);
}


function setPageImage(
    id,
    url
) {

    const el =
        pageEl(id);

    if (!el) {
        return;
    }

    if (url) {

        el.src =
            String(url);

        el.style.display =
            '';

    } else {

        el.removeAttribute(
            'src'
        );
    }
}


/* ================================================================
 * MULTI-ID DOM HELPER
 * ================================================================ */

function firstPageElement(ids = []) {

    for (
        const id of ids
    ) {

        const el =
            pageEl(id);

        if (el) {
            return el;
        }
    }

    return null;
}


/* ================================================================
 * UPLOAD RESULT EXTRACTION
 * ================================================================ */

function extractUploadedUrl(result) {

    if (!result) {
        return '';
    }

    if (
        typeof result === 'string'
    ) {

        return result.trim();
    }

    const directCandidates = [

        result.media_url,

        result.url,

        result.public_url,

        result.secure_url,

        result.publicUrl,

        result.imageUrl,

        result.image_url,

        result.display_url,

        result.mediaUrl

    ];

    for (
        const candidate of
        directCandidates
    ) {

        if (
            typeof candidate === 'string' &&
            candidate.trim()
        ) {

            return candidate.trim();
        }
    }

    if (
        result.data &&
        typeof result.data === 'object'
    ) {

        return extractUploadedUrl(
            result.data
        );
    }

    return '';
}


/* ================================================================
 * CREATE PAGE CARD
 * ================================================================ */

function setCreatePageCardVisible(
    visible
) {

    const card =
        pageEl('createPageCard');

    if (!card) {
        return;
    }

    card.style.display =
        visible
            ? ''
            : 'none';
}


/* ================================================================
 * PAGE MEDIA PREVIEW VISIBILITY
 * ================================================================ */

function setPageMediaPreviewVisible(
    visible
) {

    const box =
        pageEl('mediaPreviewBoxPage');

    if (!box) {
        return;
    }

    box.style.display =
        visible
            ? ''
            : 'none';
}


/* ================================================================
 * BUTTON HELPERS
 * ================================================================ */

function rememberButtonLabel(button) {

    if (!button) {
        return '';
    }

    if (
        !button.dataset.defaultLabel
    ) {

        button.dataset.defaultLabel =
            button.textContent.trim();
    }

    return (
        button.dataset.defaultLabel ||
        button.textContent.trim()
    );
}


function setButtonBusy(
    button,
    busy,
    label = '⏳ Processing...'
) {

    if (!button) {
        return;
    }

    rememberButtonLabel(
        button
    );

    if (busy) {

        button.disabled =
            true;

        button.setAttribute(
            'aria-busy',
            'true'
        );

        button.textContent =
            label;

        return;
    }

    button.disabled =
        false;

    button.removeAttribute(
        'aria-busy'
    );
}


function restoreButton(
    button
) {

    if (!button) {
        return;
    }

    button.textContent =
        button.dataset.defaultLabel ||
        '';


    button.disabled =
        false;

    button.removeAttribute(
        'aria-busy'
    );
}


/* ================================================================
 * NORMALIZE NUMBER
 * ================================================================ */

function normalizeCount(value) {

    const number =
        Number(value);

    if (
        !Number.isFinite(number) ||
        number < 0
    ) {

        return 0;
    }

    return Math.floor(number);
}


/* ================================================================
 * NORMALIZE PAGE
 * ================================================================ */

function normalizePage(row) {

    if (
        !row ||
        typeof row !== 'object'
    ) {

        return null;
    }

    if (
        !isValidPageUUID(row.id)
    ) {

        return null;
    }

    if (
        row.owner_id != null &&
        !isValidPageUUID(
            row.owner_id
        )
    ) {

        return null;
    }

    return {

        id:
            row.id,

        owner_id:
            row.owner_id || null,

        page_name:
            String(
                row.page_name || ''
            ).trim(),

        page_url:
            String(
                row.page_url || ''
            ).trim(),

        page_bio:
            String(
                row.page_bio || ''
            ).trim(),

        avatar_url:
            row.avatar_url || '',

        cover_url:
            row.cover_url || '',

        is_active:
            row.is_active !== false,

        created_at:
            row.created_at || null,

        updated_at:
            row.updated_at || null,

        /*
         * These fields are accepted when returned by
         * a secure Page query/RPC.
         *
         * They are NOT queried directly if the current
         * canonical page columns do not provide them.
         */
        followers_count:
            normalizeCount(
                row.followers_count ??
                row.follower_count ??
                row.followersCount ??
                0
            ),

        following_count:
            normalizeCount(
                row.following_count ??
                row.followingCount ??
                0
            )
    };
}


/* ================================================================
 * PAGE OWNERSHIP
 * ================================================================ */

function userOwnsPage(page) {

    const userId =
        getCurrentPageUserId();

    if (
        !page ||
        !userId
    ) {

        return false;
    }

    return (
        page.owner_id ===
        userId
    );
}


function userCanManagePage(page) {
    return userOwnsPage(page);
}


/* ================================================================
 * PAGE BADGE
 * ================================================================ */

function hasFrontendPageBadge() {

    const state =
        window._state || {};

    return (

        state.has_badge === true ||

        state.hasBadge === true ||

        state.is_crown === true ||

        state.isCrown === true ||

        state.is_gold === true ||

        state.isGold === true ||

        state.is_admin === true ||

        state.isAdmin === true ||

        state.is_senior_admin === true ||

        state.isSeniorAdmin === true
    );
}


/* ================================================================
 * PAGE FOLLOW ADAPTER
 *
 * IMPORTANT
 * ----------------------------------------------------------------
 * Exact Page-follow RPC contract has not been established as a
 * canonical DB contract.
 *
 * Therefore page.js does NOT invent:
 *
 *   toggle_page_follow()
 *   get_page_follow_status()
 *
 * Instead it consumes the canonical JS adapter when another
 * module exposes it.
 *
 * Supported adapter names:
 *
 *   window.getPageFollowStatus(pageId)
 *   window.togglePageFollowStatus(pageId, button)
 *
 * Optional alternative:
 *
 *   window.getPageFollowingStatus(pageId)
 *   window.togglePageFollowingStatus(pageId, button)
 *
 * The adapter is responsible for server authorization.
 * ================================================================ */

function getPageFollowStatusAdapter() {

    if (
        typeof window.getPageFollowStatus ===
        'function'
    ) {

        return window.getPageFollowStatus;
    }

    if (
        typeof window.getPageFollowingStatus ===
        'function'
    ) {

        return window.getPageFollowingStatus;
    }

    return null;
}


function getPageFollowToggleAdapter() {

    if (
        typeof window.togglePageFollowStatus ===
        'function'
    ) {

        return window.togglePageFollowStatus;
    }

    if (
        typeof window.togglePageFollowingStatus ===
        'function'
    ) {

        return window.togglePageFollowingStatus;
    }

    return null;
}

/* ================================================================
 * PAGE FOLLOW ADAPTERS
 * ================================================================ */

window.getPageFollowStatus = async function (pageId) {
    if (!isValidPageUUID(pageId)) {
        throw new Error('Invalid Page ID.');
    }

    const supabase = getPageSupabase();
    const userId = getCurrentPageUserId();

    if (!supabase || !userId) {
        throw new Error('Login session unavailable.');
    }

    const { data, error } = await supabase.rpc(
        'get_page_follow_status',
        {
            p_page_id: pageId
        }
    );

    if (error) {
        console.error(
            '[Page Follow] Status RPC failed:',
            error
        );
        throw error;
    }

    if (
        !data ||
        data.success !== true ||
        typeof data.following !== 'boolean'
    ) {
        throw new Error(
            'Invalid Page Follow status response.'
        );
    }

    const followersCount = Number(data.followersCount);

    return {
        success: true,
        following: data.following,
        followersCount:
            Number.isSafeInteger(followersCount) &&
            followersCount >= 0
                ? followersCount
                : 0
    };
};

window.togglePageFollowStatus = async function (pageId) {
    if (!isValidPageUUID(pageId)) {
        throw new Error('Invalid Page ID.');
    }

    const supabase = getPageSupabase();
    const userId = getCurrentPageUserId();

    if (!supabase || !userId) {
        throw new Error('Login session unavailable.');
    }

    const { data: existing, error: readError } =
        await supabase
            .from('page_follows')
            .select('id')
            .eq('page_id', pageId)
            .eq('follower_id', userId)
            .maybeSingle();

    if (readError) {
        throw readError;
    }

    if (existing) {
        const { error: deleteError } = await supabase
            .from('page_follows')
            .delete()
            .eq('page_id', pageId)
            .eq('follower_id', userId);

        if (deleteError) {
            throw deleteError;
        }

        return {
            success: true,
            following: false
        };
    }

    const { error: insertError } = await supabase
        .from('page_follows')
        .insert({
            page_id: pageId,
            follower_id: userId
        });

    if (insertError) {
        throw insertError;
    }

    return {
        success: true,
        following: true
    };
};


/* ================================================================
 * FOLLOW BUTTON
 * ================================================================ */

function getPageFollowButton() {

    return firstPageElement([

        'pageFollowBtn',

        'btnPageFollow',

        'pageFollowButton',

        'followPageBtn',

        'page-follow-btn'

    ]) || document.querySelector(
        '[data-page-follow-button]'
    );
}


function setPageFollowButtonVisible(
    visible
) {

    const button =
        getPageFollowButton();

    if (!button) {
        return;
    }

    button.style.display =
        visible
            ? ''
            : 'none';
}


function renderPageFollowButton(
    page,
    state = PAGE_STATE.selectedPageFollowState
) {

    const button =
        getPageFollowButton();

    if (!button) {
        return;
    }

    const owner =
        userOwnsPage(page);

    if (!page) {

        setPageFollowButtonVisible(
            false
        );

        return;
    }

    /*
     * Page owner cannot follow own Page.
     */
    if (owner) {

        setPageFollowButtonVisible(
            false
        );

        return;
    }

    /*
     * If there is no established Page-follow
     * adapter, do not display a fake follow button.
     */
    const hasAdapter =
        !!getPageFollowToggleAdapter();

    if (!hasAdapter) {

        setPageFollowButtonVisible(
            false
        );

        return;
    }

    setPageFollowButtonVisible(
        true
    );

    button.disabled =
        !!PAGE_STATE.followLoading;

    button.setAttribute(
        'aria-pressed',
        state.following
            ? 'true'
            : 'false'
    );

    button.dataset.following =
        state.following
            ? 'true'
            : 'false';

    button.textContent =
        state.following
            ? 'Unfollow'
            : 'Follow';

    button.classList.toggle(
        'following',
        state.following
    );
}


/* ================================================================
 * FOLLOW STATUS NORMALIZER
 * ================================================================ */

function normalizePageFollowResult(
    result,
    page
) {

    const owner =
        userOwnsPage(page);

    if (!result) {

        return {
            following: false,
            owner,
            followersCount:
                normalizeCount(
                    page?.followers_count
                )
        };
    }

    if (
        typeof result === 'boolean'
    ) {

        return {
            following:
                result,

            owner,

            followersCount:
                normalizeCount(
                    page?.followers_count
                )
        };
    }

    const following =
        result.following ??
        result.isFollowing ??
        result.is_following ??
        false;

    const ownerFromResult =
        result.owner ??
        result.isOwner ??
        result.is_owner ??
        owner;

    const count =
        result.followers_count ??
        result.follower_count ??
        result.followersCount ??
        result.count ??
        page?.followers_count ??
        0;

    return {

        following:
            following === true,

        owner:
            ownerFromResult === true,

        followersCount:
            normalizeCount(count)
    };
}


/* ================================================================
 * REFRESH PAGE FOLLOW STATUS
 * ================================================================ */

async function refreshPageFollowStatus(
    page = PAGE_STATE.selectedPage
) {

    if (
        !page ||
        !isValidPageUUID(page.id)
    ) {

        PAGE_STATE.selectedPageFollowState = {
            following: false,
            owner: false,
            followersCount: 0
        };

        renderPageFollowButton(
            null
        );

        return PAGE_STATE.selectedPageFollowState;
    }

    const owner =
        userOwnsPage(page);

    if (owner) {

        PAGE_STATE.selectedPageFollowState = {

            following: false,

            owner: true,

            followersCount:
                normalizeCount(
                    page.followers_count
                )
        };

        renderPageFollowButton(
            page,
            PAGE_STATE.selectedPageFollowState
        );

        updatePageFollowerCounts(
            page,
            PAGE_STATE.selectedPageFollowState
                .followersCount
        );

        return PAGE_STATE.selectedPageFollowState;
    }

    const getter =
        getPageFollowStatusAdapter();

    if (!getter) {

        PAGE_STATE.selectedPageFollowState = {

            following: false,

            owner: false,

            followersCount:
                normalizeCount(
                    page.followers_count
                )
        };

        renderPageFollowButton(
            page,
            PAGE_STATE.selectedPageFollowState
        );

        updatePageFollowerCounts(
            page,
            PAGE_STATE.selectedPageFollowState
                .followersCount
        );

        return PAGE_STATE.selectedPageFollowState;
    }

    const requestId =
        ++PAGE_STATE.followRequestId;

    try {

        const result =
            await getter(
                page.id
            );

        if (
            requestId !==
            PAGE_STATE.followRequestId
        ) {

            return PAGE_STATE.selectedPageFollowState;
        }

        const normalized =
            normalizePageFollowResult(
                result,
                page
            );

        PAGE_STATE.selectedPageFollowState =
            normalized;

        /*
         * Keep local page count synchronized with the
         * authoritative adapter result.
         */
        if (
            Number.isFinite(
                normalized.followersCount
            )
        ) {

            page.followers_count =
                normalized.followersCount;
        }

        renderPageFollowButton(
            page,
            normalized
        );

        updatePageFollowerCounts(
            page,
            normalized.followersCount
        );

        return normalized;

    } catch (err) {

        pageWarn(
            'refreshPageFollowStatus failed:',
            err
        );

        renderPageFollowButton(
            page,
            PAGE_STATE.selectedPageFollowState
        );

        return PAGE_STATE.selectedPageFollowState;
    }
}


/* ================================================================
 * TOGGLE PAGE FOLLOW
 * ================================================================ */

async function togglePageFollow() {

    const page =
        PAGE_STATE.selectedPage;

    if (
        !page ||
        !isValidPageUUID(page.id)
    ) {

        return false;
    }

    const currentUserId =
        getCurrentPageUserId();

    if (!currentUserId) {

        pageToast(
            'Login ဝင်ထားရန်လိုအပ်ပါသည်။',
            'warning'
        );

        return false;
    }

    if (
        userOwnsPage(page)
    ) {

        return false;
    }

    const toggle =
        getPageFollowToggleAdapter();

    if (!toggle) {

        pageWarn(
            'Page follow adapter unavailable.'
        );

        return false;
    }

    if (
        PAGE_STATE.followLoading
    ) {

        return false;
    }

    const button =
        getPageFollowButton();

    const previousFollowing =
        PAGE_STATE.selectedPageFollowState
            .following;

    PAGE_STATE.followLoading =
        true;

    if (button) {

        button.disabled =
            true;

        button.setAttribute(
            'aria-busy',
            'true'
        );
    }

    try {

        /*
         * Adapter is responsible for server-side
         * authorization and actual follow/unfollow.
         */
        const result =
            await toggle(
                page.id,
                button
            );

        /*
         * Always refresh authoritative status after
         * a successful follow/unfollow operation.
         */
        if (result?.success === true) {
            await refreshPageFollowStatus(page);
        } else {
            const normalized = normalizePageFollowResult(
                result,
                page
            );

            PAGE_STATE.selectedPageFollowState = normalized;

            renderPageFollowButton(
                page,
                normalized
            );

            updatePageFollowerCounts(
                page,
                normalized.followersCount
            );
        }

        const finalFollowing =
            PAGE_STATE.selectedPageFollowState
                .following;

        pageToast(
            finalFollowing
                ? 'Page ကို Follow လုပ်ပြီးပါပြီ။'
                : 'Page ကို Unfollow လုပ်ပြီးပါပြီ။',
            'success'
        );

        return true;

    } catch (err) {

        pageError(
            'togglePageFollow failed:',
            err
        );

        /*
         * Restore previous visual state.
         */
        PAGE_STATE.selectedPageFollowState.following =
            previousFollowing;

        renderPageFollowButton(
            page,
            PAGE_STATE.selectedPageFollowState
        );

        pageToast(
            err?.message ||
            'Page Follow ပြောင်း၍ မရပါ။',
            'error'
        );

        return false;

    } finally {

        PAGE_STATE.followLoading =
            false;

        if (button) {

            button.disabled =
                false;

            button.removeAttribute(
                'aria-busy'
            );

            renderPageFollowButton(
                page,
                PAGE_STATE.selectedPageFollowState
            );
        }
    }
}


/* ================================================================
 * FOLLOWER COUNTS
 * ================================================================ */

function getPageFollowerCountElements() {

    const ids = [

        'pageFollowerCount',

        'pageFollowersCount',

        'pageFollowerCountText',

        'followersCountPage',

        'page-followers-count'

    ];

    const elements = [];

    ids.forEach(id => {

        const el =
            pageEl(id);

        if (
            el &&
            !elements.includes(el)
        ) {

            elements.push(el);
        }
    });

    document
        .querySelectorAll(
            '[data-page-followers-count]'
        )
        .forEach(el => {

            if (
                !elements.includes(el)
            ) {

                elements.push(el);
            }
        });

    return elements;
}


function updatePageFollowerCounts(
    page,
    count = null
) {

    const normalized =
        normalizeCount(
            count ??
            page?.followers_count ??
            0
        );

    if (page) {

        page.followers_count =
            normalized;
    }

    const elements =
        getPageFollowerCountElements();

    elements.forEach(el => {

        el.textContent =
            String(normalized);

        el.setAttribute(
            'data-count',
            String(normalized)
        );

        el.setAttribute(
            'aria-label',
            `${normalized} followers`
        );
    });
}


function updatePageFollowingCounts(
    page
) {

    const count =
        normalizeCount(
            page?.following_count
        );

    document
        .querySelectorAll(
            '[data-page-following-count]'
        )
        .forEach(el => {

            el.textContent =
                String(count);
        });
}


/* ================================================================
 * PAGE ACCESS UI
 * ================================================================ */

function updatePagePostAccessUI(
    page
) {

    const button =
        pageEl('btnPostPage');

    const warning =
        pageEl('pageBadgeWarning');

    const owner =
        userOwnsPage(page);

    const badge =
        hasFrontendPageBadge();

    if (button) {

        /*
         * Do not fight auth.js data-init-pending.
         *
         * We only enforce Page ownership here.
         */
        if (
            page &&
            owner
        ) {

            if (
                button.dataset.initPending !==
                'true'
            ) {

                button.disabled =
                    false;
            }

        } else {

            button.disabled =
                true;
        }
    }

    if (!warning) {
        return;
    }

    if (!page) {

        warning.style.display =
            'none';

        return;
    }

    if (!owner) {

        warning.textContent =
            'ဒီ Page မှာ Post တင်ခွင့်မရှိပါ။';

        warning.style.display =
            '';

        return;
    }

    /*
     * Do not hard-code upload/media limits here.
     * upload.js is authoritative for actual limits.
     */
    if (!badge) {

        warning.textContent =
            'Page Post တင်ရန် Active Page Badge လိုအပ်နိုင်ပါသည်။';

        warning.style.display =
            '';

        return;
    }

    warning.style.display =
        'none';
}


/* ================================================================
 * RENDER SELECTED PAGE
 * ================================================================ */

function renderSelectedPage(
    page
) {

    if (!page) {
        return;
    }

    setPageText(
        'pageName',
        page.page_name ||
        'Page'
    );

    setPageText(
        'pageUsername',
        page.page_url
            ? `@${page.page_url}`
            : ''
    );

    setPageText(
        'pageDescription',
        page.page_bio || ''
    );

    setPageImage(
        'pageAvatar',
        page.avatar_url
    );

    setPageImage(
        'pageCover',
        page.cover_url
    );

    updatePageFollowerCounts(
        page
    );

    updatePageFollowingCounts(
        page
    );

    updatePagePostAccessUI(
        page
    );

    renderPageFollowButton(
        page,
        PAGE_STATE.selectedPageFollowState
    );
}


/* ================================================================
 * RENDER PAGE SELECTOR
 * ================================================================ */

function renderPageSelector(
    pages = PAGE_STATE.pages
) {

    const container =
        pageEl('pageList') ||
        pageEl('myPageList') ||
        pageEl('pageSelector');

    if (!container) {
        return;
    }

    container.innerHTML =
        '';

    if (
        !Array.isArray(pages) ||
        pages.length === 0
    ) {

        const empty =
            document.createElement(
                'div'
            );

        empty.className =
            'page-empty-state';

        empty.textContent =
            'Page မရှိသေးပါ။';

        container.appendChild(
            empty
        );

        return;
    }

    const fragment =
        document.createDocumentFragment();

    pages.forEach(page => {

        const button =
            document.createElement(
                'button'
            );

        button.type =
            'button';

        button.className =
            'page-selector-item';

        if (
            PAGE_STATE.selectedPage &&
            PAGE_STATE.selectedPage.id ===
            page.id
        ) {

            button.classList.add(
                'active'
            );
        }

        const img =
            document.createElement(
                'img'
            );

        if (page.avatar_url) {

            img.src =
                page.avatar_url;
        }

        img.alt =
            page.page_name ||
            'Page';

        img.loading =
            'lazy';

        const text =
            document.createElement(
                'span'
            );

        text.textContent =
            page.page_name ||
            'Page';

        button.appendChild(
            img
        );

        button.appendChild(
            text
        );

        button.addEventListener(
            'click',
            () => {
                void selectPage(
                    page.id
                );
            }
        );

        fragment.appendChild(
            button
        );
    });

    container.appendChild(
        fragment
    );
}


/* ================================================================
 * LOAD OWNER PAGES
 * ================================================================ */

async function loadMyPages(
    force = false
) {

    const client =
        getPageSupabase();

    if (!client) {

        pageWarn(
            'Supabase client unavailable.'
        );

        return [];
    }

    if (
        !force &&
        Array.isArray(
            PAGE_STATE.pages
        ) &&
        PAGE_STATE.pages.length > 0
    ) {

        return PAGE_STATE.pages;
    }

    const userId =
        getCurrentPageUserId();

    if (!userId) {

        PAGE_STATE.pages =
            [];

        return [];
    }

    if (
        PAGE_STATE.loadingPages
    ) {

        return PAGE_STATE.pages;
    }

    PAGE_STATE.loadingPages =
        true;

    try {

        const {
            data,
            error
        } = await client
            .from('pages')
            .select(
                PAGE_COLUMNS
            )
            .eq(
                'owner_id',
                userId
            )
            .eq(
                'is_active',
                true
            )
            .order(
                'created_at',
                {
                    ascending: true
                }
            );

        if (error) {

            pageError(
                'loadMyPages failed:',
                error
            );

            PAGE_STATE.pages =
                [];

            return [];
        }

        const pages =
            Array.isArray(data)
                ? data
                    .map(
                        normalizePage
                    )
                    .filter(Boolean)
                : [];

        PAGE_STATE.pages =
            pages;

        return pages;

    } catch (err) {

        pageError(
            'loadMyPages exception:',
            err
        );

        PAGE_STATE.pages =
            [];

        return [];

    } finally {

        PAGE_STATE.loadingPages =
            false;
    }
}


/* ================================================================
 * LOAD PUBLIC PAGE
 * ================================================================ */

async function loadPageById(
    pageId
) {

    if (
        !isValidPageUUID(
            pageId
        )
    ) {

        return null;
    }

    const client =
        getPageSupabase();

    if (!client) {
        return null;
    }

    try {

        const {
            data,
            error
        } = await client
            .from('pages')
            .select(
                PAGE_COLUMNS
            )
            .eq(
                'id',
                pageId
            )
            .eq(
                'is_active',
                true
            )
            .maybeSingle();

        if (error) {

            pageError(
                'loadPageById failed:',
                error
            );

            return null;
        }

        return normalizePage(
            data
        );

    } catch (err) {

        pageError(
            'loadPageById exception:',
            err
        );

        return null;
    }
}


/* ================================================================
 * SELECT PAGE
 * ================================================================ */

async function selectPage(
    pageId
) {

    if (
        !isValidPageUUID(
            pageId
        )
    ) {

        pageWarn(
            'Invalid Page ID:',
            pageId
        );

        return null;
    }

    let page =
        PAGE_STATE.pages.find(
            item =>
                item?.id ===
                pageId
        ) || null;

    if (!page) {

        page =
            await loadPageById(
                pageId
            );
    }

    if (!page) {

        pageToast(
            'Page မတွေ့ပါ။',
            'warning'
        );

        return null;
    }

    if (
        page.is_active === false
    ) {

        pageToast(
            'ဒီ Page ကို လက်ရှိအသုံးပြု၍ မရပါ။',
            'warning'
        );

        return null;
    }

    PAGE_STATE.selectedPage =
        page;

    PAGE_STATE.selectedPageFollowState = {

        following: false,

        owner:
            userOwnsPage(page),

        followersCount:
            normalizeCount(
                page.followers_count
            )
    };

    renderPageSelector();

    renderSelectedPage(
        page
    );

    /*
     * Follow status is independent from feed loading.
     */
    void refreshPageFollowStatus(
        page
    );

    await loadPageFeed(
        page
    );

    return page;
}


/* ================================================================
 * LOAD PAGE FEED
 * ================================================================ */

async function loadPageFeed(
    page = PAGE_STATE.selectedPage
) {

    if (
        !page ||
        !isValidPageUUID(
            page.id
        )
    ) {

        renderPageFeedError(
            'Invalid Page.'
        );

        return [];
    }

    if (
        typeof window.fetchPageFeed !==
        'function'
    ) {

        pageError(
            'fetchPageFeed() unavailable.'
        );

        renderPageFeedError(
            'Page feed service မရနိုင်သေးပါ။'
        );

        return [];
    }

    const requestId =
        ++PAGE_STATE.feedRequestId;

    PAGE_STATE.loadingFeed =
        true;

    try {

        const result =
            await window.fetchPageFeed(
                page.id,
                PAGE_FEED_LIMIT,
                0
            );

        if (
            requestId !==
            PAGE_STATE.feedRequestId
        ) {

            return [];
        }

        if (
            result === null
        ) {

            renderPageFeedError(
                'Page posts မရနိုင်ပါ။'
            );

            return [];
        }

        const posts =
            Array.isArray(result)
                ? result
                : Array.isArray(
                    result?.posts
                )
                    ? result.posts
                    : [];

        renderPageFeed(
            posts
        );

        return posts;

    } catch (err) {

        if (
            requestId !==
            PAGE_STATE.feedRequestId
        ) {

            return [];
        }

        pageError(
            'loadPageFeed failed:',
            err
        );

        renderPageFeedError(
            'Page feed loading failed.'
        );

        return [];

    } finally {

        if (
            requestId ===
            PAGE_STATE.feedRequestId
        ) {

            PAGE_STATE.loadingFeed =
                false;
        }
    }
}


/* ================================================================
 * PAGE FEED CONTAINER
 * ================================================================ */

function getPageFeedContainer() {

    return (

        pageEl('newsFeedPage') ||

        pageEl('pageFeed') ||

        pageEl('pagePosts') ||

        pageEl('pageFeedContainer')
    );
}


/* ================================================================
 * PAGE OWNER PIN
 * ================================================================ */

function addPageOwnerPinButton(
    post,
    postElement,
    page = PAGE_STATE.selectedPage
) {
    if (
        !post ||
        !postElement ||
        !page ||
        !userOwnsPage(page) ||
        post.post_type !== 'page' ||
        post.page_id !== page.id
    ) {
        return;
    }

    const header = postElement.querySelector('.post-header');

    if (!header) return;

    let actions = header.querySelector('.post-admin-actions');

    if (!actions) {
        actions = document.createElement('div');
        actions.className = 'post-admin-actions';
        actions.style.cssText =
            'position:absolute;top:0;right:0;' +
            'display:flex;gap:6px;z-index:5;flex-shrink:0;';

        header.appendChild(actions);
    }

    // Admin Pin ရှိပြီးသားဆိုရင် ထပ်မထည့်ပါ။
    const existingAdminPin = Array.from(
        actions.querySelectorAll('button')
    ).some(button =>
        /pin post|unpin post/i.test(button.title)
    );

    if (existingAdminPin) return;

    const pinButton = document.createElement('button');
    pinButton.type = 'button';
    pinButton.dataset.pageOwnerPin = 'true';
    pinButton.style.cssText =
        'background:none;border:none;cursor:pointer;' +
        'font-size:14px;color:#555;padding:2px;';

    function updateLabel(isPinned) {
        pinButton.textContent = isPinned ? '📌' : '📍';
        pinButton.title = isPinned ? 'Unpin Page Post' : 'Pin Page Post';
        pinButton.setAttribute(
            'aria-label',
            pinButton.title
        );
    }

    updateLabel(post.is_pinned === true);

    pinButton.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();

        if (pinButton.dataset.pending === 'true') return;

        const client = getPageSupabase();

        if (!client) {
            pageToast('Database မချိတ်ဆက်နိုင်ပါ။', 'error');
            return;
        }

        pinButton.dataset.pending = 'true';
        pinButton.disabled = true;

        try {
            const { data, error } = await client.rpc(
                'page_owner_toggle_pin',
                {
                    p_post_id: post.id
                }
            );

            if (error) throw error;

            if (!data || data.success !== true) {
                throw new Error(
                    data?.error || 'Pin ပြုလုပ်၍ မရပါ။'
                );
            }

            pageToast(
                data.new_state
                    ? '📌 Page Post ကို Pin လုပ်ပြီးပါပြီ။'
                    : 'Page Post ကို Unpin လုပ်ပြီးပါပြီ။',
                'success'
            );

            // Database မှ ပြန်ယူပြီး Pinned Post ကို အပေါ်ဆုံးပြပါ။
            await loadPageFeed(page);

        } catch (error) {
            pageError('Page Owner Pin failed:', error);
            pageToast(
                error?.message || 'Pin ပြုလုပ်၍ မရပါ။',
                'error'
            );
        } finally {
            if (pinButton.isConnected) {
                delete pinButton.dataset.pending;
                pinButton.disabled = false;
            }
        }
    });

    actions.appendChild(pinButton);
}


function addPageImageCaptions(post, postElement) {
    if (
        !post ||
        post.post_type !== 'page' ||
        !postElement ||
        !Array.isArray(post.image_captions) ||
        !Array.isArray(post.media_urls)
    ) {
        return;
    }

    const mediaContainer = postElement.querySelector(
        '.post-media-container'
    );

    if (!mediaContainer) return;

    const imageWrappers = Array.from(
        mediaContainer.children
    );

    imageWrappers.forEach((imageWrapper, index) => {
        const caption = post.image_captions[index];

        if (
            typeof caption !== 'string' ||
            !caption.trim()
        ) {
            return;
        }

        const image = imageWrapper.querySelector('img');
        if (!image) return;

        imageWrapper.style.display = 'flex';
        imageWrapper.style.flexDirection = 'column';
        imageWrapper.style.alignItems = 'stretch';
        imageWrapper.style.overflow = 'visible';

        const captionBox = document.createElement('div');
        captionBox.className = 'page-image-caption';
        captionBox.style.cssText =
            'padding:8px 9px;background:#fff;' +
            'color:#333;font-size:13px;line-height:1.6;' +
            'overflow-wrap:anywhere;white-space:pre-wrap;';

        const captionText = document.createElement('div');
        captionText.textContent = caption;
        captionText.style.maxHeight = '4.8em';
        captionText.style.overflow = 'hidden';

        const toggleButton = document.createElement('button');
        toggleButton.type = 'button';
        toggleButton.textContent = 'See more';
        toggleButton.style.cssText =
            'display:block;margin-top:4px;padding:0;' +
            'border:0;background:transparent;color:#1877f2;' +
            'font-size:12px;font-weight:600;cursor:pointer;';

        let expanded = false;

        toggleButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();

            expanded = !expanded;

            captionText.style.maxHeight =
                expanded ? 'none' : '4.8em';

            toggleButton.textContent =
                expanded ? 'See less' : 'See more';
        });

        captionBox.appendChild(captionText);
        captionBox.appendChild(toggleButton);
        imageWrapper.appendChild(captionBox);
    });
}

/* ================================================================
 * RENDER PAGE FEED
 * ================================================================ */

function renderPageFeed(
    posts = []
) {

    const container =
        getPageFeedContainer();

    if (!container) {

        pageWarn(
            'Page feed container not found.'
        );

        return;
    }

    container.innerHTML =
        '';

    if (
        !Array.isArray(posts) ||
        posts.length === 0
    ) {

        const empty =
            document.createElement(
                'div'
            );

        empty.className =
            'page-feed-empty';

        empty.textContent =
            'ဒီ Page မှာ Post မရှိသေးပါ။';

        container.appendChild(
            empty
        );

        return;
    }

    if (
        typeof window.createPostElement !==
        'function'
    ) {

        renderPageFeedError(
            'Post renderer မရနိုင်သေးပါ။'
        );

        return;
    }

    const fragment =
        document.createDocumentFragment();

    posts.forEach(post => {

        try {

            const element =
                window.createPostElement(
                    post
                );

    

         if (
    element instanceof
    HTMLElement
) {
    addPageImageCaptions(
        post,
        element
    );

    addPageOwnerPinButton(
        post,
        element,
        PAGE_STATE.selectedPage
    );

    fragment.appendChild(
        element
    );
}   
        } catch (err) {

            pageError(
                'createPostElement failed:',
                err,
                post
            );
        }
    });

    container.appendChild(
        fragment
    );
}


/* ================================================================
 * PAGE FEED ERROR
 * ================================================================ */

function renderPageFeedError(
    message =
        'Page feed loading failed.'
) {

    const container =
        getPageFeedContainer();

    if (!container) {
        return;
    }

    container.innerHTML =
        '';

    const error =
        document.createElement(
            'div'
        );

    error.className =
        'page-feed-error';

    error.textContent =
        message;

    container.appendChild(
        error
    );
}


/* ================================================================
 * CREATE PAGE
 * ================================================================ */

async function createPage() {

    const client =
        getPageSupabase();

    if (!client) {

        pageToast(
            'Supabase client unavailable.',
            'error'
        );

        return null;
    }

    if (
        PAGE_STATE.creatingPage
    ) {

        return null;
    }

    const userId =
        getCurrentPageUserId();

    if (!userId) {

        pageToast(
            'Login ဝင်ထားရန်လိုအပ်ပါသည်။',
            'warning'
        );

        return null;
    }

    const nameInput =
        pageEl(
            'createPageName'
        );

    const bioInput =
        pageEl(
            'createPageBio'
        );

    const name =
        String(
            nameInput?.value || ''
        ).trim();

    const bio =
        String(
            bioInput?.value || ''
        ).trim();

    if (!name) {

        pageToast(
            'Page Name ဖြည့်ပါ။',
            'warning'
        );

        nameInput?.focus();

        return null;
    }

    if (
        name.length >
        PAGE_NAME_MAX
    ) {

        pageToast(
            `Page Name သည် ${PAGE_NAME_MAX} characters ထက် မကျော်ရပါ။`,
            'warning'
        );

        return null;
    }

    if (
        bio.length >
        PAGE_BIO_MAX
    ) {

        pageToast(
            `Page Bio သည် ${PAGE_BIO_MAX} characters ထက် မကျော်ရပါ။`,
            'warning'
        );

        return null;
    }

    PAGE_STATE.creatingPage =
        true;

    const button =
        pageEl(
            'btnCreatePage'
        );

    const status =
        pageEl(
            'createPageStatus'
        );

    try {

        setButtonBusy(
            button,
            true,
            button?.dataset.busyLabel ||
            '⏳ Creating...'
        );

        if (status) {

            status.textContent =
                'Page ဖန်တီးနေပါသည်...';

            status.setAttribute(
                'aria-busy',
                'true'
            );
        }

        /*
         * CANONICAL CONTRACT
         *
         * create_page(
         *   p_page_name,
         *   p_page_bio,
         *   p_avatar_url,
         *   p_cover_url
         * )
         *
         * DB generates page_url.
         */
        const {
            data,
            error
        } = await client.rpc(
            'create_page',
            {

                p_page_name:
                    name,

                p_page_bio:
                    bio || null,

                p_avatar_url:
                    null,

                p_cover_url:
                    null
            }
        );

        if (error) {

            throw error;
        }

        const created =
            Array.isArray(data)
                ? data[0]
                : data;

        const createdPage =
            normalizePage(
                created
            );

        if (
            !createdPage
        ) {

            throw new Error(
                'PAGE_CREATE_RETURN_INVALID'
            );
        }

        /*
         * Reload canonical DB row so DB-generated
         * page_url and other fields are authoritative.
         */
        const freshPage =
            await loadPageById(
                createdPage.id
            );

        const page =
            freshPage ||
            createdPage;

        PAGE_STATE.pages = [

            ...PAGE_STATE.pages.filter(
                item =>
                    item.id !==
                    page.id
            ),

            page
        ];

        PAGE_STATE.selectedPage =
            page;

        PAGE_STATE.selectedPageFollowState = {

            following: false,

            owner: true,

            followersCount:
                normalizeCount(
                    page.followers_count
                )
        };

        renderPageSelector();

        renderSelectedPage(
            page
        );

        setCreatePageCardVisible(
            false
        );

        if (nameInput) {
            nameInput.value =
                '';
        }

        if (bioInput) {
            bioInput.value =
                '';
        }

        if (status) {

            status.textContent =
                '✓ Page ဖန်တီးပြီးပါပြီ။';

            status.removeAttribute(
                'aria-busy'
            );
        }

        pageToast(
            'Page ဖန်တီးပြီးပါပြီ။',
            'success'
        );

        await loadPageFeed(
            page
        );

        return page;

    } catch (err) {

        pageError(
            'createPage failed:',
            err
        );

        if (status) {

            status.textContent =
                err?.message ||
                'Page ဖန်တီး၍ မရပါ။';

            status.removeAttribute(
                'aria-busy'
            );
        }

        pageToast(
            err?.message ||
            'Page ဖန်တီး၍ မရပါ။',
            'error'
        );

        return null;

    } finally {

        PAGE_STATE.creatingPage =
            false;

        if (button) {

            restoreButton(
                button
            );
        }
    }
}


/* ================================================================
 * SHARED PAGE IMAGE UPLOAD
 * ================================================================ */

async function uploadPageImage(
    file,
    field
) {

    const page =
        PAGE_STATE.selectedPage;

    if (
        !page ||
        !isValidPageUUID(page.id)
    ) {

        pageToast(
            'Page ကို အရင်ရွေးပါ။',
            'warning'
        );

        return null;
    }

    if (
        !userCanManagePage(page)
    ) {

        pageToast(
            'ဒီ Page ကို ပြင်ဆင်ခွင့်မရှိပါ။',
            'error'
        );

        return null;
    }

    if (!file) {
        return null;
    }

    if (
        field !== 'avatar_url' &&
        field !== 'cover_url'
    ) {

        pageWarn(
            'Unsupported Page image field:',
            field
        );

        return null;
    }

    if (
        typeof window.uploadImage !==
        'function'
    ) {

        pageError(
            'uploadImage() unavailable.'
        );

        pageToast(
            'Upload engine မရနိုင်ပါ။',
            'error'
        );

        return null;
    }

    const client =
        getPageSupabase();

    if (!client) {

        pageToast(
            'Supabase client unavailable.',
            'error'
        );

        return null;
    }

    if (
        PAGE_STATE.uploadingImage
    ) {

        return null;
    }

    PAGE_STATE.uploadingImage =
        true;

    try {

        /*
         * Shared upload.js.
         *
         * Page avatar/cover use the same image policy
         * as normal post images.
         */
        const uploadResult =
            await window.uploadImage(
                file,
                1,
                0,
                {
                    action:
                        'postImage'
                }
            );

        const url =
            extractUploadedUrl(
                uploadResult
            );

        if (!url) {

            throw new Error(
                'PAGE_IMAGE_UPLOAD_NO_URL'
            );
        }

        /*
         * Owner guard is repeated at DB level.
         */
        const {
            error
        } = await client
            .from('pages')
            .update({

                [field]:
                    url,

                updated_at:
                    new Date().toISOString()

            })
            .eq(
                'id',
                page.id
            )
            .eq(
                'owner_id',
                page.owner_id
            );

        if (error) {

            throw error;
        }

        const updatedPage = {

            ...page,

            [field]:
                url,

            updated_at:
                new Date().toISOString()
        };

        PAGE_STATE.selectedPage =
            updatedPage;

        PAGE_STATE.pages =
            PAGE_STATE.pages.map(
                item =>
                    item.id === page.id
                        ? updatedPage
                        : item
            );

        renderPageSelector();

        renderSelectedPage(
            updatedPage
        );

        pageToast(

            field === 'avatar_url'
                ? 'Page Avatar ပြောင်းပြီးပါပြီ။'
                : 'Page Cover ပြောင်းပြီးပါပြီ။',

            'success'
        );

        return url;

    } catch (err) {

        pageError(
            'uploadPageImage failed:',
            err
        );

        pageToast(
            err?.message ||
            'Page image upload မအောင်မြင်ပါ။',
            'error'
        );

        return null;

    } finally {

        PAGE_STATE.uploadingImage =
            false;
    }
}


/* ================================================================
 * PAGE AVATAR
 * ================================================================ */

async function uploadPageAvatar(
    file
) {

    return uploadPageImage(
        file,
        'avatar_url'
    );
}


/* ================================================================
 * PAGE COVER
 * ================================================================ */

async function uploadPageCover(
    file
) {

    return uploadPageImage(
        file,
        'cover_url'
    );
}


/* ================================================================
 * PAGE UPLOAD HANDLER
 *
 * user.html:
 *   #avatarInPage
 *   #coverInPage
 *
 * No inline onchange.
 * ================================================================ */

async function doPageUpload(
    input,
    type
) {

    const file =
        input?.files?.[0] ||
        null;

    if (!file) {
        return null;
    }

    const normalizedType =
        String(
            type || ''
        )
            .trim()
            .toLowerCase();

    try {

        if (
            normalizedType ===
            'avatar'
        ) {

            return await uploadPageAvatar(
                file
            );
        }

        if (
            normalizedType ===
            'cover'
        ) {

            return await uploadPageCover(
                file
            );
        }

        pageWarn(
            'Unsupported Page upload type:',
            type
        );

        return null;

    } finally {

        try {
            input.value = '';
        } catch (_) {}
    }
}


/* ================================================================
 * PAGE MEDIA PREVIEW
 *
 * user.html:
 *
 * #mediaInputPage
 * data-preview-target="mediaPreviewBoxPage"
 *
 * upload.js owns actual preview state.
 * ================================================================ */

function handlePageMediaPreview(
    input
) {

    if (
        !input ||
        !input.files
    ) {

        return;
    }

    const files =
        Array.from(
            input.files
        );

    if (!files.length) {

        setPageMediaPreviewVisible(
            false
        );

        return;
    }

    if (
        typeof window.previewMedia !==
        'function'
    ) {

        pageWarn(
            'previewMedia() unavailable.'
        );

        return;
    }

    const previewTarget =
        input.dataset.previewTarget ||
        'mediaPreviewBoxPage';

    try {

        /*
         * Current upload.js contract.
         *
         * previewMedia() must render local preview
         * synchronously and perform validation in
         * the background.
         */
        window.previewMedia(
            input,
            previewTarget
        );

        setPageMediaPreviewVisible(
            true
        );

    } catch (err) {

        pageError(
            'Page media preview failed:',
            err
        );

        /*
         * Compatibility fallback for builds where
         * previewMedia(FileList) is the public signature.
         */
        try {

            window.previewMedia(
                input.files,
                previewTarget
            );

            setPageMediaPreviewVisible(
                true
            );

        } catch (innerErr) {

            pageError(
                'Page media preview fallback failed:',
                innerErr
            );

            setPageMediaPreviewVisible(
                false
            );
        }
    }
}


/* ================================================================
 * CREATE PAGE POST
 * ================================================================ */

async function handleCreatePagePost() {

    const page =
        PAGE_STATE.selectedPage;

    if (
        !page ||
        !isValidPageUUID(page.id)
    ) {

        pageToast(
            'Page ကို အရင်ရွေးပါ။',
            'warning'
        );

        return false;
    }

    if (
        !userCanManagePage(page)
    ) {

        pageToast(
            'ဒီ Page မှာ Post တင်ခွင့်မရှိပါ။',
            'error'
        );

        return false;
    }

    if (
        typeof window.createNewPost !==
        'function'
    ) {

        pageError(
            'createNewPost() unavailable.'
        );

        pageToast(
            'Post engine မရနိုင်သေးပါ။',
            'error'
        );

        return false;
    }

    const contentInput =
        pageEl(
            'pagePostContent'
        );

    const content =
        String(
            contentInput?.value || ''
        ).trim();

    if (
        content.length >
        PAGE_POST_MAX
    ) {

        pageToast(
            `Post စာသားသည် ${PAGE_POST_MAX} characters ထက် မကျော်ရပါ။`,
            'warning'
        );

        contentInput?.focus();

        return false;
    }

    let selectedFiles = [];

    try {

        if (
            typeof window.getSelectedFiles ===
            'function'
        ) {

            const files =
                window.getSelectedFiles();

            if (
                Array.isArray(files)
            ) {

                selectedFiles =
                    files.filter(Boolean);
            }
        }

    } catch (err) {

        pageWarn(
            'getSelectedFiles() failed:',
            err
        );
    }

    /*
     * Fallback only.
     * UploadState itself remains owned by upload.js.
     */
    if (
        selectedFiles.length === 0 &&
        Array.isArray(
            window.UploadState?.selectedFiles
        )
    ) {

        selectedFiles =
            window.UploadState.selectedFiles
                .filter(Boolean);
    }

    if (
        !content &&
        selectedFiles.length === 0
    ) {

        pageToast(
            'Post စာသား သို့မဟုတ် Media တစ်ခုခု ထည့်ပါ။',
            'warning'
        );

        return false;
    }

    const button =
        pageEl(
            'btnPostPage'
        );

    if (
        button?.disabled
    ) {

        return false;
    }

    const originalLabel =
        rememberButtonLabel(
            button
        );

    try {

        if (button) {

            button.disabled =
                true;

            button.setAttribute(
                'aria-busy',
                'true'
            );

            button.textContent =
                button.dataset.busyLabel ||
                '⏳ Posting...';
        }

        /*
         * CANONICAL POST ENGINE.
         *
         * upload.js owns:
         *   - UploadState
         *   - preview validation
         *   - upload
         *   - RPC
         *   - successful media cleanup
         */
        const result =
            await window.createNewPost(
                content,
                'page',
                page.id
            );

        if (
            !result ||
            result.success !== true
        ) {

            throw new Error(
                result?.error ||
                'PAGE_POST_FAILED'
            );
        }

        /*
         * Do NOT call cleanupMediaPreviews().
         * upload.js owns successful cleanup.
         */
        if (contentInput) {

            contentInput.value =
                '';
        }

        if (button) {

            button.textContent =
                '✓ Posted';
        }

        pageToast(
            'Page Post တင်ပြီးပါပြီ။',
            'success'
        );

        await loadPageFeed(
            page
        );

        return true;

    } catch (err) {

        pageError(
            'handleCreatePagePost failed:',
            err
        );

        if (button) {

            button.textContent =
                '✕ Failed';
        }

        pageToast(
            err?.message ||
            'Page Post တင်၍ မရပါ။',
            'error'
        );

        return false;

    } finally {

        if (button) {

            setTimeout(
                () => {

                    /*
                     * Do not reset a button that is
                     * currently being used by a newer
                     * action.
                     */
                    if (
                        !button.matches(
                            ':disabled'
                        )
                    ) {

                        button.textContent =
                            originalLabel ||
                            'Post';

                        updatePagePostAccessUI(
                            PAGE_STATE.selectedPage
                        );
                    }

                },
                1000
            );

            button.disabled =
                false;

            button.removeAttribute(
                'aria-busy'
            );
        }
    }
}


/* ================================================================
 * SEARCH ACTIVE PAGES
 * ================================================================ */

function escapePageSearchValue(
    value
) {

    return String(
        value || ''
    )
        .replace(
            /\\/g,
            '\\\\'
        )
        .replace(
            /%/g,
            '\\%'
        )
        .replace(
            /_/g,
            '\\_'
        )
        .replace(
            /,/g,
            '\\,'
        );
}


async function searchPages(
    keyword
) {

    const query =
        String(
            keyword || ''
        ).trim();

    const client =
        getPageSupabase();

    if (!client) {
        return [];
    }

    if (
        query.length < 2
    ) {

        renderPageSearchResults(
            []
        );

        return [];
    }

    const requestId =
        ++PAGE_STATE.searchRequestId;

    try {

        const escaped =
            escapePageSearchValue(
                query
            );

        const {
            data,
            error
        } = await client
            .from('pages')
            .select(
                PAGE_COLUMNS
            )
            .eq(
                'is_active',
                true
            )
            .or(
                `page_name.ilike.%${escaped}%,page_url.ilike.%${escaped}%`
            )
            .order(
                'page_name',
                {
                    ascending: true
                }
            )
            .limit(
                PAGE_SEARCH_LIMIT
            );

        if (
            requestId !==
            PAGE_STATE.searchRequestId
        ) {

            return [];
        }

        if (error) {

            pageError(
                'searchPages failed:',
                error
            );

            renderPageSearchResults(
                []
            );

            return [];
        }

        const pages =
            Array.isArray(data)
                ? data
                    .map(
                        normalizePage
                    )
                    .filter(
                        page =>
                            page &&
                            page.is_active !== false
                    )
                : [];

        renderPageSearchResults(
            pages
        );

        return pages;

    } catch (err) {

        if (
            requestId !==
            PAGE_STATE.searchRequestId
        ) {

            return [];
        }

        pageError(
            'searchPages exception:',
            err
        );

        renderPageSearchResults(
            []
        );

        return [];
    }
}


/* ================================================================
 * SEARCH SCHEDULER
 * ================================================================ */

function schedulePageSearch(
    value
) {

    clearTimeout(
        PAGE_STATE.searchTimer
    );

    PAGE_STATE.searchTimer =
        setTimeout(
            () => {
                void searchPages(
                    value
                );
            },
            PAGE_SEARCH_DEBOUNCE
        );
}


/* ================================================================
 * SEARCH RESULTS
 * ================================================================ */

function renderPageSearchResults(
    pages = []
) {

    const container =
        pageEl(
            'searchResults'
        );

    if (!container) {
        return;
    }

    container.innerHTML =
        '';

    if (
        !Array.isArray(pages) ||
        pages.length === 0
    ) {

        return;
    }

    const fragment =
        document.createDocumentFragment();

    pages.forEach(page => {

        const button =
            document.createElement(
                'button'
            );

        button.type =
            'button';

        button.className =
            'page-search-result';

        const img =
            document.createElement(
                'img'
            );

        if (page.avatar_url) {

            img.src =
                page.avatar_url;
        }

        img.alt =
            page.page_name ||
            'Page';

        img.loading =
            'lazy';

        const text =
            document.createElement(
                'span'
            );

        text.textContent =
            page.page_name ||
            page.page_url ||
            'Page';

        button.appendChild(
            img
        );

        button.appendChild(
            text
        );

        button.addEventListener(
    'click',
    async () => {

        clearTimeout(PAGE_STATE.searchTimer);
        PAGE_STATE.searchTimer = null;

        // လက်ရှိ Search request အဟောင်းများကို ပယ်ဖျက်ရန်
        PAGE_STATE.searchRequestId++;

        const searchInput = pageEl('searchInput');

        if (searchInput) {
            searchInput.value = '';
        }

        renderPageSearchResults([]);

        await selectPage(page.id);
    }
);
        

        fragment.appendChild(
            button
        );
    });

    container.appendChild(
        fragment
    );
}


/* ================================================================
 * INITIALIZE PAGE MODULE
 * ================================================================ */

async function initializePageModule() {

    const userId =
        getCurrentPageUserId();

    if (!userId) {

        PAGE_STATE.initializedUserId =
            null;

        PAGE_STATE.pages =
            [];

        PAGE_STATE.selectedPage =
            null;

        PAGE_STATE.selectedPageFollowState = {

            following: false,

            owner: false,

            followersCount: 0
        };

        setCreatePageCardVisible(
            false
        );

        setPageFollowButtonVisible(
            false
        );

        return;
    }

    if (
        PAGE_STATE.initializing
    ) {

        return;
    }

    if (
        PAGE_STATE.initializedUserId ===
        userId &&
        PAGE_STATE.pages.length > 0
    ) {

        renderPageSelector();

        renderSelectedPage(
            PAGE_STATE.selectedPage
        );

        void refreshPageFollowStatus(
            PAGE_STATE.selectedPage
        );

        return;
    }

    PAGE_STATE.initializing =
        true;

    try {

        PAGE_STATE.initializedUserId =
            userId;

        PAGE_STATE.selectedPage =
            null;

        const pages =
            await loadMyPages(
                true
            );

        renderPageSelector(
            pages
        );

        /*
         * No Page:
         * show Create Page card.
         *
         * Existing Page:
         * hide Create Page card.
         */
        setCreatePageCardVisible(
            pages.length === 0
        );

        if (
            pages.length > 0
        ) {

            await selectPage(
                pages[0].id
            );

        } else {

            updatePagePostAccessUI(
                null
            );

            setPageFollowButtonVisible(
                false
            );
        }

    } catch (err) {

        pageError(
            'initializePageModule failed:',
            err
        );

    } finally {

        PAGE_STATE.initializing =
            false;
    }
}


/* ================================================================
 * EVENT — PAGE SEARCH
 * ================================================================ */

function bindPageSearchEvents() {

    const searchInput =
        pageEl(
            'searchInput'
        );

    if (
        !searchInput ||
        searchInput.dataset.pageSearchBound ===
        'true'
    ) {

        return;
    }

    searchInput.addEventListener(
        'input',
        event => {

            schedulePageSearch(
                event.target.value
            );
        }
    );

    searchInput.dataset.pageSearchBound =
        'true';
}


/* ================================================================
 * EVENT — CREATE PAGE
 * ================================================================ */

function bindCreatePageEvent() {

    const button =
        pageEl(
            'btnCreatePage'
        );

    if (
        !button ||
        button.dataset.pageCreateBound ===
        'true'
    ) {

        return;
    }

    rememberButtonLabel(
        button
    );

    button.addEventListener(
        'click',
        event => {

            event.preventDefault();
            event.stopPropagation();

            void createPage();
        }
    );

    button.dataset.pageCreateBound =
        'true';
}


/* ================================================================
 * EVENT — PAGE POST
 * ================================================================ */

function bindPagePostEvent() {

    const button =
        pageEl(
            'btnPostPage'
        );

    if (
        !button ||
        button.dataset.pagePostBound ===
        'true'
    ) {

        return;
    }

    rememberButtonLabel(
        button
    );

    button.addEventListener(
        'click',
        event => {

            event.preventDefault();
            event.stopPropagation();

            void handleCreatePagePost();
        }
    );

    button.dataset.pagePostBound =
        'true';
}


/* ================================================================
 * EVENT — PAGE AVATAR
 * ================================================================ */

function bindPageAvatarUpload() {

    const input =
        pageEl(
            'avatarInPage'
        ) ||
        document.querySelector(
            '[data-upload-type="avatar"][data-page-upload-type]'
        );

    if (
        !input ||
        input.dataset.pageAvatarBound ===
        'true'
    ) {

        return;
    }

    input.addEventListener(
        'change',
        event => {

            void doPageUpload(
                event.target,
                'avatar'
            );
        }
    );

    input.dataset.pageAvatarBound =
        'true';
}


/* ================================================================
 * EVENT — PAGE COVER
 * ================================================================ */

function bindPageCoverUpload() {

    const input =
        pageEl(
            'coverInPage'
        ) ||
        document.querySelector(
            '[data-upload-type="cover"][data-page-upload-type]'
        );

    if (
        !input ||
        input.dataset.pageCoverBound ===
        'true'
    ) {

        return;
    }

    input.addEventListener(
        'change',
        event => {

            void doPageUpload(
                event.target,
                'cover'
            );
        }
    );

    input.dataset.pageCoverBound =
        'true';
}


/* ================================================================
 * EVENT — PAGE MEDIA PREVIEW
 * ================================================================ */

function bindPageMediaPreview() {
    // upload.js က mediaInputPage change event
    // နဲ့ Preview ကို တစ်နေရာတည်းမှာ ကိုင်တွယ်သည်။
    // Duplicate event binding မလုပ်တော့ပါ။
    return;
}


/* ================================================================
 * EVENT — PAGE FOLLOW
 * ================================================================ */

function bindPageFollowEvent() {

    const button =
        getPageFollowButton();

    if (
        !button ||
        button.dataset.pageFollowBound ===
        'true'
    ) {

        return;
    }

    button.addEventListener(
        'click',
        event => {

            event.preventDefault();
            event.stopPropagation();

            void togglePageFollow();
        }
    );

    button.dataset.pageFollowBound =
        'true';
}


/* ================================================================
 * EVENT — PAGE STATE CHANGES
 * ================================================================ */

function bindPageStateEvents() {

    if (
        document.documentElement
            .dataset.pageStateBound ===
        'true'
    ) {

        return;
    }

    /*
     * If a future/canonical Page-follow module dispatches
     * this event, refresh the UI from its payload.
     */
    window.addEventListener(
        'pageFollowStatusChanged',
        event => {

            const detail =
                event.detail || {};

            const page =
                PAGE_STATE.selectedPage;

            if (
                !page ||
                (
                    detail.pageId &&
                    detail.pageId !==
                    page.id
                )
            ) {

                return;
            }

            if (
                typeof detail.following ===
                'boolean'
            ) {

                PAGE_STATE.selectedPageFollowState
                    .following =
                    detail.following;
            }

            if (
                detail.followersCount != null
            ) {

                PAGE_STATE.selectedPageFollowState
                    .followersCount =
                    normalizeCount(
                        detail.followersCount
                    );

                page.followers_count =
                    PAGE_STATE.selectedPageFollowState
                        .followersCount;
            }

            renderPageFollowButton(
                page,
                PAGE_STATE.selectedPageFollowState
            );

            updatePageFollowerCounts(
                page,
                PAGE_STATE.selectedPageFollowState
                    .followersCount
            );
        }
    );

    document.documentElement
        .dataset.pageStateBound =
        'true';
}


/* ================================================================
 * BIND ALL EVENTS
 * ================================================================ */

function bindPageEvents() {

    try {

        bindPageSearchEvents();

        bindCreatePageEvent();

        bindPagePostEvent();

        bindPageAvatarUpload();

        bindPageCoverUpload();

        bindPageMediaPreview();

        bindPageFollowEvent();

        bindPageStateEvents();

        PAGE_STATE.eventsBound =
            true;

    } catch (err) {

        pageError(
            'bindPageEvents failed:',
            err
        );
    }
}


/* ================================================================
 * PUBLIC API
 * ================================================================ */

window.PAGE_STATE =
    PAGE_STATE;

window.loadMyPages =
    loadMyPages;

window.loadPageById =
    loadPageById;

window.selectPage =
    selectPage;

/* ================================================================
 * OPEN PAGE FROM FEED ATTRIBUTION
 * ================================================================ */

window.openPageProfile = async function (pageId) {

    if (!isValidPageUUID(pageId)) {
        pageWarn('Invalid Page ID:', pageId);
        return;
    }

    try {
        const page = await selectPage(pageId);

        if (!page) {
            return;
        }

        if (typeof window.showTab === 'function') {
            window.showTab('pageTab');
        }

    } catch (error) {
        console.error(
            'Failed to open Page from Feed:',
            error
        );
    }
};

window.loadPageFeed =
    loadPageFeed;

window.renderPageFeed =
    renderPageFeed;

window.createPage =
    createPage;

window.uploadPageImage =
    uploadPageImage;

window.uploadPageAvatar =
    uploadPageAvatar;

window.uploadPageCover =
    uploadPageCover;

window.handlePageMediaPreview =
    handlePageMediaPreview;

window.handleCreatePagePost =
    handleCreatePagePost;

window.searchPages =
    searchPages;

window.schedulePageSearch =
    schedulePageSearch;

window.renderPageSearchResults =
    renderPageSearchResults;

window.renderSelectedPage =
    renderSelectedPage;

window.doPageUpload =
    doPageUpload;

window.togglePageFollow =
    togglePageFollow;

window.refreshPageFollowStatus =
    refreshPageFollowStatus;

window.updatePageFollowerCounts =
    updatePageFollowerCounts;


/* ================================================================
 * DOM READY
 * ================================================================ */

function ensurePageEventsBound() {

    bindPageEvents();
}


if (
    document.readyState ===
    'loading'
) {

    document.addEventListener(
        'DOMContentLoaded',
        ensurePageEventsBound,
        {
            once: true
        }
    );

} else {

    ensurePageEventsBound();
}


/* ================================================================
 * SPA SAFETY
 * ================================================================ */

setTimeout(
    ensurePageEventsBound,
    300
);

setTimeout(
    ensurePageEventsBound,
    1000
);


/* ================================================================
 * AUTH READY
 * ================================================================ */

if (
    window.authReadyPromise &&
    typeof window.authReadyPromise.then ===
    'function'
) {

    window.authReadyPromise
        .then(() => {

            ensurePageEventsBound();

            return initializePageModule();

        })
        .catch(err => {

            pageError(
                'authReadyPromise failed:',
                err
            );
        });

} else {

    setTimeout(
        () => {

            ensurePageEventsBound();

            void initializePageModule();

        },
        0
    );
}


/* ================================================================
 * END — PAGE MODULE
 * ================================================================ */
