/**
 * HUD.js
 *
 * Bottom-right HUD: clock + toggles for ambient occlusion / grid / borders.
 */

import { playUiClick } from './Audio.js';

export class HUD {
    constructor(game) {
        this.game = game;
        this.timeEl     = document.getElementById('hud-time');
        this.gridToggle = document.getElementById('toggle-grid');

        if (this.gridToggle) {
            this.gridToggle.addEventListener('change', () => {
                playUiClick();
                game.renderer.showGrid = this.gridToggle.checked;
                game.renderer.markDirty();
                game.toolbar?.update();
            });
        }

        this._tick();
        setInterval(() => this._tick(), 30000);
    }

    _tick() {
        // Animated golden-hour clock for atmosphere.
        const d = new Date();
        const hh = d.getHours().toString().padStart(2, '0');
        const mm = d.getMinutes().toString().padStart(2, '0');
        if (this.timeEl) this.timeEl.textContent = `${hh}:${mm}`;
    }

    syncToggles() {
        if (this.gridToggle) {
            this.gridToggle.checked = this.game.renderer.showGrid;
        }
    }
}
