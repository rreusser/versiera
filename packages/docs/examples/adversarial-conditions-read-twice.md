---
tags: [adversarial, region, conditions]
order: 300
section: adversarial
draft: true
---

```json
{
  "view": {"x-range": [-3, 3], "y-range": [-2.2, 2.2]},
  "cells": [
    {"text": "# Inside an odd number of disks\n\nTwenty unit disks have their centers around the unit circle, and a point is filled when it lies in an odd number of them. Each condition says it of one disk more than the one before, *in the earlier count and not in this disk, or the other way around*, so each reads the one before twice."},
    {"value": "d20"},
    {
      "folder": "The 20 disks and the 20 conditions",
      "collapsed": true,
      "cells": [
        {"value": "s1 := (x - cos(2 * pi * 1 / 20))^2 + (y - sin(2 * pi * 1 / 20))^2 < 1"},
        {"value": "s2 := (x - cos(2 * pi * 2 / 20))^2 + (y - sin(2 * pi * 2 / 20))^2 < 1"},
        {"value": "s3 := (x - cos(2 * pi * 3 / 20))^2 + (y - sin(2 * pi * 3 / 20))^2 < 1"},
        {"value": "s4 := (x - cos(2 * pi * 4 / 20))^2 + (y - sin(2 * pi * 4 / 20))^2 < 1"},
        {"value": "s5 := (x - cos(2 * pi * 5 / 20))^2 + (y - sin(2 * pi * 5 / 20))^2 < 1"},
        {"value": "s6 := (x - cos(2 * pi * 6 / 20))^2 + (y - sin(2 * pi * 6 / 20))^2 < 1"},
        {"value": "s7 := (x - cos(2 * pi * 7 / 20))^2 + (y - sin(2 * pi * 7 / 20))^2 < 1"},
        {"value": "s8 := (x - cos(2 * pi * 8 / 20))^2 + (y - sin(2 * pi * 8 / 20))^2 < 1"},
        {"value": "s9 := (x - cos(2 * pi * 9 / 20))^2 + (y - sin(2 * pi * 9 / 20))^2 < 1"},
        {"value": "s10 := (x - cos(2 * pi * 10 / 20))^2 + (y - sin(2 * pi * 10 / 20))^2 < 1"},
        {"value": "s11 := (x - cos(2 * pi * 11 / 20))^2 + (y - sin(2 * pi * 11 / 20))^2 < 1"},
        {"value": "s12 := (x - cos(2 * pi * 12 / 20))^2 + (y - sin(2 * pi * 12 / 20))^2 < 1"},
        {"value": "s13 := (x - cos(2 * pi * 13 / 20))^2 + (y - sin(2 * pi * 13 / 20))^2 < 1"},
        {"value": "s14 := (x - cos(2 * pi * 14 / 20))^2 + (y - sin(2 * pi * 14 / 20))^2 < 1"},
        {"value": "s15 := (x - cos(2 * pi * 15 / 20))^2 + (y - sin(2 * pi * 15 / 20))^2 < 1"},
        {"value": "s16 := (x - cos(2 * pi * 16 / 20))^2 + (y - sin(2 * pi * 16 / 20))^2 < 1"},
        {"value": "s17 := (x - cos(2 * pi * 17 / 20))^2 + (y - sin(2 * pi * 17 / 20))^2 < 1"},
        {"value": "s18 := (x - cos(2 * pi * 18 / 20))^2 + (y - sin(2 * pi * 18 / 20))^2 < 1"},
        {"value": "s19 := (x - cos(2 * pi * 19 / 20))^2 + (y - sin(2 * pi * 19 / 20))^2 < 1"},
        {"value": "s20 := (x - cos(2 * pi * 20 / 20))^2 + (y - sin(2 * pi * 20 / 20))^2 < 1"},
        {"value": "d1 := s1"},
        {"value": "d2 := (d1 && !s2) || (!d1 && s2)"},
        {"value": "d3 := (d2 && !s3) || (!d2 && s3)"},
        {"value": "d4 := (d3 && !s4) || (!d3 && s4)"},
        {"value": "d5 := (d4 && !s5) || (!d4 && s5)"},
        {"value": "d6 := (d5 && !s6) || (!d5 && s6)"},
        {"value": "d7 := (d6 && !s7) || (!d6 && s7)"},
        {"value": "d8 := (d7 && !s8) || (!d7 && s8)"},
        {"value": "d9 := (d8 && !s9) || (!d8 && s9)"},
        {"value": "d10 := (d9 && !s10) || (!d9 && s10)"},
        {"value": "d11 := (d10 && !s11) || (!d10 && s11)"},
        {"value": "d12 := (d11 && !s12) || (!d11 && s12)"},
        {"value": "d13 := (d12 && !s13) || (!d12 && s13)"},
        {"value": "d14 := (d13 && !s14) || (!d13 && s14)"},
        {"value": "d15 := (d14 && !s15) || (!d14 && s15)"},
        {"value": "d16 := (d15 && !s16) || (!d15 && s16)"},
        {"value": "d17 := (d16 && !s17) || (!d16 && s17)"},
        {"value": "d18 := (d17 && !s18) || (!d17 && s18)"},
        {"value": "d19 := (d18 && !s19) || (!d18 && s19)"},
        {"value": "d20 := (d19 && !s20) || (!d19 && s20)"}
      ]
    },
    {"text": "**What went wrong.** A region is drawn from its distance to each edge, combined by one formula for the whole condition. That formula was written out afresh wherever a condition was read, so it doubled in length with each disk. Another program of this kind took 13 ms at 8 conditions, 94 ms at 12 and 1.4 s at 16. With the 20 here the text outgrew the longest string JavaScript can hold: the compiler stopped with an internal error after 42 seconds. A condition that is read more than once now has its distance worked out once and named, and this plot compiles in 22 ms."}
  ]
}
```
