# Pictures of the people

`assets/people/*.webp` show Nearo's two people as small cubes, like everything
else on the island. They are made from Nearo's own 3D people, so a change to
how someone looks or walks is made once, in Nearo, and then copied here:

```bash
node tools/people/make.mjs /path/to/nearo
```

Nearo needs its packages installed (`npm install`), and a version that has the
`stand` and `walk` poses in `public/room/people.js`.

Each picture has 8 rows (directions, in the order of `DIRECTIONS` in
`src/people/People.js`) and 9 columns (standing, then the 8 frames of a walk).
One frame is 64×84 world pixels, stored three times larger.

To change the size of the cubes, change `CUBE` in `cubes.js`.
