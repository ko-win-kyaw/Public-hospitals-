/**
 * ================================================================
 * EMOTION — SHARED UPLOAD / POST ENGINE
 * Production Final
 * ================================================================
 *
 * Canonical flow
 *
 * Feed / Profile / Page
 *        ↓
 * createNewPost()
 *        ↓
 * uploadMultipleWithProgress()
 *        ├── Image → /api/upload
 *        └── Video → Bunny TUS
 *        ↓
 * Supabase RPC
 *        ├── create_feed_post
 *        ├── create_profile_post
 *        └── create_page_post
 *
 * Locked HTML contract
 * ------------------------------------------------
 * Feed:
 *   #mediaInput
 *   #mediaPreviewBox
 *   #btnPost
 *
 * Profile:
 *   #mediaInputProfile
 *   #mediaPreviewBoxProfile
 *   #btnPostProfile
 *
 * Page:
 *   #mediaInputPage
 *   #mediaPreviewBoxPage
 *   #btnPostPage
 *
 * Global upload UI:
 *   #uploadProgressWrapper
 *   #uploadStatusText
 *   #uploadProgressBar
 *   #uploadDetailText
 *   #uploadCancelBtn
 *
 * Chat:
 *   #fileIn
 *
 * IMPORTANT
 * ------------------------------------------------
 * 1. UploadState.selectedFiles is the single client-side
 *    source of truth for selected post media.
 *
 * 2. p_media_urls MUST remain a JavaScript array.
 *    Never JSON.stringify() before Supabase RPC.
 *
 * 3. Feed/Profile/Page share createNewPost().
 *
 * 4. Server/RPC remains authoritative for:
 *      authorization
 *      ownership
 *      quota
 *      rate limits
 *      final validation
 *
 * 5. Preview NEVER depends on auth/profile RPC.
 *
 * 6. No inline HTML handlers.
 *    All events are bound programmatically.
 *
 * ================================================================
 */

