
// ================================================================
// COMMENT MODULE: COMMENT & NESTED REACTION ENGINE
// Feed / Profile / Page compatible
// Pagination + Viewport Collapse + Deep Link Safe
// ================================================================

(function () {
    'use strict';

    // ------------------------------------------------------------
    // 1. CONFIGURATION & STATE
    // ------------------------------------------------------------

    const CommentConfig = Object.freeze({
        MAX_COMMENT_LENGTH: 2000,
        MAX_RECURSION_DEPTH: 3,
        RATE_LIMIT_MS: 3000,
        PAGE_SIZE: 10,
        UUID_REGEX: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        spamKeywords: [
            'buy cheap',
            'click here',
            'free crypto',
            'telegram link',
            'whatsapp group'
        ]
    });

    const _commentLocks = {
        commentReactions: new Set(),
        commentSubmitting: new Set(),
        lastSubmitTimes: new Map(),
        pagination: new Map()
    };

    const _sectionPagination = new WeakMap();
    const _editStateMap = new WeakMap();

    // ------------------------------------------------------------
    // 2. STYLES
    // ------------------------------------------------------------

    if (!document.getElementById('comment-module-styles')) {
        const style = document.createElement('style');
        style.id = 'comment-module-styles';

        style.textContent = `
            .btn-react-active-like {
                font-weight: bold !important;
                color: #0066cc !important;
            }

            .btn-react-active-haha {
                font-weight: bold !important;
                color: #f4a261 !important;
            }

            .comment-item-box {
                padding: 8px;
                margin-bottom: 6px;
                background: #f8f9fa;
                border-radius: 8px;
                font-size: 15px;
                overflow: visible !important;
            }

            .comment-reply-nested {
                border-left: 2px solid #264653;
            }

            .author-badge-vip {
                color: #8a2be2;
                font-weight: 700;
            }

            .author-badge-senior {
                color: #ff4500 !important;
                font-weight: 800 !important;
            }

            .btn-reply-action,
            .btn-edit-action,
            .btn-delete-action {
                background: none;
                border: none;
                cursor: pointer;
                font-weight: bold;
            }

            .btn-reply-action {
                padding: 0;
                color: #264653;
            }

            .btn-edit-action {
                color: #264653;
                margin-left: 6px;
            }

            .btn-delete-action {
                color: #e63946;
                margin-left: 6px;
            }

            .load-more-comments-btn {
                width: 100%;
                padding: 6px;
                margin-top: 8px;
                background: #e9ecef;
                border: none;
                border-radius: 4px;
                font-size: 12px;
                color: #264653;
                cursor: pointer;
                font-weight: bold;
            }

            .action-react-comment,
            .action-prepare-reply,
            .load-more-comments-btn {
                pointer-events: auto !important;
                position: relative;
                z-index: 2;
            }

            .comment-author-name {
                font-size: 14px;
                font-weight: bold;
            }

            .comment-content {
                font-size: 15px;
                color: #333;
                word-break: break-word;
            }

            .comment-action-btn {
                font-size: 13px;
                color: #666;
            }

            .comment-deep-link-highlight {
                background: #fff9c4 !important;
                box-shadow: 0 0 0 2px #ffd54f !important;
                border-radius: 8px;
                animation: commentDeepLinkPulse 1.5s ease-in-out 3;
            }

            @keyframes commentDeepLinkPulse {
                0%, 100% {
                    box-shadow: 0 0 0 2px #ffd54f;
                }
                50% {
                    box-shadow: 0 0 0 4px #ffb300;
                }
            }
        `;

        document.head.appendChild(style);
    }

    // ------------------------------------------------------------
    // 3. HELPERS
    // ------------------------------------------------------------

    function isValidUUID(id) {
        return typeof id === 'string' &&
            CommentConfig.UUID_REGEX.test(id);
    }

    function escapeHTML(value) {
        const div = document.createElement('div');
        div.textContent = String(value ?? '');
        return div.innerHTML;
    }

    function sanitizeInput(value) {
        const text = String(value ?? '');

        if (
            typeof window.DOMPurify === 'object' &&
            typeof window.DOMPurify.sanitize === 'function'
        ) {
            return window.DOMPurify.sanitize(text, {
                ALLOWED_TAGS: [],
                ALLOWED_ATTR: []
            });
        }

        return text;
    }

    function getSafeAvatarUrl(url) {
        const fallback =
            'https://cdn-icons-png.flaticon.com/512/3135/3135715.png';

        if (!url) return fallback;

        try {
            const parsed = new URL(String(url));

            return parsed.protocol === 'https:'
                ? parsed.href
                : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function showToast(message, type = 'info') {
        if (typeof window.safeShowToast === 'function') {
            window.safeShowToast(message, type);
        } else if (typeof window.showToast === 'function') {
            window.showToast(message, type);
        } else {
            console.log(`[${type.toUpperCase()}] ${message}`);
        }
    }

    function detectSpam(text) {
        if (!text) return false;

        const urls = text.match(/https?:\/\/[^\s]+/g);

        if (urls && urls.length > 2) return true;
        if (/(.)\1{9,}/.test(text)) return true;

        const lower = text.toLowerCase();

        return CommentConfig.spamKeywords.some(keyword =>
            lower.includes(keyword)
        );
    }

    async function resolveCurrentUserId() {
        let userId =
            window._state?.currentUserId ||
            window._state?.currentUserData?.id ||
            window.currentUser?.id;

        if (!userId && window.supabaseClient) {
            try {
                const { data } =
                    await window.supabaseClient.auth.getSession();

                userId = data?.session?.user?.id;
            } catch (_) {}
        }

        return isValidUUID(userId) ? userId : null;
    }

    function getSection(postId, suppliedSection = null) {
        if (suppliedSection?.isConnected) {
            return suppliedSection;
        }

        const cards = document.querySelectorAll('.post-card');

        for (const card of cards) {
            if (card.dataset.postId !== postId) continue;

            const section = card.querySelector('.comment-section');

            if (section) return section;
        }

        return (
            document.getElementById(`comment-section-${postId}`) ||
            document.getElementById(`comment-box-${postId}`)
        );
    }

    function resolvePostType(postId, section = null) {
        if (section) {
            const type =
                section.dataset.postType ||
                section.closest('.post-card')?.dataset.postType;

            return ['feed', 'page', 'profile'].includes(type)
                ? type
                : 'feed';
        }

        const candidates = [];

        document.querySelectorAll('.post-card').forEach(card => {
            if (card.dataset.postId === postId) {
                candidates.push(
                    card.querySelector('.comment-section')?.dataset.postType,
                    card.dataset.postType
                );
            }
        });

        candidates.push(
            document.getElementById(`comment-section-${postId}`)?.dataset.postType,
            document.getElementById(`comment-box-${postId}`)?.dataset.postType
        );

        return candidates.find(type =>
            ['feed', 'page', 'profile'].includes(type)
        ) || 'feed';
    }

    function getCommentList(section, postId) {
        if (section) {
            return section.querySelector('.comments-list');
        }

        return (
            document.getElementById(`comments-list-${postId}`) ||
            document.getElementById(`comments-${postId}`) ||
            document.getElementById(`comment-list-${postId}`)
        );
    }

    // ------------------------------------------------------------
    // PAGINATION STATE
    // ------------------------------------------------------------

    function getCommentPagination(postId, section, reset = false) {
        if (section) {
            let state = _sectionPagination.get(section);

            if (reset || !state) {
                state = {
                    postId,
                    page: 0,
                    hasMore: true,
                    firstPageHasMore: false,
                    loading: false,
                    collapsePending: false
                };

                _sectionPagination.set(section, state);
            }

            return state;
        }

        let state = _commentLocks.pagination.get(postId);

        if (reset || !state) {
            state = {
                postId,
                page: 0,
                hasMore: true,
                firstPageHasMore: false,
                loading: false,
                collapsePending: false
            };

            _commentLocks.pagination.set(postId, state);
        }

        return state;
    }

    function getCommentItem(element) {
        return element?.closest('.comment-item-box');
    }

    function getCommentContent(item) {
        return item?.querySelector('.comment-content');
    }

    function getCommentText(item) {
        const content = getCommentContent(item);
        if (!content) return '';

        const full = content.querySelector('.comment-full-text');

        return full
            ? full.textContent
            : content.textContent;
    }

    function updateCommentCountUI(postId, delta) {
        document.querySelectorAll('.post-card').forEach(card => {
            if (card.dataset.postId !== postId) return;

            card.querySelectorAll(
                `[id="comment-count-${postId}"]`
            ).forEach(span => {
                const current =
                    parseInt(span.textContent || '0', 10) || 0;

                span.textContent = Math.max(0, current + delta);
            });
        });

        const standalone = document.getElementById(
            `comment-count-${postId}`
        );

        if (standalone) {
            const current =
                parseInt(standalone.textContent || '0', 10) || 0;

            standalone.textContent = Math.max(0, current + delta);
        }
    }

    function getCommentAuthorColor(profile) {
        if (!profile) return '#000000';

        if (
            profile.is_senior_admin === true ||
            profile.role === 'senior_admin' ||
            profile.role === 'senior'
        ) {
            return '#00d2ff';
        }

        if (profile.is_admin || profile.role === 'admin') {
            return '#e63946';
        }

        if (
            profile.is_crown ||
            profile.is_gold ||
            profile.has_badge
        ) {
            return '#8a2be2';
        }

        return '#000000';
    }

    function buildIterativeCommentTree(comments) {
        const map = new Map();
        const roots = [];

        comments.forEach(comment => {
            map.set(comment.id, {
                ...comment,
                children: []
            });
        });

        comments.forEach(comment => {
            const node = map.get(comment.id);

            if (comment.parent_id && map.has(comment.parent_id)) {
                map.get(comment.parent_id).children.push(node);
            } else {
                roots.push(node);
            }
        });

        return roots;
    }

    // ------------------------------------------------------------
    // 4. COMMENT EXPANSION / VIEWPORT
    // ------------------------------------------------------------

    function collapseExpandedComments(section) {
        if (!section) return;

        // Long comment များကို ပြန်ချုံ့ခြင်း
        section.querySelectorAll('.comment-item-box').forEach(item => {
            const shortText =
                item.querySelector('.comment-short-text');

            const fullText =
                item.querySelector('.comment-full-text');

            const button =
                item.querySelector('.action-toggle-expand');

            if (shortText && fullText && button) {
                shortText.style.display = 'inline';
                fullText.style.display = 'none';
                button.textContent = '... Read more';
            }
        });

        const postId =
            section.dataset.postId ||
            section.querySelector('.comment-item-box')?.dataset.postId;

        if (!isValidUUID(postId)) return;

        const state = getCommentPagination(
            postId,
            section,
            false
        );

        const list = section.querySelector('.comments-list');

        if (!state || !list || state.page <= 0) return;

        // Fetch လုပ်နေစဉ် Collapse လိုအပ်ပါက ပြီးမှလုပ်ရန်
        if (state.loading) {
            state.collapsePending = true;
            return;
        }

        const pageGroups = Array.from(
            list.querySelectorAll('.comment-page-group')
        );

        const firstPageExists = pageGroups.some(
            group => Number(group.dataset.commentPage) === 0
        );

        // Deep Link ကနေ Page အဟောင်းတစ်ခုတည်း ပြထားနိုင်သည်။
        // ပထမ Page မရှိလျှင် ပထမ 10 ခု ပြန် Fetch လုပ်မည်။
        if (!firstPageExists) {
            state.page = 0;
            state.hasMore = true;
            state.collapsePending = false;

            void fetchPostComments(postId, section, true);
            return;
        }

        pageGroups.forEach(group => {
            if (Number(group.dataset.commentPage) > 0) {
                group.remove();
            }
        });

        state.page = 0;
        state.hasMore = state.firstPageHasMore;

        list.querySelectorAll('.action-load-more').forEach(
            button => button.remove()
        );

        if (state.hasMore) {
            const button = document.createElement('button');

            button.type = 'button';
            button.className =
                'load-more-comments-btn action-load-more';

            button.dataset.postId = postId;
            button.textContent =
                'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';

            list.appendChild(button);
        }
    }

    function setupCommentViewportReset(section) {
        if (
            !section ||
            section.dataset.commentViewportReady === '1'
        ) {
            return;
        }

        section.dataset.commentViewportReady = '1';

        if (!('IntersectionObserver' in window)) return;

        const observer = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) {
                    collapseExpandedComments(section);
                }
            });
        }, { threshold: 0 });

        observer.observe(section);
        section._commentViewportObserver = observer;
    }

    // ------------------------------------------------------------
    // 5. FETCH COMMENTS
    // ------------------------------------------------------------

    async function fetchPostComments(postId, section, isReset = false) {
        if (!isValidUUID(postId)) return false;

        const client = window.supabaseClient;

        if (!client) {
            showToast('Supabase client မတွေ့ပါ။', 'error');
            return false;
        }

        const postType = resolvePostType(postId, section);

        if (section) {
            section.dataset.postId = postId;
        }

        const list = getCommentList(section, postId);

        if (!list) return false;

        setupCommentViewportReset(section);

        const state = getCommentPagination(
            postId,
            section,
            isReset
        );

        if (state.loading && !isReset) return false;

        if (isReset) {
            state.page = 0;
            state.hasMore = true;
            state.firstPageHasMore = false;
            state.collapsePending = false;

            list.innerHTML = `
                <div class="comment-loading"
                     role="status"
                     style="font-size:12px;color:gray;text-align:center;padding:8px;">
                    ⏳ Comment များကို ရယူနေပါသည်...
                </div>
            `;
        }

        state.loading = true;

        try {
            // Session စစ်ဆေးခြင်း
            try {
                const { data: sessionData } =
                    await client.auth.getSession();

                const session = sessionData?.session;

                if (session?.expires_at) {
                    const remaining =
                        session.expires_at -
                        Math.floor(Date.now() / 1000);

                    if (remaining < 300) {
                        const { error: refreshError } =
                            await client.auth.refreshSession();

                        if (refreshError) {
                            throw refreshError;
                        }
                    }
                }
            } catch (sessionError) {
                console.warn(
                    'Session check warning:',
                    sessionError
                );
            }

            const offset =
                state.page * CommentConfig.PAGE_SIZE;

            let comments = [];

            const { data, error } = await client.rpc(
                'get_post_comments',
                {
                    p_post_id: postId,
                    p_post_type: postType,
                    p_limit: CommentConfig.PAGE_SIZE,
                    p_offset: offset
                }
            );

            if (error) {
                const fallback = await client
                    .from('comments')
                    .select(`
                        id,
                        post_id,
                        post_type,
                        user_id,
                        parent_id,
                        content,
                        author_display_name,
                        author_avatar_url,
                        like_count,
                        haha_count,
                        created_at
                    `)
                    .eq('post_id', postId)
                    .eq('post_type', postType)
                    .order('created_at', { ascending: true })
                    .range(
                        offset,
                        offset + CommentConfig.PAGE_SIZE - 1
                    );

                if (fallback.error) throw fallback.error;

                comments = fallback.data || [];
            } else {
                comments = data || [];
            }

            if (!comments.length) {
                state.hasMore = false;

                if (state.page === 0) {
                    state.firstPageHasMore = false;
                }

                if (isReset) {
                    list.innerHTML = `
                        <div style="font-size:12px;color:#888;text-align:center;padding:8px;">
                            မှတ်ချက် မရှိသေးပါ။ စတင်ရေးသားပါ!
                        </div>
                    `;
                } else {
                    list.querySelectorAll('.action-load-more')
                        .forEach(button => button.remove());
                }

                return true;
            }

            state.hasMore =
                comments.length === CommentConfig.PAGE_SIZE;

            if (state.page === 0) {
                state.firstPageHasMore = state.hasMore;
            }

            await renderCommentList(
                comments,
                postId,
                list,
                isReset,
                section
            );

            return true;

        } catch (error) {
            console.error('Fetch comments error:', error);

            // JWT Expired ဖြစ်ပါက Refresh တစ်ကြိမ် ပြုလုပ်ပြီး ပြန်စမ်းခြင်း
            const isJwtError =
                error?.code === 'PGRST303' ||
                error?.code === '401' ||
                String(error?.message || '')
                    .toLowerCase()
                    .includes('jwt expired');

            if (isJwtError) {
                try {
                    const { error: refreshError } =
                        await client.auth.refreshSession();

                    if (!refreshError) {
                        // Recursive retry မတိုင်မီ Lock ဖြုတ်ရန်
                        state.loading = false;

                        return await fetchPostComments(
                            postId,
                            section,
                            isReset
                        );
                    }
                } catch (refreshError) {
                    console.error(
                        'JWT refresh failed:',
                        refreshError
                    );
                }
            }

            // Reset Fetch Error မှသာ Error UI ပြမည်။
            // Load More Error ဖြစ်လျှင် ရှိပြီးသား Comment များကို မဖျက်ပါ။
            if (isReset) {
                list.innerHTML = `
                    <div style="font-size:12px;color:red;text-align:center;padding:8px;">
                        ❌ Comment များ ဖတ်၍မရပါ
                    </div>
                `;
            } else {
                const loadMoreButton =
                    list.querySelector('.action-load-more');

                if (loadMoreButton) {
                    loadMoreButton.disabled = false;
                    loadMoreButton.textContent =
                        'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';
                }

                showToast(
                    'Comment များ ထပ်မံရယူ၍မရပါ။ ပြန်စမ်းကြည့်ပါ။',
                    'warning'
                );
            }

            return false;

        } finally {
            state.loading = false;

            if (state.collapsePending) {
                state.collapsePending = false;
                collapseExpandedComments(section);
            }
        }
    }

    // ------------------------------------------------------------
    // 6. RENDER COMMENTS
    // ------------------------------------------------------------

    async function renderCommentList(
        comments,
        postId,
        list,
        isReset,
        section = null
    ) {
        const client = window.supabaseClient;
        const currentUserId = await resolveCurrentUserId();

        const commentIds = comments
            .map(comment => comment.id)
            .filter(isValidUUID);

        const userReactionsMap = {};

        if (commentIds.length && currentUserId) {
            const { data, error } = await client
                .from('comment_reactions')
                .select('comment_id,reaction_type')
                .eq('user_id', currentUserId)
                .in('comment_id', commentIds);

            if (!error && data) {
                data.forEach(reaction => {
                    userReactionsMap[reaction.comment_id] =
                        reaction.reaction_type;
                });
            }
        }

        const rootTree = buildIterativeCommentTree(comments);
        const fragment = document.createDocumentFragment();

        const processNode = (node, depth) => {
            if (depth > CommentConfig.MAX_RECURSION_DEPTH) {
                return document.createDocumentFragment();
            }

            const profile = node.profiles || {
                display_name: node.author_display_name,
                username: node.author_username,
                avatar_url: node.author_avatar_url,

                is_admin:
                    node.author_is_admin || node.is_admin,

                is_senior_admin:
                    node.author_is_senior_admin === true ||
                    node.is_senior_admin === true ||
                    node.author_role === 'senior_admin' ||
                    node.author_role === 'senior' ||
                    node.role === 'senior_admin' ||
                    node.role === 'senior',

                is_crown:
                    node.is_crown || node.author_is_crown,

                is_gold:
                    node.is_gold || node.author_is_gold,

                has_badge:
                    node.has_badge || node.author_has_badge,

                role: node.author_role || node.role
            };

            const isSenior =
                profile.is_senior_admin === true ||
                profile.role === 'senior' ||
                profile.role === 'senior_admin';

            const isAdmin =
                profile.is_admin ||
                profile.role === 'admin';

            let badgeHtml = '';

            if (isSenior) {
                badgeHtml += `
                    <span class="badge-clip senior-admin-bg badge-emoji"
                          title="Senior Admin">💎</span>
                `;
            }

            if (isAdmin) {
                badgeHtml += `
                    <span class="badge-clip admin-bg badge-emoji"
                          title="ADMIN">🇲🇲</span>
                `;
            }

            if (profile.is_crown) {
                badgeHtml += `
                    <span class="badge-clip crown-bg badge-emoji"
                          title="CROWN">👑</span>
                `;
            }

            if (profile.is_gold) {
                badgeHtml += `
                    <span class="badge-clip gold-bg badge-emoji"
                          title="GOLD">⚡</span>
                `;
            }

            if (profile.has_badge) {
                badgeHtml += `
                    <span class="badge-clip badge-bg badge-emoji"
                          title="VERIFIED">💰</span>
                `;
            }

            const badgeClass = isSenior
                ? 'author-badge-senior'
                : (profile.is_crown || isAdmin
                    ? 'author-badge-vip'
                    : '');

            const authorName = String(
                profile.display_name ||
                profile.username ||
                node.author_display_name ||
                'User'
            );

            const avatarUrl = getSafeAvatarUrl(
                profile.avatar_url ||
                node.author_avatar_url
            );

            const timeAgo = window.formatTime
                ? window.formatTime(node.created_at)
                : '';

            const isOwner =
                currentUserId &&
                node.user_id === currentUserId;

            const activeReact =
                userReactionsMap[node.id] || null;

            const authorColor =
                getCommentAuthorColor(profile);

            const rawContent = String(node.content || '');

            const item = document.createElement('div');

            item.className =
                `comment-item-box ${depth > 0 ? 'comment-reply-nested' : ''}`;

            item.dataset.commentId = node.id;
            item.dataset.postId = postId;

            if (depth > 0) {
                item.style.marginLeft =
                    `${Math.min(
                        depth * 16,
                        CommentConfig.MAX_RECURSION_DEPTH * 16
                    )}px`;
            }

            const contentEl = document.createElement('div');
            contentEl.className = 'comment-content';
            contentEl.style.margin = '6px 0 8px 38px';

            if (rawContent.length > 150) {
                const shortText = document.createElement('span');
                shortText.className = 'comment-short-text';
                shortText.textContent =
                    rawContent.substring(0, 150);

                const fullText = document.createElement('span');
                fullText.className = 'comment-full-text';
                fullText.textContent = rawContent;
                fullText.style.display = 'none';

                const expandButton =
                    document.createElement('button');

                expandButton.type = 'button';
                expandButton.className =
                    'btn-reply-action action-toggle-expand';

                expandButton.textContent = '... Read more';

                contentEl.append(
                    shortText,
                    fullText,
                    expandButton
                );
            } else {
                contentEl.textContent = rawContent;
            }

            const header = document.createElement('div');
            header.style.cssText =
                'display:flex;justify-content:space-between;align-items:center;';

            const authorArea = document.createElement('div');
            authorArea.style.cssText =
                'display:flex;align-items:center;gap:6px;';

            const avatar = document.createElement('img');
            avatar.src = avatarUrl;
            avatar.alt = 'Avatar';
            avatar.loading = 'lazy';
            avatar.referrerPolicy = 'no-referrer';
            avatar.style.cssText =
                'width:32px;height:32px;border-radius:50%;object-fit:cover;margin-top:2px;';

            const name = document.createElement('span');
            name.className =
                `comment-author ${badgeClass} comment-author-name`;
            name.style.color = authorColor;
            name.textContent =
                authorName + (isSenior ? ' ⭐ Senior' : '');

            const badges = document.createElement('span');
            badges.innerHTML = badgeHtml;

            const time = document.createElement('span');
            time.style.cssText =
                'font-size:11px;color:gray;margin-left:auto;';
            time.textContent = timeAgo;

            authorArea.append(avatar, name, badges, time);

            const ownerActions = document.createElement('div');

            if (isOwner) {
                const editButton =
                    document.createElement('button');

                editButton.type = 'button';
                editButton.className =
                    'btn-edit-action action-edit-comment';
                editButton.dataset.id = node.id;
                editButton.textContent = '✏️';

                ownerActions.appendChild(editButton);
            }

            if (isOwner || isAdmin || isSenior) {
                const deleteButton =
                    document.createElement('button');

                deleteButton.type = 'button';
                deleteButton.className =
                    'btn-delete-action action-delete-comment';

                deleteButton.dataset.action = 'delete-comment';
                deleteButton.dataset.id = node.id;
                deleteButton.dataset.commentId = node.id;
                deleteButton.dataset.postId = postId;
                deleteButton.textContent = '🗑️';

                ownerActions.appendChild(deleteButton);
            }

            header.append(authorArea, ownerActions);

            const actionRow = document.createElement('div');
            actionRow.style.cssText =
                'display:flex;gap:16px;margin-left:38px;margin-top:6px;';

            const likeButton = document.createElement('button');
            likeButton.type = 'button';
            likeButton.className =
                `action-react-comment comment-action-btn ${activeReact === 'like' ? 'btn-react-active-like' : ''}`;

            likeButton.dataset.id = node.id;
            likeButton.dataset.type = 'like';
            likeButton.dataset.activeReaction =
                activeReact === 'like' ? 'like' : '';

            likeButton.style.cssText =
                'background:none;border:none;cursor:pointer;padding:2px 4px;';

            const likeCount = document.createElement('span');
            likeCount.className = 'comment-like-count';
            likeCount.textContent = node.like_count || 0;

            likeButton.append('👍 Like (', likeCount, ')');

            const hahaButton = document.createElement('button');
            hahaButton.type = 'button';
            hahaButton.className =
                `action-react-comment comment-action-btn ${activeReact === 'haha' ? 'btn-react-active-haha' : ''}`;

            hahaButton.dataset.id = node.id;
            hahaButton.dataset.type = 'haha';
            hahaButton.dataset.activeReaction =
                activeReact === 'haha' ? 'haha' : '';

            hahaButton.style.cssText =
                'background:none;border:none;cursor:pointer;padding:2px 4px;';

            const hahaCount = document.createElement('span');
            hahaCount.className = 'comment-haha-count';
            hahaCount.textContent = node.haha_count || 0;

            hahaButton.append('😂 Haha (', hahaCount, ')');

            const replyButton = document.createElement('button');
            replyButton.type = 'button';
            replyButton.className =
                'btn-reply-action action-prepare-reply comment-action-btn';

            replyButton.dataset.postId = postId;
            replyButton.dataset.id = node.id;
            replyButton.dataset.author = authorName;
            replyButton.textContent = '💬 Reply';

            actionRow.append(
                likeButton,
                hahaButton,
                replyButton
            );

            const repliesContainer =
                document.createElement('div');

            repliesContainer.className =
                'comment-replies-container';

            item.append(
                header,
                contentEl,
                actionRow,
                repliesContainer
            );

            if (node.children?.length) {
                node.children.forEach(child => {
                    repliesContainer.appendChild(
                        processNode(child, depth + 1)
                    );
                });
            }

            return item;
        };

        rootTree.forEach(root => {
            fragment.appendChild(processNode(root, 0));
        });

        if (isReset) {
            list.innerHTML = '';
        } else {
            list.querySelectorAll('.action-load-more')
                .forEach(button => button.remove());
        }

        const state = getCommentPagination(
            postId,
            section,
            false
        );

        const pageWrapper = document.createElement('div');
        pageWrapper.className = 'comment-page-group';
        pageWrapper.dataset.commentPage = String(state.page);

        pageWrapper.appendChild(fragment);
        list.appendChild(pageWrapper);

        if (state.hasMore) {
            const loadMoreButton =
                document.createElement('button');

            loadMoreButton.type = 'button';
            loadMoreButton.className =
                'load-more-comments-btn action-load-more';

            loadMoreButton.dataset.postId = postId;
            loadMoreButton.textContent =
                'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';

            list.appendChild(loadMoreButton);
        }
    }

    // ------------------------------------------------------------
    // 7. COMMENT REACTION
    // ------------------------------------------------------------

    async function reactComment(
        commentId,
        type = 'like',
        sourceBtn = null
    ) {
        if (!isValidUUID(commentId)) return;

        if (!['like', 'haha'].includes(type)) return;

        const userId = await resolveCurrentUserId();

        if (!userId) {
            showToast(
                '⚠️ တုံ့ပြန်မှုပေးရန် အကောင့်ဝင်ရောက်ပေးပါ။',
                'warning'
            );
            return;
        }

        const lockKey = `c_react_${commentId}_${userId}`;

        if (_commentLocks.commentReactions.has(lockKey)) {
            return;
        }

        _commentLocks.commentReactions.add(lockKey);

        const item = getCommentItem(sourceBtn);

        if (!item) {
            _commentLocks.commentReactions.delete(lockKey);
            return;
        }

        const likeEl = item.querySelector('.comment-like-count');
        const hahaEl = item.querySelector('.comment-haha-count');

        const likeBtn = item.querySelector(
            '.action-react-comment[data-type="like"]'
        );

        const hahaBtn = item.querySelector(
            '.action-react-comment[data-type="haha"]'
        );

        const previousLikes =
            parseInt(likeEl?.textContent || '0', 10) || 0;

        const previousHahas =
            parseInt(hahaEl?.textContent || '0', 10) || 0;

        const previousUserReact =
            sourceBtn.dataset.activeReaction || '';

        const previousLikeClass =
            likeBtn?.className || '';

        const previousHahaClass =
            hahaBtn?.className || '';

        const newReaction =
            previousUserReact === type ? null : type;

        let nextLikes = previousLikes;
        let nextHahas = previousHahas;

        if (previousUserReact === type) {
            if (type === 'like') {
                nextLikes = Math.max(0, nextLikes - 1);
            } else {
                nextHahas = Math.max(0, nextHahas - 1);
            }
        } else {
            if (previousUserReact === 'like') {
                nextLikes = Math.max(0, nextLikes - 1);
            }

            if (previousUserReact === 'haha') {
                nextHahas = Math.max(0, nextHahas - 1);
            }

            if (type === 'like') nextLikes++;
            else nextHahas++;
        }

        if (likeEl) likeEl.textContent = nextLikes;
        if (hahaEl) hahaEl.textContent = nextHahas;

        if (likeBtn) {
            likeBtn.classList.toggle(
                'btn-react-active-like',
                newReaction === 'like'
            );

            likeBtn.dataset.activeReaction =
                newReaction === 'like' ? 'like' : '';
        }

        if (hahaBtn) {
            hahaBtn.classList.toggle(
                'btn-react-active-haha',
                newReaction === 'haha'
            );

            hahaBtn.dataset.activeReaction =
                newReaction === 'haha' ? 'haha' : '';
        }

        try {
            const client = window.supabaseClient;

            if (!client) {
                throw new Error('Supabase client missing');
            }

            let result;

            if (newReaction === null) {
                result = await client
                    .from('comment_reactions')
                    .delete()
                    .match({
                        comment_id: commentId,
                        user_id: userId
                    });
            } else {
                result = await client
                    .from('comment_reactions')
                    .upsert({
                        comment_id: commentId,
                        user_id: userId,
                        reaction_type: newReaction,
                        created_at: new Date().toISOString()
                    }, {
                        onConflict: 'comment_id,user_id'
                    });
            }

            if (result.error) throw result.error;

            item.querySelectorAll(
                '.action-react-comment'
            ).forEach(button => {
                button.dataset.activeReaction =
                    newReaction || '';
            });

        } catch (error) {
            console.error('Comment reaction error:', error);

            if (likeEl) likeEl.textContent = previousLikes;
            if (hahaEl) hahaEl.textContent = previousHahas;

            if (likeBtn) likeBtn.className = previousLikeClass;
            if (hahaBtn) hahaBtn.className = previousHahaClass;

            // Rollback dataset လည်း ပြန်ထားရန်
            if (likeBtn) {
                likeBtn.dataset.activeReaction =
                    previousUserReact === 'like' ? 'like' : '';
            }

            if (hahaBtn) {
                hahaBtn.dataset.activeReaction =
                    previousUserReact === 'haha' ? 'haha' : '';
            }

            showToast(
                '⚠️ တုံ့ပြန်မှု မအောင်မြင်ပါ။',
                'error'
            );

        } finally {
            _commentLocks.commentReactions.delete(lockKey);
        }
    }

    // ------------------------------------------------------------
    // 8. SUBMIT COMMENT
    // ------------------------------------------------------------

    async function executeSubmitPostComment(
        postId,
        text,
        section,
        parentId = null
    ) {
        if (!isValidUUID(postId)) {
            showToast('⚠️ Invalid Post ID', 'error');
            return;
        }

        const postType = resolvePostType(postId, section);

        const inputEl = section
            ? section.querySelector('.comment-input')
            : (
                document.getElementById(`commentInput_${postId}`) ||
                document.getElementById(`comment-input-${postId}`)
            );

        const rawText =
            text || (inputEl ? inputEl.value : '');

        const trimmedText = String(rawText).trim();

        if (!trimmedText) return;

        const activeParentId = isValidUUID(parentId)
            ? parentId
            : (
                isValidUUID(inputEl?.dataset.replyParentId)
                    ? inputEl.dataset.replyParentId
                    : null
            );

        const now = Date.now();

        if (
            now - (_commentLocks.lastSubmitTimes.get(postId) || 0) <
            CommentConfig.RATE_LIMIT_MS
        ) {
            showToast(
                '⏱️ ခေတ္တစောင့်ပြီးမှ နောက်တစ်ကြိမ် ရေးပါ။',
                'warning'
            );
            return;
        }

        if (detectSpam(trimmedText)) {
            showToast(
                '⚠️ မလိုလားအပ်သော စာသားများ (Spam) ပါဝင်နေပါသည်။',
                'error'
            );
            return;
        }

        if (_commentLocks.commentSubmitting.has(postId)) {
            return;
        }

        const cleanText = sanitizeInput(
            trimmedText.substring(
                0,
                CommentConfig.MAX_COMMENT_LENGTH
            )
        );

        const button = section
            ? section.querySelector('.btn-send-comment')
            : document.getElementById(
                `btn-send-comment-${postId}`
            );

        if (button) button.disabled = true;

        _commentLocks.commentSubmitting.add(postId);
        _commentLocks.lastSubmitTimes.set(postId, now);

        try {
            const client = window.supabaseClient;

            if (!client) {
                throw new Error('Supabase client missing');
            }

            const { data: sessionData } =
                await client.auth.getSession();

            const session = sessionData?.session;

            if (session?.expires_at) {
                const remaining =
                    session.expires_at -
                    Math.floor(Date.now() / 1000);

                if (remaining < 300) {
                    const { error: refreshError } =
                        await client.auth.refreshSession();

                    if (refreshError) throw refreshError;
                }
            }

            const userId = await resolveCurrentUserId();

            if (!userId) {
                showToast(
                    'Comment ရေးရန် အကောင့်ဝင်ပါ။',
                    'warning'
                );

                if (window.showAuthModal) {
                    window.showAuthModal();
                }

                return;
            }

            const userProfile =
                window._state?.currentUserData || {};

            const insertData = {
                post_id: postId,
                post_type: postType,
                user_id: userId,
                content: cleanText,
                parent_id: activeParentId,
                author_display_name:
                    userProfile.display_name ||
                    userProfile.username ||
                    'Unknown User',
                author_avatar_url:
                    getSafeAvatarUrl(userProfile.avatar_url),
                created_at: new Date().toISOString()
            };

            const { data: inserted, error } = await client
                .from('comments')
                .insert([insertData])
                .select()
                .single();

            if (error) {
                console.error('Comment insert failed:', error);
                throw error;
            }

            console.log('Comment inserted:', inserted?.id);

            if (inputEl) {
                inputEl.value = '';
                delete inputEl.dataset.replyParentId;
                inputEl.placeholder = 'မှတ်ချက် ရေးရန်...';
            }

            await fetchPostComments(postId, section, true);

            updateCommentCountUI(postId, 1);

        } catch (error) {
            console.error('Comment submit error:', error);

            const code = error?.code;
            let message = 'Comment ပို့၍ မရပါ။';

            if (code === 'P0001') {
                message =
                    '⏱️ Comment တစ်ခုနဲ့တစ်ခု ၃ စက္ကန့် စောင့်ပေးပါ။';
            } else if (code === '42501') {
                message =
                    '❌ Comment ရေးရန် ခွင့်ပြုချက်မရှိပါ။';
            }

            showToast(message, 'error');

        } finally {
            _commentLocks.commentSubmitting.delete(postId);

            if (button) button.disabled = false;
        }
    }

    // ------------------------------------------------------------
    // 9. EDIT COMMENT
    // ------------------------------------------------------------

    function startEditComment(button) {
        const item = getCommentItem(button);
        const contentEl = getCommentContent(item);

        if (!item || !contentEl) return;

        if (item.querySelector('.comment-edit-input')) return;

        const originalContent = getCommentText(item);

        _editStateMap.set(item, {
            originalContent
        });

        const wrapper = document.createElement('div');
        wrapper.style.marginTop = '6px';

        const textarea = document.createElement('textarea');
        textarea.className = 'comment-edit-input';
        textarea.rows = 2;
        textarea.maxLength = CommentConfig.MAX_COMMENT_LENGTH;
        textarea.value = originalContent;
        textarea.style.cssText =
            'width:100%;padding:8px;box-sizing:border-box;font-size:15px;';

        const actions = document.createElement('div');
        actions.style.cssText =
            'display:flex;gap:6px;justify-content:flex-end;margin-top:4px;';

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'action-cancel-edit';
        cancel.textContent = 'Cancel';

        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'action-save-edit';
        save.textContent = 'Save';
        save.style.cssText =
            'font-size:13px;background:#264653;color:#fff;border:none;padding:4px 10px;border-radius:4px;';

        actions.append(cancel, save);
        wrapper.append(textarea, actions);

        contentEl.replaceChildren(wrapper);
        textarea.focus();
    }

    function cancelEditComment(button) {
        const item = getCommentItem(button);
        const contentEl = getCommentContent(item);

        if (!item || !contentEl) return;

        const state = _editStateMap.get(item);

        if (!state) return;

        contentEl.textContent = state.originalContent;
        _editStateMap.delete(item);
    }

    async function saveEditComment(button) {
        const item = getCommentItem(button);
        const contentEl = getCommentContent(item);
        const textarea = item?.querySelector('.comment-edit-input');

        if (!item || !contentEl || !textarea) return;

        const newText = textarea.value.trim();

        if (!newText) {
            showToast(
                '⚠️ Comment အလွတ်မဖြစ်ရပါ။',
                'warning'
            );
            return;
        }

        if (newText.length > CommentConfig.MAX_COMMENT_LENGTH) {
            showToast(
                'စာလုံးရေ ကန့်သတ်ချက် ကျော်နေပါသည်။',
                'warning'
            );
            return;
        }

        if (detectSpam(newText)) {
            showToast('⚠️ Spam ပါဝင်နေပါသည်။', 'error');
            return;
        }

        button.disabled = true;

        try {
            const { error } = await window.supabaseClient
                .from('comments')
                .update({
                    content: sanitizeInput(newText)
                })
                .eq('id', item.dataset.commentId);

            if (error) throw error;

            contentEl.textContent = newText;
            _editStateMap.delete(item);

            showToast(
                '✏️ Comment ပြင်ဆင်ပြီးပါပြီ။',
                'success'
            );

        } catch (error) {
            console.error('Edit comment error:', error);

            showToast(
                '❌ ပြင်ဆင်၍မရပါ။',
                'error'
            );

        } finally {
            button.disabled = false;
        }
    }

    // ------------------------------------------------------------
    // 10. DELETE COMMENT
    // ------------------------------------------------------------

    window.deleteComment = async function(commentId, postId) {
        if (!isValidUUID(commentId)) return;

        if (!confirm('ဤ Comment ကို ဖျက်ရန် သေချာပါသလား?')) {
            return;
        }

        try {
            const client = window.supabaseClient;

            const { error } = await client
                .from('comments')
                .delete()
                .eq('id', commentId);

            if (error) throw error;

            document.querySelectorAll('.comment-item-box').forEach(item => {
                if (item.dataset.commentId === commentId) {
                    item.remove();
                }
            });

            if (postId) {
                updateCommentCountUI(postId, -1);
            }

            showToast(
                '🗑️ Comment ဖျက်ပြီးပါပြီ။',
                'success'
            );

        } catch (error) {
            console.error('Delete comment error:', error);

            showToast(
                '❌ Comment ဖျက်၍မရပါ။',
                'error'
            );
        }
    };

    // ------------------------------------------------------------
    // 11. COMMENT SECTION
    // ------------------------------------------------------------

    window.toggleCommentSection = async function(
        postId,
        postType = null,
        suppliedSection = null
    ) {
        if (!isValidUUID(postId)) return;

        const section = getSection(postId, suppliedSection);

        if (!section) return;

        if (
            !section.dataset.postType &&
            ['feed', 'page', 'profile'].includes(postType)
        ) {
            section.dataset.postType = postType;
        }

        const isHidden =
            section.style.display === 'none' ||
            !section.style.display;

        section.style.display =
            isHidden ? 'block' : 'none';

        if (isHidden) {
            await fetchPostComments(
                postId,
                section,
                true
            );
        }
    };

    window.loadComments = async function(
        postId,
        suppliedSection = null
    ) {
        if (!isValidUUID(postId)) return;

        const section = getSection(
            postId,
            suppliedSection
        );

        await fetchPostComments(
            postId,
            section,
            true
        );
    };

    window.submitComment = async function(
        postId,
        suppliedSection = null
    ) {
        if (!isValidUUID(postId)) return;

        const section = getSection(
            postId,
            suppliedSection
        );

        const input = section
            ? section.querySelector('.comment-input')
            : (
                document.getElementById(`comment-input-${postId}`) ||
                document.getElementById(`commentInput_${postId}`)
            );

        const content = input?.value?.trim() || '';

        if (!content) {
            showToast(
                'Comment စာသား ရိုက်ထည့်ပါ။',
                'warning'
            );
            return;
        }

        const userId = await resolveCurrentUserId();

        if (!userId) {
            showToast(
                'Comment ရေးရန် အကောင့်ဝင်ပါ။',
                'warning'
            );

            if (window.showAuthModal) {
                window.showAuthModal();
            }

            return;
        }

        await executeSubmitPostComment(
            postId,
            content,
            section
        );
    };

    // ------------------------------------------------------------
    // 12. EVENT DELEGATION
    // ------------------------------------------------------------

    document.addEventListener('click', async function(event) {
        const target = event.target;

        if (!(target instanceof Element)) return;

        // Toggle Comment
        const toggleButton = target.closest(
            '[data-action="toggle-comment"]'
        );

        if (toggleButton) {
            event.preventDefault();

            const card = toggleButton.closest('.post-card');
            const section = card?.querySelector('.comment-section');

            const postId =
                toggleButton.dataset.postId ||
                card?.dataset.postId;

            if (postId) {
                await window.toggleCommentSection(
                    postId,
                    section?.dataset.postType || null,
                    section
                );
            }

            return;
        }

        // Submit Comment
        const sendButton =
            target.closest('[data-action="send-comment"]') ||
            target.closest('.btn-send-comment') ||
            target.closest('[id^="btn-send-comment-"]');

        if (sendButton) {
            event.preventDefault();
            event.stopPropagation();

            const postId =
                sendButton.dataset.postId ||
                sendButton.getAttribute('data-post-id') ||
                sendButton.id?.replace(
                    /^btn-send-comment-/,
                    ''
                );

            if (!isValidUUID(postId)) {
                showToast('⚠️ Post ID မတွေ့ပါ။', 'error');
                return;
            }

            await window.submitComment(
                postId,
                sendButton.closest('.comment-section')
            );

            return;
        }

        // Read More / Read Less
        const expandButton = target.closest(
            '.action-toggle-expand'
        );

        if (expandButton) {
            event.preventDefault();

            const item = getCommentItem(expandButton);

            const shortText =
                item?.querySelector('.comment-short-text');

            const fullText =
                item?.querySelector('.comment-full-text');

            if (!shortText || !fullText) return;

            const expanded =
                shortText.style.display === 'none';

            shortText.style.display =
                expanded ? 'inline' : 'none';

            fullText.style.display =
                expanded ? 'none' : 'inline';

            expandButton.textContent =
                expanded ? '... Read more' : ' See less';

            return;
        }

        // Reaction
        const reactionButton = target.closest(
            '.action-react-comment'
        );

        if (reactionButton) {
            event.preventDefault();

            await reactComment(
                reactionButton.dataset.id,
                reactionButton.dataset.type,
                reactionButton
            );

            return;
        }

        // Reply
        const replyButton = target.closest(
            '.action-prepare-reply'
        );

        if (replyButton) {
            event.preventDefault();

            const section =
                replyButton.closest('.comment-section');

            const postId = replyButton.dataset.postId;

            const input = section?.querySelector('.comment-input') ||
                document.getElementById(`commentInput_${postId}`) ||
                document.getElementById(`comment-input-${postId}`);

            if (input) {
                input.dataset.replyParentId =
                    replyButton.dataset.id;

                input.placeholder =
                    `Replying to @${replyButton.dataset.author || 'User'}...`;

                input.focus();
            }

            return;
        }

        // Edit
        const editButton = target.closest(
            '.action-edit-comment'
        );

        if (editButton) {
            event.preventDefault();
            startEditComment(editButton);
            return;
        }

        // Cancel Edit
        const cancelButton = target.closest(
            '.action-cancel-edit'
        );

        if (cancelButton) {
            event.preventDefault();
            cancelEditComment(cancelButton);
            return;
        }

        // Save Edit
        const saveButton = target.closest(
            '.action-save-edit'
        );

        if (saveButton) {
            event.preventDefault();
            await saveEditComment(saveButton);
            return;
        }

        // Delete
        const deleteButton = target.closest(
            '[data-action="delete-comment"], .action-delete-comment'
        );

        if (deleteButton) {
            event.preventDefault();

            await window.deleteComment(
                deleteButton.dataset.commentId ||
                deleteButton.dataset.id,
                deleteButton.dataset.postId
            );

            return;
        }

        // --------------------------------------------------------
        // LOAD MORE
        // --------------------------------------------------------

        const loadMoreButton = target.closest(
            '.action-load-more'
        );

        if (loadMoreButton) {
            event.preventDefault();

            const postId = loadMoreButton.dataset.postId;

            const section =
                loadMoreButton.closest('.comment-section');

            if (!isValidUUID(postId)) return;

            const state = getCommentPagination(
                postId,
                section,
                false
            );

            if (
                !state ||
                state.loading ||
                !state.hasMore
            ) {
                return;
            }

            const previousPage = state.page;

            loadMoreButton.disabled = true;
            loadMoreButton.textContent =
                '⏳ ရယူနေပါသည်...';

            // Loading Lock ကို ဒီနေရာမှာ မသတ်မှတ်ပါ။
            // fetchPostComments() ကသာ ထိန်းချုပ်မည်။
            state.page = previousPage + 1;

            try {
                const success = await fetchPostComments(
                    postId,
                    section,
                    false
                );

                if (!success) {
                    // Fetch Error ဖြစ်လျှင် Page နံပါတ် ပြန်ထားရန်
                    if (state.page === previousPage + 1) {
                        state.page = previousPage;
                    }

                    // မူလ More Button ရှိနေသေးလျှင် ပြန်ဖွင့်ရန်
                    if (loadMoreButton.isConnected) {
                        loadMoreButton.disabled = false;
                        loadMoreButton.textContent =
                            'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';
                    } else if (
                        state.hasMore &&
                        listHasCommentPage(section)
                    ) {
                        restoreLoadMoreButton(
                            section,
                            postId
                        );
                    }
                }

            } catch (error) {
                console.error('Load More handler error:', error);

                if (state.page === previousPage + 1) {
                    state.page = previousPage;
                }

                if (loadMoreButton.isConnected) {
                    loadMoreButton.disabled = false;
                    loadMoreButton.textContent =
                        'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';
                }
            }

            return;
        }
    });

    // ------------------------------------------------------------
    // LOAD MORE HELPERS
    // ------------------------------------------------------------

    function listHasCommentPage(section) {
        return !!section?.querySelector(
            '.comments-list .comment-page-group'
        );
    }

    function restoreLoadMoreButton(section, postId) {
        const list = section?.querySelector('.comments-list');

        if (!list) return;

        if (list.querySelector('.action-load-more')) return;

        const button = document.createElement('button');

        button.type = 'button';
        button.className =
            'load-more-comments-btn action-load-more';

        button.dataset.postId = postId;
        button.textContent =
            'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';

        list.appendChild(button);
    }

    // ------------------------------------------------------------
    // 13. ENTER KEY SUBMISSION
    // ------------------------------------------------------------

    document.addEventListener('keydown', function(event) {
        const input = event.target;

        if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            !input ||
            !input.matches(
                '.comment-input, [id^="comment-input-"], [id^="commentInput_"]'
            )
        ) {
            return;
        }

        event.preventDefault();

        const postId =
            input.dataset.postId ||
            input.id
                ?.replace('commentInput_', '')
                .replace('comment-input-', '');

        if (!isValidUUID(postId)) return;

        window.submitComment(
            postId,
            input.closest('.comment-section')
        );
    });

    // ------------------------------------------------------------
    // 14. EXPORTS
    // ------------------------------------------------------------

    window.fetchPostComments = fetchPostComments;

    window.reactComment = reactComment;

    window.submitPostComment = function(
        postId,
        text,
        section,
        parentId = null
    ) {
        if (typeof window.requireAuth === 'function') {
            window.requireAuth(() => {
                executeSubmitPostComment(
                    postId,
                    text,
                    section,
                    parentId
                );
            });
        } else {
            executeSubmitPostComment(
                postId,
                text,
                section,
                parentId
            );
        }
    };

    // ------------------------------------------------------------
    // 15. NOTIFICATION COMMENT DEEP LINK
    // ------------------------------------------------------------

    window.openCommentDeepLink = async function({
        postId,
        commentId,
        postType
    } = {}) {
        if (
            !isValidUUID(postId) ||
            !isValidUUID(commentId) ||
            !['feed', 'profile', 'page'].includes(postType)
        ) {
            return false;
        }

        const client = window.supabaseClient;

        if (!client) return false;

        try {
            const { data: target, error: targetError } =
                await client
                    .from('comments')
                    .select('id,post_id,post_type,created_at')
                    .eq('id', commentId)
                    .eq('post_id', postId)
                    .eq('post_type', postType)
                    .maybeSingle();

            if (targetError) throw targetError;

            if (!target) {
                showToast(
                    'ဒီမှတ်ချက်ကို ရှာမတွေ့ပါ။',
                    'warning'
                );
                return false;
            }

            let section = null;

            document.querySelectorAll('.post-card').forEach(card => {
                if (
                    !section &&
                    card.dataset.postId === postId
                ) {
                    const candidate =
                        card.querySelector('.comment-section');

                    const candidateType =
                        candidate?.dataset.postType ||
                        card.dataset.postType;

                    if (
                        candidate &&
                        candidateType === postType
                    ) {
                        section = candidate;
                    }
                }
            });

            if (!section) {
                console.warn(
                    '[CommentDeepLink] Post not rendered.',
                    { postId, postType }
                );
                return false;
            }

            section.style.display = 'block';

            const list = getCommentList(section, postId);

            if (!list) return false;

            const { count, error: countError } =
                await client
                    .from('comments')
                    .select('id', {
                        count: 'exact',
                        head: true
                    })
                    .eq('post_id', postId)
                    .eq('post_type', postType)
                    .lt('created_at', target.created_at);

            if (countError) throw countError;

            const pageSize = CommentConfig.PAGE_SIZE;

            const estimatedPage = Math.floor(
                Math.max(0, count || 0) / pageSize
            );

            const offsets = new Set([
                0,
                estimatedPage * pageSize,
                Math.max(0, estimatedPage - 1) * pageSize,
                (estimatedPage + 1) * pageSize
            ]);

            for (let distance = 2; distance <= 5; distance++) {
                offsets.add(
                    Math.max(0, estimatedPage - distance) *
                    pageSize
                );

                offsets.add(
                    (estimatedPage + distance) *
                    pageSize
                );
            }

            let foundComments = null;
            let foundOffset = -1;

            for (const offset of offsets) {
                const { data, error } = await client.rpc(
                    'get_post_comments',
                    {
                        p_post_id: postId,
                        p_post_type: postType,
                        p_limit: pageSize,
                        p_offset: offset
                    }
                );

                if (error) throw error;

                if (
                    Array.isArray(data) &&
                    data.some(comment =>
                        comment.id === commentId
                    )
                ) {
                    foundComments = data;
                    foundOffset = offset;
                    break;
                }
            }

            if (!foundComments) {
                showToast(
                    'မှတ်ချက်ကို ရှာမတွေ့ပါ။ Post ကို ပြန်ဖွင့်ပြီး စမ်းပါ။',
                    'warning'
                );
                return false;
            }

            const state = getCommentPagination(
                postId,
                section,
                true
            );

            state.page = Math.floor(
                foundOffset / pageSize
            );

            state.hasMore =
                foundComments.length === pageSize;

            // Deep Link မှာ ပထမ Page ကို မတင်ထားသေးပါ။
            // Collapse ဖြစ်လျှင် ပထမ Page ကို ပြန် Fetch လုပ်မည်။
            state.firstPageHasMore = false;

            await renderCommentList(
                foundComments,
                postId,
                list,
                true,
                section
            );

            const item = Array.from(
                list.querySelectorAll('.comment-item-box')
            ).find(element =>
                element.dataset.commentId === commentId
            );

            if (!item) {
                showToast(
                    'မှတ်ချက်ကို ပြသ၍မရပါ။',
                    'warning'
                );
                return false;
            }

            item.classList.add(
                'comment-deep-link-highlight'
            );

            item.scrollIntoView({
                behavior: 'smooth',
                block: 'center'
            });

            window.setTimeout(() => {
                item.classList.remove(
                    'comment-deep-link-highlight'
                );
            }, 5000);

            return true;

        } catch (error) {
            console.error(
                '[CommentDeepLink] Failed:',
                error
            );

            showToast(
                'မှတ်ချက်ကို ဖွင့်၍မရပါ။',
                'error'
            );

            return false;
        }
    };

    console.log(
        '✅ comment.js loaded: Feed / Profile / Page compatible.'
    );

})();
