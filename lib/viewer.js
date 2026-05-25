/**
 * Zoom/pan media viewer with fit modes.
 */
(function (global) {
    'use strict';

    const FIT_MODES = ['fit-window', 'fit-width', 'fit-height', 'actual-size', 'fill'];

    function MediaViewer(viewportEl, stageEl) {
        this.viewport = viewportEl;
        this.stage = stageEl;
        this.fitMode = 'fit-window';
        this.scale = 1;
        this.translateX = 0;
        this.translateY = 0;
        this.isPanning = false;
        this.panStartX = 0;
        this.panStartY = 0;
        this.panOriginX = 0;
        this.panOriginY = 0;
        this.mediaEl = null;
        this.resizeObserver = null;
        this.onLayout = null;

        this._onWheel = this._onWheel.bind(this);
        this._onPointerDown = this._onPointerDown.bind(this);
        this._onPointerMove = this._onPointerMove.bind(this);
        this._onPointerUp = this._onPointerUp.bind(this);
        this._onResize = this._onResize.bind(this);

        this.viewport.addEventListener('wheel', this._onWheel, { passive: false });
        this.viewport.addEventListener('pointerdown', this._onPointerDown);
        this.viewport.addEventListener('pointermove', this._onPointerMove);
        this.viewport.addEventListener('pointerup', this._onPointerUp);
        this.viewport.addEventListener('pointerleave', this._onPointerUp);
        this.viewport.addEventListener('dblclick', () => this.resetView());

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(this._onResize);
            this.resizeObserver.observe(this.viewport);
        }
    }

    MediaViewer.prototype.destroy = function () {
        this.viewport.removeEventListener('wheel', this._onWheel);
        this.viewport.removeEventListener('pointerdown', this._onPointerDown);
        this.viewport.removeEventListener('pointermove', this._onPointerMove);
        this.viewport.removeEventListener('pointerup', this._onPointerUp);
        this.viewport.removeEventListener('pointerleave', this._onPointerUp);
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver = null;
        }
        this.mediaEl = null;
    };

    MediaViewer.prototype.setFitMode = function (mode) {
        if (!FIT_MODES.includes(mode)) mode = 'fit-window';
        this.fitMode = mode;
        this.resetView();
    };

    MediaViewer.prototype.resetView = function () {
        this.scale = 1;
        this.translateX = 0;
        this.translateY = 0;
        this._applyLayout();
    };

    MediaViewer.prototype.setMedia = function (el) {
        this.mediaEl = el;
        if (el) {
            el.classList.add('media-viewer__media');
        }
        this.resetView();
    };

    MediaViewer.prototype._getMediaSize = function () {
        const el = this.mediaEl;
        if (!el) return { w: 0, h: 0 };

        if (el.tagName === 'CANVAS') {
            return { w: el.width || el.offsetWidth, h: el.height || el.offsetHeight };
        }
        if (el.tagName === 'VIDEO') {
            return {
                w: el.videoWidth || el.clientWidth,
                h: el.videoHeight || el.clientHeight
            };
        }
        if (el.tagName === 'IMG') {
            return {
                w: el.naturalWidth || el.clientWidth,
                h: el.naturalHeight || el.clientHeight
            };
        }
        return { w: el.clientWidth, h: el.clientHeight };
    };

    MediaViewer.prototype._applyLayout = function () {
        const el = this.mediaEl;
        if (!el) return;

        const vw = this.viewport.clientWidth;
        const vh = this.viewport.clientHeight;
        const { w: mw, h: mh } = this._getMediaSize();

        if (!mw || !mh || !vw || !vh) {
            this._applyTransform();
            return;
        }

        let baseW = mw;
        let baseH = mh;

        switch (this.fitMode) {
            case 'fit-width':
                baseW = vw;
                baseH = (mh / mw) * vw;
                break;
            case 'fit-height':
                baseH = vh;
                baseW = (mw / mh) * vh;
                break;
            case 'actual-size':
                baseW = mw;
                baseH = mh;
                break;
            case 'fill': {
                const scaleCover = Math.max(vw / mw, vh / mh);
                baseW = mw * scaleCover;
                baseH = mh * scaleCover;
                break;
            }
            case 'fit-window':
            default: {
                const scaleContain = Math.min(vw / mw, vh / mh);
                baseW = mw * scaleContain;
                baseH = mh * scaleContain;
                break;
            }
        }

        el.style.width = `${baseW}px`;
        el.style.height = `${baseH}px`;
        el.style.maxWidth = 'none';
        el.style.maxHeight = 'none';
        el.style.objectFit = 'fill';

        this.stage.style.width = `${baseW}px`;
        this.stage.style.height = `${baseH}px`;

        this._applyTransform();
        this._updateCursor();
        if (this.onLayout) this.onLayout();
    };

    MediaViewer.prototype._applyTransform = function () {
        this.stage.style.transform =
            `translate(${this.translateX}px, ${this.translateY}px) scale(${this.scale})`;
        if (this.onLayout) this.onLayout();
    };

    MediaViewer.prototype._updateCursor = function () {
        const canPan = this.scale > 1.01 ||
            this.stage.scrollWidth > this.viewport.clientWidth ||
            this.stage.scrollHeight > this.viewport.clientHeight;
        this.viewport.style.cursor = this.isPanning
            ? 'grabbing'
            : (canPan ? 'grab' : 'default');
    };

    MediaViewer.prototype._onResize = function () {
        if (this.fitMode !== 'actual-size') {
            this._applyLayout();
        }
    };

    MediaViewer.prototype._onWheel = function (e) {
        if (!this.mediaEl) return;
        if (e.target.closest('video, audio')) {
            const video = e.target.closest('video');
            if (video && video.controls) return;
        }

        e.preventDefault();
        const rect = this.viewport.getBoundingClientRect();
        const mx = e.clientX - rect.left - rect.width / 2;
        const my = e.clientY - rect.top - rect.height / 2;

        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        const newScale = Math.min(32, Math.max(0.1, this.scale * factor));
        const ratio = newScale / this.scale;

        this.translateX = mx - (mx - this.translateX) * ratio;
        this.translateY = my - (my - this.translateY) * ratio;
        this.scale = newScale;

        this._applyTransform();
        this._updateCursor();
    };

    MediaViewer.prototype._onPointerDown = function (e) {
        if (!this.mediaEl) return;
        if (e.button !== 0) return;
        if (e.target.closest('video, audio, iframe')) {
            if (e.target.closest('video[controls], audio[controls]')) return;
        }

        this.isPanning = true;
        this.panStartX = e.clientX;
        this.panStartY = e.clientY;
        this.panOriginX = this.translateX;
        this.panOriginY = this.translateY;
        this.viewport.setPointerCapture(e.pointerId);
        this._updateCursor();
    };

    MediaViewer.prototype._onPointerMove = function (e) {
        if (!this.isPanning) return;
        this.translateX = this.panOriginX + (e.clientX - this.panStartX);
        this.translateY = this.panOriginY + (e.clientY - this.panStartY);
        this._applyTransform();
    };

    MediaViewer.prototype._onPointerUp = function (e) {
        if (!this.isPanning) return;
        this.isPanning = false;
        try {
            this.viewport.releasePointerCapture(e.pointerId);
        } catch (_) { /* ignore */ }
        this._updateCursor();
    };

    global.MediaViewer = MediaViewer;
    global.MEDIA_FIT_MODES = FIT_MODES;
})(typeof window !== 'undefined' ? window : global);