(function () {
  'use strict';


  /* ==============================================================
   * CONFIG
   * ============================================================ */

  const API_UPLOAD_URL = '/api/upload';

  const BUNNY_LIBRARY_ID = '740651';

  const BUNNY_CDN_HOST =
    'vz-041ec6bb-b7f.b-cdn.net';

  const BUNNY_TUS_ENDPOINT =
    'https://video.bunnycdn.com/tusupload';

  const BUNNY_CHUNK_SIZE =
    5 * 1024 * 1024;

  const MAX_TEXT_LENGTH = 6000;

  const IMAGE_INPUT_MAX_BYTES =
    5 * 1024 * 1024;

  const IMAGE_FINAL_MAX_BYTES =
    1 * 1024 * 1024;

  const FREE_VIDEO_MAX_BYTES =
    50 * 1024 * 1024;

  const BADGE_VIDEO_MAX_BYTES =
    150 * 1024 * 1024;

  const ADMIN_VIDEO_MAX_BYTES =
    150 * 1024 * 1024;

  const FREE_IMAGE_LIMIT = 1;

  const BADGE_IMAGE_LIMIT = 10;

  const ADMIN_IMAGE_LIMIT = 20;

  const DAILY_VIDEO_LIMIT = 3;

  const PROFILE_CACHE_TTL =
    60 * 1000;


  /* ==============================================================
   * DOM CONTRACT
   * ============================================================ */

  const PREVIEW_TARGETS = {
    mediaInput: 'mediaPreviewBox',
    mediaInputProfile: 'mediaPreviewBoxProfile',
    mediaInputPage: 'mediaPreviewBoxPage'
  };

  const MEDIA_INPUT_IDS = [
    'mediaInput',
    'mediaInputProfile',
    'mediaInputPage'
  ];


  /* ==============================================================
   * STATE
   * ============================================================ */

  const UploadState = {
    selectedFiles: [],

    uploadControllers: new Set(),

    currentUserData: null,

    currentUserId: null,

    profileLoadedAt: 0,

    isCompressing: false,

    activeTicket: null,

    previewUrls: [],

    isUploading: false,

    /*
     * Preview validation is asynchronous.
     *
     * The Promise lets createNewPost() wait for the
     * validation result before starting an upload.
     */
    previewValidationPromise: null,

    previewValidationError: null,

    /*
     * Prevents an old validation request from modifying
     * a newer media selection.
     */
    previewGeneration: 0,

    /*
     * Prevent duplicate DOM event binding.
     */
    listenersBound: false
  };

  window.UploadState = UploadState;


  /* ==============================================================
   * SUPABASE
   * ============================================================ */

  function getSupabase() {
    return (
      window.supabaseClient ||
      window._supabase ||
      window.supabase ||
      null
    );
  }


  /* ==============================================================
   * TOAST / ERROR
   * ============================================================ */

  function showUploadToast(
    message,
    type = 'error'
  ) {
    try {
      if (
        typeof window._toast ===
        'function'
      ) {
        window._toast(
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
    } catch (_) {}

    try {
      if (
        type === 'error'
      ) {
        console.error(
          '[EmotionUploadEngine]',
          message
        );
      } else {
        console.log(
          '[EmotionUploadEngine]',
          message
        );
      }
    } catch (_) {}
  }


  function formatMB(bytes) {
    return (
      Number(bytes || 0) /
      1024 /
      1024
    ).toFixed(2);
  }


  function createAbortError(
    message = 'Upload cancelled.'
  ) {
    const error =
      new Error(message);

    error.name =
      'AbortError';

    return error;
  }


  function isAbortError(error) {
    return (
      error?.name === 'AbortError' ||
      error?.code === 'ABORT_ERR' ||
      /abort|cancel/i.test(
        String(
          error?.message || ''
        )
      )
    );
  }


  /* ==============================================================
   * FILE HELPERS
   * ============================================================ */

  function isImageFile(file) {
    return (
      !!file &&
      (
        String(
          file.type || ''
        )
          .toLowerCase()
          .startsWith('image/') ||
        /\.(jpg|jpeg|png|webp|gif)$/i.test(
          file.name || ''
        )
      )
    );
  }


  function isVideoFile(file) {
    return (
      !!file &&
      (
        String(
          file.type || ''
        )
          .toLowerCase()
          .startsWith('video/') ||
        /\.(mp4|webm|mov|m4v|avi|mkv)$/i.test(
          file.name || ''
        )
      )
    );
  }


  function normalizeMime(file) {
    if (!file) {
      return '';
    }

    const type =
      String(
        file.type || ''
      )
        .trim()
        .toLowerCase();

    if (type) {
      return type;
    }

    const name =
      String(
        file.name || ''
      ).toLowerCase();

    if (/\.jpe?g$/.test(name)) {
      return 'image/jpeg';
    }

    if (/\.png$/.test(name)) {
      return 'image/png';
    }

    if (/\.webp$/.test(name)) {
      return 'image/webp';
    }

    if (/\.gif$/.test(name)) {
      return 'image/gif';
    }

    if (/\.mp4$/.test(name)) {
      return 'video/mp4';
    }

    if (/\.webm$/.test(name)) {
      return 'video/webm';
    }

    if (/\.mov$/.test(name)) {
      return 'video/quicktime';
    }

    return '';
  }


  function normalizeFileList(
    inputOrFiles
  ) {
    if (!inputOrFiles) {
      return [];
    }

    if (
      typeof FileList !==
      'undefined' &&
      inputOrFiles instanceof FileList
    ) {
      return Array.from(
        inputOrFiles
      );
    }

    if (
      typeof HTMLInputElement !==
      'undefined' &&
      inputOrFiles instanceof
        HTMLInputElement
    ) {
      return Array.from(
        inputOrFiles.files || []
      );
    }

    if (
      Array.isArray(inputOrFiles)
    ) {
      return inputOrFiles.slice();
    }

    if (
      typeof inputOrFiles.length ===
        'number' &&
      !inputOrFiles.nodeType
    ) {
      return Array.from(
        inputOrFiles
      );
    }

    return [];
  }


  function sameFile(
    a,
    b
  ) {
    if (!a || !b) {
      return false;
    }

    if (a === b) {
      return true;
    }

    return (
      String(a.name || '') ===
        String(b.name || '') &&
      Number(a.size || 0) ===
        Number(b.size || 0) &&
      Number(a.lastModified || 0) ===
        Number(b.lastModified || 0) &&
      String(a.type || '') ===
        String(b.type || '')
    );
  }


  function sameFileList(
    a,
    b
  ) {
    const aa =
      normalizeFileList(a);

    const bb =
      normalizeFileList(b);

    if (
      aa.length !== bb.length
    ) {
      return false;
    }

    if (!aa.length) {
      return false;
    }

    for (
      let i = 0;
      i < aa.length;
      i++
    ) {
      if (
        !sameFile(
          aa[i],
          bb[i]
        )
      ) {
        return false;
      }
    }

    return true;
  }

function getUserTier(profile) {
  if (!profile) return 'free';

  const role = String(
    profile.role || ''
  ).trim().toLowerCase();

  // Admin privileges take priority.
  if (
    profile.is_admin === true ||
    profile.is_senior_admin === true ||
    role === 'admin' ||
    role === 'senior_admin'
  ) {
    return 'admin';
  }

  // Badge privileges.
  if (
    profile.has_badge === true ||
    profile.is_crown === true ||
    profile.is_gold === true ||
    ['badge', 'crown', 'gold'].includes(role)
  ) {
    return 'badge';
  }

  return 'free';
}

  
  function getUploadLimits(
    profile =
      UploadState.currentUserData
  ) {
    const tier =
      getUserTier(profile);

    if (
      tier === 'admin'
    ) {
      return {
        tier,
        maxImages:
          ADMIN_IMAGE_LIMIT,
        maxVideoBytes:
          ADMIN_VIDEO_MAX_BYTES,
        maxVideoMB:
          ADMIN_VIDEO_MAX_BYTES /
          1024 /
          1024
      };
    }

    if (
      tier === 'badge'
    ) {
      return {
        tier,
        maxImages:
          BADGE_IMAGE_LIMIT,
        maxVideoBytes:
          BADGE_VIDEO_MAX_BYTES,
        maxVideoMB:
          BADGE_VIDEO_MAX_BYTES /
          1024 /
          1024
      };
    }

    return {
      tier: 'free',
      maxImages:
        FREE_IMAGE_LIMIT,
      maxVideoBytes:
        FREE_VIDEO_MAX_BYTES,
      maxVideoMB:
        FREE_VIDEO_MAX_BYTES /
        1024 /
        1024
    };
  }


  /* ==============================================================
   * AUTH / SESSION
   * ============================================================ */

  async function ensureLiveSession() {
    if (
      typeof window.ensureLiveSession ===
      'function'
    ) {
      return await window.ensureLiveSession();
    }

    const client =
      getSupabase();

    if (
      !client?.auth
    ) {
      return null;
    }

    const {
      data,
      error
    } =
      await client.auth.getSession();

    if (error) {
      throw error;
    }

    return (
      data?.session ||
      null
    );
  }


  async function ensureUserDataSynced(
    force = false
  ) {
    const now =
      Date.now();

    if (
      !force &&
      UploadState.currentUserData &&
      UploadState.currentUserId &&
      now -
        UploadState.profileLoadedAt <
        PROFILE_CACHE_TTL
    ) {
      return UploadState.currentUserData;
    }

    const session =
      await ensureLiveSession();

    if (
      !session?.user?.id
    ) {
      UploadState.currentUserData =
        null;

      UploadState.currentUserId =
        null;

      UploadState.profileLoadedAt =
        0;

      return null;
    }

    UploadState.currentUserId =
      session.user.id;

    const client =
      getSupabase();

    if (
      !client ||
      typeof client.rpc !==
        'function'
    ) {
      UploadState.currentUserData =
        {
          id:
            session.user.id
        };

      UploadState.profileLoadedAt =
        now;

      return UploadState.currentUserData;
    }

    try {
      const {
        data,
        error
      } =
        await client.rpc(
          'get_public_profile',
          {
            p_user_id:
              session.user.id
          }
        );

      if (error) {
        throw error;
      }

      let profile =
        data;

      if (
        Array.isArray(data)
      ) {
        profile =
          data[0] ||
          null;
      }

      UploadState.currentUserData =
        profile || {
          id:
            session.user.id
        };

      UploadState.profileLoadedAt =
        now;

      return UploadState.currentUserData;

    } catch (error) {
      /*
       * Profile RPC is not auth truth.
       *
       * Server/RPC remains authoritative.
       * This fallback prevents profile RPC failure
       * from breaking local preview.
       */
      console.warn(
        '[Upload] get_public_profile failed:',
        error
      );

      UploadState.currentUserData =
        {
          id:
            session.user.id
        };

      UploadState.profileLoadedAt =
        now;

      return UploadState.currentUserData;
    }
  }


  async function getAccessToken() {
    const session =
      await ensureLiveSession();

    const token =
      session?.access_token ||
      null;

    if (!token) {
      throw new Error(
        'Login session မတွေ့ပါ။'
      );
    }

    UploadState.currentUserId =
      session.user?.id ||
      UploadState.currentUserId ||
      null;

    return token;
  }


  /* ==============================================================
   * SELECTED FILE CONTRACT
   * ============================================================ */

  function getSelectedFiles() {
    return Array.isArray(
      UploadState.selectedFiles
    )
      ? UploadState.selectedFiles.slice()
      : [];
  }


  /* ==============================================================
   * PREVIEW TARGET
   * ============================================================ */

  function resolvePreviewBoxId(
    inputOrFiles,
    explicitPreviewBoxId
  ) {
    if (
      explicitPreviewBoxId
    ) {
      return explicitPreviewBoxId;
    }

    try {
      const input =
        inputOrFiles &&
        inputOrFiles.nodeType === 1
          ? inputOrFiles
          : null;

      if (input) {
        if (
          input.dataset?.previewTarget
        ) {
          return (
            input.dataset.previewTarget
          );
        }

        if (
          PREVIEW_TARGETS[
            input.id
          ]
        ) {
          return (
            PREVIEW_TARGETS[
              input.id
            ]
          );
        }
      }

      const files =
        normalizeFileList(
          inputOrFiles
        );

      for (
        const inputId
          of MEDIA_INPUT_IDS
      ) {
        const el =
          document.getElementById(
            inputId
          );

        if (
          el &&
          sameFileList(
            el.files,
            files
          )
        ) {
          return (
            PREVIEW_TARGETS[
              inputId
            ]
          );
        }
      }
    } catch (_) {}

    return null;
  }


  /* ==============================================================
   * PREVIEW STATE CLEANUP
   * ============================================================ */

  function revokePreviewUrls() {
    for (
      const url
        of UploadState.previewUrls
    ) {
      try {
        URL.revokeObjectURL(
          url
        );
      } catch (_) {}
    }

    UploadState.previewUrls =
      [];
  }


  function cleanupMediaPreviews() {
    revokePreviewUrls();

    UploadState.selectedFiles =
      [];

    UploadState.previewValidationPromise =
      null;

    UploadState.previewValidationError =
      null;

    UploadState.previewGeneration++;

    try {
      MEDIA_INPUT_IDS.forEach(
        id => {
          const input =
            document.getElementById(
              id
            );

          if (input) {
            input.value = '';
          }
        }
      );
    } catch (_) {}

    try {
      Object.values(
        PREVIEW_TARGETS
      ).forEach(
        id => {
          const box =
            document.getElementById(
              id
            );

          if (box) {
            box.innerHTML = '';
            box.style.display =
              'none';
          }
        }
      );
    } catch (_) {}

    /*
     * Backward compatibility only.
     *
     * UploadState remains canonical.
     */
    try {
      if (window._state) {
        delete window._state.selectedFiles;
      }
    } catch (_) {}
  }


  function clearCurrentPreviewOnly(
    previewBoxId,
    inputElement = null
  ) {
    revokePreviewUrls();

    UploadState.selectedFiles =
      [];

    UploadState.previewValidationPromise =
      null;

    UploadState.previewValidationError =
      null;

    UploadState.previewGeneration++;

    if (previewBoxId) {
      const box =
        document.getElementById(
          previewBoxId
        );

      if (box) {
        box.innerHTML = '';
        box.style.display =
          'none';
      }
    }

    if (inputElement) {
      try {
        inputElement.value = '';
      } catch (_) {}
    }
  }


  /* ==============================================================
   * PREVIEW DOM
   * ============================================================ */

  function renderPreviewDOM(
    previewBox,
    previews,
    inputElement = null
  ) {
    if (!previewBox) {
      return;
    }

    previewBox.innerHTML =
      '';

    if (!previews.length) {
      previewBox.style.display =
        'none';

      return;
    }

    previewBox.style.display =
      'flex';

    previewBox.style.flexWrap =
      'wrap';

    previewBox.style.gap =
      '8px';

    previews.forEach(
      (preview, index) => {
        const wrapper =
          document.createElement(
            'div'
          );

        wrapper.className =
          'emotion-media-preview-item';

        wrapper.style.position =
          'relative';

        wrapper.style.width =
          '80px';

        wrapper.style.height =
          '80px';

        wrapper.style.overflow =
          'hidden';

        wrapper.style.borderRadius =
          '8px';

        wrapper.style.background =
          '#eee';

        let media;

        if (
          preview.isVideo
        ) {
          media =
            document.createElement(
              'video'
            );

          media.muted =
            true;

          media.playsInline =
            true;

          media.preload =
            'metadata';

        } else {
          media =
            document.createElement(
              'img'
            );

          media.alt =
            preview.file?.name ||
            'Selected image';
        }

        media.src =
          preview.url;

        media.style.width =
          '100%';

        media.style.height =
          '100%';

        media.style.objectFit =
          'cover';

        wrapper.appendChild(
          media
        );

        const removeBtn =
          document.createElement(
            'button'
          );

        removeBtn.type =
          'button';

        removeBtn.textContent =
          '×';

        removeBtn.setAttribute(
          'aria-label',
          'Remove media'
        );

        removeBtn.style.position =
          'absolute';

        removeBtn.style.top =
          '2px';

        removeBtn.style.right =
          '2px';

        removeBtn.style.width =
          '22px';

        removeBtn.style.height =
          '22px';

        removeBtn.style.border =
          '0';

        removeBtn.style.borderRadius =
          '50%';

        removeBtn.style.cursor =
          'pointer';

        removeBtn.style.background =
          'rgba(0,0,0,.65)';

        removeBtn.style.color =
          '#fff';

        removeBtn.style.lineHeight =
          '20px';

        /*
         * CSP-safe.
         * Never use inline onclick.
         */
        removeBtn.addEventListener(
          'click',
          event => {
            event.preventDefault();
            event.stopPropagation();

            removeSelectedPreview(
              index,
              previewBox,
              inputElement
            );
          }
        );

        wrapper.appendChild(
          removeBtn
        );

        previewBox.appendChild(
          wrapper
        );
      }
    );
  }


  function removeSelectedPreview(
    index,
    previewBox,
    inputElement
  ) {
    if (
      !Array.isArray(
        UploadState.selectedFiles
      )
    ) {
      return;
    }

    if (
      index < 0 ||
      index >=
        UploadState.selectedFiles.length
    ) {
      return;
    }

    UploadState.selectedFiles =
      UploadState.selectedFiles.filter(
        (_, i) =>
          i !== index
      );

    const removedUrl =
      UploadState.previewUrls[
        index
      ];

    if (removedUrl) {
      try {
        URL.revokeObjectURL(
          removedUrl
        );
      } catch (_) {}
    }

    UploadState.previewUrls =
      UploadState.previewUrls.filter(
        (_, i) =>
          i !== index
      );

    UploadState.previewGeneration++;

    UploadState.previewValidationPromise =
      null;

    UploadState.previewValidationError =
      null;

    if (
      !UploadState.selectedFiles.length
    ) {
      if (previewBox) {
        previewBox.innerHTML =
          '';

        previewBox.style.display =
          'none';
      }

      if (inputElement) {
        try {
          inputElement.value =
            '';
        } catch (_) {}
      }

      return;
    }

    const previews =
      UploadState.selectedFiles.map(
        file => {
          /*
           * Existing preview URL
           * is kept where possible.
           *
           * For a removed middle item,
           * rebuild URLs for deterministic
           * index mapping.
           */
          return {
            file,
            url: null,
            isImage:
              isImageFile(file),
            isVideo:
              isVideoFile(file)
          };
        }
      );

    /*
     * Rebuild object URLs.
     */
    revokePreviewUrls();

    previews.forEach(
      preview => {
        const url =
          URL.createObjectURL(
            preview.file
          );

        preview.url =
          url;

        UploadState.previewUrls.push(
          url
        );
      }
    );

    if (previewBox) {
      renderPreviewDOM(
        previewBox,
        previews,
        inputElement
      );
    }

    void validatePreviewTierLimits(
      UploadState.selectedFiles.slice()
    );
  }


  /* ==============================================================
   * PREVIEW VALIDATION
   * ============================================================ */

  async function validatePreviewTierLimits(
    files,
    generation =
      UploadState.previewGeneration
  ) {
    try {
      const profile =
        await ensureUserDataSynced(
          false
        );

      /*
       * A newer selection happened while
       * this RPC was running.
       */
      if (
        generation !==
        UploadState.previewGeneration
      ) {
        return true;
      }

      if (!profile) {
        UploadState.previewValidationError =
          null;

        return true;
      }

      const limits =
        getUploadLimits(
          profile
        );

      const imageCount =
        files.filter(
          isImageFile
        ).length;

      const videoCount =
        files.filter(
          isVideoFile
        ).length;

      if (
        imageCount >
        limits.maxImages
      ) {
        throw new Error(
          `သင့် account အတွက် Image ${limits.maxImages} ပုံအထိသာ တင်နိုင်ပါသည်။`
        );
      }

      if (
        videoCount > 0
      ) {
        const video =
          files.find(
            isVideoFile
          );

        if (
          video &&
          video.size >
            limits.maxVideoBytes
        ) {
          throw new Error(
            `သင့် account အတွက် Video ${limits.maxVideoMB}MB အထိသာ တင်နိုင်ပါသည်။`
          );
        }
      }

      if (
        generation ===
        UploadState.previewGeneration
      ) {
        UploadState.previewValidationError =
          null;
      }

      return true;

    } catch (error) {
      if (
        generation !==
        UploadState.previewGeneration
      ) {
        return false;
      }

      UploadState.previewValidationError =
        error instanceof Error
          ? error
          : new Error(
              String(
                error?.message ||
                error ||
                'Media validation failed.'
              )
            );

      console.warn(
        '[Upload] preview validation failed:',
        error
      );

      /*
       * IMPORTANT:
       *
       * Do NOT cleanup preview here.
       *
       * Preview remains visible so the user
       * can understand/change the selection.
       *
       * createNewPost() will refuse the upload.
       */
      showUploadToast(
        UploadState
          .previewValidationError
          ?.message ||
          'Media upload limit မမှန်ကန်ပါ။',
        'error'
      );

      return false;
    }
  }


  /* ==============================================================
   * PREVIEW
   * ============================================================ */

  function previewMedia(
    inputOrFileList,
    previewBoxId = null
  ) {
    const files =
      normalizeFileList(
        inputOrFileList
      );

    const inputElement =
      inputOrFileList &&
      inputOrFileList.nodeType === 1
        ? inputOrFileList
        : null;

    const resolvedPreviewId =
      resolvePreviewBoxId(
        inputOrFileList,
        previewBoxId
      );

    /*
     * Empty selection.
     */
    if (!files.length) {
      if (resolvedPreviewId) {
        const box =
          document.getElementById(
            resolvedPreviewId
          );

        if (box) {
          box.innerHTML =
            '';

          box.style.display =
            'none';
        }
      }

      if (inputElement) {
        clearCurrentPreviewOnly(
          resolvedPreviewId,
          inputElement
        );
      }

      return [];
    }

    /*
     * New selection generation.
     */
    UploadState.previewGeneration++;

    const generation =
      UploadState.previewGeneration;

    UploadState.previewValidationError =
      null;

    UploadState.previewValidationPromise =
      null;

    /*
     * Local validation FIRST.
     *
     * No Supabase/auth/profile request.
     */
    let hasImage =
      false;

    let hasVideo =
      false;

    for (
      const file of files
    ) {
      if (
        !isImageFile(file) &&
        !isVideoFile(file)
      ) {
        clearCurrentPreviewOnly(
          resolvedPreviewId,
          inputElement
        );

        showUploadToast(
          `${file.name || 'File'} ကို support မလုပ်ပါ။`,
          'error'
        );

        return [];
      }

      if (
        isImageFile(file)
      ) {
        hasImage =
          true;
      }

      if (
        isVideoFile(file)
      ) {
        hasVideo =
          true;
      }

      if (
        isImageFile(file) &&
        file.size >
          IMAGE_INPUT_MAX_BYTES
      ) {
        clearCurrentPreviewOnly(
          resolvedPreviewId,
          inputElement
        );

        showUploadToast(
          `${file.name} သည် ${formatMB(
            IMAGE_INPUT_MAX_BYTES
          )}MB ထက် မကျော်ရပါ။`,
          'error'
        );

        return [];
      }
    }

    if (
      hasImage &&
      hasVideo
    ) {
      clearCurrentPreviewOnly(
        resolvedPreviewId,
        inputElement
      );

      showUploadToast(
        'Image နှင့် Video ကို တစ်ခါတည်း မတင်နိုင်ပါ။',
        'error'
      );

      return [];
    }

    if (
      hasVideo &&
      files.length > 1
    ) {
      clearCurrentPreviewOnly(
        resolvedPreviewId,
        inputElement
      );

      showUploadToast(
        'Video တစ်ခုတည်းသာ တင်နိုင်ပါသည်။',
        'error'
      );

      return [];
    }

    /*
     * Release previous object URLs.
     */
    revokePreviewUrls();

    UploadState.selectedFiles =
      files.slice();

    const previews =
      files.map(
        file => {
          const url =
            URL.createObjectURL(
              file
            );

          UploadState.previewUrls.push(
            url
          );

          return {
            file,
            url,
            isImage:
              isImageFile(file),
            isVideo:
              isVideoFile(file)
          };
        }
      );

    /*
     * Render IMMEDIATELY.
     */
    if (
      resolvedPreviewId
    ) {
      const box =
        document.getElementById(
          resolvedPreviewId
        );

      if (box) {
        renderPreviewDOM(
          box,
          previews,
          inputElement
        );
      }
    }

    /*
     * Background validation.
     *
     * createNewPost() awaits this Promise.
     */
    UploadState.previewValidationPromise =
      validatePreviewTierLimits(
        files.slice(),
        generation
      );

    return previews;
  }


  /* ==============================================================
   * IMAGE COMPRESSION — MAX 1 MB
   * ============================================================ */

  async function compressImageToLimit(
    file,
    maxBytes =
      IMAGE_FINAL_MAX_BYTES,
    onCompressing = null
  ) {
    if (
      !isImageFile(file)
    ) {
      return file;
    }

    // 1MB အောက်ရှိပြီးသားဆိုရင် မူရင်းအတိုင်းထားမယ်
    if (
      file.size <=
      maxBytes
    ) {
      return file;
    }

    if (
      typeof document ===
      'undefined'
    ) {
      throw new Error(
        'Image compression မလုပ်နိုင်ပါ။'
      );
    }

    UploadState.isCompressing =
      true;

    let bitmap = null;

    try {
      if (
        typeof onCompressing ===
        'function'
      ) {
        onCompressing();
      }

      // STEP 1: Decode image
      let width;
      let height;

      try {
        if (
          typeof createImageBitmap ===
          'function'
        ) {
          bitmap =
            await createImageBitmap(
              file
            );
        }
      } catch (_) {
        bitmap = null;
      }

      if (bitmap) {
        width =
          bitmap.width;

        height =
          bitmap.height;
      } else {
        const objectUrl =
          URL.createObjectURL(
            file
          );

        try {
          const image =
            await new Promise(
              (
                resolve,
                reject
              ) => {
                const img =
                  new Image();

                img.onload =
                  () => resolve(
                    img
                  );

                img.onerror =
                  () =>
                    reject(
                      new Error(
                        'Image decode failed.'
                      )
                    );

                img.src =
                  objectUrl;
              }
            );

          width =
            image.naturalWidth ||
            image.width;

          height =
            image.naturalHeight ||
            image.height;

          if (
            !width ||
            !height
          ) {
            throw new Error(
              'Image dimension မရရှိပါ။'
            );
          }

          // Fallback image ကို အောက်မှာ ပြန်အသုံးပြုနိုင်ရန်
          // decoded image reference သိမ်းထားမယ်
          bitmap = image;

        } finally {
          try {
            URL.revokeObjectURL(
              objectUrl
            );
          } catch (_) {}
        }
      }

      if (
        !width ||
        !height
      ) {
        throw new Error(
          'Image dimension မရရှိပါ။'
        );
      }

      // STEP 2: Dimension နဲ့ Quality ကို အဆင့်ဆင့်လျှော့မယ်
      let currentWidth =
        Math.min(width, 2400);

      let currentHeight =
        Math.round(
          height * (currentWidth / width)
        );

      if (
        height > 2400 &&
        width <= 2400
      ) {
        currentHeight = 2400;

        currentWidth =
          Math.round(
            width * (2400 / height)
          );
      }

      let finalBlob =
        null;

      for (
        let attempt = 0;
        attempt < 7;
        attempt++
      ) {
        const canvas =
          document.createElement(
            'canvas'
          );

        canvas.width =
          currentWidth;

        canvas.height =
          currentHeight;

        const ctx =
          canvas.getContext(
            '2d'
          );

        if (!ctx) {
          throw new Error(
            'Canvas မရရှိပါ။'
          );
        }

        // JPEG ပြောင်းတဲ့အခါ transparent area ကို အဖြူထားမယ်
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(
          0,
          0,
          currentWidth,
          currentHeight
        );

        ctx.drawImage(
          bitmap,
          0,
          0,
          currentWidth,
          currentHeight
        );

        // Quality ကို အဆင့်ဆင့် လျှော့မယ်
        for (
          let quality = 0.88;
          quality >= 0.40;
          quality -= 0.08
        ) {
          const blob =
            await new Promise(
              resolve => {
                canvas.toBlob(
                  resolve,
                  'image/jpeg',
                  quality
                );
              }
            );

          if (
            blob &&
            blob.size <=
              maxBytes
          ) {
            finalBlob =
              blob;

            break;
          }
        }

        if (finalBlob) {
          break;
        }

        // Quality လျှော့ရုံနဲ့ မလုံလောက်ရင်
        // Dimension ကို 15% ထပ်လျှော့မယ်
        currentWidth =
          Math.round(
            currentWidth * 0.85
          );

        currentHeight =
          Math.round(
            currentHeight * 0.85
          );

        if (
          currentWidth < 320 ||
          currentHeight < 320
        ) {
          break;
        }
      }

      if (
        !finalBlob ||
        finalBlob.size >
          maxBytes
      ) {
        throw new Error(
          `Image ကို ${formatMB(
            maxBytes
          )}MB အောက်သို့ မချုံ့နိုင်ပါ။`
        );
      }

      // STEP 3: JPEG File ပြန်ထုတ်မယ်
      const baseName =
        String(
          file.name ||
          'image'
        ).replace(
          /\.[^.]+$/,
          ''
        );

      return new File(
        [finalBlob],
        `${baseName}.jpg`,
        {
          type:
            'image/jpeg',

          lastModified:
            Date.now()
        }
      );

    } finally {
      try {
        bitmap?.close?.();
      } catch (_) {}

      UploadState.isCompressing =
        false;
    }
  }


  /* ==============================================================
   * PROGRESS UI
   * ============================================================ */

  function updateUploadProgress(
    percent,
    statusText = '',
    detailText = ''
  ) {
    const wrapper =
      document.getElementById(
        'uploadProgressWrapper'
      );

    const bar =
      document.getElementById(
        'uploadProgressBar'
      );

    const status =
      document.getElementById(
        'uploadStatusText'
      );

    const detail =
      document.getElementById(
        'uploadDetailText'
      );

    const safePercent =
      Math.max(
        0,
        Math.min(
          100,
          Number(percent) || 0
        )
      );

    if (wrapper) {
      wrapper.style.display =
        'block';
    }

    if (bar) {
      bar.value =
        safePercent;

      bar.style.width =
        `${safePercent}%`;
    }

    if (status) {
      status.textContent =
        statusText || '';
    }

    if (detail) {
      detail.textContent =
        detailText || '';
    }
  }


  function resetUploadProgressUI() {
    const wrapper =
      document.getElementById(
        'uploadProgressWrapper'
      );

    const bar =
      document.getElementById(
        'uploadProgressBar'
      );

    const status =
      document.getElementById(
        'uploadStatusText'
      );

    const detail =
      document.getElementById(
        'uploadDetailText'
      );

    if (bar) {
      bar.value =
        0;

      bar.style.width =
        '0%';
    }

    if (status) {
      status.textContent =
        '';
    }

    if (detail) {
      detail.textContent =
        '';
    }

    if (wrapper) {
      wrapper.style.display =
        'none';
    }
  }


  function finishUploadProgress(
    success = true
  ) {
    if (success) {
      updateUploadProgress(
        100,
        'ပြီးပါပြီ',
        ''
      );

      setTimeout(
        resetUploadProgressUI,
        700
      );

      return;
    }

    resetUploadProgressUI();
  }


  /* ==============================================================
   * IMAGE UPLOAD
   * ============================================================ */

  async function uploadImage(
    file,
    totalImages = 1,
    imageIndex = 0,
    options = {}
  ) {
    if (
      !isImageFile(file)
    ) {
      throw new Error(
        'Image file မဟုတ်ပါ။'
      );
    }

    if (
      file.size >
      IMAGE_INPUT_MAX_BYTES
    ) {
      throw new Error(
        `${file.name} သည် ${formatMB(
          IMAGE_INPUT_MAX_BYTES
        )}MB ထက် မကျော်ရပါ။`
      );
    }

    const profile =
      await ensureUserDataSynced(
        false
      );

    const limits =
      getUploadLimits(
        profile
      );

    /*
     * Chat now follows the same image policy.
     *
     * No chatImage bypass.
     */
    if (
      totalImages >
      limits.maxImages
    ) {
      throw new Error(
        `သင့် account အတွက် Image ${limits.maxImages} ပုံအထိသာ တင်နိုင်ပါသည်။`
      );
    }

    const compressed =
      await compressImageToLimit(
        file,
        IMAGE_FINAL_MAX_BYTES,
        options.onCompressing
      );

    const token =
      await getAccessToken();

    const formData =
      new FormData();

    formData.append(
      'file',
      compressed,
      compressed.name
    );

    formData.append(
      'totalImagesCount',
      String(
        totalImages
      )
    );

    formData.append(
      'imageIndex',
      String(
        imageIndex
      )
    );

    formData.append(
      'action',
      options.action ||
        'postImage'
    );

    if (
      options.uploadTicket
    ) {
      formData.append(
        'uploadTicket',
        options.uploadTicket
      );
    }

    return await new Promise(
      (
        resolve,
        reject
      ) => {
        const xhr =
          new XMLHttpRequest();

        let settled =
          false;

        const finishReject =
          error => {
            if (settled) {
              return;
            }

            settled =
              true;

            UploadState.uploadControllers.delete(
              xhr
            );

            reject(error);
          };

        const finishResolve =
          result => {
            if (settled) {
              return;
            }

            settled =
              true;

            UploadState.uploadControllers.delete(
              xhr
            );

            resolve(result);
          };

        UploadState.uploadControllers.add(
          xhr
        );

        xhr.open(
          'POST',
          API_UPLOAD_URL,
          true
        );

        xhr.setRequestHeader(
          'Authorization',
          `Bearer ${token}`
        );

        xhr.setRequestHeader(
          'Accept',
          'application/json'
        );

        xhr.upload.onprogress =
          event => {
            if (
              !event.lengthComputable
            ) {
              return;
            }

            const percent =
              (
                event.loaded /
                event.total
              ) * 100;

            if (
              typeof options.onProgress ===
              'function'
            ) {
              options.onProgress(
                percent,
                imageIndex,
                totalImages
              );
            }
          };

        xhr.onload =
          () => {
            let data =
              null;

            try {
              data =
                JSON.parse(
                  xhr.responseText ||
                    '{}'
                );
            } catch (_) {
              data =
                null;
            }

            if (
              xhr.status >=
                200 &&
              xhr.status <
                300 &&
              data?.success !==
                false
            ) {
              finishResolve(
                data || {}
              );

              return;
            }

            finishReject(
              new Error(
                data?.error ||
                  data?.message ||
                  `Image upload failed (${xhr.status})`
              )
            );
          };

        xhr.onerror =
          () => {
            finishReject(
              new Error(
                'Image upload network error.'
              )
            );
          };

        xhr.ontimeout =
          () => {
            finishReject(
              new Error(
                'Image upload timeout.'
              )
            );
          };

        xhr.onabort =
          () => {
            finishReject(
              createAbortError()
            );
          };

        try {
          xhr.send(
            formData
          );
        } catch (error) {
          finishReject(
            error
          );
        }
      }
    ).then(
      result => ({
        ...result,

        type:
          'image',

        media_type:
          'image'
      })
    );
  }


  /* ==============================================================
   * VIDEO UPLOAD — BUNNY TUS
   * ============================================================ */

  async function uploadVideo(file, options = {}) {
    if (!isVideoFile(file)) {
      throw new Error('Video file မဟုတ်ပါ။');
    }

    const profile = await ensureUserDataSynced(false);
    const limits = getUploadLimits(profile);

    if (file.size > limits.maxVideoBytes) {
      throw new Error(
        `သင့် account အတွက် Video ${limits.maxVideoMB}MB အထိသာ တင်နိုင်ပါသည်။`
      );
    }

    const token = await getAccessToken();

    const controller = options.signal ? null : new AbortController();
    const signal = options.signal || controller?.signal || null;

    if (controller) {
      UploadState.uploadControllers.add(controller);
    }

    try {
      /*
       * ==========================================================
       * STEP 1 — INITIALIZE
       * ==========================================================
       */

      const initResponse = await fetch(API_UPLOAD_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          fileName: file.name,
          fileSize: file.size,
          fileType: normalizeMime(file),
          postText: options.postText || ''
        }),
        signal
      });

      let initData = null;
      try {
        initData = await initResponse.json();
      } catch (_) {
        initData = null;
      }

      if (!initResponse.ok || !initData?.success) {
        throw new Error(
          initData?.error ||
            initData?.message ||
            `Video initialization failed (${initResponse.status})`
        );
      }

      const videoId = initData.videoId || initData.video_id;
      const libraryId = initData.libraryId || initData.library_id || BUNNY_LIBRARY_ID;
      const signature = initData.signature;
      const expiration = initData.expiration;
      const uploadTicket = initData.uploadTicket || initData.ticket || initData.upload_ticket;

      if (!videoId) {
        throw new Error('Bunny videoId မရရှိပါ။');
      }

      if (!signature || !expiration) {
        throw new Error('Bunny upload authorization မပြည့်စုံပါ။');
      }

      UploadState.activeTicket = uploadTicket || null;

      /*
       * ==========================================================
       * STEP 2 — BUNNY TUS (using tus-js-client)
       * ==========================================================
       */

      return await new Promise((resolve, reject) => {
        const upload = new tus.Upload(file, {
          endpoint: 'https://video.bunnycdn.com/tusupload',
          retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
          headers: {
            AuthorizationSignature: signature,
            AuthorizationExpire: String(expiration),
            LibraryId: String(libraryId),
            VideoId: videoId
          },
          metadata: {
            filetype: normalizeMime(file) || 'video/mp4',
            title: file.name
          },
          onError: function (error) {
            console.error('[UPLOAD] TUS error:', error);
            reject(error);
          },
          onProgress: function (bytesUploaded, bytesTotal) {
            const percent = (bytesUploaded / bytesTotal) * 100;
            updateUploadProgress(
              percent,
              'Video တင်နေသည်...',
              `${Math.round(percent)}%`
            );
            if (typeof options.onProgress === 'function') {
              options.onProgress(percent, 0, 1);
            }
          },
          onSuccess: async function () {
            /*
             * ==========================================================
             * STEP 3 — COMPLETE
             *
             * IMPORTANT:
             * Bunny TUS upload can take 30 seconds to 3+ minutes
             * for large videos. The original access token used
             * during INITIALIZE (STEP 1) may expire before this
             * callback runs, which causes:
             *
             *     POST /api/upload 401 (Unauthorized)
             *     Error: Authentication required
             *
             * Therefore we MUST obtain a FRESH access token
             * at completion time, instead of reusing the token
             * from STEP 1.
             *
             * This is the canonical fix that keeps feed.js,
             * profile.js, and page.js all working without any
             * change to their own code.
             * ==========================================================
             */

            try {
              /*
               * ----------------------------------------------------
               * FRESH TOKEN AT COMPLETION TIME
               * ----------------------------------------------------
               *
               * Do NOT reuse the token from STEP 1.
               *
               * getAccessToken() re-reads the live Supabase
               * session, which guarantees a non-expired token
               * for the complete request.
               * ----------------------------------------------------
               */
              const completeToken =
                await getAccessToken();

              const response = await fetch(API_UPLOAD_URL, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${completeToken}`,
                  'Content-Type': 'application/json',
                  Accept: 'application/json'
                },
                body: JSON.stringify({
                  action: 'complete',
                  videoId,
                  ticket: uploadTicket || null
                }),
                signal
              });

              let data = null;
              try {
                data = await response.json();
              } catch (_) {
                data = null;
              }

              if (!response.ok || data?.success === false) {
                throw new Error(
                  data?.error ||
                    data?.message ||
                    `Video completion failed (${response.status})`
                );
              }

              UploadState.activeTicket = null;

              resolve({
                ...data,
                type: 'video',
                media_type: 'video',
                videoId,
                bunny_video_id: data?.bunny_video_id || data?.videoId || videoId,
                libraryId,
                library_id: libraryId,
                cdnHostname: data?.cdnHostname || BUNNY_CDN_HOST,
                uploadTicket: uploadTicket || null
              });
            } catch (error) {
              reject(error);
            }
          }
        });

        // Store upload for cancellation
        if (controller) {
          controller.signal.addEventListener('abort', () => {
            try {
              upload.abort();
            } catch (_) {}
          });
        }

        upload.start();
      });

    } finally {
      if (controller) {
        UploadState.uploadControllers.delete(controller);
      }
    }
  }


  /* ==============================================================
   * MULTI MEDIA UPLOAD
   * ============================================================ */

  async function uploadMultipleWithProgress(
    files,
    options = {}
  ) {
    const selected =
      normalizeFileList(
        files
      );

    if (!selected.length) {
      return [];
    }

    const profile =
      await ensureUserDataSynced(
        false
      );

    const limits =
      getUploadLimits(
        profile
      );

    const imageFiles =
      [];

    const videoFiles =
      [];

    for (
      const file of selected
    ) {
      if (
        isImageFile(file)
      ) {
        imageFiles.push(
          file
        );

        continue;
      }

      if (
        isVideoFile(file)
      ) {
        videoFiles.push(
          file
        );

        continue;
      }

      throw new Error(
        `${file.name || 'File'} ကို support မလုပ်ပါ။`
      );
    }

    if (
      imageFiles.length &&
      videoFiles.length
    ) {
      throw new Error(
        'Image နှင့် Video ကို တစ်ခါတည်း မတင်နိုင်ပါ။'
      );
    }

    if (
      videoFiles.length > 1
    ) {
      throw new Error(
        'Video တစ်ခုတည်းသာ တင်နိုင်ပါသည်။'
      );
    }

    if (
      imageFiles.length >
      limits.maxImages
    ) {
      throw new Error(
        `သင့် account အတွက် Image ${limits.maxImages} ပုံအထိသာ တင်နိုင်ပါသည်။`
      );
    }

    for (
      const image of imageFiles
    ) {
      if (
        image.size >
        IMAGE_INPUT_MAX_BYTES
      ) {
        throw new Error(
          `${image.name} သည် ${formatMB(
            IMAGE_INPUT_MAX_BYTES
          )}MB ထက် မကျော်ရပါ။`
        );
      }
    }

    if (
      videoFiles.length
    ) {
      const video =
        videoFiles[0];

      if (
        video.size >
        limits.maxVideoBytes
      ) {
        throw new Error(
          `သင့် account အတွက် Video ${limits.maxVideoMB}MB အထိသာ တင်နိုင်ပါသည်။`
        );
      }
    }

    UploadState.isUploading =
      true;

    try {
      /*
       * VIDEO
       */
      if (
        videoFiles.length
      ) {
        updateUploadProgress(
          0,
          'Video တင်နေသည်...',
          `${formatMB(
            videoFiles[0].size
          )}MB`
        );

        const result =
          await uploadVideo(
            videoFiles[0],
            {
              ...options,

              onProgress:
                percent => {
                  updateUploadProgress(
                    percent,
                    'Video တင်နေသည်...',
                    `${Math.round(
                      percent
                    )}%`
                  );

                  if (
                    typeof options.onProgress ===
                    'function'
                  ) {
                    options.onProgress(
                      percent,
                      0,
                      1
                    );
                  }
                }
            }
          );

        return [
          result
        ];
      }

      /*
       * IMAGES
       *
       * Sequential upload intentionally.
       */
      const results =
        [];

      for (
        let i = 0;
        i <
        imageFiles.length;
        i++
      ) {
        const file =
          imageFiles[i];

        const basePercent =
          (
            i /
            imageFiles.length
          ) * 100;

        updateUploadProgress(
          basePercent,
          `Image ${i + 1}/${imageFiles.length} တင်ရန်ပြင်ဆင်နေသည်...`,
          file.name ||
            ''
        );

        const result =
          await uploadImage(
            file,
            imageFiles.length,
            i,
            {
              ...options,

              action:
                options.action ||
                'postImage',

              onProgress:
                percent => {
                  const totalPercent =
                    (
                      (
                        i +
                        percent /
                          100
                      ) /
                      imageFiles.length
                    ) *
                    100;

                  updateUploadProgress(
                    totalPercent,
                    `Image ${i + 1}/${imageFiles.length} တင်နေသည်...`,
                    `${Math.round(
                      totalPercent
                    )}%`
                  );

                  if (
                    typeof options.onProgress ===
                    'function'
                  ) {
                    options.onProgress(
                      totalPercent,
                      i,
                      imageFiles.length
                    );
                  }
                },

              onCompressing:
                () => {
                  updateUploadProgress(
                    basePercent,
                    `Image ${i + 1}/${imageFiles.length} ချုံ့နေသည်...`,
                    file.name ||
                      ''
                  );
                }
            }
          );

        results.push(
          result
        );
      }

      return results;

    } finally {
      UploadState.isUploading =
        false;

      UploadState.isCompressing =
        false;
    }
  }


  /* ==============================================================
   * MEDIA NORMALIZATION
   * ============================================================ */

  function extractMediaUrl(
    item
  ) {
    if (!item) {
      return null;
    }

    return (
      item.media_url ||
      item.url ||
      item.embed_url ||
      item.embedUrl ||
      null
    );
  }


  function extractBunnyVideoId(
    item
  ) {
    if (!item) {
      return null;
    }

    return (
      item.bunny_video_id ||
      item.videoId ||
      item.video_id ||
      null
    );
  }


  /* ==============================================================
   * CREATE POST
   * ============================================================ */

  async function createNewPost(
    rawContentText,
    target = 'feed',
    targetId = null,
    options = {}
  ) {
    const content =
      String(
        rawContentText ||
          ''
      ).trim();

    if (
      content.length >
      MAX_TEXT_LENGTH
    ) {
      throw new Error(
        `စာသားသည် ${MAX_TEXT_LENGTH} characters ထက် မကျော်ရပါ။`
      );
    }

    const files =
      options.files
        ? normalizeFileList(
            options.files
          )
        : getSelectedFiles();

    if (
      !content &&
      !files.length
    ) {
      throw new Error(
        'စာသား သို့မဟုတ် Media တစ်ခုခု ထည့်ပေးပါ။'
      );
    }

    if (
      ![
        'feed',
        'profile',
        'page'
      ].includes(target)
    ) {
      throw new Error(
        'Invalid post target.'
      );
    }

    if (
      target === 'page' &&
      !targetId
    ) {
      throw new Error(
        'Page ID မတွေ့ပါ။'
      );
    }

    /*
     * ==========================================================
     * WAIT FOR PREVIEW VALIDATION
     * ==========================================================
     *
     * Preview is immediate.
     * Upload waits for the background tier validation.
     */

    if (
      files.length &&
      UploadState.previewValidationPromise
    ) {
      const valid =
        await UploadState
          .previewValidationPromise;

      if (!valid) {
        throw (
          UploadState.previewValidationError ||
          new Error(
            'Media upload validation မအောင်မြင်ပါ။'
          )
        );
      }
    }

    if (
      UploadState.previewValidationError
    ) {
      throw (
        UploadState.previewValidationError
      );
    }

    /*
     * Always re-check the selected files
     * before upload.
     */
    if (
      files.length
    ) {
      const localImageCount =
        files.filter(
          isImageFile
        ).length;

      const localVideoCount =
        files.filter(
          isVideoFile
        ).length;

      if (
        localImageCount &&
        localVideoCount
      ) {
        throw new Error(
          'Image နှင့် Video ကို တစ်ခါတည်း မတင်နိုင်ပါ။'
        );
      }

      if (
        localVideoCount > 1
      ) {
        throw new Error(
          'Video တစ်ခုတည်းသာ တင်နိုင်ပါသည်။'
        );
      }
    }

    const client =
      getSupabase();

    if (!client) {
      throw new Error(
        'Supabase connection မရရှိသေးပါ။'
      );
    }

    /*
     * Canonical live session.
     */
    const session =
      await ensureLiveSession();

    if (
      !session?.user?.id
    ) {
      throw new Error(
        'Login session မတွေ့ပါ။'
      );
    }

    UploadState.currentUserId =
      session.user.id;

    /*
     * Profile is only for UX/tier.
     * Server remains authoritative.
     */
    await ensureUserDataSynced(
      false
    );

    let uploadedMedia =
      [];

    try {
      /*
       * ========================================================
       * STEP 1 — MEDIA UPLOAD
       * ========================================================
       */

      if (
        files.length
      ) {
        updateUploadProgress(
          0,
          'Upload စတင်နေသည်...',
          ''
        );

        uploadedMedia =
          await uploadMultipleWithProgress(
            files,
            {
              action:
                options.action ||
                'postImage',

              postText:
                content
            }
          );
      }

      /*
       * ========================================================
       * STEP 2 — NORMALIZE MEDIA
       * ========================================================
       */

      const mediaUrls =
        [];

      let mediaType =
        'text';

      let bunnyVideoId =
        null;

      let imgbbDeleteUrl =
        null;

      for (
        const item
          of uploadedMedia
      ) {
        const url =
          extractMediaUrl(
            item
          );

        if (url) {
          mediaUrls.push(
            url
          );
        }

        const itemType =
          String(
            item?.media_type ||
            item?.type ||
            ''
          ).toLowerCase();

        if (
          itemType ===
            'video' ||
          extractBunnyVideoId(
            item
          )
        ) {
          mediaType =
            'video';

          bunnyVideoId =
            extractBunnyVideoId(
              item
            );

        } else if (
          itemType ===
            'image' ||
          url
        ) {
          if (
            mediaType !==
            'video'
          ) {
            mediaType =
              'image';
          }

          if (
            !imgbbDeleteUrl &&
            item?.imgbb_delete_url
          ) {
            imgbbDeleteUrl =
              item.imgbb_delete_url;
          }
        }
      }

      if (
        mediaType ===
          'video' &&
        !bunnyVideoId
      ) {
        throw new Error(
          'Bunny video ID မရရှိပါ။'
        );
      }

      /*
       * ========================================================
       * STEP 3 — SUPABASE RPC
       * ========================================================
       *
       * p_media_urls MUST be a JS array.
       */

      let rpcResult =
        null;

      if (
        target === 'feed'
      ) {
        const {
          data,
          error
        } =
          await client.rpc(
            'create_feed_post',
            {
              p_content:
                content,

              p_media_urls:
                mediaUrls,

              p_media_type:
                mediaType,

              p_bunny_video_id:
                bunnyVideoId,

              p_imgbb_delete_url:
                imgbbDeleteUrl
            }
          );

        if (error) {
          throw error;
        }

        rpcResult =
          data;
      }

      else if (
        target === 'profile'
      ) {
        const {
          data,
          error
        } =
          await client.rpc(
            'create_profile_post',
            {
              p_content:
                content,

              p_media_urls:
                mediaUrls,

              p_media_type:
                mediaType,

              p_bunny_video_id:
                bunnyVideoId,

              p_imgbb_delete_url:
                imgbbDeleteUrl
            }
          );

        if (error) {
          throw error;
        }

        rpcResult =
          data;
      }

      else {
        const {
          data,
          error
        } =
          await client.rpc(
            'create_page_post',
            {
              p_page_id:
                targetId,

              p_content:
                content,

              p_media_urls:
                mediaUrls,

              p_media_type:
                mediaType,

              p_bunny_video_id:
                bunnyVideoId
            }
          );

        if (error) {
          throw error;
        }

        rpcResult =
          data;
      }

      /*
       * ========================================================
       * STEP 4 — RESULT NORMALIZATION
       * ========================================================
       */

      let post =
        null;

      if (
        target === 'profile' &&
        Array.isArray(
          rpcResult
        )
      ) {
        post =
          rpcResult[0] ||
          null;

      } else {
        post =
          rpcResult?.post ||
          rpcResult ||
          null;
      }

      /*
       * ========================================================
       * STEP 5 — SUCCESS ONLY CLEANUP
       * ========================================================
       */

      cleanupMediaPreviews();

      finishUploadProgress(
        true
      );

      return {
        success:
          true,

        post,

        data:
          rpcResult,

        media:
          uploadedMedia,

        media_urls:
          mediaUrls,

        media_type:
          mediaType,

        bunny_video_id:
          bunnyVideoId
      };

    } catch (error) {
      finishUploadProgress(
        false
      );

      /*
       * IMPORTANT:
       *
       * Keep selected media on failure.
       * User can retry without selecting again.
       */
      console.error(
        '[EmotionUploadEngine] createNewPost failed:',
        error
      );

      throw error;

    } finally {
      UploadState.isUploading =
        false;

      UploadState.isCompressing =
        false;

      UploadState.activeTicket =
        null;
    }
  }


  /* ==============================================================
   * CANCEL
   * ============================================================ */

  function cancelAllUploads() {
    for (
      const controller
        of UploadState.uploadControllers
    ) {
      try {
        if (
          typeof controller.abort ===
          'function'
        ) {
          controller.abort();
        }
      } catch (_) {}
    }

    UploadState.uploadControllers.clear();

    UploadState.isUploading =
      false;

    UploadState.isCompressing =
      false;

    UploadState.activeTicket =
      null;

    finishUploadProgress(
      false
    );

    showUploadToast(
      'Upload ပယ်ဖျက်ပြီးပါပြီ။',
      'info'
    );
  }


  /* ==============================================================
   * PROGRAMMATIC HTML EVENT BINDING
   * ============================================================ */

  function bindMediaInput(
    inputId,
    previewBoxId
  ) {
    const input =
      document.getElementById(
        inputId
      );

    if (!input) {
      return false;
    }

    if (
      input.dataset.emotionUploadBound ===
      'true'
    ) {
      return true;
    }

    input.addEventListener(
      'change',
      () => {
        previewMedia(
          input,
          previewBoxId
        );
      }
    );

    input.dataset.emotionUploadBound =
      'true';

    return true;
  }


  function bindUploadCancelButton() {
    const button =
      document.getElementById(
        'uploadCancelBtn'
      );

    if (!button) {
      return;
    }

    if (
      button.dataset.emotionUploadBound ===
      'true'
    ) {
      return;
    }

    button.addEventListener(
      'click',
      event => {
        event.preventDefault();

        cancelAllUploads();
      }
    );

    button.dataset.emotionUploadBound =
      'true';
  }


  function bindLockedHtmlContract() {
    if (
      UploadState.listenersBound
    ) {
      return;
    }

    /*
     * Feed
     */
    bindMediaInput(
      'mediaInput',
      'mediaPreviewBox'
    );

    /*
     * Profile
     */
    bindMediaInput(
      'mediaInputProfile',
      'mediaPreviewBoxProfile'
    );

    /*
     * Page
     */
    bindMediaInput(
      'mediaInputPage',
      'mediaPreviewBoxPage'
    );

    /*
     * Global upload cancel.
     */
    bindUploadCancelButton();

    UploadState.listenersBound =
      true;
  }


  function initializeUploadEngine() {
    resetUploadProgressUI();

    bindLockedHtmlContract();

    console.info(
      '[EmotionUploadEngine] Production engine ready.'
    );
  }


  /* ==============================================================
   * PUBLIC API
   * ============================================================ */

  window.getSelectedFiles =
    getSelectedFiles;

  window.getUploadAccessToken =
    getAccessToken;

  window.getUploadLimits =
    getUploadLimits;

  window.previewMedia =
    previewMedia;

  window.cleanupMediaPreviews =
    cleanupMediaPreviews;

  window.uploadImage =
    uploadImage;

  window.uploadVideo =
    uploadVideo;

  window.uploadMultipleWithProgress =
    uploadMultipleWithProgress;

  window.createNewPost =
    createNewPost;

  window.cancelAllUploads =
    cancelAllUploads;


  window.EmotionUploadEngine = {
    UploadState,

    getSelectedFiles,

    getUploadAccessToken:
      getAccessToken,

    getUploadLimits,

    previewMedia,

    cleanupMediaPreviews,

    uploadImage,

    uploadVideo,

    uploadMultipleWithProgress,

    createNewPost,

    cancelAllUploads
  };


  /* ==============================================================
   * INITIALIZATION
   * ============================================================ */

  if (
    document.readyState ===
    'loading'
  ) {
    document.addEventListener(
      'DOMContentLoaded',
      initializeUploadEngine,
      {
        once: true
      }
    );
  } else {
    initializeUploadEngine();
  }

})();

feed.js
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

page.js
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

                await selectPage(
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

    const input =
        pageEl(
            'mediaInputPage'
        );

    if (
        !input ||
        input.dataset.pageMediaBound ===
        'true'
    ) {

        return;
    }

    input.addEventListener(
        'change',
        event => {

            handlePageMediaPreview(
                event.target
            );
        }
    );

    input.dataset.pageMediaBound =
        'true';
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
