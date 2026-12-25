---
title: Save and share a plot
kind: how-to
topic: sharing
label: Save and share
summary: Save a plot on the site to keep editing it, share a copy with a link, find your plots, and delete one
order: 10
---

Where the site can save plots, the full [editor](/editor) has **Save** and **Share** buttons in
the bar at the top of the page. This copy of the site may not have them: saving needs the
site's own server.

**Save** keeps a plot for you to come back to. It is private: only your browser can open it.

1. Make the plot in the [editor](/editor), or open this one there with **Open in editor**.
2. Press **Save**. The plot opens on a page of its own, which is where you edit it from now
   on: its cells, its view and where its sliders are.
3. Press **Save** again after a change, and the plot is saved in place. The button says
   **Saved** when there is nothing new to save, and the site asks before you leave with
   unsaved changes.

**Share** publishes a copy of a plot as it is now, to send to someone.

1. Press **Share**, then **Share** again in the dialog.
2. Copy the link from the dialog. Anyone with it can open the plot, change it and save a copy of
   their own. A pasted link shows the plot's picture and title.
3. The link always shows what you shared. To share an edit, press **Share** again: the edit
   gets a link of its own. Sharing the same plot twice gives the same link.

The title is the first heading of the plot's first note. Without one, it is the plot's first
expression that is not a slider's, so start a plot with a heading to name it.

```json id=share-a-titled-plot
{
  "view": { "x-range": [-5, 5], "y-range": [-0.5, 2.5] },
  "cells": [
    { "text": "# Witch of Agnesi" },
    { "value": "a := 1", "slider": { "min": 0.2, "max": 2 } },
    { "value": "y = 8 * a ** 3 / (x ** 2 + 4 * a ** 2)" }
  ]
}
```

[Saved plots](/saved) lists the plots you saved, then the plots you shared, newest first, with
a picture of each once it has been drawn, a few seconds after the save. **Delete** removes a
plot from the site. A shared plot's link then stops working, unless someone else shared the
same plot, and **Copy link** copies it.

The list holds each plot's key, and it lives in this browser. **Export** downloads it as a
file. Keep the file to open and delete your plots after clearing the browser's data, and
**Import** it in another browser to open them there.

[Privacy](/privacy) says what the site keeps when you save or share, and for how long.
