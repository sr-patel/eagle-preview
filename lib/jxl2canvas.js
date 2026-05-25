module.exports = (src, plugin, options = {}) => {
    const signal = options.signal;
    let worker = null;
    let nativeTimer = null;

    const cleanup = () => {
        if (nativeTimer) {
            clearTimeout(nativeTimer);
            nativeTimer = null;
        }
        if (worker) {
            worker.terminate();
            worker = null;
        }
    };

    const isAborted = () => signal?.aborted;

    const abortError = () => new DOMException('Aborted', 'AbortError');

    return new Promise(async (resolve, reject) => {
        let settled = false;

        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (signal) signal.removeEventListener('abort', onAbort);
            fn(value);
        };

        const onAbort = () => finish(reject, abortError());

        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        if (isAborted()) return finish(reject, abortError());

        // First, try native browser JXL support
        try {
            const image = await new Promise((res, rej) => {
                const img = new Image();
                img.src = src;

                img.onload = () => {
                    if (isAborted()) return rej(abortError());
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        res(img);
                    } else {
                        rej(new Error('Image loaded but has invalid dimensions'));
                    }
                };

                img.onerror = () => rej(new Error('Native JXL decoding failed'));

                nativeTimer = setTimeout(() => {
                    nativeTimer = null;
                    rej(new Error('Native JXL decoding timeout'));
                }, 3000);
            });

            if (isAborted()) return finish(reject, abortError());

            const canvas = document.createElement('canvas');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);

            const imageData = ctx.getImageData(
                0, 0,
                Math.min(10, canvas.width),
                Math.min(10, canvas.height)
            );
            const hasContent = imageData.data.some((value, index) => {
                return (index % 4 === 3) ? value > 0 : value !== 0;
            });

            if (hasContent) {
                return finish(resolve, {
                    canvas,
                    width: image.naturalWidth,
                    height: image.naturalHeight
                });
            }
        } catch (nativeError) {
            if (isAborted()) return finish(reject, abortError());
        } finally {
            if (nativeTimer) {
                clearTimeout(nativeTimer);
                nativeTimer = null;
            }
        }

        if (isAborted()) return finish(reject, abortError());

        // Fallback to WASM decoder
        try {
            const fs = require('fs');
            const path = require('path');
            const buffer = fs.readFileSync(src);
            const arrayBuffer = new Uint8Array(buffer).buffer;

            const workerPath = path.join(plugin.path, 'lib', 'jxl_dec.js');
            worker = new Worker(workerPath);

            const wasmTimeout = setTimeout(() => {
                cleanup();
                finish(reject, new Error('WASM JXL decoding timeout (30s)'));
            }, 30000);

            worker.addEventListener('message', (e) => {
                clearTimeout(wasmTimeout);
                if (isAborted()) return finish(reject, abortError());

                try {
                    if (e.data.imgData) {
                        const imgData = e.data.imgData;
                        const canvas = document.createElement('canvas');
                        canvas.width = imgData.width;
                        canvas.height = imgData.height;

                        const ctx = canvas.getContext('2d', {
                            willReadFrequently: false,
                            alpha: true,
                            desynchronized: true
                        });
                        ctx.putImageData(imgData, 0, 0);
                        cleanup();

                        finish(resolve, {
                            canvas,
                            width: imgData.width,
                            height: imgData.height
                        });
                    }
                } catch (error) {
                    cleanup();
                    console.error('Error processing JXL image with WASM:', error);
                    finish(reject, error);
                }
            });

            worker.addEventListener('error', (error) => {
                clearTimeout(wasmTimeout);
                cleanup();
                console.error('WASM Worker error:', error);
                finish(reject, error);
            });

            if (isAborted()) return finish(reject, abortError());

            worker.postMessage({
                jxlSrc: src,
                image: arrayBuffer
            }, [arrayBuffer]);
        } catch (e) {
            if (isAborted()) return finish(reject, abortError());
            console.error('Error with WASM JXL decoder:', e);

            try {
                const image = await new Promise((res, rej) => {
                    const img = new Image();
                    img.src = src;
                    img.onload = () => {
                        if (isAborted()) rej(abortError());
                        else res(img);
                    };
                    img.onerror = rej;
                });

                if (isAborted()) return finish(reject, abortError());

                const canvas = document.createElement('canvas');
                canvas.width = image.width;
                canvas.height = image.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(image, 0, 0);

                if (image.width && image.height) {
                    return finish(resolve, {
                        canvas,
                        width: image.width,
                        height: image.height
                    });
                }
                finish(reject, new Error('Invalid image'));
            } catch (fallbackError) {
                if (isAborted()) return finish(reject, abortError());
                console.error('Fallback loading failed:', fallbackError);
                finish(reject, fallbackError);
            }
        }
    });
};
