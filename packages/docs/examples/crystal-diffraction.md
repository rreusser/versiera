---
tags: [complex, sums, points, tex, sliders, 2d]
order: 136
section: waves
see: [points]
draft: true
---

```json
{
  "view": { "x-range": [-7.8, 9.4], "y-range": [-7.7, 8.2], "aspect": 1 },
  "style": {
    "grid-major-visible": false,
    "frame-visible": false,
    "tick-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# X-ray diffraction from a crystal\n\nA crystal is a small arrangement of atoms, the unit cell, repeated on a lattice. On the left is a square cell with a blue and an orange atom, and the crystal it tiles. On the right are the spots an X-ray beam makes after passing through it, each with an area in proportion to its intensity. Drag the orange atom to the center of the cell, and every second spot goes out. Then drag `fB` to make the atoms different, and those spots come back, faint.\n\nThe lattice decides where the spots fall. The atoms inside the cell decide how bright each one is."
    },
    { "value": "fB := 1", "slider": { "min": 0, "max": 2 } },
    { "value": "C0 := (-5, -1)" },
    { "value": "L := 2" },
    { "value": "cell(p) := C0 + L * p" },
    { "value": "cell((xA, yA))", "display": { "point-color": "#1f77b4" } },
    { "value": "cell((xB, yB))", "display": { "point-color": "#e76f51" } },
    {
      "text": "There is one spot for each pair of whole numbers $(h, k)$. Atom $j$, at the fraction $(x_j, y_j)$ of the cell, scatters the X-rays with a strength $f_j$, about its number of electrons. Here $f_A = 1$ and $f_B$ is `fB`. Its wave reaches the spot with its phase advanced by $2\\pi(h x_j + k y_j)$, so the waves of one cell add up to the [structure factor](https://en.wikipedia.org/wiki/Structure_factor)\n\n$$F(h, k) = \\sum_j f_j\\, e^{2\\pi i (h x_j + k y_j)},$$\n\nand the intensity of the spot is $|F(h, k)|^2$. The waves of different cells are in step only in the directions of the grid, which is why the spots are sharp. This is Bragg's law in the form Laue gave it."
    },
    { "value": "atoms := [(xA, yA, 1), (xB, yB, fB)]" },
    {
      "value": "F(h, k) := sum(atoms[j][2] * exp(2 * pi * i * (h * atoms[j][0] + k * atoms[j][1])), j in 0..1)"
    },
    {
      "text": "The color of a spot is the phase of $F$ on a color wheel. An experiment cannot see it, because a detector counts photons and records only $|F|^2$. With two atoms,\n\n$$|F(h, k)|^2 = f_A^2 + f_B^2 + 2 f_A f_B \\cos 2\\pi\\big(h(x_B - x_A) + k(y_B - y_A)\\big),$$\n\nwhich depends only on the vector from one atom to the other. Drag both atoms by the same step, and every color changes while no spot changes size. This is the [phase problem](https://en.wikipedia.org/wiki/Phase_problem) of crystallography. With a few atoms, the vectors between them are enough to place them. With the thousands in a protein they are not, and the phases must come from elsewhere."
    },
    { "value": "D := (5.3, 0)" },
    { "value": "s := 0.6" },
    {
      "value": "{ D + s * (h, k) : h in -5..5, k in -5..5 }",
      "display": {
        "point-size": "24 * abs(F(h, k)) / (1 + fB)",
        "point-color": "colormap(normalize(arg(F(h, k)), -pi, pi), @cyclic)",
        "point-draggable": false,
        "point-line-width": 1,
        "point-line-color": "@foreground"
      }
    },
    {
      "value": "{ D + s * (h, k) : h in -5..5, k in -5..5 }",
      "display": { "point-size": 3, "point-color": "#8a8a8a", "point-draggable": false }
    },
    {
      "value": "tex('h', D + s * (5.5, 0))",
      "display": { "text-anchor": "left", "text-offset": [6, 0], "text-size": 24 }
    },
    {
      "value": "tex('k', D + s * (0, 5.5))",
      "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 24 }
    },
    {
      "value": "{ cell((u + xB, v + yB)) : u in -1..2, v in -1..2 }",
      "display": {
        "point-size": "4 + 8 * sqrt(fB)",
        "point-opacity": 1,
        "point-draggable": false,
        "point-color": "themeColor(1)",
        "omit": "x > C0[0] + 2 * L + 0.01 || y > C0[1] + 2 * L + 0.01"
      }
    },
    {
      "value": "{ cell((u + xA, v + yA)) : u in -1..2, v in -1..2 }",
      "display": {
        "point-size": 12,
        "point-opacity": 1,
        "point-draggable": false,
        "omit": "x > C0[0] + 2 * L + 0.01 || y > C0[1] + 2 * L + 0.01",
        "point-color": "themeColor(0)"
      }
    },
    {
      "value": "polygon(cell([(0, 0), (1, 0), (1, 1), (0, 1)]))",
      "display": {
        "polygon-fill-opacity": 0,
        "polygon-line-color": "@foreground",
        "polygon-line-width": 6
      }
    },
    {
      "value": "{ segment(cell((u, -1)), cell((u, 2))) : u in -1..2 }",
      "display": { "line-color": "@foreground", "line-width": 2, "line-opacity": 1 }
    },
    {
      "value": "{ segment(cell((-1, v)), cell((2, v))) : v in -1..2 }",
      "display": { "line-color": "@foreground", "line-width": 2, "line-opacity": 1 }
    },
    {
      "text": "With the orange atom at the center, its waves arrive half a cycle late for every spot with $h + k$ odd, and for equal atoms they cancel. Crystallographers use these missing spots to recognize a centered lattice. With different atoms in the same places, such as cesium and chlorine in CsCl, the spots return with intensity $(f_A - f_B)^2$. Try the orange atom at $(\\tfrac12, 0)$ from the blue one, and the columns with $h$ odd go out.\n\nSome materials give sharp spots with a symmetry that no lattice allows. They are [quasicrystals](/examples/quasicrystal-interference)."
    },
    { "value": "xA := 0", "slider": { "min": 0, "max": 1, "step": 0.05 } },
    { "value": "yA := 0", "slider": { "min": 0, "max": 1, "step": 0.05 } },
    { "value": "xB := 0.35", "slider": { "min": 0, "max": 1, "step": 0.05 } },
    { "value": "yB := 0.3", "slider": { "min": 0, "max": 1, "step": 0.05 } }
  ]
}
```
