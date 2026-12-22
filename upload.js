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

    imageCaptions: new WeakMap(),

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

        const isPageImage =
          previewBox.id ===
            'mediaPreviewBoxPage' &&
          preview.isImage;

        wrapper.style.width =
          isPageImage ? '160px' : '80px';

        wrapper.style.height =
          isPageImage ? 'auto' : '80px';

        wrapper.style.overflow =
          isPageImage ? 'visible' : 'hidden';

        if (isPageImage) {
          wrapper.style.display = 'flex';
          wrapper.style.flexDirection = 'column';
          wrapper.style.alignItems = 'stretch';
          wrapper.style.gap = '6px';
          wrapper.style.background = 'transparent';
          wrapper.style.borderRadius = '0';
        }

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
          isPageImage ? '100px' : '100%';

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

        // Page image caption only
        if (isPageImage) {
          const captionInput =
            document.createElement('textarea');

          captionInput.type = 'text';
          captionInput.placeholder =
            'ဒီပုံအတွက် Caption ရေးပါ...';

          captionInput.maxLength = 2000;
          captionInput.rows = 3;

          captionInput.value =
            UploadState.imageCaptions.get(
              preview.file
            ) || '';

          captionInput.style.width = '100%';
          captionInput.style.minHeight = '70px';
          captionInput.style.boxSizing = 'border-box';
          captionInput.style.resize = 'vertical';
          captionInput.style.padding = '7px';
          captionInput.style.border = '1px solid #ccc';
          captionInput.style.borderRadius = '7px';
          captionInput.style.fontSize = '13px';

          captionInput.addEventListener(
            'input',
            () => {
              UploadState.imageCaptions.set(
                preview.file,
                captionInput.value
              );
            }
          );

          wrapper.appendChild(captionInput);
        }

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

      let imageCaptions = [];

      if (
        target === 'page' &&
        mediaType === 'image'
      ) {
        imageCaptions = files
          .filter(isImageFile)
          .map(file => {
            const caption =
              UploadState.imageCaptions.get(file) || '';

            if (caption.length > 2000) {
              throw new Error(
                'ပုံ Caption တစ်ခုသည် စာလုံး 2,000 ထက် မကျော်ရပါ။'
              );
            }

            return caption;
          });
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
                bunnyVideoId,

              p_image_captions:
                imageCaptions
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
