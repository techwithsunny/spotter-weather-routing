# 2. Draw the heatmap on a canvas, not with MapLibre's heatmap layer

**Context.** The slider has to move smoothly over 48 hours. MapLibre's heatmap layer adds up nearby
points, so its colour depends on how many points there are, not on the wind speed at them.

**Decision.** The API returns values on a grid. The browser interpolates between grid points and
between hours, colours the result on a small canvas, and MapLibre stretches that over the map.
Colours change exactly at the brief's thresholds.

**Cost.** About 200 lines of our own drawing code. In return, moving the slider makes no network
calls and doesn't rebuild any map data.
