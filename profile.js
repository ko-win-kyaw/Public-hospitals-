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

     
        // Keep the current profile identity on the reusable button.
button.dataset.currentUserId = currentUserId;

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

        // Read the latest profile IDs from the reusable button.
        const activeCurrentUserId =
            button.dataset.currentUserId;

        const activeTargetUserId =
            button.dataset.targetUserId;

        if (
            !isValidUUID(activeCurrentUserId) ||
            !isValidUUID(activeTargetUserId) ||
            activeCurrentUserId === activeTargetUserId ||
            window._state?.currentUserId !== activeCurrentUserId
        ) {
            return;
        }

        const currentFollowing =
            button.dataset.isFollowing === 'true';

        if (
            typeof window.toggleFollowStatus !==
            'function'
        ) {
            return;
        }

        window.toggleFollowStatus(
            activeCurrentUserId,
            activeTargetUserId,
            currentFollowing,
            button
        );
    }
);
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
                'get_profile_posts_with_reactions_v2',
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

            let normalizedPosts =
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

                                    // =========================================================
            // ATTACH ROOT POST IDENTITY
            // =========================================================
            if (
                typeof window.attachPostTreeRoots ===
                'function'
            ) {
                normalizedPosts =
                    await window.attachPostTreeRoots(
                        normalizedPosts
                    );
            }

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
                            post.post_type === 'feed'
                                ? 'feed'
                                : 'profile',

                        original_post_type:
                            post.post_type === 'feed'
                                ? 'feed'
                                : 'profile',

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
                    post.post_type === 'feed'
                        ? 'feed'
                        : 'profile';
                
// ====================================================
// PROFILE OWNER PIN — NON-ADMIN OWNER ONLY
// Admin Pin behavior remains unchanged.
// ====================================================
const profileState = window._state || {};
const currentUserId = profileState.currentUserId || null;
const viewingUserId =
    profileState.viewingUserId ||
    currentUserId;

const isProfileOwner =
    currentUserId === post.user_id &&
    viewingUserId === post.user_id;

    if (
    isProfileOwner &&
    ['profile', 'feed'].includes(post.post_type)
)
{
    const menuWrap =
        card.querySelector('.post-admin-actions');

    if (menuWrap) {
        const hasExistingAdminPin =
            Array.from(
                menuWrap.querySelectorAll('button')
            ).some(button =>
                button.title === 'Pin Post' ||
                button.title === 'Unpin Post'
            );

        // Existing Admin Pin must not be duplicated.
        if (!hasExistingAdminPin) {
            const pinBtn =
                document.createElement('button');

            pinBtn.type = 'button';
            pinBtn.style.cssText =
                'background:none;border:none;' +
                'cursor:pointer;font-size:14px;' +
                'padding:2px;';

            const updatePinButton = () => {
                pinBtn.textContent =
                    post.profile_is_pinned ? '📌' : '📍';

                pinBtn.title =
                    post.profile_is_pinned
                        ? 'Unpin Profile Post'
                        : 'Pin Profile Post';
            };

            updatePinButton();

            pinBtn.addEventListener(
                'click',
                async event => {
                    event.preventDefault();
                    event.stopPropagation();

                    if (pinBtn.disabled) return;

                    pinBtn.disabled = true;

                    try {
                        const client =
                            getSupabaseClient();

                        if (!client) {
                            throw new Error(
                                'Database မချိတ်ဆက်နိုင်ပါ။'
                            );
                        }

                        const { data, error } =
                            await client.rpc(
                                'profile_owner_toggle_pin',
                                {
                                    p_post_id: post.id
                                }
                            );

                        if (error) throw error;

                        const result =
                            Array.isArray(data)
                                ? data[0]
                                : data;

                        if (result?.success !== true) {
                            throw new Error(
                                result?.error ||
                                'Profile Pin မအောင်မြင်ပါ။'
                            );
                        }

                        showToastMessage(
                            result.new_state
                                ? '📌 Profile Post ကို Pin လုပ်ပြီးပါပြီ။'
                                : 'Profile Post ကို Unpin လုပ်ပြီးပါပြီ။',
                            'success'
                        );

                        await loadProfileFeedPosts(true);

                    } catch (err) {
                        console.error(
                            '[PROFILE OWNER PIN]',
                            err
                        );

                        showToastMessage(
                            err?.message ||
                            'Pin ပြုလုပ်၍ မရပါ။',
                            'error'
                        );

                    } finally {
                        pinBtn.disabled = false;
                    }
                }
            );

            menuWrap.insertBefore(
                pinBtn,
                menuWrap.firstChild
            );
        }
    }
}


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

    // Search Box နဲ့ Search Results ကို ရှင်းမယ်
    clearProfileSearchUI();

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
        window.showTab('profileTab');

        return;
    }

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
    let profileSearchRequestId = 0;

    function clearProfileSearchUI() {
        clearTimeout(profileSearchTimer);
        profileSearchTimer = null;

        // အဟောင်း Search request များကို invalidate လုပ်မယ်
        profileSearchRequestId++;

        const input = document.getElementById(
            'profileSearchInput'
        );

        const results = document.getElementById(
            'profileSearchResults'
        );

        if (input) {
            input.value = '';
        }

        if (results) {
            results.innerHTML = '';
            results.style.display = 'none';
        }
    }

    async function searchProfileUsers(
        keyword,
        results
    ) {
        const requestId = ++profileSearchRequestId;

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

            if (requestId !== profileSearchRequestId) {
                return;
            }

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
            if (requestId !== profileSearchRequestId) {
                return;
            }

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

                // ရှိနေတဲ့ async request အဟောင်းကို ချက်ချင်းပယ်ဖျက်မယ်
                profileSearchRequestId++;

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
