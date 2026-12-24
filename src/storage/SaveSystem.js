/**
 * SaveSystem.js
 *
 * Persistence using localStorage. Saves the tilemap (terrain + objects)
 * along with camera state for a smoother return-to-game experience.
 */

import { CONFIG } from '../config.js';
import { PlacedObject } from '../building/PlacedObject.js';

const KEY = CONFIG.storageKey;
// A save we couldn't read is copied here before anything overwrites it.
const UNREADABLE_KEY = `${KEY}.unreadable`;

export const SaveSystem = {
    save(tileMap, camera, people) {
        const payload = {
            v: 1,
            tileMap: tileMap.serialize(),
            people: people.serialize(),
            camera: {
                offsetX: camera.offsetX,
                offsetY: camera.offsetY,
                zoom: camera.zoom,
            },
            // The camera is in screen pixels, so it only fits this screen width.
            viewWidth: window.innerWidth,
        };
        try {
            localStorage.setItem(KEY, JSON.stringify(payload));
            return true;
        } catch (e) {
            console.error('Save failed:', e);
            return false;
        }
    },

    load(tileMap, camera, people) {
        let raw = null;
        try {
            raw = localStorage.getItem(KEY);
            if (!raw) return false;
            const data = JSON.parse(raw);
            const map = data?.tileMap;
            if (!map || !Array.isArray(map.terrain) || !Array.isArray(map.objects)
                || map.terrain.length !== map.width * map.height) {
                throw new Error('save is incomplete');
            }
            tileMap.deserialize(data.tileMap, d => new PlacedObject(d));
            people.deserialize(data.people);
            const sameScreen = data.viewWidth == null || data.viewWidth === window.innerWidth;
            if (data.camera && sameScreen) {
                camera.offsetX = data.camera.offsetX;
                camera.offsetY = data.camera.offsetY;
                camera.zoom    = data.camera.zoom;
            }
            return true;
        } catch (e) {
            console.error('Load failed:', e);
            try { if (raw) localStorage.setItem(UNREADABLE_KEY, raw); } catch {}
            return false;
        }
    },

    exists() {
        try { return localStorage.getItem(KEY) !== null; } catch { return false; }
    },

    clear() {
        try { localStorage.removeItem(KEY); } catch {}
    },
};
