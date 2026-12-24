/**
 * Game.js
 *
 * Top-level game controller. Owns the world (TileMap), camera, renderer,
 * input manager, placement system, and UI. Exposes a small intent API
 * (setTool, selectAsset, save, reset, …) consumed by the UI.
 */

import { CONFIG } from '../config.js';
import { Camera } from './Camera.js';
import { Renderer } from './Renderer.js';
import { InputManager } from './InputManager.js';
import { TileMap } from '../grid/TileMap.js';
import { PlacementSystem } from '../building/PlacementSystem.js';
import { ASSET_INDEX, ASSET_MANIFEST } from '../assets/assetManifest.js';
import { People } from '../people/People.js';
import { SaveSystem } from '../storage/SaveSystem.js';
import { cellToScreen } from '../grid/IsoGrid.js';
import { playPlacementFor } from '../ui/Audio.js';

// Wait this long after the last change before auto-saving.
const AUTO_SAVE_MS = 600;
// A second press within this time confirms a reset.
const RESET_CONFIRM_MS = 3000;
// Walking zooms in at least this close, and the view catches up this fast.
const WALK_ZOOM = 1.4;
const CATCH_UP_MS = 260;

export class Game {
    constructor(canvas, ui = null) {
        this.canvas = canvas;
        this.tileMap = new TileMap();
        this.camera = new Camera();
        this.renderer = new Renderer(canvas, this.camera, this.tileMap);
        this.placement = new PlacementSystem(this.tileMap);
        this.people = new People(this.tileMap);
        this.renderer.people = this.people;
        this.input = new InputManager(canvas, this.camera, this);

        // Any camera mutation (pan/zoom/recenter) needs the next frame
        // re-rendered. The renderer itself is otherwise idle.
        this.camera.onChange(() => this.renderer.markDirty());

        // Default selection
        this.tool = 'place';                  // 'place' | 'erase' | 'pan' | 'walk'
        this.category = 'terrain';
        this.selectedAssetId = ASSET_MANIFEST.find(a => a.category === 'terrain').id;
        this.ui = ui;

        // Preview-only flip state for the current selection. Toggled by the
        // user (H / V) before commit; the values are baked into the
        // PlacedObject when the asset is placed.
        this.flipH = false;
        this.flipV = false;

        // Center camera over grid
        this._centerCamera();

        // Turning the phone changes the free space completely, so re-frame.
        this._wasLandscape = window.innerWidth > window.innerHeight;
        window.addEventListener('resize', () => {
            const landscape = window.innerWidth > window.innerHeight;
            if (landscape === this._wasLandscape) return;
            this._wasLandscape = landscape;
            this._centerCamera();
            if (this.tool === 'walk') {
                this._buildView = this._cameraView();
                this._startFollowing();
            }
        });

        // While walking, the view from before is kept here to go back to.
        this._buildView = null;
        this._cameraGoal = null;
        this._following = false;

        this._autoSaveOn = false;
        this._autoSaveTimer = null;
        this._saveFailedShown = false;
        this._resetArmedUntil = 0;

        // Animation loop
        this._loop = this._loop.bind(this);
        requestAnimationFrame(this._loop);
    }

    _centerCamera() {
        const W = this.tileMap.width;
        const H = this.tileMap.height;
        const { innerWidth: w, innerHeight: h } = window;
        const isLandscapePhone = h <= 480 && w > h;
        const isPortraitPhone = w <= 640 && !isLandscapePhone;
        const isTablet = w <= 900 && !isPortraitPhone && !isLandscapePhone;

        // Reserve space for UI rails/sheets so the island frames inside the visible area.
        let padL = 96, padR = 236, padT = 36, padB = 36;
        if (isPortraitPhone) {
            padL = 68; padR = 12; padT = 68; padB = 216;
        } else if (isLandscapePhone) {
            padL = 60; padR = 224; padT = 56; padB = 18;
        } else if (isTablet) {
            padL = 96; padR = 24; padT = 28; padB = 200;
        }

        const availW = Math.max(180, w - padL - padR);
        const availH = Math.max(160, h - padT - padB);
        const islandW = (W + H) * CONFIG.tile.w / 2 + 40;
        const islandH = (W + H) * CONFIG.tile.h / 2 + 160;
        const fitZoom = Math.min(availW / islandW, availH / islandH);

        this.camera.zoom = Math.max(
            CONFIG.camera.minZoom,
            Math.min(CONFIG.camera.defaultZoom, fitZoom),
        );

        // Center on the visual midpoint of the island (slightly above grid center for tall buildings).
        const c = cellToScreen(W / 2, H / 2);
        const centerX = padL + availW / 2;
        const centerY = padT + availH / 2 + 24 * this.camera.zoom;
        this.camera.offsetX = centerX - c.x * this.camera.zoom;
        this.camera.offsetY = centerY - c.y * this.camera.zoom;
        this.camera._notify();
    }

