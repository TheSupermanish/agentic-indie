# Agentic Office 🏢✨

Six tiny AI coworkers (Mochi, Byte, Pixel, Tofu, Nova and Beep) live in a little office.
They code at their desks, read papers, sketch on the whiteboard, brew coffee, pull each
other into chats, ship features, and gather for standups.

The same office exists twice: once as a **cozy 2D pixel-art canvas**, once as a
**3D three.js dollhouse**. Both are driven by one shared, deterministic simulation,
so with the same seed the exact same office story plays out in both versions.
That makes the 2D vs 3D comparison purely about presentation.

## Run it

Any static server works (ES modules need http, not file://):

```bash
cd agentic-office
python3 -m http.server 8123
```

Then open:

- http://localhost:8123/ : landing page
- http://localhost:8123/3d/ : 3D office (three.js, loaded from CDN)
- http://localhost:8123/2d/ : 2D office (plain canvas, zero dependencies)
- http://localhost:8123/compare.html : both side by side, same seed

## Controls

| Action | Where | What |
| --- | --- | --- |
| Drag / scroll | 3D | orbit and zoom the dollhouse |
| Click an agent (or roster) | 3D | follow that agent and hear them talk (Esc or click floor to stop) |
| Click roster name | 2D | watch that agent and hear them talk (click again or Esc to stop) |
| 🔊 button | both | mute / unmute agent voices |
| ⏸ / speed button | both | pause, or cycle 1x → 2x → 4x → 0.5x |

While following someone you also hear their chat partner and the standup
presenter, so conversations make sense. Voices use the browser's built-in
speech synthesis: each agent gets a distinct natural system voice (novelty
voices are filtered out) with a slightly different pitch and pace.

## URL parameters

| Param | Example | Effect |
| --- | --- | --- |
| `seed` | `?seed=42` | a different deterministic day at the office |
| `ff` | `?ff=120` | fast-forward N sim seconds before showing |
| `compact` | `?compact=1` | hide roster + log (used by compare view) |
| `debug` | `?debug=1` (2D only) | show the nav grid and live paths |

## How it works

```
shared/sim.js    the brain: layout, A* pathfinding on a 0.5m grid, agent state
                 machines (work / read / coffee / whiteboard / chat / standup),
                 collision avoidance (steer-around + yield + separation, with a
                 stall watchdog that replans), speech bubbles, event feed.
                 Fixed 60 Hz steps + seeded RNG, so it is fully deterministic.
shared/ui.js     the HUD both pages share (roster, log, clock, controls).
shared/voice.js  text-to-speech for the selected agent via the Web Speech API,
                 with curated natural voices and per-agent pitch profiles.
2d/main.js       pixel-art renderer. Pure canvas, y-sorted entities,
                 procedural sprites, drifting clouds, CRT-free cozy look.
3d/main.js       three.js renderer. Procedural chibi characters, soft shadows,
                 animated canvas textures for monitors / whiteboard / sky,
                 orbit + follow camera, steam particles.
```

The renderers never make gameplay decisions; they only read agent positions,
states and bubbles each frame. The whiteboard doodle plan (`WB_OPS`) also lives
in the sim, so even the drawings match across versions.

## 2D vs 3D, observations

| | 2D canvas | 3D three.js |
| --- | --- | --- |
| Charm | instant, readable, sticker-like | depth, lighting and follow-cam make agents feel alive |
| Detail ceiling | limited by sprite size | monitors, shadows, accessories all visible up close |
| Effort | lower (one file, no deps) | higher (rig, materials, cameras, textures) |
| Performance | trivial everywhere | light here, but scales with scene complexity |
| Best for | dashboards, ambient widgets | showcases, interactive demos |

A fun consequence of the shared brain: open the compare page and watch the same
agent walk the same path and say the same line in both worlds at once.
