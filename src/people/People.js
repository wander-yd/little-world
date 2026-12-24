/**
 * People.js
 *
 * The people who live on the island: where they are, walking, and which
 * picture shows them. Renderer.js draws them in between the objects.
 *
 * The pictures come from Nearo's 3D people (see tools/people/README.md).
 * Each sheet has one row per direction and one column per frame: standing
 * first, then the eight frames of a walk.
 */

import { canStand, findPath, isBridge, nearestFree } from './paths.js';
import { cellToScreen } from '../grid/IsoGrid.js';

const WHO = ['black', 'white'];
const DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const FACING_FRONT = 1;
const WALK_FRAMES = 8;

const CELLS_PER_SECOND = 1.9;
const CELLS_PER_STRIDE = 1; // how far two steps carry someone

// One frame, in world pixels, and where the feet are in it.
const FRAME = { w: 64, h: 84, footX: 32, footY: 68 };
// The bridge is an arch, so its middle lifts people the most.
const BRIDGE_RISE = 13;

export class People {
    constructor(tileMap) {
        this.tileMap = tileMap;
        this.list = WHO.map(who => ({
            who, sheet: null,
            cell: null,      // where they stand, or the cell they are leaving
            x: 0, y: 0,      // exact position, in cells
            facing: FACING_FRONT,
            path: [],
            goal: null,
            walked: 0,
        }));
        this.active = this.list[0];
        this.visible = false;
        // Bumped when someone arrives, so the game knows there is something to save.
        this.version = 0;
        this._mapVersion = '';
        this._lastTime = 0;
    }

    /** Fetch the pictures. Without them the island simply has no people. */
    async loadPictures() {
        await Promise.all(this.list.map(async person => {
            const image = new Image();
            image.src = `assets/people/${person.who}.webp`;
            try {
                await image.decode();
                person.sheet = image;
            } catch (e) {
                console.warn(`No picture for ${person.who}`, e);
            }
        }));
    }

    get anyoneWalking() { return this.list.some(p => p.path.length > 0); }

    _othersThan(person) {
        return this.list.filter(p => p !== person && p.cell).map(p => p.path.at(-1) ?? p.cell);
    }

    _putDown(person, cell) {
        person.cell = cell;
        person.path = [];
        person.goal = null;
        if (cell) { person.x = cell.gx; person.y = cell.gy; }
    }

    /** Send the active person to a cell, or as close to it as they can get. */
    walkTo(gx, gy) {
        const person = this.active;
        if (!person.cell) return;
        this._plan(person, { gx, gy });
    }

    _plan(person, goal) {
        // Mid-step, finish the step first so nobody jumps.
        const step = person.path[0];
        const path = findPath(this.tileMap, step ?? person.cell, goal, this._othersThan(person));
        person.path = step ? [step, ...path] : path;
        person.goal = person.path.length ? goal : null;
        if (!person.path.length) this._face(person, goal.gx - person.cell.gx, goal.gy - person.cell.gy);
    }

    _face(person, dx, dy) {
        if (!dx && !dy) return;
        const turn = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
        person.facing = (turn + 8) % 8;
    }

    /** Everyone needs ground to stand on after the island changed. */
    _settle() {
        for (const person of this.list) {
            if (!person.cell) {
                const middle = { gx: Math.floor(this.tileMap.width / 2), gy: Math.floor(this.tileMap.height / 2) };
                this._putDown(person, nearestFree(this.tileMap, middle.gx, middle.gy, this._othersThan(person)));
                continue;
            }
            const stops = person.path.length ? person.path : [person.cell];
            if (stops.every(c => canStand(this.tileMap, c.gx, c.gy))) continue;
            // Something was built on top of them, or in their way.
            const here = person.path[0] ?? person.cell;
            if (canStand(this.tileMap, here.gx, here.gy)) {
                this._plan(person, person.goal);
                continue;
            }
            const free = nearestFree(this.tileMap, person.x, person.y, this._othersThan(person));
            if (free) person.path = [free];
            else this._putDown(person, null);
            person.goal = free;
        }
    }

