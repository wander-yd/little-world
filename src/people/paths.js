/**
 * paths.js
 *
 * Where people can walk, and the way from one cell to another. Works on the
 * TileMap directly, so it always matches what is on the island right now.
 */

const NEIGHBOURS = [
    [1, 0], [0, 1], [-1, 0], [0, -1],
    [1, 1], [-1, 1], [-1, -1], [1, -1],
];

/**
 * A bridge people can walk across. Its railings run along gx, so it is only
 * entered from its two ends. A mirrored one looks turned the other way than
 * the cells it covers, so people leave that alone.
 */
export const isBridge = object => object?.assetId === 'small_bridge' && !object.flipH && !object.flipV;

export function canStand(tileMap, gx, gy) {
    const object = tileMap.objectAt(gx, gy);
    if (object) return isBridge(object);
    const terrain = tileMap.getTerrain(gx, gy);
    return !!terrain && terrain !== 'water';
}

/**
 * Shortest way from `from` to `to` as a list of cells, without `from`. When
 * `to` can't be reached, leads to the reachable cell closest to it. `taken`
 * is a list of cells nobody should stop on, such as where others stand.
 */
export function findPath(tileMap, from, to, taken = []) {
    const W = tileMap.width;
    const index = (x, y) => y * W + x;
    const cost = new Map([[index(from.gx, from.gy), 0]]);
    const cameFrom = new Map();
    const open = [{ ...from, cost: 0 }];

    while (open.length) {
        let next = 0;
        for (let i = 1; i < open.length; i++) if (open[i].cost < open[next].cost) next = i;
        const [cell] = open.splice(next, 1);
        if (cell.cost > cost.get(index(cell.gx, cell.gy))) continue;
        for (const [dx, dy] of NEIGHBOURS) {
            const gx = cell.gx + dx, gy = cell.gy + dy;
            if (!canStand(tileMap, gx, gy)) continue;
            // Not over the railings of a bridge.
            if (dy && (tileMap.objectAt(gx, gy) || tileMap.objectAt(cell.gx, cell.gy))) continue;
            // No cutting across the corner of a house or the water.
            if (dx && dy && !(canStand(tileMap, cell.gx + dx, cell.gy) && canStand(tileMap, cell.gx, cell.gy + dy))) continue;
            const total = cell.cost + Math.hypot(dx, dy);
            const key = index(gx, gy);
            if (total >= (cost.get(key) ?? Infinity) - 1e-9) continue;
            cost.set(key, total);
            cameFrom.set(key, cell);
            open.push({ gx, gy, cost: total });
        }
    }

    let best = null, bestScore = Infinity;
    for (const [key, walked] of cost) {
        const gx = key % W, gy = Math.floor(key / W);
        if (taken.some(t => t.gx === gx && t.gy === gy)) continue;
        // Closeness decides; the shorter walk breaks ties.
        const score = Math.hypot(gx - to.gx, gy - to.gy) * 1000 + walked;
        if (score < bestScore) { bestScore = score; best = { gx, gy }; }
    }

    const path = [];
    for (let at = best; at && !(at.gx === from.gx && at.gy === from.gy); at = cameFrom.get(index(at.gx, at.gy))) {
        path.unshift({ gx: at.gx, gy: at.gy });
    }
    return path;
}

/** The free cell nearest to (gx, gy), or null when there is no room at all. */
export function nearestFree(tileMap, gx, gy, taken = []) {
    let best = null, bestDistance = Infinity;
    for (let y = 0; y < tileMap.height; y++)
    for (let x = 0; x < tileMap.width; x++) {
        const distance = Math.hypot(x - gx, y - gy);
        if (distance >= bestDistance || !canStand(tileMap, x, y)) continue;
        if (taken.some(t => t.gx === x && t.gy === y)) continue;
        bestDistance = distance;
        best = { gx: x, gy: y };
    }
    return best;
}
