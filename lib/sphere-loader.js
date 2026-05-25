/**
 * 3D sphere spiral loader (from eagle-audiofloat player.js), sized for corner use.
 */
(function (global) {
    'use strict';

    const DEFAULTS = {
        spiralThickness: 4,
        spiralSpeed: 6000,
        spiralSegment: 0.45,
        size: 160,
        cx: 160,
        cy: 160,
        radius: 128,
        turns: 14,
        points: 1000,
        rotX: Math.PI / 5,
        rotY: Math.PI / 6
    };

    const THEME_ACCENTS = {
        DARK: '#7eb0d4',
        GRAY: '#8ab4d4',
        BLUE: '#6eb5ff',
        PURPLE: '#c9a0dc',
        LIGHT: '#3d7ab8',
        LIGHTGRAY: '#3d7ab8'
    };

    const instances = new WeakMap();

    function generate3DSphereSpiralPath(cx, cy, r, turns, points, rotX, rotY) {
        let d = '';
        for (let i = 0; i <= points; i++) {
            const t = (i / points) * Math.PI * 2 * turns;
            const phi = (i / points) * Math.PI;
            const theta = t;
            let x = r * Math.sin(phi) * Math.cos(theta);
            let y = r * Math.sin(phi) * Math.sin(theta);
            let z = r * Math.cos(phi);
            let y1 = y * Math.cos(rotX) - z * Math.sin(rotX);
            let z1 = y * Math.sin(rotX) + z * Math.cos(rotX);
            y = y1;
            z = z1;
            let x1 = x * Math.cos(rotY) + z * Math.sin(rotY);
            z1 = -x * Math.sin(rotY) + z * Math.cos(rotY);
            x = x1;
            z = z1;
            const x2d = cx + x;
            const y2d = cy + y;
            if (i === 0) d = `M${x2d},${y2d}`;
            else d += ` L${x2d},${y2d}`;
        }
        return d;
    }

    function getAccentFromTheme() {
        const theme = (document.body && document.body.getAttribute('theme')) || 'DARK';
        return THEME_ACCENTS[theme] || THEME_ACCENTS.DARK;
    }

    function mount(container, options) {
        if (!container) return null;
        const opts = { ...DEFAULTS, ...options };
        const accent = opts.accentColor || getAccentFromTheme();
        const gradientId = `spiral-gradient-${Math.random().toString(36).slice(2, 9)}`;
        const spiralPath = generate3DSphereSpiralPath(
            opts.cx, opts.cy, opts.radius, opts.turns, opts.points, opts.rotX, opts.rotY
        );

        container.innerHTML = `
            <div class="preview-loader__anim" style="width:${opts.size}px;height:${opts.size}px">
                <svg viewBox="0 0 320 320" class="preview-loader__svg" width="${opts.size}" height="${opts.size}" aria-hidden="true">
                    <defs>
                        <linearGradient id="${gradientId}" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stop-color="${accent}" stop-opacity="0"/>
                            <stop offset="20%" stop-color="${accent}" stop-opacity="1"/>
                            <stop offset="80%" stop-color="${accent}" stop-opacity="1"/>
                            <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
                        </linearGradient>
                    </defs>
                    <path class="sphere-spiral" d="${spiralPath}" stroke="url(#${gradientId})" stroke-width="${opts.spiralThickness}" fill="none"/>
                </svg>
            </div>
        `;

        const spiral = container.querySelector('.sphere-spiral');
        const pathLength = spiral.getTotalLength();
        const segmentLength = pathLength * opts.spiralSegment;
        spiral.setAttribute('stroke-dasharray', `${segmentLength} ${pathLength}`);
        spiral.setAttribute('stroke-dashoffset', '0');

        let dashAnim = null;
        if (typeof anime !== 'undefined') {
            dashAnim = anime({
                targets: spiral,
                strokeDashoffset: [0, -pathLength],
                easing: 'linear',
                duration: opts.spiralSpeed,
                direction: 'alternate',
                loop: true,
                autoplay: false
            });
        }

        instances.set(container, {
            spiral,
            gradientId,
            accent,
            dashAnim
        });
        return container;
    }

    function setVisible(container, visible) {
        const inst = instances.get(container);
        if (!inst) return;
        container.classList.toggle('is-active', !!visible);
        if (inst.dashAnim) visible ? inst.dashAnim.play() : inst.dashAnim.pause();
    }

    function updateAccent(container, accentColor) {
        const inst = instances.get(container);
        if (!inst) return;
        const accent = accentColor || getAccentFromTheme();
        inst.accent = accent;
        const stops = container.querySelectorAll(`#${inst.gradientId} stop`);
        stops.forEach((stop, i) => {
            if (i === 0 || i === stops.length - 1) {
                stop.setAttribute('stop-color', accent);
            } else {
                stop.setAttribute('stop-color', accent);
            }
        });
    }

    function destroy(container) {
        const inst = instances.get(container);
        if (inst) {
            if (inst.dashAnim) inst.dashAnim.pause();
            instances.delete(container);
        }
        if (container) container.innerHTML = '';
    }

    global.SphereLoader = {
        mount,
        setVisible,
        updateAccent,
        getAccentFromTheme,
        destroy
    };
})(typeof window !== 'undefined' ? window : global);
