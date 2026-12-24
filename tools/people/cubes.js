/**
 * cubes.js — runs in the browser page that make.mjs opens. Poses one of
 * Nearo's 3D people, fills it with small cubes, and draws those the way the
 * island's own pictures are drawn.
 */

import { T, scene } from '/room/shapes.js';
import { person } from '/room/people.js';
import { presets } from '/looks.js';

const DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const WALK_FRAMES = 8;
const FRAME = { w: 64, h: 84, footX: 32, footY: 68.3 };
const STORED = 3;     // pixels stored per world pixel

const CUBE = 0.125;   // edge of one cube, in Nearo's units
const UNIT = 15.187;  // world pixels per unit
const HALF_W = UNIT * Math.SQRT1_2 * CUBE;
const HALF_H = HALF_W / 2;
const TALL = UNIT * Math.cos(Math.PI / 6) * CUBE;

// Object numbers from Nearo's shapes.js.
const HOOD_UP = 233;
const EARS = [201, 202]; // hidden under the hood, but would poke through as cubes

const FACE = { eye: [46, 26, 32], cheek: [245, 175, 145], mouth: [205, 110, 95] };

const keyOf = p => [Math.round(p.x / CUBE), Math.floor(p.y / CUBE), Math.round(p.z / CUBE)].join();

/** Cube position → colour, for one person in one pose. */
function cubesOf(look, pose, phase, [dx, dy]) {
    const who = person(0, look, pose);
    who.move(phase);
    who.root.position.set(0, 0, 0);
    who.root.rotation.y = Math.atan2(dx, dy);
    scene.add(who.root);
    who.root.updateMatrixWorld(true);

    // Every triangle votes for the cubes it passes through.
    const votes = new Map();
    const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), at = new T.Vector3();
    who.root.traverse(mesh => {
        if (!mesh.isMesh) return;
        const { position, aCol, aTag } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i += 3) {
            const object = aTag.getX(i);
            if (look.hood && EARS.includes(object)) continue;
            // The hood lies over the hair, so it wins the cubes they share.
            const weight = object === HOOD_UP ? 30 : 1;
            [a, b, c].forEach((corner, k) => corner.fromBufferAttribute(position, i + k).applyMatrix4(mesh.matrixWorld));
            const colour = [aCol.getX(i), aCol.getY(i), aCol.getZ(i)].map(v => Math.round(v * 255)).join();
            const longest = Math.max(a.distanceTo(b), b.distanceTo(c), a.distanceTo(c));
            const n = Math.max(1, Math.ceil(longest / (CUBE * 0.4)));
            for (let u = 0; u <= n; u++)
            for (let v = 0; v <= n - u; v++) {
                at.copy(a).multiplyScalar(1 - (u + v) / n).addScaledVector(b, u / n).addScaledVector(c, v / n);
                const key = keyOf(at);
                if (!votes.has(key)) votes.set(key, {});
                votes.get(key)[colour] = (votes.get(key)[colour] ?? 0) + weight;
            }
        }
    });
    const cubes = new Map();
    for (const [key, colours] of votes) {
        const [winner] = Object.entries(colours).sort((p, q) => q[1] - p[1])[0];
        cubes.set(key, winner.split(',').map(Number));
    }

    // The face goes on the outermost cube in the direction each part looks.
    const middle = new T.Vector3(...who.headAt).applyMatrix4(who.head.matrixWorld), out = new T.Vector3();
    for (const [kind, mark] of who.marks) {
        if (!FACE[kind]) continue;
        for (const up of kind === 'eye' ? [-1, 0, 1] : [0]) {
            mark.getWorldPosition(at);
            out.copy(at).sub(middle).setY(0).normalize();
            at.y += up * CUBE;
            at.addScaledVector(out, 0.5);
            for (let i = 0; i < 25; i++, at.addScaledVector(out, -0.04)) {
                if (!cubes.has(keyOf(at))) continue;
                cubes.set(keyOf(at), FACE[kind]);
                break;
            }
        }
    }
    who.root.removeFromParent();
    return cubes;
}

function draw(ctx, cubes) {
    const list = [...cubes].map(([key, colour]) => ({ at: key.split(',').map(Number), colour }));
    const depth = ({ at: [x, y, z] }) => x + z + y * 1.2;
    list.sort((p, q) => depth(p) - depth(q));

    const side = (colour, light, points) => {
        const shade = v => Math.min(255, Math.round(v * light + (light > 1 ? 6 : 0)));
        ctx.fillStyle = ctx.strokeStyle = `rgb(${colour.map(shade)})`;
        ctx.lineWidth = 0.15; // closes the hairline between neighbours
        ctx.beginPath();
        for (const [px, py] of points) ctx.lineTo(px, py);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    };

    for (const { at: [x, y, z], colour } of list) {
        const sx = FRAME.footX + (x - z) * HALF_W;
        const sy = FRAME.footY + (x + z) * HALF_H - y * TALL;
        const [r, g, b] = colour;
        const skin = r > 195 && r - b > 40 && g > 90; // stays even, or the face falls into stripes
        const uneven = (Math.abs(x * 7 + y * 13 + z * 5) % 5) * 0.012;
        const light = skin ? [1.02, 1, 0.95] : [1.08, 0.96, 0.8].map(v => v + uneven);
        const free = (...p) => !cubes.has(p.join());
        if (free(x, y + 1, z)) side(colour, light[0], [[sx, sy - TALL - HALF_H], [sx + HALF_W, sy - TALL], [sx, sy - TALL + HALF_H], [sx - HALF_W, sy - TALL]]);
        if (free(x, y, z + 1)) side(colour, light[1], [[sx - HALF_W, sy - TALL], [sx, sy - TALL + HALF_H], [sx, sy + HALF_H], [sx - HALF_W, sy]]);
        if (free(x + 1, y, z)) side(colour, light[2], [[sx + HALF_W, sy - TALL], [sx, sy - TALL + HALF_H], [sx, sy + HALF_H], [sx + HALF_W, sy]]);
    }
}

export function sheet(name) {
    const canvas = document.createElement('canvas');
    canvas.width = FRAME.w * STORED * (1 + WALK_FRAMES);
    canvas.height = FRAME.h * STORED * DIRECTIONS.length;
    const ctx = canvas.getContext('2d');
    DIRECTIONS.forEach((direction, row) => {
        for (let column = 0; column <= WALK_FRAMES; column++) {
            const phase = column ? (column - 1) / WALK_FRAMES : 0; // a walk at 0 is standing still
            ctx.setTransform(STORED, 0, 0, STORED, column * FRAME.w * STORED, row * FRAME.h * STORED);
            draw(ctx, cubesOf(presets[name], 'walk', phase, direction));
        }
    });
    return canvas.toDataURL('image/webp', 0.9);
}
