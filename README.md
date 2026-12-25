# Caught at Closing Time

[![Bounty](https://make.fun/badge/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf.svg)](https://make.fun/bounty/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf?utm_source=github&utm_medium=readme&utm_campaign=catbakery-v3)
[![Rank](https://make.fun/badge/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf/Auuuaa/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf-v3-entry/rank.svg)](https://make.fun/bounty/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf?utm_source=github&utm_medium=readme&utm_campaign=catbakery-v3)
[![Reward](https://make.fun/badge/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf/Auuuaa/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf-v3-entry/reward.svg)](https://make.fun/bounty/u-kiencx-a-cat-secretly-running-a-christmas-bakery-6a7331bf?utm_source=github&utm_medium=readme&utm_campaign=catbakery-v3)

It's 3:00 AM, the sign says CLOSED, snow is falling outside — and the ginger
chef cat has just been caught secretly running the Christmas bakery. One paw
up, tray of warm cookies in the other, flour pawprints on the counter, bread
baking in the brick oven, and garlands glowing overhead.

The whole picture is drawn procedurally in `main.ts`: a hand-rolled SDF
rasterizer (ellipses, capsules, polygons, gradients, soft glows, clipped
window glass, hand-drawn vector lettering for the CLOSED sign) plus a
from-scratch PNG encoder. Node built-ins only — no dependencies, no network,
fully deterministic.

## Run

```sh
node main.ts
```

Writes a 1024×1024 PNG (under 1 MiB) to `/output/entry.png`, falling back to
`$MAKEFUN_OUTPUT_DIR/entry.png`, then `./output/entry.png` next to the script.
