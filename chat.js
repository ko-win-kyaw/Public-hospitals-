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