    /* ── Intents from UI / input ──────────────────────────────── */

    /** Dragging moves the view instead of building. */
    get dragPans() { return this.tool === 'pan' || this.tool === 'walk'; }

    panBy(dx, dy) {
        // Looking around yourself stops the view following, until the next walk.
        this._following = false;
        this._cameraGoal = null;
        this.camera.pan(dx, dy);
    }

    setTool(t) {
        if (t !== this.tool) {
            if (t === 'walk') this._enterWalk();
            else if (this.tool === 'walk') this._leaveWalk();
        }
        this.tool = t;
        this.renderer.eraseMode = (t === 'erase');
        this.canvas.style.cursor = t === 'pan' ? 'grab'
                                  : t === 'walk' ? 'pointer'
                                  : t === 'erase' ? 'crosshair'
                                  : 'crosshair';
        this.renderer.markDirty();
        this.ui?.update();
    }

    _enterWalk() {
        this._buildView = this._cameraView();
        this.renderer.walkMode = true;
        this.renderer.hoverCell = null;
        document.body.classList.add('walking');
        this._startFollowing();
    }

    _leaveWalk() {
        this.renderer.walkMode = false;
        document.body.classList.remove('walking');
        this._following = false;
        this._cameraGoal = this._buildView;
        this._buildView = null;
    }

    _cameraView() {
        const { offsetX, offsetY, zoom } = this.camera;
        return { offsetX, offsetY, zoom };
    }

    _startFollowing() {
        this._following = true;
        this._followZoom = Math.max(this.camera.zoom, WALK_ZOOM);
    }

    /** Ease the camera towards the person being walked, or back to the building view. */
    _moveCamera(ms) {
        if (this._following) {
            const { cell, x, y } = this.people.active;
            if (!cell) return;
            const at = cellToScreen(x + 0.5, y + 0.5);
            const zoom = this._followZoom;
            this._cameraGoal = {
                zoom,
                offsetX: window.innerWidth / 2 - at.x * zoom,
                offsetY: window.innerHeight / 2 - (at.y - 30) * zoom,
            };
        }
        const goal = this._cameraGoal;
        if (!goal) return;
        const camera = this.camera;
        const near = Math.abs(goal.offsetX - camera.offsetX) + Math.abs(goal.offsetY - camera.offsetY) < 0.5
            && Math.abs(goal.zoom - camera.zoom) < 0.002;
        if (near && !this._following) this._cameraGoal = null;
        if (near && camera.zoom === goal.zoom) return;
        const part = near ? 1 : 1 - Math.exp(-ms / CATCH_UP_MS);
        for (const key of ['offsetX', 'offsetY', 'zoom']) camera[key] += (goal[key] - camera[key]) * part;
        camera._notify();
    }

    setCategory(cat) {
        if (this.tool === 'walk') this.setTool('place');
        if (this.category === cat) return;
        this.category = cat;
        // Auto-select first asset of that category.
        const first = ASSET_MANIFEST.find(a => a.category === cat);
        if (first) this.selectedAssetId = first.id;
        this._resetFlip();
        this.renderer.markDirty();
        this.ui?.update();
    }

    selectAsset(id) {
        const a = ASSET_INDEX[id];
        if (!a) return;
        const changed = this.selectedAssetId !== id;
        this.selectedAssetId = id;
        this.category = a.category;
        if (changed) this._resetFlip();
        // Picking an asset implies "place" mode.
        if (this.tool === 'erase' || this.tool === 'walk') this.setTool('place');
        this.renderer.markDirty();
        this.ui?.update();
    }

    toggleFlipH() {
        this.flipH = !this.flipH;
        this._syncPreviewFlip();
        this.renderer.markDirty();
        this.ui?.showToast(`Flip horizontal: ${this.flipH ? 'on' : 'off'}`);
        this.ui?.update();
    }

    toggleFlipV() {
        this.flipV = !this.flipV;
        this._syncPreviewFlip();
        this.renderer.markDirty();
        this.ui?.showToast(`Flip vertical: ${this.flipV ? 'on' : 'off'}`);
        this.ui?.update();
    }

    _resetFlip() {
        this.flipH = false;
        this.flipV = false;
        this._syncPreviewFlip();
    }

    _syncPreviewFlip() {
        this.renderer.previewFlipH = this.flipH;
        this.renderer.previewFlipV = this.flipV;
    }

    toggleGrid() {
        this.renderer.showGrid = !this.renderer.showGrid;
        this.renderer.markDirty();
        this.ui?.hud?.syncToggles();
        this.ui?.update();
    }

