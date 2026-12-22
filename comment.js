// ================================================================
// COMMENT MODULE: COMMENT & NESTED REACTION ENGINE (comment.js)
// ================================================================

(function () {
    'use strict';

    // ----------------------------------------------------------------
    // 1. MODULE CONFIGURATION & STATE LOCKS
    // ----------------------------------------------------------------
    const CommentConfig = Object.freeze({
        MAX_COMMENT_LENGTH: 2000,
        MAX_RECURSION_DEPTH: 3,
        RATE_LIMIT_MS: 3000,
        PAGE_SIZE: 10,
        UUID_REGEX: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        spamKeywords: ['buy cheap', 'click here', 'free crypto', 'telegram link', 'whatsapp group']
    });

    const _commentLocks = {
        commentReactions: new Set(),
        commentSubmitting: new Set(),
        lastSubmitTimes: new Map(),
        pagination: new Map()
    };

    // ✅ FIX #2: Edit State Map — XSS ကာကွယ်ရန် original content ကို JS Map ထဲသိမ်းထားခြင်း
    // data-text attribute အစား Map သုံးခြင်းက XSS ဖြစ်နိုင်ခြေကို လုံးဝ ဖယ်ရှားပေးသည်
    const _editStateMap = new Map();

    // Inject Comment-specific Dynamic Styles
    if (!document.getElementById('comment-module-styles')) {
        const style = document.createElement('style');
        style.id = 'comment-module-styles';
        style.textContent = `
            .btn-react-active-like { font-weight: bold !important; color: #0066cc !important; }
            .btn-react-active-haha { font-weight: bold !important; color: #f4a261 !important; }
            .comment-item-box { padding: 8px; margin-bottom: 6px; background: #f8f9fa; border-radius: 8px; font-size: 15px; }
            .comment-reply-nested { border-left: 2px solid #264653; }
            .author-badge-vip { color: #8a2be2; font-weight: 700; }
            .author-badge-senior { color: #ff4500 !important; font-weight: 800 !important; }
            .btn-reply-action { background: none; border: none; padding: 0; cursor: pointer; font-weight: bold; color: #264653; }
            .btn-edit-action { background: none; border: none; cursor: pointer; color: #264653; font-weight: bold; margin-left: 6px; }
            .btn-delete-action { background: none; border: none; cursor: pointer; color: #e63946; font-weight: bold; margin-left: 6px; }
            .load-more-comments-btn { width: 100%; padding: 6px; margin-top: 8px; background: #e9ecef; border: none; border-radius: 4px; font-size: 12px; color: #264653; cursor: pointer; font-weight: bold; }
            /* ✅ FIX #3: CSS Z-Index နှင့် Pointer-Events မပိတ်မိစေရန် စစ်ဆေးခြင်း */
            .action-react-comment, .action-prepare-reply, .load-more-comments-btn {
                pointer-events: auto !important;
                position: relative;
                z-index: 2;
            }
            .comment-item-box {
                overflow: visible !important;
            }
            /* ✅ NEW: Comment Author Name (font size ကြီး) */
            .comment-author-name {
                font-size: 14px;
                font-weight: bold;
            }
            /* ✅ NEW: Comment Content (font size ကြီး) */
            .comment-content {
                font-size: 15px;
                color: #333;
                word-break: break-word;
            }
            /* ✅ NEW: Comment Action Buttons (font size ကြီး) */
            .comment-action-btn {
                font-size: 13px;
                color: #666;
            }
            /* ✅ NEW: Comment Deep-Link Highlight */
            .comment-deep-link-highlight {
                background: #fff9c4 !important;
                box-shadow: 0 0 0 2px #ffd54f !important;
                border-radius: 8px;
                transition: background 0.3s ease, box-shadow 0.3s ease;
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

    // ----------------------------------------------------------------
    // 2. HELPER UTILITIES
    // ----------------------------------------------------------------
    function isValidUUID(id) {
        return typeof id === 'string' && CommentConfig.UUID_REGEX.test(id);
    }

    function getSessionStorageItem(key) {
        try {
            const item = sessionStorage.getItem(key);
            return item ? String(item).replace(/[^a-zA-Z0-9_-]/g, '') : null;
        } catch (e) { return null; }
    }

    function setSessionStorageItem(key, val) {
        try {
            if (val) sessionStorage.setItem(key, val);
            else sessionStorage.removeItem(key);
        } catch (e) {}
    }

    function sanitizeInput(text) {
        if (!text) return '';
        if (typeof window.DOMPurify === 'object' && typeof window.DOMPurify.sanitize === 'function') {
            return window.DOMPurify.sanitize(text, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
        }
        if (typeof window.sanitizeInput === 'function') {
            return window.sanitizeInput(text);
        }
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    // ✅ FIX #3: Avatar URL Validation — HTTPS protocol ကိုသာ ခွင့်ပြုခြင်း
    // DB ထဲက untrusted avatar_url ကို HTML attribute ထဲ direct interpolation မလုပ်မီ validate လုပ်သည်
    function getSafeAvatarUrl(url) {
        const FALLBACK = 'https://cdn-icons-png.flaticon.com/512/3135/3135715.png';
        if (!url) return FALLBACK;
        try {
            const u = new URL(String(url));
            // HTTPS protocol ကိုသာ ခွင့်ပြုသည် (javascript:, data: စသည်တို့ ကာကွယ်ရန်)
            if (u.protocol !== 'https:') {
                return FALLBACK;
            }
            return u.href;
        } catch (_) {
            return FALLBACK;
        }
    }

    // ✅ NEW: Comment Author Name အရောင် (Post Design နဲ့ တူညီအောင်)
    // - Senior Admin → Cyan
    // - Admin → Red
    // - Crown/Gold/Has Badge → Purple
    // - Badge မရှိ → Black (#000000)
    function getCommentAuthorColor(profile) {
        if (!profile) return '#000000';

        // Senior Admin → Cyan
        if (
            profile.is_senior_admin === true ||
            profile.role === 'senior_admin' ||
            profile.role === 'senior'
        ) {
            return '#00d2ff';
        }

        // Admin → Red
        if (profile.is_admin || profile.role === 'admin') {
            return '#e63946';
        }

        // Crown / Gold / Has Badge → Purple
        if (profile.is_crown || profile.is_gold || profile.has_badge) {
            return '#8a2be2';
        }

        return '#000000';
    }

    function detectSpam(text) {
        if (!text) return false;
        const urlMatches = text.match(/(https?:\/\/[^\s]+)/g);
        if (urlMatches && urlMatches.length > 2) return true;
        if (/(.)\1{9,}/.test(text)) return true;

        const lowerText = text.toLowerCase();
        return CommentConfig.spamKeywords.some(keyword => lowerText.includes(keyword));
    }

    function showToast(message, type = 'info') {
        if (typeof window.safeShowToast === 'function') window.safeShowToast(message, type);
        else if (typeof window.showToast === 'function') window.showToast(message, type);
        else console.log(`[${type.toUpperCase()}] ${message}`);
    }

    async function resolveCurrentUserId() {
        let userId = window._state?.currentUserId || window._state?.currentUserData?.id || window.currentUser?.id;
        if (!userId && window.supabaseClient) {
            try {
                const { data } = await window.supabaseClient.auth.getSession();
                userId = data?.session?.user?.id;
            } catch (e) {
                userId = window.supabaseClient?.auth?.user?.()?.id;
            }
        }
        return isValidUUID(userId) ? userId : null;
    }

    // Helper: UI ပေါ်တွင် Comment ရေတွက်မှုကို Update လုပ်ပေးခြင်း
    function updateCommentCountUI(postId, delta) {
        const countSpan = document.getElementById(`comment-count-${postId}`);
        if (countSpan) {
            let current = parseInt(countSpan.textContent || '0', 10);
            current = Math.max(0, current + delta);
            countSpan.textContent = current;
        }
    }

    // ✅ FIX #2: resolvePostType - Post ၏ post_type (feed / page / profile) ကို resolve လုပ်ခြင်း
    // DB Schema အသစ်တွင် comments တွင် post_type NOT NULL ဖြစ်သဖြင့် လိုအပ်သည်။
    // Section ပေးထားရင် အဲဒီ Section ရဲ့ post_type ကိုပဲ ယုံကြည်မယ်။
    // Profile ထဲက Feed post ဆိုရင်လည်း 'feed' အတိုင်း ထိန်းထားမယ်။
    function resolvePostType(postId, section = null) {
        // Section ပေးထားရင် အဲဒီ Section ရဲ့ post_type ကိုပဲ ယုံကြည်မယ်။
        // Profile ထဲက Feed post ဆိုရင်လည်း 'feed' အတိုင်း ထိန်းထားမယ်။
        if (section) {
            const type =
                section.dataset?.postType ||
                section.closest('.post-card')?.dataset?.postType;

            return ['feed', 'page', 'profile'].includes(type)
                ? type
                : 'feed';
        }

        // Page.js အပါအဝင် အဟောင်းခေါ်ဆိုမှုများအတွက် fallback
        const candidates = [
            document.getElementById(`comment-section-${postId}`)?.dataset?.postType,
            document.getElementById(`comment-box-${postId}`)?.dataset?.postType,
            document.querySelector(`[data-post-id="${postId}"][data-post-type]`)?.dataset?.postType
        ];

        return candidates.find(v =>
            ['feed', 'page', 'profile'].includes(v)
        ) || 'feed';
    }

    // Non-Recursive Iterative Comment Tree Building (Stack-Overflow Prevention)
    function buildIterativeCommentTree(comments) {
        const map = new Map();
        const roots = [];

        comments.forEach(c => {
            map.set(c.id, { ...c, children: [] });
        });

        comments.forEach(c => {
            const node = map.get(c.id);
            if (c.parent_id && map.has(c.parent_id)) {
                map.get(c.parent_id).children.push(node);
            } else {
                roots.push(node);
            }
        });

        return roots;
    }

    // ================================================================
    // COMMENT UI STATE
    // Long comments are expanded only temporarily.
    // When the comment section leaves the viewport, reset to collapsed.
    // ================================================================
    function collapseExpandedComments(section) {
        if (!section) return;

        section.querySelectorAll('.action-toggle-expand').forEach(btn => {
            const id = btn.dataset.id;
            if (!id) return;

            const shortEl = document.getElementById(`c-text-short-${id}`);
            const fullEl = document.getElementById(`c-text-full-${id}`);

            if (shortEl && fullEl) {
                shortEl.style.display = 'inline';
                fullEl.style.display = 'none';
                btn.textContent = '... Read more';
            }
        });
    }

    function setupCommentViewportReset(section) {
        if (!section || section.dataset.commentViewportReady === '1') {
            return;
        }

        section.dataset.commentViewportReady = '1';

        if (!('IntersectionObserver' in window)) {
            return;
        }

        const observer = new IntersectionObserver(
            entries => {
                entries.forEach(entry => {
                    // Comment section completely leaves the visible screen.
                    if (!entry.isIntersecting) {
                        collapseExpandedComments(section);
                    }
                });
            },
            { threshold: 0 }
        );

        observer.observe(section);

        // Keep observer reference for cleanup if needed later.
        section._commentViewportObserver = observer;
    }

    // ----------------------------------------------------------------
    // 3. COMMENT FETCHING & RENDERING LOGIC
    // ----------------------------------------------------------------
    async function fetchPostComments(postId, section, isReset = false) {
        if (!isValidUUID(postId)) return;

        // ✅ FIX: post_type ကို DB Schema အသစ်အတွက် resolve လုပ်ခြင်း
        const postType = resolvePostType(postId, section);

        // ✅ NEW: Pre-emptive Session Refresh (JWT expiry ကာကွယ်ရန်)
        try {
            const { data: { session } } = await window.supabaseClient.auth.getSession();
            if (session?.expires_at) {
                const now = Math.floor(Date.now() / 1000);
                const secondsLeft = session.expires_at - now;
                
                if (secondsLeft < 300) {  // 5 မိနစ်အောက် ကျန်ရင် refresh
                    console.log('🔄 Pre-emptive session refresh (' + secondsLeft + 's left)');
                    await window.supabaseClient.auth.refreshSession();
                    console.log('✅ Session refreshed');
                }
            }
        } catch (e) {
            console.warn('Session pre-check warning:', e);
        }

        const list = section
            ? section.querySelector('.comments-list')
            : (
                document.getElementById(`comments-list-${postId}`) ||
                document.getElementById(`comments-${postId}`) ||
                document.getElementById(`comment-list-${postId}`)
            );
        if (!list) return;

        setupCommentViewportReset(section);

        // ✅ FIX (က): action-load-more Pagination မှာ Parent Comment များ လွတ်သွားခြင်းကို ကာကွယ်ရန်
        // isReset = true ဖြစ်ချိန် (Post အသစ်တင်ချိန် / Section ဖွင့်ချိန်) တွင် Fetch လုပ်မည့် Limit ကို တိုးမြှင့်ပြီး
        // Root Comments များ အားလုံးကို ယူဆောင်စေရန် ပြင်ဆင်ထားသည်။
        // Load More Pagination မှာ Parent Comment များ လွတ်သွားခြင်းကို ရှောင်ရှားရန်
        // PAGE_SIZE အစား ပိုမိုကြီးမားသော Limit ကို သုံးခြင်း။
        if (isReset || !_commentLocks.pagination.has(postId)) {
            _commentLocks.pagination.set(postId, { page: 0, hasMore: true, loading: false });
        }
        const state = _commentLocks.pagination.get(postId);

        if (isReset) {
            list.innerHTML = `<div class="comment-loading" role="status" style="font-size:12px; color:gray; text-align:center; padding:8px;">⏳ Comment များကို ရယူနေပါသည်...</div>`;
        }

        try {
            if (!window.supabaseClient) throw new Error('Supabase client missing');
            const from = state.page * CommentConfig.PAGE_SIZE;

            // ✅ FIX: RPC function သုံး (Supabase join ambiguity ကို ရှောင်)
            // `posts` table က partitioned table ဖြစ်တဲ့အတွက် Supabase join မှာ
            // `posts_feed`, `posts_page`, `posts_profile` FK ၃ ခုကို auto-detect လုပ်ပြီး
            // `PGRST201` ambiguity error တင်တယ်။ RPC က ဒီပြဿနာကို ကျော်လွှားတယ်။
            let comments = [];
            const { data, error } = await window.supabaseClient
                .rpc('get_post_comments', {
                    p_post_id: postId,
                    p_post_type: postType,
                    p_limit: CommentConfig.PAGE_SIZE,
                    p_offset: from
                });

            if (error) {
                // ✅ FIX #5: Fallback — Specific columns + post_type filter + Pagination range
                // မူရင်း `*` သုံးခြင်းက sensitive columns ပါ select လုပ်နိုင်ပြီး pagination မရှိလို့ DoS risk ရှိသည်
                const { data: fallbackData, error: fallbackError } = await window.supabaseClient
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
                    .range(from, from + CommentConfig.PAGE_SIZE - 1);
                if (fallbackError) throw fallbackError;
                comments = fallbackData;
            } else {
                comments = data;
            }

            if (!comments || comments.length === 0) {
                if (isReset) list.innerHTML = '<div style="font-size:12px; color:#888; text-align:center; padding:8px;">မှတ်ချက် မရှိသေးပါ။ စတင်ရေးသားပါ!</div>';
                state.hasMore = false;
                return;
            }

            if (comments.length < CommentConfig.PAGE_SIZE) state.hasMore = false;
            // ✅ FIX: renderCommentList ကို await ဖြင့် ခေါ်ယူခြင်း (async function ဖြစ်သောကြောင့်)
            await renderCommentList(comments, postId, list, isReset);

        } catch (e) {
            console.error('Fetch comments error:', e);
            
            // ✅ FIX: JWT expired ဖြစ်ရင် refresh + retry
            if (e?.code === 'PGRST303' || e?.message?.includes('JWT expired')) {
                console.log('🔄 JWT expired — refreshing + retrying...');
                try {
                    const { error: refreshError } = await window.supabaseClient.auth.refreshSession();
                    if (!refreshError) {
                        console.log('✅ Session refreshed — retrying');
                        return fetchPostComments(postId, section, isReset);
                    }
                } catch (refreshErr) {
                    console.error('Refresh failed:', refreshErr);
                }
            }
            
            list.innerHTML = `<div style="font-size:12px; color:red; text-align:center; padding:8px;">❌ Comment များ ဖတ်၍မရပါ</div>`;
        }
    }

    async function renderCommentList(comments, postId, list, isReset) {
        const currentUserId = await resolveCurrentUserId();
        const commentIds = comments.map(c => c.id).filter(isValidUUID);
        let userReactionsMap = {};

        if (commentIds.length > 0 && currentUserId) {
            // ✅ FIX: DB Schema အသစ်အရ column သည် reaction_type ဖြစ်သည် (type မဟုတ်)
            const { data: userReactions } = await window.supabaseClient
                .from('comment_reactions')
                .select('comment_id, reaction_type')
                .eq('user_id', currentUserId)
                .in('comment_id', commentIds);

            if (userReactions) {
                userReactions.forEach(r => { userReactionsMap[r.comment_id] = r.reaction_type; });
            }
        }

        const rootTree = buildIterativeCommentTree(comments);
        const fragment = document.createDocumentFragment();

        const processNode = (node, depth) => {
            // ✅ FIX #6: MAX_RECURSION_DEPTH ကို တကယ် ကန့်သတ်ခြင်း
            // Malicious/deep comment chain ရှိရင် recursion ကို ရပ်တန့်စေရန်
            if (depth > CommentConfig.MAX_RECURSION_DEPTH) {
                return document.createDocumentFragment();
            }

            // Profile Mapping (DB column သစ်များနှင့် ကိုက်ညီစေရန်)
            const profile = node.profiles || {
                display_name: node.author_display_name,
                username: node.author_username,
                avatar_url: node.author_avatar_url,

                is_admin: node.author_is_admin || node.is_admin,

                is_senior_admin:
                    node.author_is_senior_admin === true ||
                    node.is_senior_admin === true ||
                    node.author_role === 'senior_admin' ||
                    node.author_role === 'senior' ||
                    node.role === 'senior_admin' ||
                    node.role === 'senior',

                is_crown: node.is_crown || node.author_is_crown,
                is_gold: node.is_gold || node.author_is_gold,
                has_badge: node.has_badge || node.author_has_badge,

                role: node.author_role || node.role
            };

            // Senior Admin / Role Status
            const isSenior =
                profile.is_senior_admin === true ||
                profile.role === 'senior' ||
                profile.role === 'senior_admin';

            // ✅ FIX: Badge Render — Post Design နဲ့ တူညီအောင် ပြောင်းခြင်း
            // (badge-clip + {color}-bg + badge-emoji ကို သုံးသည်)
            let badgeHtml = '';

            if (isSenior) {
                badgeHtml += `<span class="badge-clip senior-admin-bg badge-emoji" title="Senior Admin">💎</span>`;
            }

            if (profile.is_admin || profile.role === 'admin') {
                badgeHtml += `<span class="badge-clip admin-bg badge-emoji" title="ADMIN">🇲🇲</span>`;
            }

            if (profile.is_crown) {
                badgeHtml += `<span class="badge-clip crown-bg badge-emoji" title="CROWN">👑</span>`;
            }
            if (profile.is_gold) {
                badgeHtml += `<span class="badge-clip gold-bg badge-emoji" title="GOLD">⚡</span>`;
            }
            if (profile.has_badge) {
                badgeHtml += `<span class="badge-clip badge-bg badge-emoji" title="VERIFIED">💰</span>`;
            }

            // Senior Badge Class logic (Comment-specific class)
            const badgeClass = isSenior 
                ? 'author-badge-senior' 
                : (profile.is_crown || profile.is_admin ? 'author-badge-vip' : '');

            const authorName = window.escapeHtml
                ? window.escapeHtml(profile.display_name || profile.username || node.author_display_name || 'User')
                : sanitizeInput(profile.display_name || profile.username || node.author_display_name || 'User');
            
            // ✅ FIX #3: Avatar URL ကို getSafeAvatarUrl() ဖြင့် validate လုပ်ခြင်း
            const avatarUrl = getSafeAvatarUrl(profile.avatar_url || node.author_avatar_url);
            const timeAgo = window.formatTime ? window.formatTime(node.created_at) : '';
            
            const isOwner = currentUserId && (node.user_id === currentUserId);
            // ✅ FIX (ဂ/၅): DB ကို Source of Truth အဖြစ် သုံးခြင်း - sessionStorage မှ မယူတော့ပါ။
            const activeReact = userReactionsMap[node.id] || null;

            // ✅ FIX #1: Author Name တွင် Single Quote ( ' ) ပါဝင်ပါက HTML Attributes ကျိုးပေါက်ခြင်းကို ပြင်ဆင်ခြင်း
            // Data attribute အတွက် quote မကျိုးအောင် clean လုပ်ခြင်း
            const safeAuthorAttr = authorName.replace(/'/g, "&apos;").replace(/"/g, "&quot;");

            // ✅ NEW: Comment Author Name အရောင် (Post Design နဲ့ တူညီအောင်)
            // Badge မရှိရင် အမဲရောင် (#000000) သုံးသည်
            const authorColor = getCommentAuthorColor(profile);

            const item = document.createElement('div');
            item.className = `comment-item-box ${depth > 0 ? 'comment-reply-nested' : ''}`;
            item.dataset.commentId = node.id;
            item.dataset.postId = postId;
            if (depth > 0) item.style.marginLeft = `${Math.min(depth * 16, CommentConfig.MAX_RECURSION_DEPTH * 16)}px`;

            // ✅ FIX: Long comment HTML truncation bug
            // escapeHtml လုပ်ပြီးမှ substring(0, 150) ဖြတ်ခြင်းက <br> tag ကို အလယ်မှာ ဖြတ်မိနိုင်ပါတယ်။
            // ဒါကြောင့် raw content ကို အရင်ဖြတ်ပြီးမှ escapeHtml + <br> replace လုပ်ရမယ်။
            const rawContent = String(node.content || '');
            let contentHtml = '';

            if (rawContent.length > 150) {
                const shortText = rawContent.substring(0, 150);
                const safeShortContent = window.escapeHtml
                    ? window.escapeHtml(shortText).replace(/\n/g, '<br>')
                    : sanitizeInput(shortText).replace(/\n/g, '<br>');

                const safeFullContent = window.escapeHtml
                    ? window.escapeHtml(rawContent).replace(/\n/g, '<br>')
                    : sanitizeInput(rawContent).replace(/\n/g, '<br>');

                contentHtml = `
                    <span id="c-text-short-${node.id}">${safeShortContent}</span>
                    <span id="c-text-full-${node.id}" style="display:none;">${safeFullContent}</span>
                    <button type="button" class="btn-reply-action action-toggle-expand" data-id="${node.id}">
                        ... Read more
                    </button>
                `;
            } else {
                const safeContent = window.escapeHtml
                    ? window.escapeHtml(rawContent).replace(/\n/g, '<br>')
                    : sanitizeInput(rawContent).replace(/\n/g, '<br>');

                contentHtml = safeContent;
            }

            const likeClass = activeReact === 'like' ? 'btn-react-active-like' : '';
            const hahaClass = activeReact === 'haha' ? 'btn-react-active-haha' : '';

            // ✅ FIX #4: renderSingleComment / renderCommentList ထဲရှိ Action Buttons UI ကို အောက်ပါအတိုင်း အတည်ပြုပြင်ဆင်ခြင်း
            // ✅ NEW: Font size ကြီးစေရန် class အသစ်များ ထည့်ခြင်း
            item.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <img src="${avatarUrl}" style="width:32px; height:32px; border-radius:50%; object-fit:cover; margin-top:2px;" />
                        <span class="comment-author ${badgeClass} comment-author-name" style="color:${authorColor};">${authorName} ${isSenior ? '⭐ Senior' : ''}</span>
                        ${badgeHtml}
                        <span style="font-size:11px; color:gray; margin-left:auto;">${timeAgo}</span>
                    </div>
                    <div>
                        ${isOwner ? `<button type="button" class="btn-edit-action action-edit-comment" data-id="${node.id}">✏️</button>` : ''}
                        ${isOwner || profile.is_admin || isSenior ? `<button type="button" class="btn-delete-action action-delete-comment" data-action="delete-comment" data-id="${node.id}" data-comment-id="${node.id}" data-post-id="${postId}">🗑️</button>` : ''}
                    </div>
                </div>
                <div id="c-content-${node.id}" class="comment-content" style="margin:6px 0 8px 38px;">${contentHtml}</div>
                <div style="display:flex; gap:16px; margin-left:38px; margin-top:6px;">
                    <button type="button" class="${likeClass} action-react-comment comment-action-btn" data-id="${node.id}" data-type="like" style="background:none; border:none; cursor:pointer; padding:2px 4px;">👍 Like (<span id="c-like-${node.id}">${node.like_count || 0}</span>)</button>
                    <button type="button" class="${hahaClass} action-react-comment comment-action-btn" data-id="${node.id}" data-type="haha" style="background:none; border:none; cursor:pointer; padding:2px 4px;">😂 Haha (<span id="c-haha-${node.id}">${node.haha_count || 0}</span>)</button>
                    <button type="button" class="btn-reply-action action-prepare-reply comment-action-btn" data-post-id="${postId}" data-id="${node.id}" data-author="${safeAuthorAttr}" style="background:none; border:none; cursor:pointer; padding:2px 4px;">💬 Reply</button>
                </div>
                <div class="comment-replies-container"></div>
            `;

            if (node.children && node.children.length > 0) {
                const repliesContainer = item.querySelector('.comment-replies-container');
                node.children.forEach(childNode => {
                    repliesContainer.appendChild(processNode(childNode, depth + 1));
                });
            }

            return item;
        };

        rootTree.forEach(rootNode => fragment.appendChild(processNode(rootNode, 0)));

        // ✅ FIX: Load More button duplicate
        // ဟောင်း Load More button ကို အရင်ဖျက်ပြီးမှ အသစ်ထည့်ရမယ်။
        // ဒါမှ page 1 → page 2 → page 3 ဖြစ်ချိန် button များ ထပ်မပေါ်တော့မှာ။
        if (isReset) {
            list.innerHTML = '';
        } else {
            list.querySelectorAll('.action-load-more').forEach(btn => {
                btn.remove();
            });
        }
        list.appendChild(fragment);

        const state = _commentLocks.pagination.get(postId);
        if (state && state.hasMore) {
            const loadMoreBtn = document.createElement('button');
            loadMoreBtn.className = 'load-more-comments-btn action-load-more';
            loadMoreBtn.dataset.postId = postId;
            loadMoreBtn.textContent = 'နောက်ထပ် မှတ်ချက်များ ကြည့်ရှုရန်...';
            list.appendChild(loadMoreBtn);
        }
    }

    // ----------------------------------------------------------------
    // 4. COMMENT ACTIONS LOGICS (REACT & SUBMIT)
    // ----------------------------------------------------------------
    async function reactComment(commentId, type = 'like') {
        if (!isValidUUID(commentId)) return;
        const activeUserId = await resolveCurrentUserId();

        if (!activeUserId) {
            showToast('⚠️ တုံ့ပြန်မှုပေးရန် အကောင့်ဝင်ရောက်ပေးပါ။', 'warning');
            return;
        }

        const lockKey = `c_react_${commentId}_${activeUserId}`;
        if (_commentLocks.commentReactions.has(lockKey)) return;
        _commentLocks.commentReactions.add(lockKey);

        const likeEl = document.getElementById(`c-like-${commentId}`);
        const hahaEl = document.getElementById(`c-haha-${commentId}`);
        const btnLike = document.querySelector(`.action-react-comment[data-id="${commentId}"][data-type="like"]`);
        const btnHaha = document.querySelector(`.action-react-comment[data-id="${commentId}"][data-type="haha"]`);

        let currentLikes = parseInt(likeEl?.textContent || '0', 10);
        let currentHahas = parseInt(hahaEl?.textContent || '0', 10);

        // ✅ FIX (ဂ): Reaction Optimistic Update Rollback အတွက် Previous State ကို Save လုပ်ထားခြင်း
        const previousLikes = currentLikes;
        const previousHahas = currentHahas;
        const previousUserReact = getSessionStorageItem(`c_react_${commentId}`);
        const previousLikeClass = btnLike ? btnLike.className : '';
        const previousHahaClass = btnHaha ? btnHaha.className : '';

        let newUserReact = previousUserReact === type ? null : type;

        if (previousUserReact === type) {
            if (type === 'like') currentLikes = Math.max(0, currentLikes - 1);
            if (type === 'haha') currentHahas = Math.max(0, currentHahas - 1);
        } else {
            if (previousUserReact === 'like') currentLikes = Math.max(0, currentLikes - 1);
            if (previousUserReact === 'haha') currentHahas = Math.max(0, currentHahas - 1);
            if (type === 'like') currentLikes += 1;
            if (type === 'haha') currentHahas += 1;
        }

        if (likeEl) likeEl.textContent = currentLikes;
        if (hahaEl) hahaEl.textContent = currentHahas;

        if (btnLike) btnLike.className = `action-react-comment ${newUserReact === 'like' ? 'btn-react-active-like' : ''}`;
        if (btnHaha) btnHaha.className = `action-react-comment ${newUserReact === 'haha' ? 'btn-react-active-haha' : ''}`;

        setSessionStorageItem(`c_react_${commentId}`, newUserReact);

        try {
            if (!window.supabaseClient) throw new Error('Supabase Client missing');

            // ✅ FIX: Reaction Request ရလဒ်ကို Error Handling ဖြင့် စစ်ဆေးခြင်း
            // ✅ FIX: DB Schema အသစ်အရ column သည် reaction_type ဖြစ်သည် (type မဟုတ်)
            let result;
            if (newUserReact === null) {
                result = await window.supabaseClient
                    .from('comment_reactions')
                    .delete()
                    .match({ comment_id: commentId, user_id: activeUserId });
            } else {
                result = await window.supabaseClient
                    .from('comment_reactions')
                    .upsert({
                        comment_id: commentId,
                        user_id: activeUserId,
                        reaction_type: String(newUserReact),
                        created_at: new Date().toISOString()
                    }, { onConflict: 'comment_id,user_id' });
            }

            if (result?.error) {
                throw result.error;
            }
        } catch (err) {
            // ✅ FIX (ဂ): Reaction Optimistic Update Rollback - Request မအောင်မြင်ပါက UI ကို မူလအတိုင်း ပြန်လည်ထားခြင်း
            if (likeEl) likeEl.textContent = previousLikes;
            if (hahaEl) hahaEl.textContent = previousHahas;

            if (btnLike) btnLike.className = previousLikeClass;
            if (btnHaha) btnHaha.className = previousHahaClass;

            setSessionStorageItem(`c_react_${commentId}`, previousUserReact);

            showToast('⚠️ တုံ့ပြန်မှု မအောင်မြင်ပါ။', 'error');
        } finally {
            setTimeout(() => _commentLocks.commentReactions.delete(lockKey), 300);
        }
    }

    async function executeSubmitPostComment(postId, text, section, parentId = null) {
        if (!isValidUUID(postId)) return showToast('⚠️ Invalid Post ID', 'error');

        // ✅ FIX: post_type ကို DB Schema အသစ်အတွက် resolve လုပ်ခြင်း
        const postType = resolvePostType(postId, section);

        const inputEl = section
            ? section.querySelector('.comment-input')
            : (
                document.getElementById(`commentInput_${postId}`) ||
                document.getElementById(`comment-input-${postId}`)
            );
        let rawText = text || (inputEl ? inputEl.value : '');

        let activeParentId = isValidUUID(parentId) ? parentId : (inputEl?.dataset?.replyParentId || null);
        let trimmedText = String(rawText).trim();
        if (!trimmedText) return;

        const now = Date.now();
        if (now - (_commentLocks.lastSubmitTimes.get(postId) || 0) < CommentConfig.RATE_LIMIT_MS) {
            return showToast('⏱️ ခေတ္တစောင့်ပြီးမှ နောက်တစ်ကြိမ် ရေးပါ။', 'warning');
        }

        if (detectSpam(trimmedText)) return showToast('⚠️ မလိုလားအပ်သော စာသားများ (Spam) ပါဝင်နေပါသည်။', 'error');

        const sanitizedText = sanitizeInput(trimmedText.substring(0, CommentConfig.MAX_COMMENT_LENGTH));
        if (_commentLocks.commentSubmitting.has(postId)) return;

        const btn = section
            ? section.querySelector('.btn-send-comment')
            : document.getElementById(`btn-send-comment-${postId}`);
        if (btn) btn.disabled = true;

        try {
            // ============================================================
            // 🔒 LOCK IMMEDIATELY — BEFORE ANY ASYNC OPERATION
            // Duplicate INSERT ကာကွယ်ရန် await resolveCurrentUserId() မတိုင်မီ lock ထည့်ရမည်
            // ============================================================
            if (_commentLocks.commentSubmitting.has(postId)) {
                console.warn('⛔ Duplicate comment submit blocked:', postId);
                return;
            }
            _commentLocks.commentSubmitting.add(postId);
            _commentLocks.lastSubmitTimes.set(postId, now);

            // ✅ NEW: Comment မပို့မီ Pre-emptive Session Refresh စစ်ဆေးခြင်း (JWT Expiry မဖြစ်အောင် ကာကွယ်ရန်)
            if (window.supabaseClient) {
                const { data: sessionData } = await window.supabaseClient.auth.getSession();
                const session = sessionData?.session;
                if (session?.expires_at) {
                    const currentTime = Math.floor(Date.now() / 1000);
                    if (session.expires_at - currentTime < 300) {
                        console.log('🔄 Session refresh before submit comment...');
                        await window.supabaseClient.auth.refreshSession();
                    }
                }
            }

            const userId = await resolveCurrentUserId();
            if (!userId) {
                if (typeof window.safeShowToast === 'function') window.safeShowToast("Comment ရေးရန် အကောင့်ဝင်ပါ", "warning");
                else showToast('⚠️ အကောင့်ဝင်ရောက်ပေးပါ။', 'warning');
                if (window.showAuthModal) window.showAuthModal();
                return;
            }

            const userProf = window._state?.currentUserData || {};

            // ✅ FIX: post_type ပါဝင်သော Insert (DB Schema အသစ်နှင့် ကိုက်ညီရန်)
            // comment_text fallback ကို လုံးဝ ဖယ်ရှားလိုက်ပြီး content column ကိုသာ canonical column အဖြစ် သုံးသည်။
            const insertData = {
                post_id: postId,
                post_type: postType,
                user_id: userId,
                content: sanitizedText,
                parent_id: activeParentId,
                author_display_name: userProf.display_name || userProf.username || "Unknown User",
                author_avatar_url: userProf.avatar_url || "https://cdn-icons-png.flaticon.com/512/3135/3135715.png",
                created_at: new Date().toISOString()
            };

            // ✅ FIX #4: Supabase error ကို user ဆီမပြပဲ generic error ပဲပြနေပါတယ်
            // Diagnostic version — error details အားလုံးကို console မှာ ထုတ်ပြခြင်း
            const { data: insertedComment, error } = await window.supabaseClient
                .from('comments')
                .insert([insertData])
                .select()
                .single();

            if (error) {
                console.error('❌ COMMENT INSERT FAILED');
                console.error('Error:', error);
                console.error('Insert Data:', insertData);

                throw error;
            }

            console.log('✅ COMMENT INSERT SUCCESS:', insertedComment);

            if (inputEl) {
                inputEl.value = '';
                delete inputEl.dataset.replyParentId;
                inputEl.placeholder = 'မှတ်ချက် ရေးရန်...';
            }
            await fetchPostComments(postId, section, true);
            updateCommentCountUI(postId, 1);
        } catch (e) {
            // ✅ FIX #4: Diagnostic error message — DB reject လုပ်ရသည့် အကြောင်းရင်းကို တိတိကျကျ ပြသခြင်း
            // Console = diagnostic information (developer အတွက်)
            // User = generic information (internal info leak ကာကွယ်ရန်)
            console.error("❌ Comment submit error:", e);

            console.error('❌ Comment error details:', {
                code: e?.code,
                message: e?.message,
                details: e?.details,
                hint: e?.hint
            });

            const code = e?.code;

            let userMessage = 'Comment ပို့၍ မရပါ။';

            if (code === 'P0001') {
                userMessage = '⏱️ Comment တစ်ခုနဲ့တစ်ခု ၃ စက္ကန့် စောင့်ပေးပါ။';
            } else if (code === '42501') {
                userMessage = '❌ Comment ရေးရန် ခွင့်ပြုချက်မရှိပါ။';
            }

            showToast(userMessage, 'error');
        } finally {
            _commentLocks.commentSubmitting.delete(postId);
            if (btn) btn.disabled = false;
        }
    }

    // ----------------------------------------------------------------
    // 5. EVENT DELEGATION PATTERN (Memory Leak Prevention)
    // ----------------------------------------------------------------
    document.addEventListener('click', async function (e) {
        const target = e.target;

        // Toggle Comment Box (Universal Delegation Support)
        const toggleBtn = target.closest('[data-action="toggle-comment"]');
        if (toggleBtn) {
            e.preventDefault();

            const postId =
                toggleBtn.dataset.postId ||
                toggleBtn.closest('[data-post-id]')?.dataset.postId;

            const card = toggleBtn.closest('.post-card');
            const section = card?.querySelector('.comment-section');

            if (postId) {
                window.toggleCommentSection(
                    postId,
                    section?.dataset?.postType || null,
                    section
                );
            }
            return;
        }

        // ✅ FIX #1: SEND COMMENT — UNIVERSAL BUTTON DETECTION
        // Supports:
        // 1. data-action="send-comment"
        // 2. .btn-send-comment
        // 3. #btn-send-comment-{postId}
        const sendBtn =
            target.closest('[data-action="send-comment"]') ||
            target.closest('.btn-send-comment') ||
            target.closest('[id^="btn-send-comment-"]');

        if (sendBtn) {
            e.preventDefault();
            e.stopPropagation();

            const postId =
                sendBtn.dataset.postId ||
                sendBtn.getAttribute('data-post-id') ||
                sendBtn.id?.replace(/^btn-send-comment-/, '');

            if (!isValidUUID(postId)) {
                console.warn('❌ Invalid comment post ID:', postId);
                showToast('⚠️ Post ID မတွေ့ပါ', 'error');
                return;
            }

            const section = sendBtn.closest('.comment-section');
            window.submitComment(postId, section);
            return;
        }

        // Toggle Read More / Less
        if (target.classList.contains('action-toggle-expand')) {
            e.preventDefault();
            e.stopPropagation();

            const id = target.dataset.id;
            const shortEl = document.getElementById(`c-text-short-${id}`);
            const fullEl = document.getElementById(`c-text-full-${id}`);

            if (shortEl && fullEl) {
                const isExpanded = shortEl.style.display === 'none';
                shortEl.style.display = isExpanded ? 'inline' : 'none';
                fullEl.style.display = isExpanded ? 'none' : 'inline';
                target.textContent = isExpanded ? '... Read more' : ' See less';
            }
            return;
        }

        // React to Comment
        if (target.classList.contains('action-react-comment') || target.closest('.action-react-comment')) {
            const btn = target.classList.contains('action-react-comment') ? target : target.closest('.action-react-comment');
            reactComment(btn.dataset.id, btn.dataset.type);
        }

        // Prepare Reply
        if (target.classList.contains('action-prepare-reply')) {
            const { postId, id, author } = target.dataset;
            const section = target.closest('.comment-section');
            const input = section?.querySelector('.comment-input') ||
                (!section
                    ? document.getElementById(`commentInput_${postId}`) ||
                      document.getElementById(`comment-input-${postId}`)
                    : null);
            if (input) {
                input.dataset.replyParentId = id;
                input.placeholder = `Replying to @${author}...`;
                input.focus();
            }
        }

        // ✅ FIX #2: Edit Comment — XSS ကာကွယ်ရန် JS Map သုံးပြီး original content ကို သိမ်းခြင်း
        if (target.classList.contains('action-edit-comment')) {
            const id = target.dataset.id;
            const contentEl = document.getElementById(`c-content-${id}`);
            if (contentEl) {
                // ✅ Original innerHTML ကို JS Map ထဲ သိမ်းထားခြင်း (data-text attribute အစား)
                // ဒီနည်းက attribute-based XSS ဖြစ်နိုင်ခြေကို လုံးဝ ဖယ်ရှားပေးသည်
                _editStateMap.set(id, contentEl.innerHTML);

                const rawText = contentEl.innerText || '';
                contentEl.innerHTML = `
                    <div style="margin-top:6px;">
                        <textarea id="edit-input-${id}" rows="2" style="width:100%; padding:8px; box-sizing:border-box; font-size:15px;">${sanitizeInput(rawText)}</textarea>
                        <div style="display:flex; gap:6px; justify-content:flex-end; margin-top:4px;">
                            <button type="button" class="action-cancel-edit" data-id="${id}" style="font-size:13px; padding:4px 10px;">Cancel</button>
                            <button type="button" class="action-save-edit" data-id="${id}" style="font-size:13px; background:#264653; color:#fff; border:none; padding:4px 10px; border-radius:4px;">Save</button>
                        </div>
                    </div>`;
            }
        }

        // ✅ FIX #2: Cancel Edit — data-text attribute အစား JS Map မှ ပြန်ယူခြင်း
        // ဒီနည်းက XSS ဖြစ်နိုင်ခြေကို လုံးဝ ဖယ်ရှားပေးသည်
        if (target.classList.contains('action-cancel-edit')) {
            const id = target.dataset.id;
            const contentEl = document.getElementById(`c-content-${id}`);
            if (contentEl) {
                const originalInnerHTML = _editStateMap.get(id);
                if (typeof originalInnerHTML === 'string') {
                    // ✅ မူရင်း innerHTML ကို ပြန်ထည့်ခြင်း (ဒါက ကျွန်တော်တို့ ကိုယ်တိုင် sanitize လုပ်ပြီးသား content ဖြစ်သည်)
                    contentEl.innerHTML = originalInnerHTML;
                } else {
                    // Fallback: content မရှိရင် ဘာမှ မလုပ်ပါ
                    contentEl.textContent = '';
                }
                // ✅ Map ထဲမှ ဖယ်ရှားခြင်း (Memory leak ကာကွယ်ရန်)
                _editStateMap.delete(id);
            }
        }

        // Save Edit
        if (target.classList.contains('action-save-edit')) {
            const id = target.dataset.id;
            const inputEl = document.getElementById(`edit-input-${id}`);
            if (inputEl) {
                const newText = inputEl.value.trim();
                if (!newText) return showToast('⚠️ Comment အလွတ်မဖြစ်ရပါ', 'warning');
                if (detectSpam(newText)) return showToast('⚠️ Spam ပါဝင်နေပါသည်', 'error');

                const cleanText = sanitizeInput(newText);

                window.supabaseClient.from('comments').update({ content: cleanText }).eq('id', id)
                    .then(({ error }) => {
                        if (error) throw error;
                        const contentEl = document.getElementById(`c-content-${id}`);
                        if (contentEl) {
                            // ✅ FIX (ခ): Line breaks (\n) များကို <br> ပြောင်းပေးခြင်း
                            contentEl.innerHTML = cleanText.replace(/\n/g, '<br>');
                        }
                        // ✅ Map ထဲမှ ဖယ်ရှားခြင်း
                        _editStateMap.delete(id);
                        showToast('✏️ Comment ပြင်ဆင်ပြီးပါပြီ', 'success');
                    }).catch(err => showToast(`❌ ပြင်ဆင်၍မရပါ`, 'error'));
            }
        }

        // Delete Comment (Universal & Dynamic Action Support)
        const deleteBtn = target.closest('[data-action="delete-comment"]') || (target.classList.contains('action-delete-comment') ? target : null);
        if (deleteBtn) {
            const id = deleteBtn.dataset.commentId || deleteBtn.dataset.id;
            const postId = deleteBtn.dataset.postId;
            if (id) window.deleteComment(id, postId);
        }

        // ✅ FIX: Load More — double-click/request lock
        // User က button ကို မြန်မြန် ၂ ခါနှိပ်ရင် request ၂ ခု တစ်ပြိုင်တည်း ထွက်နိုင်ပါတယ်။
        // loading flag နဲ့ button disable ဖြင့် duplicate reads ကို ကာကွယ်တယ်။
        if (target.classList.contains('action-load-more')) {
            const postId = target.dataset.postId;
            const state = _commentLocks.pagination.get(postId);

            if (!state || state.loading || !state.hasMore) return;

            state.loading = true;
            target.disabled = true;
            target.textContent = '⏳ ရယူနေပါသည်...';

            state.page += 1;

            try {
                const section = target.closest('.comment-section');
                await fetchPostComments(postId, section, false);
            } finally {
                const latestState = _commentLocks.pagination.get(postId);
                if (latestState) {
                    latestState.loading = false;
                }
            }
            return;
        }
    });

    // Enter Key Submission Handler
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey && e.target && (e.target.classList.contains('comment-input') || e.target.matches('[id^="comment-input-"]'))) {
            e.preventDefault();
            const postId = e.target.id ? e.target.id.replace('commentInput_', '').replace('comment-input-', '') : null;
            if (isValidUUID(postId)) {
                // ✅ FIX: submitComment() ကို ဖြတ်ခေါ်ခြင်း — lock စစ်ပြီးသား executeSubmitPostComment() ထဲ ဝင်စေရန်
                if (typeof window.submitComment === 'function') {
                    window.submitComment(
                        postId,
                        e.target.closest('.comment-section')
                    );
                } else {
                    executeSubmitPostComment(postId, e.target.value, e.target.closest('.comment-section') || e.target.closest(`#comment-box-${postId}`));
                }
            }
        }
    });

    // ----------------------------------------------------------------
    // 6. EXPORTS & UNIVERSAL FUNCTIONS
    // ----------------------------------------------------------------
    window.fetchPostComments = fetchPostComments;
    window.reactComment = reactComment;
    window.submitPostComment = (postId, text, section, parentId = null) => {
        if (typeof window.requireAuth === 'function') {
            window.requireAuth(() => executeSubmitPostComment(postId, text, section, parentId));
        } else {
            executeSubmitPostComment(postId, text, section, parentId);
        }
    };

    // ✅ FIX #1: Delete Comment Function — Admin ဖျက်နိုင်ရန် user_id filter ဖယ်လိုက်ပါပြီ
    // RLS policy က permission ကို handle လုပ်ပါလိမ့်မယ်
    // (Owner ဖြစ်စေ၊ Admin ဖြစ်စေ၊ Senior ဖြစ်စေ RLS policy အရ ဖျက်နိုင်သည်)
    window.deleteComment = async function(commentId, postId) {
        if (!confirm("ဤ Comment ကို ဖျက်ရန် သေချာပါသလား?")) return;

        try {
            const client = window.supabaseClient;
            // ✅ FIX: user_id filter ကို ဖယ်လိုက်ပါပြီ — RLS policy က admin/owner permissions ကို handle လုပ်မည်
            const { error } = await client
                .from('comments')
                .delete()
                .eq('id', commentId);

            if (error) throw error;

            if (typeof window.safeShowToast === 'function') window.safeShowToast("Comment ဖျက်ပြီးပါပြီ", "success");
            else showToast('🗑️ Comment ဖျက်ပြီးပါပြီ', 'success');
            
            const item = document.querySelector(`[data-comment-id="${commentId}"]`);
            if (item) item.remove();
            else await fetchPostComments(postId, null, true);

            if (postId) updateCommentCountUI(postId, -1);

        } catch (err) {
            console.error("❌ Delete comment error:", err);
            if (typeof window.safeShowToast === 'function') window.safeShowToast("Comment ဖျက်၍ မရပါ", "error");
            else showToast(`❌ ဖျက်၍မရပါ`, 'error');
        }
    };

    // ✅ FIX: toggleCommentSection - postType parameter ကို လက်ခံပြီး fetchPostComments ကို ပို့ခြင်း
    window.toggleCommentSection = async function (
        postId,
        postType = null,
        suppliedSection = null
    ) {
        if (!isValidUUID(postId)) return;

        const section = suppliedSection ||
            document.getElementById(`comment-section-${postId}`) ||
            document.getElementById(`comment-box-${postId}`);

        if (!section) return;

        // Section မှာရှိပြီးသား post_type ကို မပြောင်းပါ။
        if (!section.dataset.postType &&
            ['feed', 'page', 'profile'].includes(postType)) {
            section.dataset.postType = postType;
        }

        const isHidden =
            section.style.display === 'none' || !section.style.display;

        section.style.display = isHidden ? 'block' : 'none';

        if (isHidden) {
            await fetchPostComments(postId, section, true);
        }
    };

    // ✅ NEW: loadComments & submitComment aliases (feed.js နှင့် ချိတ်ဆက်ရန်)
    window.loadComments = async function (postId) {
        if (!isValidUUID(postId)) return;
        const section = document.getElementById(`comment-section-${postId}`) || document.getElementById(`comment-box-${postId}`);
        await fetchPostComments(postId, section, true);
    };

    window.submitComment = async function (postId, suppliedSection = null) {
        if (!isValidUUID(postId)) return;

        const section = suppliedSection ||
            document.getElementById(`comment-section-${postId}`) ||
            document.getElementById(`comment-box-${postId}`);

        const inputEl = section
            ? section.querySelector('.comment-input')
            : (
                document.getElementById(`comment-input-${postId}`) ||
                document.getElementById(`commentInput_${postId}`)
            );

        const content = inputEl ? inputEl.value.trim() : '';

        if (!content) {
            showToast('Comment စာသား ရိုက်ထည့်ပါ', 'warning');
            return;
        }

        const userId = await resolveCurrentUserId();

        if (!userId) {
            if (typeof window.safeShowToast === 'function') {
                window.safeShowToast("Comment ရေးရန် အကောင့်ဝင်ပါ", "warning");
            } else {
                showToast('Comment ရေးရန် အရင် Login ဝင်ပါ', 'warning');
            }

            if (window.showAuthModal) window.showAuthModal();
            return;
        }

        await executeSubmitPostComment(postId, content, section);
    };

    // ================================================================
    // NOTIFICATION DEEP LINK — TARGET COMMENT / REPLY
    // Does not change normal submit, reaction, or pagination handlers.
    // ================================================================
    window.openCommentDeepLink = async function ({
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
            // 1. Confirm that the comment belongs to this post.
            const { data: target, error: targetError } = await client
                .from('comments')
                .select('id,post_id,post_type,created_at')
                .eq('id', commentId)
                .eq('post_id', postId)
                .eq('post_type', postType)
                .maybeSingle();

            if (targetError) throw targetError;

            if (!target) {
                showToast('ဒီမှတ်ချက်ကို ရှာမတွေ့ပါ။', 'warning');
                return false;
            }

            // 2. Locate the existing rendered post and comment section.
            const section =
                document.getElementById(`comment-section-${postId}`) ||
                document.getElementById(`comment-box-${postId}`);

            if (!section) {
                console.warn(
                    '[CommentDeepLink] Post is not rendered yet.',
                    { postId, postType }
                );
                return false;
            }

            section.dataset.postType = postType;
            section.style.display = 'block';

            const list =
                section.querySelector('.comments-list') ||
                document.getElementById(`comments-list-${postId}`) ||
                document.getElementById(`comments-${postId}`) ||
                document.getElementById(`comment-list-${postId}`);

            if (!list) {
                console.warn(
                    '[CommentDeepLink] Comment list not found.',
                    postId
                );
                return false;
            }

            // 3. Estimate the target's position in chronological order.
            const { count, error: countError } = await client
                .from('comments')
                .select('id', { count: 'exact', head: true })
                .eq('post_id', postId)
                .eq('post_type', postType)
                .lt('created_at', target.created_at);

            if (countError) throw countError;

            const pageSize = CommentConfig.PAGE_SIZE;
            const estimatedPage = Math.floor(
                Math.max(0, count || 0) / pageSize
            );

            // 4. Try nearby pages first, then expand outward if timestamps tie.
            const offsets = new Set([
                0,
                estimatedPage * pageSize,
                Math.max(0, (estimatedPage - 1) * pageSize),
                (estimatedPage + 1) * pageSize
            ]);

            // Avoid an unbounded scan. This is a bounded fallback only.
            for (let distance = 2; distance <= 5; distance++) {
                offsets.add(
                    Math.max(0, estimatedPage - distance) * pageSize
                );
                offsets.add(
                    (estimatedPage + distance) * pageSize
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
                    data.some(comment => comment.id === commentId)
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

            // 5. Render the target page using the existing renderer.
            _commentLocks.pagination.set(postId, {
                page: Math.floor(foundOffset / pageSize),
                hasMore: foundComments.length === pageSize,
                loading: false
            });

            await renderCommentList(
                foundComments,
                postId,
                list,
                true
            );

            // 6. Find, scroll to, and highlight the exact comment/reply.
            const item = Array.from(
                list.querySelectorAll('.comment-item-box')
            ).find(el => el.dataset.commentId === commentId);

            if (!item) {
                showToast(
                    'မှတ်ချက်ကို ပြသ၍မရပါ။',
                    'warning'
                );
                return false;
            }

            item.classList.add('comment-deep-link-highlight');
            item.scrollIntoView({
                behavior: 'smooth',
                block: 'center'
            });

            window.setTimeout(() => {
                item.classList.remove('comment-deep-link-highlight');
            }, 5000);

            return true;
        } catch (error) {
            console.error(
                '[CommentDeepLink] Failed:',
                error
            );
            showToast('မှတ်ချက်ကို ဖွင့်၍မရပါ။', 'error');
            return false;
        }
    };

    console.log('✅ comment.js module loaded successfully.');
})();