    /** Move everyone on to `now`. Returns true when the picture changed. */
    update(now) {
        const seconds = Math.min(0.1, (now - this._lastTime) / 1000);
        this._lastTime = now;

        const mapVersion = `${this.tileMap.terrainVersion},${this.tileMap.objectsVersion}`;
        const mapChanged = mapVersion !== this._mapVersion;
        if (mapChanged) {
            this._mapVersion = mapVersion;
            this._settle();
        }

        let moved = false;
        for (const person of this.list) {
            let left = seconds * CELLS_PER_SECOND;
            while (left > 0 && person.path.length) {
                moved = true;
                const next = person.path[0];
                const dx = next.gx - person.x, dy = next.gy - person.y;
                const distance = Math.hypot(dx, dy);
                this._face(person, dx, dy);
                const step = Math.min(left, distance);
                person.walked += step;
                left -= step;
                if (step < distance) {
                    person.x += dx / distance * step;
                    person.y += dy / distance * step;
                    continue;
                }
                person.path.shift();
                person.x = next.gx;
                person.y = next.gy;
                person.cell = next;
                if (!person.path.length) {
                    person.goal = null;
                    person.walked = 0;
                    this.version++;
                }
            }
        }
        return moved || mapChanged;
    }

    /* ── What the renderer needs ──────────────────────────────── */

    /** Everyone to draw: middle of their feet in world pixels, plus their picture. */
    drawables() {
        if (!this.visible) return [];
        return this.list.filter(p => p.cell && p.sheet).map(person => {
            const feet = cellToScreen(person.x + 0.5, person.y + 0.5);
            feet.y -= this._rise(person);
            const frame = person.path.length
                ? 1 + Math.floor(person.walked / CELLS_PER_STRIDE * WALK_FRAMES) % WALK_FRAMES
                : 0;
            const scale = person.sheet.width / (FRAME.w * (1 + WALK_FRAMES));
            return {
                person,
                x: person.x, y: person.y,
                feet,
                box: { x: feet.x - FRAME.footX, y: feet.y - FRAME.footY, w: FRAME.w, h: FRAME.h },
                source: {
                    x: frame * FRAME.w * scale, y: person.facing * FRAME.h * scale,
                    w: FRAME.w * scale, h: FRAME.h * scale,
                },
            };
        });
    }

    /** How far up a bridge lifts someone. */
    _rise(person) {
        const bridge = this.tileMap.objectAt(Math.round(person.x), Math.round(person.y));
        if (!isBridge(bridge)) return 0;
        const along = (person.x + 0.5 - bridge.gx) / bridge.footprint.w;
        return BRIDGE_RISE * Math.sin(Math.PI * Math.min(1, Math.max(0, along)));
    }

    /** The person drawn at this world point, if any. */
    at(worldX, worldY) {
        return this.drawables().find(({ feet }) =>
            Math.abs(worldX - feet.x) < 18 && worldY > feet.y - 62 && worldY < feet.y + 6)?.person ?? null;
    }

    /* ── Saving ───────────────────────────────────────────────── */

    serialize() {
        return this.list.filter(p => p.cell).map(({ who, cell, path, facing }) => {
            const { gx, gy } = path.at(-1) ?? cell;
            return { who, gx, gy, facing };
        });
    }

    /** Islands saved before there were people have no list; they get a starting place. */
    deserialize(saved) {
        for (const person of this.list) {
            const was = Array.isArray(saved) ? saved.find(s => s?.who === person.who) : null;
            const fits = was && canStand(this.tileMap, was.gx, was.gy);
            this._putDown(person, fits ? { gx: was.gx, gy: was.gy } : null);
            person.facing = DIRECTIONS[was?.facing] ? was.facing : FACING_FRONT;
        }
    }
}