    save() {
        const ok = SaveSystem.save(this.tileMap, this._buildView ?? this.camera, this.people);
        this.ui?.showToast(ok ? 'Saved your island' : 'Save failed');
    }

    /** Begin saving changes by themselves. Call once the world is loaded. */
    startAutoSave() {
        this._autoSaveOn = true;
        this._markSaved();
        // Phones close pages without warning; these are the last events we get.
        window.addEventListener('pagehide', () => this._autoSaveNow());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') this._autoSaveNow();
        });
    }

    _markSaved() {
        this._savedTerrain = this.tileMap.terrainVersion;
        this._savedObjects = this.tileMap.objectsVersion;
        this._savedPeople = this.people.version;
    }

    _watchForChanges() {
        if (!this._autoSaveOn
            || (this._savedTerrain === this.tileMap.terrainVersion
                && this._savedObjects === this.tileMap.objectsVersion
                && this._savedPeople === this.people.version)) return;
        this._markSaved();
        this._unsaved = true;
        clearTimeout(this._autoSaveTimer);
        this._autoSaveTimer = setTimeout(() => this._autoSaveNow(), AUTO_SAVE_MS);
    }

    _autoSaveNow() {
        this._watchForChanges();
        clearTimeout(this._autoSaveTimer);
        // An untouched starter village isn't worth saving; otherwise save
        // even without edits, to keep the camera position.
        if (!this._unsaved && !SaveSystem.exists()) return;
        this._unsaved = false;
        if (this.tileMap.isEmpty()) {
            SaveSystem.clear();
            return;
        }
        const ok = SaveSystem.save(this.tileMap, this._buildView ?? this.camera, this.people);
        if (!ok && !this._saveFailedShown) this.ui?.showToast('Auto-save failed', 4000);
        this._saveFailedShown = !ok;
    }

    load() {
        const ok = SaveSystem.load(this.tileMap, this.camera, this.people);
        if (ok) this.renderer.markDirty();
        return ok;
    }

    /** Clears the island and its save, so it takes two presses. */
    reset() {
        const now = performance.now();
        if (now > this._resetArmedUntil) {
            this._resetArmedUntil = now + RESET_CONFIRM_MS;
            this.ui?.showToast('Press reset again to clear everything', RESET_CONFIRM_MS);
            return;
        }
        this._resetArmedUntil = 0;
        this.tileMap.clearAll();
        SaveSystem.clear();
        this._centerCamera();
        this.renderer.markDirty();
        this.ui?.showToast('World reset');
    }

    /**
     * Carpet the entire grid with grass in one click. Empty cells get a
     * fresh grass tile; cells whose terrain is already something else
     * (path, sand, water) are left alone so the user doesn't lose any
     * intentional terrain work. Each tile is queued through the same
     * staggered animation pipeline as the starter scene so the fill
     * ripples diagonally across the island instead of snapping in flat.
     *
     * Returns the number of cells that were actually filled.
     */
    fillGrass() {
        const W = this.tileMap.width;
        const H = this.tileMap.height;
        // Same wave timing as the starter scene reveal so the two feel
        // like one consistent visual language.
        const STEP_MS = 32;
        let filled = 0;
        for (let gy = 0; gy < H; gy++)
        for (let gx = 0; gx < W; gx++) {
            if (this.tileMap.getTerrain(gx, gy)) continue;
            if (this.placeAndAnimate('grass', gx, gy, { delay: (gx + gy) * STEP_MS })) {
                filled++;
            }
        }
        if (filled > 0) {
            // One sound at the start; the per-tile placement audio path
            // would fire ~196 times in a fraction of a second otherwise.
            playPlacementFor('grass');
            this.ui?.showToast(`Filled ${filled} ${filled === 1 ? 'tile' : 'tiles'} with grass`);
        } else {
            this.ui?.showToast('Grid already covered');
        }
        return filled;
    }

    /* ── Mouse callbacks (called by InputManager) ─────────────── */

    onHover(cell) {
        if (this.tool === 'walk') return;
        const prev = this.renderer.hoverCell;
        const sameCell = prev && prev.gx === cell.gx && prev.gy === cell.gy;
        this.renderer.hoverCell = cell;
        if (this.tool === 'erase') {
            this.renderer.previewAssetId = null;
            this.renderer.previewValid = !!this.tileMap.objectAt(cell.gx, cell.gy)
                || !!this.tileMap.getTerrain(cell.gx, cell.gy);
        } else if (this.tool === 'place') {
            this.renderer.previewAssetId = this.selectedAssetId;
            this.renderer.previewValid = this.placement.canPlace(this.selectedAssetId, cell.gx, cell.gy);
        } else {
            this.renderer.previewAssetId = null;
            this.renderer.previewValid = true;
        }
        // Only invalidate the next frame when the highlighted cell or its
        // validity actually changed. Hover events fire on every mousemove
        // pixel, so this matters.
        if (!sameCell) this.renderer.markDirty();
    }

    /** Tap someone to walk them; tap anywhere else to send them there. */
    _walkClick(gx, gy, { sx, sy }) {
        const world = this.camera.screenToWorld(sx, sy);
        const tapped = this.people.at(world.x, world.y);
        if (tapped && tapped !== this.people.active) this.people.active = tapped;
        else if (this.tileMap.inBounds(gx, gy)) this.people.walkTo(gx, gy);
        else return;
        // Keep the player's own zoom, and only follow again.
        this._following = true;
        this._followZoom = this.camera.zoom;
        this.renderer.markDirty();
    }

    onPrimaryClick(gx, gy, screen) {
        if (this.tool === 'walk') {
            if (screen) this._walkClick(gx, gy, screen);
            return;
        }
        if (!this.tileMap.inBounds(gx, gy)) return;
        if (this.tool === 'erase') {
            // Capture what's about to be removed so we can pick the right
            // SFX (water erase splashes, everything else thuds).
            const objHere = this.tileMap.objectAt(gx, gy);
            const terrainHere = this.tileMap.getTerrain(gx, gy);
            const targetId = objHere ? objHere.assetId : terrainHere;
            if (this.placement.erase(gx, gy)) {
                this.renderer.markDirty();
                playPlacementFor(targetId);
            }
        } else if (this.tool === 'place') {
            const result = this.placement.place(this.selectedAssetId, gx, gy, {
                flipH: this.flipH,
                flipV: this.flipV,
            });
            if (result?.kind === 'object') {
                const o = result.object;
                this.renderer.spawnAnim(`obj-${o.id}`, {
                    gx: o.gx,
                    gy: o.gy,
                    w: o.footprint?.w ?? 1,
                    d: o.footprint?.d ?? 1,
                });
                playPlacementFor(o.assetId);
            } else if (result?.kind === 'terrain') {
                this.renderer.spawnAnim(`t-${result.gx},${result.gy}`, {
                    gx: result.gx,
                    gy: result.gy,
                    w: 1,
                    d: 1,
                });
                playPlacementFor(result.assetId);
            }
        }
    }

    onSecondaryClick(gx, gy) {
        // Right click always erases, except while walking.
        if (this.tool === 'walk') return;
        if (!this.tileMap.inBounds(gx, gy)) return;
        const objHere = this.tileMap.objectAt(gx, gy);
        const terrainHere = this.tileMap.getTerrain(gx, gy);
        const targetId = objHere ? objHere.assetId : terrainHere;
        if (this.placement.erase(gx, gy)) {
            this.renderer.markDirty();
            playPlacementFor(targetId);
        }
    }

    /**
     * Place an asset and queue its elastic placement animation, optionally
     * delayed by `opts.delay` milliseconds. Used by the starter-scene
     * reveal to ripple the seeded village in back-to-front so first-run
     * players see the world build itself instead of just appearing.
     *
     * Returns the placement result (or null if the placement was rejected).
     */
    placeAndAnimate(assetId, gx, gy, opts = {}) {
        const result = this.placement.place(assetId, gx, gy, {
            flipH: !!opts.flipH,
            flipV: !!opts.flipV,
        });
        if (!result) return null;
        const startAt = performance.now() + (opts.delay ?? 0);
        const duration = opts.duration ?? 460;
        if (result.kind === 'object') {
            const o = result.object;
            this.renderer.spawnAnim(`obj-${o.id}`, {
                gx: o.gx,
                gy: o.gy,
                w: o.footprint?.w ?? 1,
                d: o.footprint?.d ?? 1,
            }, duration, startAt);
        } else if (result.kind === 'terrain') {
            this.renderer.spawnAnim(`t-${result.gx},${result.gy}`, {
                gx: result.gx,
                gy: result.gy,
                w: 1,
                d: 1,
            }, duration, startAt);
        }
        return result;
    }

    /** People come out once the island has finished building itself. */
    showPeople() {
        if (this.renderer.isAnimating) {
            setTimeout(() => this.showPeople(), 100);
            return;
        }
        this.people.visible = true;
        this.renderer.markDirty();
    }

    /* ── Frame loop ───────────────────────────────────────────── */

    _loop() {
        // The renderer skips its own work when nothing has changed and
        // there are no animations running, so this loop is effectively
        // free at idle. We still keep `requestAnimationFrame` ticking so
        // we resume instantly when input or animations resume.
        const now = performance.now();
        if (this.people.update(now)) this.renderer.markDirty();
        this._moveCamera(Math.min(100, now - (this._lastLoop ?? now)));
        this._lastLoop = now;
        this.renderer.draw();
        this._watchForChanges();
        requestAnimationFrame(this._loop);
    }
}
