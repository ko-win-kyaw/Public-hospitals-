// ================================================================
// EmotioN — REACTION MODULE
// FINAL CANONICAL VERSION
//
// Frontend contract:
//
//   RPC:
//     public.react_to_post(
//       p_post_id uuid,
//       p_reaction_type text DEFAULT NULL
//     )
//
//   Allowed:
//     like
//     haha
//
//   Remove current reaction:
//     p_reaction_type = NULL
//
//   IMPORTANT:
//     - Never send p_user_id.
//     - Database uses auth.uid() as the authoritative user ID.
//     - No direct post_reactions INSERT / UPDATE / DELETE.
//     - No toggle_post_reaction().
// ================================================================

(function () {
    'use strict';

    // ------------------------------------------------------------
    // CONFIG
    // ------------------------------------------------------------

    const ReactionConfig = Object.freeze({
        POST_RATE_LIMIT_MS: 300,

        UUID_REGEX:
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,

        ALLOWED_REACTIONS: Object.freeze([
            'like',
            'haha'
        ]),

        ACTIVE_COLORS: Object.freeze({
            like: '#9b59b6',
            haha: '#f39c12'
        }),

        INACTIVE_COLOR: '#65676b',

        STORAGE_PREFIX: 'post_react_'
    });


    // ------------------------------------------------------------
    // INTERNAL LOCKS
    // ------------------------------------------------------------

    const _reactionLocks = {
        posts: new Set(),
        rateLimits: new Map()
    };


    // ------------------------------------------------------------
    // MODULE STYLES
    // ------------------------------------------------------------

    if (!document.getElementById('reaction-module-styles')) {

        const style = document.createElement('style');

        style.id = 'reaction-module-styles';

        style.textContent = `
            @keyframes reactPop {
                0% {
                    transform: scale(1);
                }

                50% {
                    transform: scale(1.3);
                }

                100% {
                    transform: scale(1);
                }
            }

            .react-animate-pop {
                animation: reactPop 0.25s ease-in-out !important;
            }
        `;

        document.head.appendChild(style);
    }


    // ------------------------------------------------------------
    // UUID VALIDATION
    // ------------------------------------------------------------

    function isValidUUID(id) {

        return (
            typeof id === 'string' &&
            ReactionConfig.UUID_REGEX.test(id)
        );
    }


    // ------------------------------------------------------------
    // REACTION VALIDATION
    // ------------------------------------------------------------

    function normalizeReactionType(type) {

        const normalized = String(type || '')
            .trim()
            .toLowerCase();

        return ReactionConfig.ALLOWED_REACTIONS.includes(normalized)
            ? normalized
            : null;
    }


    // ------------------------------------------------------------
    // SESSION STORAGE
    //
    // This is only a UI cache.
    // Database remains the source of truth.
    // ------------------------------------------------------------

    function getStoredReaction(postId) {

        if (!isValidUUID(postId)) {
            return null;
        }

        try {

            const value = sessionStorage.getItem(
                ReactionConfig.STORAGE_PREFIX + postId
            );

            return normalizeReactionType(value);

        } catch (_) {

            return null;
        }
    }


    function setStoredReaction(postId, reactionType) {

        if (!isValidUUID(postId)) {
            return;
        }

        try {

            const key =
                ReactionConfig.STORAGE_PREFIX + postId;

            const normalized =
                normalizeReactionType(reactionType);

            if (normalized) {

                sessionStorage.setItem(
                    key,
                    normalized
                );

            } else {

                sessionStorage.removeItem(key);
            }

        } catch (_) {
            // Storage failure must never break reactions.
        }
    }


    // ------------------------------------------------------------
    // TOAST
    // ------------------------------------------------------------

    function showToast(message, type = 'info') {

        if (
            typeof window.safeShowToast === 'function'
        ) {

            window.safeShowToast(
                message,
                type
            );

            return;
        }


        if (
            typeof window.showToast === 'function'
        ) {

            window.showToast(
                message,
                type
            );

            return;
        }


        console.log(
            `[${String(type).toUpperCase()}] ${message}`
        );
    }


    // ------------------------------------------------------------
    // RPC RESPONSE NORMALIZER
    // ------------------------------------------------------------

    function normalizeRpcResponse(rawResponse) {

        if (
            rawResponse === null ||
            rawResponse === undefined
        ) {
            return null;
        }


        if (typeof rawResponse === 'string') {

            try {

                const parsed =
                    JSON.parse(rawResponse);

                return normalizeRpcResponse(parsed);

            } catch (_) {

                return null;
            }
        }


        if (Array.isArray(rawResponse)) {

            if (rawResponse.length === 0) {
                return null;
            }

            return normalizeRpcResponse(
                rawResponse[0]
            );
        }


        if (typeof rawResponse === 'object') {
            return rawResponse;
        }


        return null;
    }


    // ------------------------------------------------------------
    // BOOLEAN NORMALIZER
    // ------------------------------------------------------------

    function extractSuccessFlag(value) {

        if (value === true || value === 1) {
            return true;
        }


        if (typeof value === 'string') {

            const normalized =
                value.trim().toLowerCase();

            return (
                normalized === 'true' ||
                normalized === '1' ||
                normalized === 'yes'
            );
        }


        return false;
    }


    // ------------------------------------------------------------
    // REACTION NORMALIZER
    // ------------------------------------------------------------

    function extractReactionType(value) {

        if (
            value === null ||
            value === undefined
        ) {
            return null;
        }

        return normalizeReactionType(value);
    }


    // ------------------------------------------------------------
    // COUNT NORMALIZER
    // ------------------------------------------------------------

    function extractCount(value) {

        if (
            value === null ||
            value === undefined
        ) {
            return null;
        }


        const numberValue =
            Number(value);


        if (
            Number.isFinite(numberValue) &&
            numberValue >= 0
        ) {

            return Math.floor(numberValue);
        }


        return null;
    }


    // ------------------------------------------------------------
    // CURRENT USER ID
    //
    // This is ONLY a frontend login gate.
    //
    // The database RPC remains authoritative:
    //
    //     auth.uid()
    //
    // We intentionally DO NOT send this ID to RPC.
    // ------------------------------------------------------------

    function resolveCurrentUserId() {

        const userId =
            window._state?.currentUserId ||
            window._state?.currentUserData?.id ||
            window.currentUser?.id ||
            null;


        return isValidUUID(userId)
            ? userId
            : null;
    }


    // ------------------------------------------------------------
    // FIND BUTTON
    // ------------------------------------------------------------

    function findReactionButton(
        postId,
        type,
        container
    ) {

        const parent =
            container || document;


        return (
            parent.querySelector(
                `.btn-${type}-${postId}`
            ) ||
            document.getElementById(
                `btn-${type}-${postId}`
            ) ||
            null
        );
    }


    // ------------------------------------------------------------
    // FIND COUNT ELEMENT
    // ------------------------------------------------------------

    function findReactionCount(
        postId,
        type,
        container
    ) {

        const parent =
            container || document;


        return (
            parent.querySelector(
                `.${type}-count-${postId}`
            ) ||
            document.getElementById(
                `${type}-count-${postId}`
            ) ||
            null
        );
    }


    // ------------------------------------------------------------
    // DETECT CURRENT REACTION FROM UI
    //
    // Priority:
    //
    // 1. Current button classes
    // 2. sessionStorage cache
    //
    // This prevents stale sessionStorage from overriding
    // server-rendered button state.
    // ------------------------------------------------------------

    function detectCurrentReaction(
        type,
        activeBtn,
        otherBtn,
        postId
    ) {

        const activeState =
            activeBtn?.classList.contains('active') ||
            activeBtn?.classList.contains(
                `active-${type}`
            );


        if (activeState) {
            return type;
        }


        const otherType =
            type === 'like'
                ? 'haha'
                : 'like';


        const otherState =
            otherBtn?.classList.contains('active') ||
            otherBtn?.classList.contains(
                `active-${otherType}`
            );


        if (otherState) {
            return otherType;
        }


        return getStoredReaction(postId);
    }


    // ------------------------------------------------------------
    // APPLY BUTTON STATE
    // ------------------------------------------------------------

    function applyButtonState(
        button,
        type,
        isActive
    ) {

        if (!button) {
            return;
        }


        // Generic state
        button.classList.toggle(
            'active',
            isActive
        );


        // Type-specific state
        button.classList.toggle(
            `active-${type}`,
            isActive
        );


        // Color
        button.style.color =
            isActive
                ? ReactionConfig.ACTIVE_COLORS[type]
                : ReactionConfig.INACTIVE_COLOR;


        // Accessibility
        button.setAttribute(
            'aria-pressed',
            isActive ? 'true' : 'false'
        );
    }


    // ------------------------------------------------------------
    // APPLY COMPLETE UI STATE
    // ------------------------------------------------------------

    function applyReactionUI(
        postId,
        reactionType,
        likeBtn,
        hahaBtn,
        likeSpan,
        hahaSpan,
        likeCount,
        hahaCount
    ) {

        const normalizedReaction =
            normalizeReactionType(
                reactionType
            );


        applyButtonState(
            likeBtn,
            'like',
            normalizedReaction === 'like'
        );


        applyButtonState(
            hahaBtn,
            'haha',
            normalizedReaction === 'haha'
        );


        if (
            likeSpan &&
            likeCount !== null &&
            likeCount !== undefined
        ) {

            likeSpan.textContent =
                String(likeCount);
        }


        if (
            hahaSpan &&
            hahaCount !== null &&
            hahaCount !== undefined
        ) {

            hahaSpan.textContent =
                String(hahaCount);
        }


        setStoredReaction(
            postId,
            normalizedReaction
        );
    }


        // ------------------------------------------------------------
    // APPLY REACTION TO ALL CARDS IN THE SAME ROOT POST TREE
    // ------------------------------------------------------------

    function applyReactionUIToRootCards(
        sourceContainer,
        postId,
        reactionType,
        likeCount,
        hahaCount,
        fallbackElements
    ) {
        const rootId =
            sourceContainer?.dataset?.engagementRootId;

        const rootType =
            sourceContainer?.dataset?.engagementRootType;

        // No root metadata: preserve original single-card behavior.
        if (!rootId || !rootType) {
            applyReactionUI(
                postId,
                reactionType,
                fallbackElements.likeBtn,
                fallbackElements.hahaBtn,
                fallbackElements.likeSpan,
                fallbackElements.hahaSpan,
                likeCount,
                hahaCount
            );

            return;
        }

        const matchingCards = Array.from(
            document.querySelectorAll('.post-card')
        ).filter(card =>
            card.dataset.engagementRootId === rootId &&
            card.dataset.engagementRootType === rootType
        );

        // If no matching card is found, update the clicked card.
        if (matchingCards.length === 0) {
            applyReactionUI(
                postId,
                reactionType,
                fallbackElements.likeBtn,
                fallbackElements.hahaBtn,
                fallbackElements.likeSpan,
                fallbackElements.hahaSpan,
                likeCount,
                hahaCount
            );

            return;
        }

        matchingCards.forEach(card => {
            const cardPostId =
                card.dataset.postId;

            if (!cardPostId) return;

            const cardLikeBtn =
                findReactionButton(
                    cardPostId,
                    'like',
                    card
                );

            const cardHahaBtn =
                findReactionButton(
                    cardPostId,
                    'haha',
                    card
                );

            const cardLikeSpan =
                findReactionCount(
                    cardPostId,
                    'like',
                    card
                );

            const cardHahaSpan =
                findReactionCount(
                    cardPostId,
                    'haha',
                    card
                );

            applyReactionUI(
                cardPostId,
                reactionType,
                cardLikeBtn,
                cardHahaBtn,
                cardLikeSpan,
                cardHahaSpan,
                likeCount,
                hahaCount
            );
        });
    }
    // ------------------------------------------------------------
    // OPTIMISTIC UI
    // ------------------------------------------------------------

    function calculateOptimisticCounts(
        currentReaction,
        requestedReaction,
        previousLikes,
        previousHahas
    ) {

        let likes =
            Number.isFinite(previousLikes)
                ? previousLikes
                : 0;


        let hahas =
            Number.isFinite(previousHahas)
                ? previousHahas
                : 0;


        // Clicking the same reaction removes it.
        if (
            currentReaction ===
            requestedReaction
        ) {

            if (requestedReaction === 'like') {

                likes =
                    Math.max(0, likes - 1);
            }


            if (requestedReaction === 'haha') {

                hahas =
                    Math.max(0, hahas - 1);
            }


            return {
                reactionType: null,
                likes,
                hahas
            };
        }


        // Switching from another reaction.
        if (
            currentReaction &&
            currentReaction !== requestedReaction
        ) {

            if (currentReaction === 'like') {

                likes =
                    Math.max(0, likes - 1);
            }


            if (currentReaction === 'haha') {

                hahas =
                    Math.max(0, hahas - 1);
            }
        }


        // Add requested reaction.
        if (requestedReaction === 'like') {
            likes++;
        }


        if (requestedReaction === 'haha') {
            hahas++;
        }


        return {
            reactionType: requestedReaction,
            likes,
            hahas
        };
    }


    // ------------------------------------------------------------
    // MAIN REACTION ENGINE
    // ------------------------------------------------------------

    async function executePostReaction(
        postId,
        rawType = 'like',
        container,
        passedActiveBtn,
        passedOtherBtn
    ) {

        // --------------------------------------------------------
        // Validate post
        // --------------------------------------------------------

        if (!isValidUUID(postId)) {

            console.warn(
                'Reaction rejected: invalid post UUID.',
                postId
            );

            return null;
        }


        // --------------------------------------------------------
        // Normalize requested reaction
        // --------------------------------------------------------

        const type =
            normalizeReactionType(rawType);


        if (!type) {

            console.warn(
                'Reaction rejected: invalid reaction type.',
                rawType
            );

            return null;
        }


        // --------------------------------------------------------
        // Frontend login gate
        // --------------------------------------------------------

        const activeUserId =
            resolveCurrentUserId();


        if (!activeUserId) {

            showToast(
                '⚠️ တုံ့ပြန်မှုပေးရန် အကောင့်ဝင်ရောက်ပေးပါ။',
                'warning'
            );

            return null;
        }


        // --------------------------------------------------------
        // Lock key
        // --------------------------------------------------------

        const lockKey =
            `${postId}_${activeUserId}`;


        const now =
            Date.now();


        const lastTime =
            _reactionLocks.rateLimits.get(
                lockKey
            ) || 0;


        // --------------------------------------------------------
        // Duplicate / rapid click protection
        // --------------------------------------------------------

        if (
            _reactionLocks.posts.has(lockKey) ||
            (now - lastTime) <
                ReactionConfig.POST_RATE_LIMIT_MS
        ) {

            return null;
        }


        _reactionLocks.posts.add(
            lockKey
        );


        _reactionLocks.rateLimits.set(
            lockKey,
            now
        );


        // --------------------------------------------------------
        // Resolve DOM
        // --------------------------------------------------------

        const parent =
            container || document;


        // --------------------------------------------------------
        // ✅ FIX: Resolve BOTH reaction buttons explicitly
        //
        // IMPORTANT:
        // applyReactionUI() always expects:
        //   likeBtn, hahaBtn
        //
        // Do NOT use activeBtn / otherBtn for that function,
        // because when Haha is clicked their order is reversed.
        // --------------------------------------------------------

        const likeBtn =
            findReactionButton(
                postId,
                'like',
                parent
            );


        const hahaBtn =
            findReactionButton(
                postId,
                'haha',
                parent
            );


        // These are only used for:
        // - detecting the previous state
        // - animation
        const activeBtn =
            passedActiveBtn ||
            (type === 'like'
                ? likeBtn
                : hahaBtn);


        const otherType =
            type === 'like'
                ? 'haha'
                : 'like';


        const otherBtn =
            passedOtherBtn ||
            (type === 'like'
                ? hahaBtn
                : likeBtn);


        const likeSpan =
            findReactionCount(
                postId,
                'like',
                parent
            );


        const hahaSpan =
            findReactionCount(
                postId,
                'haha',
                parent
            );


        // --------------------------------------------------------
        // Capture previous state
        // --------------------------------------------------------

        const previousLikes =
            extractCount(
                likeSpan?.textContent
            ) ?? 0;


        const previousHahas =
            extractCount(
                hahaSpan?.textContent
            ) ?? 0;


        const previousStoredReaction =
            getStoredReaction(
                postId
            );


        const previousReaction =
            detectCurrentReaction(
                type,
                activeBtn,
                otherBtn,
                postId
            );


        // --------------------------------------------------------
        // Calculate desired state
        // --------------------------------------------------------

        const optimistic =
            calculateOptimisticCounts(
                previousReaction,
                type,
                previousLikes,
                previousHahas
            );


        const newReactionType =
            optimistic.reactionType;


        // --------------------------------------------------------
        // Optimistic UI
        // --------------------------------------------------------

        applyReactionUI(
            postId,
            newReactionType,
            likeBtn,
            hahaBtn,
            likeSpan,
            hahaSpan,
            optimistic.likes,
            optimistic.hahas
        );


        // --------------------------------------------------------
        // Animation
        // --------------------------------------------------------

        if (activeBtn) {

            activeBtn.classList.remove(
                'react-animate-pop'
            );


            // Force browser reflow so repeated clicks
            // can trigger animation again.
            void activeBtn.offsetWidth;


            activeBtn.classList.add(
                'react-animate-pop'
            );
        }


        try {

            // ----------------------------------------------------
            // Supabase client
            // ----------------------------------------------------

            if (!window.supabaseClient) {

                throw new Error(
                    'Supabase client missing'
                );
            }


            // ----------------------------------------------------
            // Canonical RPC parameters
            //
            // IMPORTANT:
            //
            // NEVER send:
            //     p_user_id
            //
            // The database function gets:
            //     auth.uid()
            //
            // Remove:
            //     -> p_reaction_type
            //
            // by simply omitting it when the user is removing
            // the current reaction.
            // ----------------------------------------------------

            const rpcParams = {
                p_post_id: postId
            };


            if (
                newReactionType !== null
            ) {

                rpcParams.p_reaction_type =
                    newReactionType;
            }


            // ----------------------------------------------------
            // Canonical database call
            // ----------------------------------------------------

            const {
                data: rawRpcResponse,
                error: rpcError
            } =
                await window.supabaseClient.rpc(
                    'react_to_post',
                    rpcParams
                );


            if (rpcError) {
                throw rpcError;
            }


            // ----------------------------------------------------
            // Normalize RPC result
            // ----------------------------------------------------

            const rpcResponse =
                normalizeRpcResponse(
                    rawRpcResponse
                );


            if (!rpcResponse) {

                throw new Error(
                    'Empty or invalid reaction RPC response'
                );
            }


            // ----------------------------------------------------
            // Check success
            // ----------------------------------------------------

            const success =
                extractSuccessFlag(
                    rpcResponse.success
                );


            if (!success) {

                throw new Error(
                    rpcResponse.error ||
                    rpcResponse.message ||
                    'Reaction RPC failed'
                );
            }


            // ----------------------------------------------------
            // Database action succeeded.
            // Use canonical counts returned by react_to_post.
            // ----------------------------------------------------

            let finalLikeCount =
                extractCount(rpcResponse.like_count) ??
                optimistic.likes;

            let finalHahaCount =
                extractCount(rpcResponse.haha_count) ??
                optimistic.hahas;

            let finalReactionType =
                extractReactionType(
                    rpcResponse.reaction_type
                );

            // ----------------------------------------------------
            // Refresh Feed only.
            //
            // Feed refresh includes enabled engagement boosts.
            // Page/Profile use canonical counts from react_to_post.
            // ----------------------------------------------------

            const postType = String(
                container?.dataset?.postType || ''
            ).toLowerCase();

            if (postType === 'feed') {
                try {
                    const {
                        data: refreshedData,
                        error: refreshError
                    } = await window.supabaseClient.rpc(
                        'get_feed_post_with_reactions',
                        {
                            p_post_id: postId,
                            p_user_id: activeUserId
                        }
                    );

                    if (refreshError) {
                        throw refreshError;
                    }

                    const refreshedPost =
                        normalizeRpcResponse(refreshedData);

                    if (!refreshedPost) {
                        throw new Error(
                            'Feed post refresh returned no data'
                        );
                    }

                    const refreshedLikes =
                        extractCount(refreshedPost.like_count);

                    const refreshedHahas =
                        extractCount(refreshedPost.haha_count);

                    if (refreshedLikes !== null) {
                        finalLikeCount = refreshedLikes;
                    }

                    if (refreshedHahas !== null) {
                        finalHahaCount = refreshedHahas;
                    }

                    if (
                        Object.prototype.hasOwnProperty.call(
                            refreshedPost,
                            'user_reaction_type'
                        )
                    ) {
                        finalReactionType =
                            extractReactionType(
                                refreshedPost.user_reaction_type
                            );
                    }

                } catch (refreshError) {
                    // Reaction already succeeded.
                    // Keep the canonical RPC counts.
                    console.warn(
                        'Feed reaction count refresh failed:',
                        refreshError
                    );
                }
            }

            // ----------------------------------------------------
            // Final UI synchronization
            // ----------------------------------------------------

            
                        applyReactionUIToRootCards(
                container,
                postId,
                finalReactionType,
                finalLikeCount,
                finalHahaCount,
                {
                    likeBtn,
                    hahaBtn,
                    likeSpan,
                    hahaSpan
                }
            );

            return {
                success: true,
                action: rpcResponse.action || null,
                type: finalReactionType,
                like_count: finalLikeCount,
                haha_count: finalHahaCount
            };


        } catch (error) {

            // ----------------------------------------------------
            // RPC failed
            //
            // Restore previous state completely.
            // ----------------------------------------------------

            if (likeSpan) {

                likeSpan.textContent =
                    String(previousLikes);
            }


            if (hahaSpan) {

                hahaSpan.textContent =
                    String(previousHahas);
            }


            applyButtonState(
                activeBtn,
                type,
                previousReaction === type
            );


            applyButtonState(
                otherBtn,
                otherType,
                previousReaction === otherType
            );


            setStoredReaction(
                postId,
                previousStoredReaction
            );


            console.error(
                'Reaction RPC failed:',
                error
            );


            showToast(
                '⚠️ တုံ့ပြန်မှု မအောင်မြင်ပါ။',
                'error'
            );


            return null;


        } finally {

            // ----------------------------------------------------
            // Release request lock
            // ----------------------------------------------------

            _reactionLocks.posts.delete(
                lockKey
            );


            // ----------------------------------------------------
            // Release short rate-limit lock
            // ----------------------------------------------------

            setTimeout(() => {

                if (
                    _reactionLocks.rateLimits.get(
                        lockKey
                    ) === now
                ) {

                    _reactionLocks.rateLimits.delete(
                        lockKey
                    );
                }

            }, ReactionConfig.POST_RATE_LIMIT_MS);
        }
    }


    // ------------------------------------------------------------
    // PUBLIC API
    //
    // This is the ONLY global reaction handler.
    // ------------------------------------------------------------

    window.executePostReaction =
        executePostReaction;


    window.handlePostReaction =
        function (
            postId,
            reactionType,
            container,
            activeBtn,
            otherBtn
        ) {

            return executePostReaction(
                postId,
                reactionType,
                container,
                activeBtn,
                otherBtn
            );
        };


    // ------------------------------------------------------------
    // MODULE READY
    // ------------------------------------------------------------

    console.log(
        '✅ EmotioN reaction.js — canonical reaction engine loaded.'
    );

})();
