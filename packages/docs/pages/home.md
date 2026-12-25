# Versiera

An experimental WebGPU graphing calculator that makes mathematics a joy to draw.

## Welcome!

This is an early preview of **Versiera**, an experimental, two-dimensional, WebGPU-powered graphing calculator for the web. It's designed to be fun and intuitive, preferring straightforward mathematical formulas over a scripting language. Almost everything in Versiera is an equation, so positions, colors, and sizes can be directly computed together. And interactions with points—even _computed_ points!—directly feed back into their inputs to create rich, interactive figures. As a result, it's easy and surprisingly powerful.

There are two big limitations: accuracy and the language. Regarding accuracy, colors and some plot types, including contour-rendered fields, are computed in 32-bit floating point precision on the GPU. This places tight constraints on precision, and 32-bit precision won't always be enough. I'm working on building CPU fallback for these cases, but it's an imperfect solution. As for the language, there's not much to the language, but some of the array semantics are still getting ironed out.

Can you trust Versiera to perform your mathematical computation robustly and accurately? It's worked quite well for the many examples I've thrown at it, but at the present time accuracy isn't something I can guarantee. This software is offered without warantee. I think it's useful and I know it's quite powerful, and for now that will have to be enough.

If this is interesting or useful, [let me know](https://bsky.app/profile/rreusser.bsky.social)! I plan to open source the library, but I'm trying to improve the performance, accuracy, and coherence first.

To begin, browse the [examples](/examples) or follow the guide to create
[your first plot](/guide/first-plot).
