(function () {
    'use strict';

    const POLL_INTERVAL_MS = 250;
    const SETTINGS_KEY = 'eagle-media-preview-pane-settings';
    const WINDOW_STATE_KEY = 'eagle-media-preview-pane-window';

    const DEFAULT_SETTINGS = {
        autoplayVideos: false,
        autoMuteVideos: true,
        loopVideos: false,
        slideshowEnabled: false,
        slideshowIntervalSec: 5,
        slideshowFullVideo: true,
        mediaFit: 'fit-window',
        alwaysOnTop: false,
        openOnStartup: false,
        preloadNeighbors: 1
    };

    const SLIDESHOW_INTERVAL_MIN_SEC = 2;
    const SLIDESHOW_INTERVAL_MAX_SEC = 60;
    const SLIDESHOW_VIDEO_CAP_MULTIPLIER = 6;
    const SLIDESHOW_VIDEO_CAP_MAX_MS = 300000;

    const IMAGE_EXTS = new Set([
        'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg',
        'heic', 'heif', 'hif', 'tiff', 'tif'
    ]);
    const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v']);
    const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac']);
    const PDF_EXTS = new Set(['pdf']);
    const ZOOMABLE_TYPES = new Set(['image', 'jxl', 'video', 'other']);

    let settings = loadSettings();
    let lastSelectionKey = null;
    let pollTimer = null;
    let paneVisible = false;
    let navigatingInternally = false;

    let browseList = [];
    let browseIndex = -1;
    let currentItem = null;
    let previewGeneration = 0;
    let previewTask = Promise.resolve();
    let activeJxlAbort = null;
    let isFullscreen = false;
    let pendingMetadataTags = [];
    let metadataTagsLayoutTimer = null;
    let metadataTagsResizeObserver = null;
    let savedWindowBounds = null;
    let savedWasMaximized = false;
    const preloadCache = new Map();
    const jxlPreloadAborts = new Map();
    const jxlPreloadPromises = new Map();
    let preloadRunId = 0;
    let preloadAnchorId = null;
    let saveWindowStateTimer = null;
    let windowGeometryRestored = false;
    let previewLoading = false;
    let slideshowTimer = null;
    let slideshowScheduleId = 0;
    let slideshowCountdownEnd = 0;
    let slideshowCountdownTick = null;
    let slideshowCountdownMediaType = null;

    const PREVIEW_LOADER_SIZE = 160;

    const previewArea = document.getElementById('preview-area');
    const previewLoaderEl = document.getElementById('preview-loader');
    const headerLoading = document.getElementById('header-loading');
    const headerSlideshowCountdown = document.getElementById('header-slideshow-countdown');
    const mediaViewport = document.getElementById('media-viewport');
    const mediaStage = document.getElementById('media-stage');
    const previewMessage = document.getElementById('preview-message');
    const metadataEl = document.getElementById('metadata');
    const metaName = document.getElementById('meta-name');
    const metaDetails = document.getElementById('meta-details');
    const metaTags = document.getElementById('meta-tags');
    const btnHide = document.getElementById('btn-hide');
    const btnSlideshow = document.getElementById('btn-slideshow');
    const btnFullscreen = document.getElementById('btn-fullscreen');
    const btnSettings = document.getElementById('btn-settings');
    const btnPin = document.getElementById('btn-pin');
    const btnPrev = document.getElementById('btn-prev');
    const btnNext = document.getElementById('btn-next');
    const navCounter = document.getElementById('nav-counter');
    const fullscreenBar = document.getElementById('fullscreen-bar');
    const btnExitFullscreen = document.getElementById('btn-exit-fullscreen');
    const btnFsPrev = document.getElementById('btn-fs-prev');
    const btnFsNext = document.getElementById('btn-fs-next');
    const fsNavCounter = document.getElementById('fs-nav-counter');
    const fsMetaName = document.getElementById('fs-meta-name');
    const settingsPanel = document.getElementById('settings-panel');
    const settingAutoplay = document.getElementById('setting-autoplay');
    const settingAutomute = document.getElementById('setting-automute');
    const settingAutomuteRow = document.getElementById('setting-automute-row');
    const settingLoop = document.getElementById('setting-loop');
    const settingSlideshow = document.getElementById('setting-slideshow');
    const settingSlideshowInterval = document.getElementById('setting-slideshow-interval');
    const settingSlideshowIntervalValue = document.getElementById('setting-slideshow-interval-value');
    const settingSlideshowIntervalRow = document.getElementById('setting-slideshow-interval-row');
    const settingSlideshowFullVideo = document.getElementById('setting-slideshow-fullvideo');
    const settingSlideshowFullVideoRow = document.getElementById('setting-slideshow-fullvideo-row');
    const settingOpenOnStartup = document.getElementById('setting-open-on-startup');
    const settingMediaFit = document.getElementById('setting-media-fit');
    const settingPreload = document.getElementById('setting-preload');
    const settingPreloadValue = document.getElementById('setting-preload-value');
    const viewer = new MediaViewer(mediaViewport, mediaStage);

    function loadSettings() {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);
            if (raw) {
                const parsed = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
                parsed.preloadNeighbors = clampPreloadNeighbors(parsed.preloadNeighbors);
                parsed.slideshowIntervalSec = clampSlideshowInterval(parsed.slideshowIntervalSec);
                parsed.autoplayVideos = !!parsed.autoplayVideos;
                parsed.autoMuteVideos = parsed.autoMuteVideos !== false;
                parsed.loopVideos = !!parsed.loopVideos;
                parsed.slideshowEnabled = !!parsed.slideshowEnabled;
                parsed.slideshowFullVideo = parsed.slideshowFullVideo !== false;
                parsed.alwaysOnTop = !!parsed.alwaysOnTop;
                parsed.openOnStartup = !!parsed.openOnStartup;
                return parsed;
            }
        } catch (_) { /* ignore */ }
        return { ...DEFAULT_SETTINGS };
    }

    function clampPreloadNeighbors(value) {
        const n = Math.round(Number(value));
        if (!Number.isFinite(n)) return DEFAULT_SETTINGS.preloadNeighbors;
        return Math.max(0, Math.min(5, n));
    }

    function formatPreloadLabel(count) {
        if (count === 0) return 'Off';
        if (count === 1) return '1 each side';
        return `${count} each side`;
    }

    function clampSlideshowInterval(value) {
        const n = Math.round(Number(value));
        if (!Number.isFinite(n)) return DEFAULT_SETTINGS.slideshowIntervalSec;
        return Math.max(SLIDESHOW_INTERVAL_MIN_SEC, Math.min(SLIDESHOW_INTERVAL_MAX_SEC, n));
    }

    function formatSlideshowIntervalLabel(sec) {
        return `${clampSlideshowInterval(sec)} sec`;
    }

    function slideshowIntervalMs() {
        return clampSlideshowInterval(settings.slideshowIntervalSec) * 1000;
    }

    function shouldAutoplayVideo() {
        return settings.autoplayVideos || settings.slideshowEnabled;
    }

    function shouldUseSlideshowIntervalOnly(mediaType) {
        if (!settings.slideshowFullVideo) return true;
        if (mediaType === 'video' && settings.loopVideos) return true;
        if (mediaType === 'image' || mediaType === 'jxl' || mediaType === 'pdf' || mediaType === 'other') {
            return true;
        }
        return false;
    }

    function stopSlideshowTimer() {
        slideshowScheduleId += 1;
        if (slideshowTimer) {
            clearTimeout(slideshowTimer);
            slideshowTimer = null;
        }
    }

    function stopSlideshowCountdown() {
        if (slideshowCountdownTick) {
            clearInterval(slideshowCountdownTick);
            slideshowCountdownTick = null;
        }
        slideshowCountdownMediaType = null;
        headerSlideshowCountdown.hidden = true;
    }

    function updateSlideshowCountdownDisplay() {
        if (!settings.slideshowEnabled || previewLoading || !headerLoading.hidden) {
            headerSlideshowCountdown.hidden = true;
            return;
        }

        let sec;
        const type = slideshowCountdownMediaType;
        const video = mediaStage.querySelector('video');
        const audio = mediaStage.querySelector('audio');

        if (settings.slideshowFullVideo && type === 'video' && video && !shouldUseSlideshowIntervalOnly('video')) {
            if (video.duration && Number.isFinite(video.duration)) {
                sec = Math.max(0, Math.ceil(video.duration - video.currentTime));
            } else {
                sec = Math.max(0, Math.ceil((slideshowCountdownEnd - Date.now()) / 1000));
            }
        } else if (settings.slideshowFullVideo && type === 'audio' && audio && !shouldUseSlideshowIntervalOnly('audio')) {
            if (audio.duration && Number.isFinite(audio.duration)) {
                sec = Math.max(0, Math.ceil(audio.duration - audio.currentTime));
            } else {
                sec = Math.max(0, Math.ceil((slideshowCountdownEnd - Date.now()) / 1000));
            }
        } else {
            sec = Math.max(0, Math.ceil((slideshowCountdownEnd - Date.now()) / 1000));
        }

        headerSlideshowCountdown.textContent = String(sec);
        headerSlideshowCountdown.hidden = false;
    }

    function startSlideshowCountdown(delayMs, mediaType) {
        stopSlideshowCountdown();
        slideshowCountdownEnd = Date.now() + delayMs;
        slideshowCountdownMediaType = mediaType;
        updateSlideshowCountdownDisplay();
        slideshowCountdownTick = setInterval(updateSlideshowCountdownDisplay, 200);
    }

    function pauseSlideshow() {
        stopSlideshowTimer();
        stopSlideshowCountdown();
        stopPlayback();
    }

    function updateSlideshowUI() {
        const active = settings.slideshowEnabled;
        btnSlideshow.classList.toggle('is-active', active);
        btnSlideshow.setAttribute('aria-pressed', String(active));
        btnSlideshow.title = active ? 'Stop slideshow' : 'Start slideshow';
        btnSlideshow.setAttribute('aria-label', active ? 'Stop slideshow' : 'Start slideshow');
        settingSlideshow.checked = active;
        const slideshowOptsDisabled = !active;
        settingSlideshowIntervalRow.classList.toggle('is-disabled', slideshowOptsDisabled);
        settingSlideshowInterval.disabled = slideshowOptsDisabled;
        settingSlideshowFullVideoRow.classList.toggle('is-disabled', slideshowOptsDisabled);
        settingSlideshowFullVideo.disabled = slideshowOptsDisabled;
        if (!active) stopSlideshowCountdown();
    }

    function canRunSlideshow() {
        return settings.slideshowEnabled
            && paneVisible
            && browseList.length >= 2
            && browseIndex >= 0;
    }

    function syncSlideshowSchedule(mediaType) {
        stopSlideshowTimer();
        stopSlideshowCountdown();
        const scheduleId = slideshowScheduleId;

        if (!canRunSlideshow()) return;
        if (!currentItem || !previewArea.classList.contains('preview-area--has-content')) return;

        const intervalMs = slideshowIntervalMs();
        let fired = false;
        const fire = () => {
            if (fired || scheduleId !== slideshowScheduleId) return;
            fired = true;
            if (slideshowTimer) {
                clearTimeout(slideshowTimer);
                slideshowTimer = null;
            }
            stopSlideshowCountdown();
            void slideshowAdvance();
        };

        if (shouldUseSlideshowIntervalOnly(mediaType)) {
            slideshowTimer = setTimeout(fire, intervalMs);
            startSlideshowCountdown(intervalMs, mediaType);
            return;
        }

        const video = mediaStage.querySelector('video');
        const audio = mediaStage.querySelector('audio');

        if (mediaType === 'video' && video) {
            if (shouldAutoplayVideo() && video.paused) {
                video.play().catch(() => { /* ignore */ });
            }
            video.addEventListener('ended', fire, { once: true });
            const capMs = Math.min(
                SLIDESHOW_VIDEO_CAP_MAX_MS,
                intervalMs * SLIDESHOW_VIDEO_CAP_MULTIPLIER
            );
            slideshowTimer = setTimeout(fire, capMs);
            startSlideshowCountdown(capMs, mediaType);
            return;
        }

        if (mediaType === 'audio' && audio) {
            if (settings.slideshowEnabled && audio.paused) {
                audio.play().catch(() => { /* ignore */ });
            }
            audio.addEventListener('ended', fire, { once: true });
            const capMs = Math.min(
                SLIDESHOW_VIDEO_CAP_MAX_MS,
                intervalMs * SLIDESHOW_VIDEO_CAP_MULTIPLIER
            );
            slideshowTimer = setTimeout(fire, capMs);
            startSlideshowCountdown(capMs, mediaType);
            return;
        }

        slideshowTimer = setTimeout(fire, intervalMs);
        startSlideshowCountdown(intervalMs, mediaType);
    }

    function notifyPreviewDisplayed(mediaType) {
        if (!settings.slideshowEnabled) return;
        syncSlideshowSchedule(mediaType);
    }

    async function slideshowAdvance() {
        if (!canRunSlideshow()) return;

        let nextIndex = browseIndex - 1;
        if (nextIndex < 0) nextIndex = browseList.length - 1;

        let item = browseList[nextIndex];
        if (!item.fileURL && eagle.item?.getById) {
            const full = await eagle.item.getById(item.id);
            if (full) {
                item = full;
                browseList[nextIndex] = full;
            }
        }

        browseIndex = nextIndex;
        await showItem(item, { syncEagleSelection: true, refreshBrowse: false });
    }

    function setSlideshowEnabled(enabled) {
        if (enabled && browseList.length < 2) return;
        settings.slideshowEnabled = !!enabled;
        saveSettings();
        updateSlideshowUI();
        if (canRunSlideshow() && currentItem) {
            notifyPreviewDisplayed(getMediaType(currentItem.ext));
        } else {
            stopSlideshowTimer();
            stopSlideshowCountdown();
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
        } catch (_) { /* ignore */ }
    }

    function applyTheme(theme) {
        document.body.setAttribute('theme', theme || 'DARK');
        if (window.SphereLoader && previewLoaderEl) {
            SphereLoader.updateAccent(previewLoaderEl);
        }
    }

    let previewLoaderLayoutRaf = 0;

    function schedulePreviewLoaderLayoutCheck() {
        if (previewLoaderLayoutRaf) cancelAnimationFrame(previewLoaderLayoutRaf);
        previewLoaderLayoutRaf = requestAnimationFrame(() => {
            previewLoaderLayoutRaf = 0;
            if (previewLoading) updatePreviewLoadingUI();
        });
    }

    function rectsOverlap(a, b) {
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    }

    function getCornerLoaderRect() {
        const area = previewArea.getBoundingClientRect();
        const contentPad = 4;
        let top = area.top + contentPad + 6;
        let left = area.left + contentPad + 6;
        if (isFullscreenActive()) {
            top = area.top + 48;
            left = area.left + 10;
        }
        return {
            left,
            top,
            right: left + PREVIEW_LOADER_SIZE,
            bottom: top + PREVIEW_LOADER_SIZE
        };
    }

    function getDisplayedMediaRect() {
        if (viewer.mediaEl) {
            const rect = viewer.mediaEl.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) return rect;
        }
        let best = null;
        let bestArea = 0;
        for (const el of mediaStage.querySelectorAll('img, canvas, video')) {
            const rect = el.getBoundingClientRect();
            const area = rect.width * rect.height;
            if (area > bestArea) {
                bestArea = area;
                best = rect;
            }
        }
        return best;
    }

    function isCornerLoaderObscuredByMedia() {
        const mediaRect = getDisplayedMediaRect();
        if (!mediaRect) return false;
        return rectsOverlap(getCornerLoaderRect(), mediaRect);
    }

    function hasRoomForCornerLoader() {
        const pad = 16;
        const w = previewArea.clientWidth;
        const h = mediaViewport.clientHeight || previewArea.clientHeight;
        if (w < PREVIEW_LOADER_SIZE + pad || h < PREVIEW_LOADER_SIZE + pad) return false;
        if (isCornerLoaderObscuredByMedia()) return false;
        return true;
    }

    function updatePreviewLoadingUI() {
        const active = previewLoading;
        const room = hasRoomForCornerLoader();
        const useHeader = active && !room && !isFullscreenActive();
        const showCorner = active && room;

        headerLoading.hidden = !useHeader;
        previewLoaderEl.hidden = !showCorner;
        if (window.SphereLoader) {
            SphereLoader.setVisible(previewLoaderEl, showCorner);
        }
        if (settings.slideshowEnabled) updateSlideshowCountdownDisplay();
    }

    function resetPreviewLoading() {
        setPreviewLoading(false);
    }

    function setPreviewLoading(active) {
        previewLoading = !!active;
        updatePreviewLoadingUI();
    }

    function beginPreviewLoading() {
        setPreviewLoading(true);
    }

    function endPreviewLoading() {
        setPreviewLoading(false);
    }

    function whenImageReady(img, gen, onReady) {
        const run = () => {
            if (gen !== undefined && !isPreviewCurrent(gen)) return;
            onReady();
        };
        if (img.complete && img.naturalWidth > 0) {
            run();
            return;
        }
        img.addEventListener('load', run, { once: true });
        img.addEventListener('error', () => endPreviewLoading(), { once: true });
        if (img.complete && typeof img.decode === 'function') {
            img.decode().then(run).catch(run);
        }
    }

    function applySettingsToUI() {
        settingAutoplay.checked = settings.autoplayVideos;
        settingAutomute.checked = settings.autoMuteVideos;
        settingAutomuteRow.classList.toggle('is-disabled', !settings.autoplayVideos);
        settingLoop.checked = settings.loopVideos;
        settingSlideshow.checked = settings.slideshowEnabled;
        settingSlideshowInterval.value = settings.slideshowIntervalSec;
        settingSlideshowIntervalValue.textContent = formatSlideshowIntervalLabel(settings.slideshowIntervalSec);
        settingSlideshowFullVideo.checked = settings.slideshowFullVideo;
        settingOpenOnStartup.checked = settings.openOnStartup;
        updateSlideshowUI();
        settingMediaFit.value = settings.mediaFit;
        settingPreload.value = settings.preloadNeighbors;
        settingPreloadValue.textContent = formatPreloadLabel(settings.preloadNeighbors);
        btnPin.classList.toggle('is-active', settings.alwaysOnTop);
        if (typeof eagle !== 'undefined' && eagle.window?.setAlwaysOnTop) {
            eagle.window.setAlwaysOnTop(settings.alwaysOnTop);
        }
        if (viewer.mediaEl) {
            viewer.setFitMode(settings.mediaFit);
        }
    }

    function formatFileSize(bytes) {
        if (bytes == null || bytes <= 0) return '';
        const units = ['B', 'KB', 'MB', 'GB'];
        let i = 0;
        let size = bytes;
        while (size >= 1024 && i < units.length - 1) {
            size /= 1024;
            i += 1;
        }
        return `${size.toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
    }

    function formatDimensions(item) {
        if (item.width > 0 && item.height > 0) {
            return `${item.width}×${item.height}`;
        }
        return '';
    }

    function formatMetadataDetails(item) {
        const parts = [];
        const dims = formatDimensions(item);
        if (dims) parts.push(dims);
        const sizeStr = formatFileSize(item.size);
        if (sizeStr) parts.push(sizeStr);
        if (item.star > 0) parts.push('★'.repeat(item.star));
        if (item.ext) parts.push(item.ext.toUpperCase());
        return parts.join(' · ');
    }

    function stopPlayback() {
        mediaStage.querySelectorAll('video').forEach((video) => {
            video.pause();
            video.muted = true;
        });
        mediaStage.querySelectorAll('audio').forEach((audio) => {
            audio.pause();
        });
    }

    function isPreviewCurrent(gen) {
        return gen === previewGeneration;
    }

    function enqueuePreviewTask(fn) {
        previewTask = previewTask
            .then(() => fn())
            .catch((err) => {
                if (typeof eagle !== 'undefined' && eagle.log) {
                    eagle.log.warn(`Preview task failed: ${err.message || err}`);
                }
            });
        return previewTask;
    }

    function cancelActiveJxlDecode() {
        if (activeJxlAbort) {
            activeJxlAbort.abort();
            activeJxlAbort = null;
        }
    }

    function cancelAllJxlPreloads() {
        for (const abort of jxlPreloadAborts.values()) {
            abort.abort();
        }
        jxlPreloadAborts.clear();
    }

    function clearPreviewContent() {
        cancelActiveJxlDecode();
        previewGeneration += 1;
        stopPlayback();
        viewer.setMedia(null);
        mediaStage.innerHTML = '';
        mediaStage.style.width = '';
        mediaStage.style.height = '';
        resetPreviewLoading();
        stopSlideshowTimer();
        stopSlideshowCountdown();
    }

    function removeLoadingPreview() {
        mediaStage.querySelector('.preview-loading')?.remove();
    }

    function mountLoadingPreview(item, fallbackSrc, gen) {
        if (!isPreviewCurrent(gen)) return;
        beginPreviewLoading();
        removeLoadingPreview();
        const wrap = document.createElement('div');
        wrap.className = 'preview-loading';

        if (fallbackSrc) {
            const thumb = document.createElement('img');
            thumb.className = 'preview-loading__thumb';
            thumb.alt = item.name || '';
            thumb.src = fallbackSrc;
            wrap.appendChild(thumb);

            const bindThumb = () => {
                if (!isPreviewCurrent(gen)) return;
                viewer.setMedia(thumb);
                schedulePreviewLoaderLayoutCheck();
            };
            if (thumb.complete && thumb.naturalWidth) bindThumb();
            else thumb.addEventListener('load', bindThumb, { once: true });
            viewer.setFitMode(settings.mediaFit);
        }

        mediaStage.appendChild(wrap);
        schedulePreviewLoaderLayoutCheck();
    }

    function mountMediaElement(el, type, gen) {
        if (!el) return;
        if (gen !== undefined && !isPreviewCurrent(gen)) return;
        mediaStage.innerHTML = '';
        mediaStage.appendChild(el);

        if (type === 'audio') {
            el.classList.add('media-viewer__audio');
            endPreviewLoading();
            notifyPreviewDisplayed('audio');
            return;
        }
        if (type === 'pdf') {
            el.classList.add('media-viewer__pdf');
            const onPdfReady = () => {
                if (gen !== undefined && !isPreviewCurrent(gen)) return;
                endPreviewLoading();
                notifyPreviewDisplayed('pdf');
            };
            el.addEventListener('load', onPdfReady, { once: true });
            el.addEventListener('error', onPdfReady, { once: true });
            return;
        }
        if (type === 'other') {
            const img = el.querySelector('img');
            if (img) {
                whenImageReady(img, gen, () => {
                    viewer.setMedia(img);
                    viewer.setFitMode(settings.mediaFit);
                    endPreviewLoading();
                    notifyPreviewDisplayed('other');
                });
            } else {
                endPreviewLoading();
                notifyPreviewDisplayed('other');
            }
            return;
        }

        if (!ZOOMABLE_TYPES.has(type)) return;

        const bindViewer = () => {
            if (gen !== undefined && !isPreviewCurrent(gen)) return;
            viewer.setMedia(el);
            viewer.setFitMode(settings.mediaFit);
            endPreviewLoading();
            notifyPreviewDisplayed(type);
        };

        if (el.tagName === 'IMG') {
            whenImageReady(el, gen, bindViewer);
        } else if (el.tagName === 'VIDEO') {
            if (el.readyState >= 1) bindViewer();
            else el.addEventListener('loadedmetadata', bindViewer, { once: true });
            el.addEventListener('error', () => endPreviewLoading(), { once: true });
        } else {
            bindViewer();
        }
    }

    function updateNavUI() {
        const canNav = browseList.length > 1 && browseIndex >= 0;
        const atEnd = browseIndex >= browseList.length - 1;
        const atStart = browseIndex <= 0;

        btnPrev.disabled = !canNav || atEnd;
        btnNext.disabled = !canNav || atStart;
        btnFsPrev.disabled = !canNav || atEnd;
        btnFsNext.disabled = !canNav || atStart;

        const counterText = canNav ? `${browseIndex + 1} / ${browseList.length}` : '';

        if (canNav) {
            navCounter.hidden = false;
            navCounter.textContent = counterText;
            fsNavCounter.hidden = false;
            fsNavCounter.textContent = counterText;
        } else {
            navCounter.hidden = true;
            fsNavCounter.hidden = true;
        }

        btnSlideshow.disabled = !canNav;
        if (!canNav) {
            stopSlideshowTimer();
            stopSlideshowCountdown();
        } else if (settings.slideshowEnabled) {
            updateSlideshowCountdownDisplay();
        }
    }

    function isFullscreenActive() {
        return isFullscreen;
    }

    function relayoutViewer() {
        if (viewer.mediaEl) {
            viewer.setFitMode(settings.mediaFit);
        }
        schedulePreviewLoaderLayoutCheck();
    }

    function screenFallbackBounds() {
        return {
            x: window.screen.left ?? window.screenX ?? 0,
            y: window.screen.top ?? window.screenY ?? 0,
            width: window.screen.width,
            height: window.screen.height
        };
    }

    function boundsFromDisplay(display) {
        const area = display.bounds;
        if (!area) return null;
        return {
            x: area.x,
            y: area.y,
            width: area.width,
            height: area.height
        };
    }

    function boundsContainingPoint(x, y) {
        try {
            const { screen } = require('electron');
            return boundsFromDisplay(screen.getDisplayNearestPoint({ x, y }));
        } catch (_) { /* ignore */ }
        return null;
    }

    async function displayBoundsForCurrentWindow() {
        if (typeof eagle !== 'undefined' && eagle.window?.getBounds) {
            try {
                const bounds = await eagle.window.getBounds();
                const cx = bounds.x + bounds.width / 2;
                const cy = bounds.y + bounds.height / 2;

                const electronBounds = boundsContainingPoint(cx, cy);
                if (electronBounds) return electronBounds;

                if (window.getScreenDetails) {
                    const details = await window.getScreenDetails();
                    for (const s of details.screens) {
                        const left = s.left ?? 0;
                        const top = s.top ?? 0;
                        const w = s.width;
                        const h = s.height;
                        if (cx >= left && cx < left + w && cy >= top && cy < top + h) {
                            return { x: left, y: top, width: w, height: h };
                        }
                    }
                }
            } catch (_) { /* ignore */ }
        }
        return screenFallbackBounds();
    }

    function clearSavedWindowState() {
        savedWindowBounds = null;
        savedWasMaximized = false;
    }

    async function saveWindowStateBeforeFullscreen() {
        clearSavedWindowState();
        if (typeof eagle === 'undefined' || !eagle.window) return;
        try {
            if (eagle.window.getBounds) {
                savedWindowBounds = await eagle.window.getBounds();
            }
            if (eagle.window.isMaximized) {
                savedWasMaximized = await eagle.window.isMaximized();
            }
        } catch (_) { /* ignore */ }
    }

    async function unmaximizeIfNeeded() {
        if (!savedWasMaximized || !eagle.window?.unmaximize) return;
        try {
            await eagle.window.unmaximize();
            await new Promise((resolve) => setTimeout(resolve, 30));
        } catch (_) { /* ignore */ }
    }

    async function withHiddenWindowTransition(fn) {
        if (!eagle.window?.setOpacity) {
            await fn();
            return;
        }
        try {
            await eagle.window.setOpacity(0);
            await fn();
        } finally {
            await eagle.window.setOpacity(1);
        }
    }

    async function restoreWindowBounds() {
        if (typeof eagle === 'undefined' || !eagle.window) {
            clearSavedWindowState();
            return;
        }
        try {
            if (savedWasMaximized && eagle.window.maximize) {
                await eagle.window.maximize();
            } else if (savedWindowBounds && eagle.window.setBounds) {
                await eagle.window.setBounds(savedWindowBounds);
            }
        } catch (_) { /* ignore */ }
        clearSavedWindowState();
    }

    async function expandWindowToScreen() {
        if (typeof eagle === 'undefined' || !eagle.window?.setBounds) return;
        try {
            const displayBounds = await displayBoundsForCurrentWindow();
            await eagle.window.setBounds(displayBounds);
        } catch (_) { /* ignore */ }
    }

    function updateFullscreenUI() {
        const active = isFullscreenActive();
        document.body.classList.toggle('is-fullscreen', active);
        btnFullscreen.classList.toggle('is-active', active);
        btnFullscreen.title = active ? 'Exit fullscreen (Esc)' : 'Fullscreen (F11)';
        btnFullscreen.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Fullscreen');
        fullscreenBar.hidden = !active;

        if (active && currentItem) {
            fsMetaName.textContent = currentItem.name || 'Untitled';
        } else {
            fsMetaName.textContent = '';
        }

        if (active) {
            settingsPanel.hidden = true;
            btnSettings.classList.remove('is-active');
        }

        relayoutViewer();
        if (previewLoading) updatePreviewLoadingUI();
    }

    async function enterFullscreen() {
        if (isFullscreenActive()) return;

        await saveWindowStateBeforeFullscreen();
        isFullscreen = true;
        updateFullscreenUI();

        const applyNativeFullscreen = async () => {
            if (eagle.window?.setFullScreen) {
                await eagle.window.setFullScreen(true);
                return;
            }
            await unmaximizeIfNeeded();
            await expandWindowToScreen();
        };

        try {
            if (savedWasMaximized) {
                await withHiddenWindowTransition(async () => {
                    await applyNativeFullscreen();
                    const ok = eagle.window?.isFullScreen
                        ? await eagle.window.isFullScreen()
                        : true;
                    if (!ok) {
                        await unmaximizeIfNeeded();
                        await eagle.window.setFullScreen(true);
                    }
                });
            } else {
                await applyNativeFullscreen();
            }
        } catch (err) {
            isFullscreen = false;
            clearSavedWindowState();
            updateFullscreenUI();
            if (eagle.log) eagle.log.warn(`Fullscreen failed: ${err.message || err}`);
        }
    }

    async function exitFullscreen() {
        if (!isFullscreenActive()) return;

        const wasMaximized = savedWasMaximized;

        const applyExit = async () => {
            if (eagle.window?.setFullScreen) {
                try {
                    await eagle.window.setFullScreen(false);
                    await new Promise((resolve) => setTimeout(resolve, 30));
                } catch (_) { /* ignore */ }
            }
            await restoreWindowBounds();
        };

        if (wasMaximized) {
            await withHiddenWindowTransition(applyExit);
        } else {
            await applyExit();
        }

        isFullscreen = false;
        updateFullscreenUI();
        schedulePersistWindowGeometry();
    }

    async function toggleFullscreen() {
        if (isFullscreenActive()) {
            await exitFullscreen();
        } else {
            await enterFullscreen();
        }
    }

    function showMessage(text) {
        previewArea.classList.remove('preview-area--has-content');
        clearPreviewContent();
        previewMessage.textContent = text;
        previewMessage.hidden = false;
        metadataEl.hidden = true;
        pendingMetadataTags = [];
        metaTags.replaceChildren();
        metaTags.hidden = true;
        browseList = [];
        browseIndex = -1;
        currentItem = null;
        updateNavUI();
    }

    function ensureMetadataTagsObserver() {
        if (metadataTagsResizeObserver || typeof ResizeObserver === 'undefined') return;
        metadataTagsResizeObserver = new ResizeObserver(() => {
            scheduleMetadataTagsLayout();
        });
        metadataTagsResizeObserver.observe(metadataEl);
    }

    const MAX_TAGS_HEIGHT_PX = 54;

    function getTagsAvailableWidth() {
        const main = metadataEl.querySelector('.metadata__main');
        if (!main || metadataEl.clientWidth <= 0) return 0;
        const style = getComputedStyle(metadataEl);
        const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const gap = parseFloat(style.columnGap || style.gap) || 12;
        return Math.max(0, metadataEl.clientWidth - padX - main.offsetWidth - gap);
    }

    function tagsAreaOverflows(width) {
        return metaTags.scrollHeight > MAX_TAGS_HEIGHT_PX + 1
            || metaTags.scrollWidth > width + 1;
    }

    function createMetadataTagElement(text, extraClass) {
        const el = document.createElement('span');
        el.className = extraClass ? `metadata__tag ${extraClass}` : 'metadata__tag';
        el.textContent = text;
        el.title = text;
        return el;
    }

    function appendMoreTag(tags, visibleCount) {
        const hidden = tags.length - visibleCount;
        const more = createMetadataTagElement(`+${hidden}`, 'metadata__tag--more');
        more.title = tags.slice(visibleCount).join(', ');
        metaTags.appendChild(more);
        return more;
    }

    function layoutMetadataTags() {
        metadataTagsLayoutTimer = null;
        metaTags.replaceChildren();
        metaTags.style.width = '';
        metaTags.style.maxHeight = '';

        const tags = pendingMetadataTags;
        if (!tags.length) {
            metaTags.hidden = true;
            return;
        }

        const width = getTagsAvailableWidth();
        if (width < 28) {
            metaTags.hidden = true;
            return;
        }

        metaTags.hidden = false;
        metaTags.style.width = `${width}px`;
        metaTags.style.maxHeight = `${MAX_TAGS_HEIGHT_PX}px`;

        let fit = 0;
        for (let i = 0; i < tags.length; i++) {
            metaTags.appendChild(createMetadataTagElement(tags[i]));
            if (tagsAreaOverflows(width)) {
                metaTags.lastChild.remove();
                break;
            }
            fit = i + 1;
        }

        const hiddenCount = tags.length - fit;
        if (hiddenCount === 0) return;

        if (fit === 0) {
            metaTags.replaceChildren();
            appendMoreTag(tags, 0);
            return;
        }

        let more = appendMoreTag(tags, fit);
        if (!tagsAreaOverflows(width)) return;

        metaTags.removeChild(more);
        while (fit > 0) {
            metaTags.removeChild(metaTags.lastChild);
            fit -= 1;
            more = appendMoreTag(tags, fit);
            if (!tagsAreaOverflows(width)) return;
            metaTags.removeChild(more);
        }

        metaTags.replaceChildren();
        appendMoreTag(tags, 0);
    }

    function scheduleMetadataTagsLayout() {
        if (metadataTagsLayoutTimer) cancelAnimationFrame(metadataTagsLayoutTimer);
        metadataTagsLayoutTimer = requestAnimationFrame(() => {
            requestAnimationFrame(layoutMetadataTags);
        });
    }

    function renderMetadataTags(item) {
        pendingMetadataTags = Array.isArray(item?.tags)
            ? item.tags.map((t) => String(t).trim()).filter(Boolean)
            : [];
        ensureMetadataTagsObserver();
        scheduleMetadataTagsLayout();
    }

    async function resolveItemDetails(item) {
        if (!item?.id) return item;

        const cached = preloadCache.get(item.id);
        if (cached?.item) return cached.item;

        if (typeof eagle === 'undefined' || !eagle.item?.getById) {
            return item;
        }
        const needsTags = !Array.isArray(item.tags);
        const needsFile = !item.fileURL && !item.filePath;
        if (!needsTags && !needsFile) return item;
        try {
            const full = await eagle.item.getById(item.id);
            return full || item;
        } catch (_) {
            return item;
        }
    }

    function trimPreloadCache() {
        const maxEntries = Math.max(12, clampPreloadNeighbors(settings.preloadNeighbors) * 8);
        if (preloadCache.size <= maxEntries) return;
        const keys = [...preloadCache.keys()];
        for (let i = 0; i < keys.length - maxEntries; i++) {
            preloadCache.delete(keys[i]);
        }
    }

    function warmMediaForItem(item) {
        const thumb = item.thumbnailURL || item.thumbnailPath;
        const primary = item.fileURL || item.filePath;
        const type = getMediaType(item.ext);
        const warmed = {};

        if (thumb) {
            const img = new Image();
            img.src = thumb;
            warmed.thumb = img;
        }

        if (type === 'image' || type === 'other') {
            if (primary) {
                const img = new Image();
                img.src = primary;
                warmed.full = img;
            }
        } else if (type === 'video' && primary) {
            const video = document.createElement('video');
            video.preload = 'metadata';
            video.muted = true;
            video.src = primary;
            warmed.video = video;
        } else if (type === 'audio' && primary) {
            const audio = document.createElement('audio');
            audio.preload = 'metadata';
            audio.src = primary;
            warmed.audio = audio;
        }

        return warmed;
    }

    function isPreloadRunActive(runId, anchorId) {
        return runId === preloadRunId
            && anchorId === preloadAnchorId
            && browseList[browseIndex]?.id === anchorId;
    }

    function collectNeighborIndices(centerIndex, count) {
        const indices = [];
        for (let d = 1; d <= count; d++) {
            if (centerIndex - d >= 0) indices.push(centerIndex - d);
            if (centerIndex + d < browseList.length) indices.push(centerIndex + d);
        }
        return indices;
    }

    async function preloadItemAtIndex(index, runId, anchorId) {
        if (!isPreloadRunActive(runId, anchorId) || index < 0 || index >= browseList.length) {
            return;
        }

        let item = browseList[index];
        if (!item?.id) return;

        try {
            if ((!item.fileURL && !item.filePath) || !Array.isArray(item.tags)) {
                const full = await resolveItemDetails(item);
                if (!isPreloadRunActive(runId, anchorId)) return;
                if (full) {
                    browseList[index] = full;
                    item = full;
                }
            }
        } catch (_) {
            return;
        }

        if (!isPreloadRunActive(runId, anchorId)) return;

        preloadCache.set(item.id, {
            item,
            media: warmMediaForItem(item)
        });
        trimPreloadCache();

        if (getMediaType(item.ext) === 'jxl') {
            await warmJxlForItem(item, runId, anchorId);
        }
    }

    async function warmJxlForItem(item, runId, anchorId) {
        if (!isPreloadRunActive(runId, anchorId) || !item?.id || getMediaType(item.ext) !== 'jxl') {
            return;
        }
        if (preloadCache.get(item.id)?.jxlCanvas) return;

        const existing = jxlPreloadPromises.get(item.id);
        if (existing) {
            try {
                await existing;
            } catch (_) { /* ignore */ }
            return;
        }

        const abort = new AbortController();
        jxlPreloadAborts.set(item.id, abort);

        const task = (async () => {
            const jxl2canvas = require(`${eagle.plugin.path}/lib/jxl2canvas.js`);
            const filePath = getItemFilePath(item);
            const result = await jxl2canvas(filePath, eagle.plugin, { signal: abort.signal });
            if (!isPreloadRunActive(runId, anchorId)) return;

            let entry = preloadCache.get(item.id);
            if (!entry) {
                entry = { item, media: warmMediaForItem(item) };
            }
            entry.jxlCanvas = result.canvas;
            preloadCache.set(item.id, entry);
        })();

        jxlPreloadPromises.set(item.id, task);
        try {
            await task;
        } catch (err) {
            if (err?.name !== 'AbortError' && typeof eagle !== 'undefined' && eagle.log) {
                eagle.log.warn(`JXL preload failed: ${err.message || err}`);
            }
        } finally {
            if (jxlPreloadPromises.get(item.id) === task) {
                jxlPreloadPromises.delete(item.id);
            }
            if (jxlPreloadAborts.get(item.id) === abort) {
                jxlPreloadAborts.delete(item.id);
            }
        }
    }

    function mountCachedJxlIfReady(item, gen) {
        const cached = preloadCache.get(item.id);
        if (!cached?.jxlCanvas || !isPreviewCurrent(gen)) return false;
        removeLoadingPreview();
        mountMediaElement(cached.jxlCanvas, 'jxl', gen);
        return true;
    }

    async function runPreloadBatch(centerIndex, count, runId, anchorId) {
        const indices = collectNeighborIndices(centerIndex, count);
        for (const index of indices) {
            if (!isPreloadRunActive(runId, anchorId)) return;
            await preloadItemAtIndex(index, runId, anchorId);
        }
    }

    function schedulePreloadNeighbors(centerIndex) {
        const count = clampPreloadNeighbors(settings.preloadNeighbors);
        if (count === 0 || centerIndex < 0 || centerIndex >= browseList.length || browseList.length < 2) {
            return;
        }

        const anchorId = browseList[centerIndex]?.id;
        if (!anchorId) return;

        if (anchorId !== preloadAnchorId) {
            cancelAllJxlPreloads();
        }

        preloadAnchorId = anchorId;
        const runId = ++preloadRunId;

        void runPreloadBatch(centerIndex, count, runId, anchorId);
    }

    function loadWindowState() {
        try {
            const raw = localStorage.getItem(WINDOW_STATE_KEY);
            if (raw) return JSON.parse(raw);
        } catch (_) { /* ignore */ }
        return null;
    }

    function saveWindowState(state) {
        try {
            localStorage.setItem(WINDOW_STATE_KEY, JSON.stringify(state));
        } catch (_) { /* ignore */ }
    }

    function isValidSavedBounds(bounds) {
        return bounds
            && typeof bounds.width === 'number'
            && typeof bounds.height === 'number'
            && bounds.width >= 240
            && bounds.height >= 200
            && bounds.width <= 8000
            && bounds.height <= 8000;
    }

    async function persistWindowGeometry() {
        if (typeof eagle === 'undefined' || !eagle.window?.getBounds || isFullscreenActive()) {
            return;
        }
        try {
            const bounds = await eagle.window.getBounds();
            if (!isValidSavedBounds(bounds)) return;
            const isMaximized = eagle.window.isMaximized
                ? await eagle.window.isMaximized()
                : false;
            saveWindowState({ bounds, isMaximized });
        } catch (_) { /* ignore */ }
    }

    function schedulePersistWindowGeometry() {
        if (saveWindowStateTimer) clearTimeout(saveWindowStateTimer);
        saveWindowStateTimer = setTimeout(() => {
            saveWindowStateTimer = null;
            void persistWindowGeometry();
        }, 300);
    }

    async function restoreWindowGeometry() {
        if (windowGeometryRestored || typeof eagle === 'undefined' || !eagle.window?.setBounds) {
            return;
        }
        windowGeometryRestored = true;

        const state = loadWindowState();
        if (!state?.bounds || !isValidSavedBounds(state.bounds)) return;

        try {
            await eagle.window.setBounds(state.bounds);
            if (state.isMaximized && eagle.window.maximize) {
                await eagle.window.maximize();
            } else if (!state.isMaximized && eagle.window.unmaximize) {
                await eagle.window.unmaximize();
            }
        } catch (err) {
            if (eagle.log) eagle.log.warn(`Window restore failed: ${err.message || err}`);
        }
    }

    function showMetadata(item) {
        metaName.textContent = item.name || 'Untitled';
        metaDetails.textContent = formatMetadataDetails(item);
        metadataEl.hidden = false;
        renderMetadataTags(item);
        if (isFullscreenActive()) {
            fsMetaName.textContent = item.name || 'Untitled';
        }
    }

    function getMediaType(ext) {
        const e = (ext || '').toLowerCase();
        if (e === 'jxl') return 'jxl';
        if (IMAGE_EXTS.has(e)) return 'image';
        if (VIDEO_EXTS.has(e)) return 'video';
        if (AUDIO_EXTS.has(e)) return 'audio';
        if (PDF_EXTS.has(e)) return 'pdf';
        return 'other';
    }

    function getItemFilePath(item) {
        if (item.filePath) return item.filePath;
        const url = item.fileURL || '';
        if (url.startsWith('file:///')) {
            return decodeURIComponent(url.slice(8));
        }
        if (url.startsWith('file://')) {
            return decodeURIComponent(url.slice(7));
        }
        return url;
    }

    function showJxlFallback(item, fallbackSrc, gen) {
        if (!fallbackSrc || !isPreviewCurrent(gen)) return;
        const img = document.createElement('img');
        img.alt = item.name || '';
        img.src = fallbackSrc;
        mountMediaElement(img, 'image', gen);
    }

    function appendJxlPreview(item, fallbackSrc, gen) {
        mountLoadingPreview(item, fallbackSrc, gen);

        if (mountCachedJxlIfReady(item, gen)) return;

        void (async () => {
            const pending = jxlPreloadPromises.get(item.id);
            if (pending) {
                try {
                    await pending;
                } catch (_) { /* ignore */ }
                if (mountCachedJxlIfReady(item, gen)) return;
            }

            if (!isPreviewCurrent(gen)) return;

            const existingPreload = jxlPreloadAborts.get(item.id);
            if (existingPreload) {
                existingPreload.abort();
                jxlPreloadAborts.delete(item.id);
            }

            const abort = new AbortController();
            activeJxlAbort = abort;

            const jxl2canvas = require(`${eagle.plugin.path}/lib/jxl2canvas.js`);
            const filePath = getItemFilePath(item);

            try {
                const result = await jxl2canvas(filePath, eagle.plugin, { signal: abort.signal });
                if (activeJxlAbort === abort) activeJxlAbort = null;
                if (!isPreviewCurrent(gen)) return;

                let entry = preloadCache.get(item.id);
                if (!entry) {
                    entry = { item, media: warmMediaForItem(item) };
                }
                entry.jxlCanvas = result.canvas;
                preloadCache.set(item.id, entry);

                removeLoadingPreview();
                mountMediaElement(result.canvas, 'jxl', gen);
            } catch (err) {
                if (activeJxlAbort === abort) activeJxlAbort = null;
                if (err?.name === 'AbortError') return;
                if (!isPreviewCurrent(gen)) return;
                if (eagle.log) eagle.log.warn(`JXL decode failed: ${err.message || err}`);
                removeLoadingPreview();
                showJxlFallback(item, fallbackSrc, gen);
            }
        })();
    }

    function mountImagePreview(item, primarySrc, fallbackSrc, gen) {
        if (!isPreviewCurrent(gen)) return;

        if (fallbackSrc) {
            mountLoadingPreview(item, fallbackSrc, gen);
        } else {
            beginPreviewLoading();
        }

        const img = document.createElement('img');
        img.alt = item.name || '';
        let shown = false;

        const showFull = () => {
            if (shown || !isPreviewCurrent(gen)) return;
            shown = true;
            removeLoadingPreview();
            mountMediaElement(img, 'image', gen);
        };

        img.onerror = function () {
            if (!isPreviewCurrent(gen)) return;
            if (fallbackSrc && img.src !== fallbackSrc) {
                img.src = fallbackSrc;
                if (img.complete && img.naturalWidth > 0) showFull();
                return;
            }
            endPreviewLoading();
        };

        const cached = preloadCache.get(item.id);
        const cachedImg = cached?.media?.full;
        if (cachedImg?.complete && cachedImg.naturalWidth) {
            img.src = cachedImg.src;
            showFull();
            return;
        }

        img.addEventListener('load', showFull, { once: true });
        img.src = primarySrc;

        if (img.complete && img.naturalWidth) {
            showFull();
        }
    }

    function createMediaElement(type, primarySrc, fallbackSrc, item) {
        if (type === 'image') {
            const img = document.createElement('img');
            img.alt = item.name || '';
            img.src = primarySrc;
            img.onerror = function () {
                if (fallbackSrc && img.src !== fallbackSrc) {
                    img.src = fallbackSrc;
                }
            };
            return img;
        }

        if (type === 'video') {
            const video = document.createElement('video');
            video.controls = true;
            video.preload = 'metadata';
            video.src = primarySrc;
            video.onerror = function () {
                if (fallbackSrc && video.src !== fallbackSrc) {
                    video.src = fallbackSrc;
                }
            };
            video.loop = settings.loopVideos;
            if (shouldAutoplayVideo()) {
                video.autoplay = true;
                video.muted = settings.autoMuteVideos;
                video.playsInline = true;
            }
            return video;
        }

        if (type === 'audio') {
            const audio = document.createElement('audio');
            audio.controls = true;
            audio.preload = 'metadata';
            audio.src = primarySrc;
            return audio;
        }

        if (type === 'pdf') {
            const iframe = document.createElement('iframe');
            iframe.title = item.name || 'PDF preview';
            iframe.src = primarySrc;
            return iframe;
        }

        const wrap = document.createElement('div');
        wrap.className = 'media-fallback-wrap';
        const img = document.createElement('img');
        img.alt = item.name || '';
        img.src = fallbackSrc || primarySrc;
        wrap.appendChild(img);
        const label = document.createElement('p');
        label.className = 'preview-fallback-label';
        label.textContent = 'No live preview for this format';
        wrap.appendChild(label);
        return wrap;
    }

    async function renderPreview(item) {
        if (!item) return;
        currentItem = item;
        clearPreviewContent();
        const gen = previewGeneration;

        const type = getMediaType(item.ext);
        const primarySrc = item.fileURL || item.filePath;
        const fallbackSrc = item.thumbnailURL || item.thumbnailPath;

        if (type === 'jxl') {
            appendJxlPreview(item, fallbackSrc, gen);
        } else if (type === 'image') {
            mountImagePreview(item, primarySrc, fallbackSrc, gen);
        } else {
            if (!isPreviewCurrent(gen)) return;
            const el = createMediaElement(type, primarySrc, fallbackSrc, item);
            if (type === 'video' && fallbackSrc && el.tagName === 'VIDEO') {
                el.poster = fallbackSrc;
            }
            if (type === 'video' || type === 'pdf') {
                beginPreviewLoading();
            }
            mountMediaElement(el, type, gen);
        }

        if (!isPreviewCurrent(gen)) return;

        previewArea.classList.add('preview-area--has-content');
        previewMessage.hidden = true;
        showMetadata(item);
        updateNavUI();
        schedulePreloadNeighbors(browseIndex);
    }

    function compareItems(a, b) {
        const ta = a.importedAt || 0;
        const tb = b.importedAt || 0;
        if (tb !== ta) return tb - ta;
        return (a.name || '').localeCompare(b.name || '', undefined, {
            numeric: true,
            sensitivity: 'base'
        });
    }

    async function buildBrowseList(anchorItem) {
        if (!anchorItem || typeof eagle === 'undefined' || !eagle.item) {
            return [anchorItem].filter(Boolean);
        }

        try {
            let query = {};
            const selectedFolders = eagle.folder?.getSelected
                ? await eagle.folder.getSelected()
                : [];

            if (selectedFolders?.length > 0) {
                query.folders = selectedFolders.map((f) => f.id);
            } else if (anchorItem.folders?.length > 0) {
                query.folders = [anchorItem.folders[0]];
            } else {
                query.isUnfiled = true;
            }

            const items = await eagle.item.get({
                ...query,
                fields: ['id', 'name', 'ext', 'fileURL', 'filePath', 'thumbnailURL', 'thumbnailPath', 'width', 'height', 'size', 'star', 'folders', 'importedAt', 'tags']
            });

            if (!items?.length) return [anchorItem];

            const sorted = [...items].sort(compareItems);
            const idx = sorted.findIndex((i) => i.id === anchorItem.id);
            if (idx === -1) {
                sorted.push(anchorItem);
                sorted.sort(compareItems);
            }
            return sorted;
        } catch (err) {
            if (eagle.log) eagle.log.warn(`Browse list failed: ${err.message || err}`);
            return [anchorItem];
        }
    }

    async function syncBrowseContext(item) {
        browseList = await buildBrowseList(item);
        browseIndex = browseList.findIndex((i) => i.id === item.id);
        if (browseIndex < 0) browseIndex = 0;
        updateNavUI();
    }

    async function showItem(item, options = {}) {
        return enqueuePreviewTask(async () => {
            const { syncEagleSelection = false, refreshBrowse = true } = options;

            item = await resolveItemDetails(item);

            if (refreshBrowse) {
                await syncBrowseContext(item);
            } else {
                browseIndex = browseList.findIndex((i) => i.id === item.id);
                if (browseIndex >= 0) browseList[browseIndex] = item;
                updateNavUI();
            }

            lastSelectionKey = item.id;
            currentItem = item;
            await renderPreview(item);

            if (syncEagleSelection && eagle.item?.select) {
                navigatingInternally = true;
                try {
                    await eagle.item.select([item.id]);
                } finally {
                    setTimeout(() => { navigatingInternally = false; }, 250);
                }
            }
        });
    }

    async function navigateByDelta(delta) {
        stopSlideshowTimer();
        stopSlideshowCountdown();
        if (browseList.length < 2 || browseIndex < 0) return;
        const nextIndex = browseIndex + delta;
        if (nextIndex < 0 || nextIndex >= browseList.length) return;

        let item = browseList[nextIndex];
        if (!item.fileURL && eagle.item?.getById) {
            const full = await eagle.item.getById(item.id);
            if (full) {
                item = full;
                browseList[nextIndex] = full;
            }
        }

        browseIndex = nextIndex;
        await showItem(item, { syncEagleSelection: true, refreshBrowse: false });
    }

    function selectionKey(items) {
        if (!items || items.length === 0) return 'empty';
        if (items.length === 1) return items[0].id;
        return `multi:${items.length}:${items[0].id}`;
    }

    async function pollSelection() {
        if (navigatingInternally) return;
        if (typeof eagle === 'undefined' || !eagle.item) return;

        try {
            if (typeof eagle.item.countSelected === 'function') {
                const count = await eagle.item.countSelected();
                if (count === 0) {
                    if (lastSelectionKey !== 'empty') {
                        lastSelectionKey = 'empty';
                        showMessage('Select a file to preview');
                    }
                    return;
                }
            }

            const items = await eagle.item.getSelected();
            const key = selectionKey(items);

            if (key === lastSelectionKey) return;
            lastSelectionKey = key;

            if (items.length === 0) {
                showMessage('Select a file to preview');
                return;
            }

            if (items.length > 1) {
                showMessage(`${items.length} items selected`);
                const first = await resolveItemDetails(items[0]);
                if (first.thumbnailURL || first.thumbnailPath) {
                    clearPreviewContent();
                    const img = document.createElement('img');
                    img.alt = first.name || '';
                    img.src = first.thumbnailURL || first.thumbnailPath;
                    const gen = previewGeneration;
                    mountMediaElement(img, 'image', gen);
                    previewArea.classList.add('preview-area--has-content');
                    previewMessage.hidden = true;
                    showMetadata(first);
                }
                browseList = [];
                browseIndex = -1;
                updateNavUI();
                return;
            }

            const item = await resolveItemDetails(items[0]);
            await showItem(item, { syncEagleSelection: false, refreshBrowse: true });
        } catch (err) {
            if (eagle.log) eagle.log.error(`Preview poll failed: ${err.message || err}`);
        }
    }

    function startSelectionWatcher() {
        if (pollTimer) clearInterval(pollTimer);
        pollSelection();
        pollTimer = setInterval(pollSelection, POLL_INTERVAL_MS);
    }

    function stopSelectionWatcher() {
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    async function showPane() {
        if (typeof eagle === 'undefined' || !eagle.window) return;
        paneVisible = true;
        applyTheme(eagle.app.theme);
        applySettingsToUI();
        await eagle.window.show();
        await restoreWindowGeometry();
        startSelectionWatcher();
        if (eagle.log) eagle.log.info('Preview shown');
    }

    async function hidePane() {
        if (typeof eagle === 'undefined' || !eagle.window) return;
        paneVisible = false;
        await exitFullscreen();
        await persistWindowGeometry();
        pauseSlideshow();
        stopSelectionWatcher();
        await eagle.window.hide();
    }

    function isTypingTarget(el) {
        if (!el) return false;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    }

    function onKeyDown(e) {
        if (!paneVisible || isTypingTarget(e.target)) return;
        if (e.key === 'Escape') {
            if (isFullscreenActive()) {
                e.preventDefault();
                void exitFullscreen();
                return;
            }
            if (settings.slideshowEnabled) {
                e.preventDefault();
                setSlideshowEnabled(false);
                return;
            }
        }
        if (e.key === 'F11') {
            e.preventDefault();
            void toggleFullscreen();
            return;
        }
        if (e.key === 'ArrowLeft') {
            e.preventDefault();
            navigateByDelta(1);
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            navigateByDelta(-1);
        }
    }

    btnHide.addEventListener('click', hidePane);

    btnSlideshow.addEventListener('click', () => {
        if (browseList.length < 2) return;
        setSlideshowEnabled(!settings.slideshowEnabled);
    });

    btnFullscreen.addEventListener('click', () => void toggleFullscreen());
    btnExitFullscreen.addEventListener('click', () => void exitFullscreen());
    btnFsPrev.addEventListener('click', () => navigateByDelta(1));
    btnFsNext.addEventListener('click', () => navigateByDelta(-1));

    btnSettings.addEventListener('click', () => {
        settingsPanel.hidden = !settingsPanel.hidden;
        btnSettings.classList.toggle('is-active', !settingsPanel.hidden);
    });

    btnPin.addEventListener('click', async () => {
        settings.alwaysOnTop = !settings.alwaysOnTop;
        saveSettings();
        applySettingsToUI();
    });

    settingOpenOnStartup.addEventListener('change', () => {
        settings.openOnStartup = settingOpenOnStartup.checked;
        saveSettings();
    });

    settingAutoplay.addEventListener('change', () => {
        settings.autoplayVideos = settingAutoplay.checked;
        if (!settings.autoplayVideos) {
            settings.autoMuteVideos = true;
            settingAutomute.checked = true;
        }
        saveSettings();
        applySettingsToUI();
        if (currentItem) void enqueuePreviewTask(() => renderPreview(currentItem));
    });

    settingAutomute.addEventListener('change', () => {
        settings.autoMuteVideos = settingAutomute.checked;
        saveSettings();
        if (currentItem) void enqueuePreviewTask(() => renderPreview(currentItem));
    });

    settingLoop.addEventListener('change', () => {
        settings.loopVideos = settingLoop.checked;
        saveSettings();
        const video = mediaStage.querySelector('video');
        if (video) video.loop = settings.loopVideos;
        if (settings.slideshowEnabled && currentItem) {
            notifyPreviewDisplayed(getMediaType(currentItem.ext));
        }
    });

    settingSlideshow.addEventListener('change', () => {
        setSlideshowEnabled(settingSlideshow.checked);
    });

    settingSlideshowInterval.addEventListener('input', () => {
        settings.slideshowIntervalSec = clampSlideshowInterval(settingSlideshowInterval.value);
        settingSlideshowIntervalValue.textContent = formatSlideshowIntervalLabel(settings.slideshowIntervalSec);
        saveSettings();
        if (settings.slideshowEnabled && currentItem) {
            notifyPreviewDisplayed(getMediaType(currentItem.ext));
        }
    });

    settingSlideshowFullVideo.addEventListener('change', () => {
        settings.slideshowFullVideo = settingSlideshowFullVideo.checked;
        saveSettings();
        if (settings.slideshowEnabled && currentItem) {
            notifyPreviewDisplayed(getMediaType(currentItem.ext));
        }
    });

    settingMediaFit.addEventListener('change', () => {
        settings.mediaFit = settingMediaFit.value;
        saveSettings();
        viewer.setFitMode(settings.mediaFit);
    });

    settingPreload.addEventListener('input', () => {
        settings.preloadNeighbors = clampPreloadNeighbors(settingPreload.value);
        settingPreloadValue.textContent = formatPreloadLabel(settings.preloadNeighbors);
        saveSettings();
        cancelAllJxlPreloads();
        preloadAnchorId = null;
        if (browseIndex >= 0) schedulePreloadNeighbors(browseIndex);
    });

    window.addEventListener('resize', schedulePersistWindowGeometry);

    btnPrev.addEventListener('click', () => navigateByDelta(1));
    btnNext.addEventListener('click', () => navigateByDelta(-1));

    document.addEventListener('keydown', onKeyDown);

    if (window.SphereLoader && previewLoaderEl) {
        SphereLoader.mount(previewLoaderEl);
    }

    viewer.onLayout = schedulePreviewLoaderLayoutCheck;

    if (typeof ResizeObserver !== 'undefined') {
        const loadingLayoutObserver = new ResizeObserver(() => {
            schedulePreviewLoaderLayoutCheck();
        });
        loadingLayoutObserver.observe(previewArea);
        loadingLayoutObserver.observe(mediaViewport);
        loadingLayoutObserver.observe(mediaStage);
    }

    function registerEagleHandlers() {
        eagle.onPluginCreate(async () => {
            try {
                applyTheme(eagle.app.theme);
                applySettingsToUI();
                showMessage('Select a file to preview');
                if (settings.openOnStartup) {
                    await showPane();
                } else if (eagle.window?.hide) {
                    paneVisible = false;
                    await eagle.window.hide();
                }
            } catch (err) {
                if (eagle.log) eagle.log.error(`Plugin init failed: ${err.message || err}`);
            }
        });

        eagle.onPluginRun(async () => {
            try {
                await showPane();
            } catch (err) {
                if (eagle.log) eagle.log.error(`Plugin run failed: ${err.message || err}`);
            }
        });

        eagle.onPluginShow(() => {
            paneVisible = true;
            applySettingsToUI();
            startSelectionWatcher();
            if (settings.slideshowEnabled && currentItem) {
                notifyPreviewDisplayed(getMediaType(currentItem.ext));
            }
        });

        eagle.onPluginHide(() => {
            paneVisible = false;
            void persistWindowGeometry();
            pauseSlideshow();
            stopSelectionWatcher();
        });

        eagle.onPluginBeforeExit(() => {
            void persistWindowGeometry();
            pauseSlideshow();
        });

        eagle.onThemeChanged((theme) => {
            applyTheme(theme);
        });

        eagle.onLibraryChanged(() => {
            lastSelectionKey = null;
            browseList = [];
            browseIndex = -1;
            showMessage('Select a file to preview');
        });
    }

    applySettingsToUI();

    if (typeof eagle !== 'undefined') {
        registerEagleHandlers();
    } else {
        showMessage('Open from Eagle: Plugin → Preview');
        window.addEventListener('load', () => {
            if (typeof eagle !== 'undefined') registerEagleHandlers();
        });
    }
})();
