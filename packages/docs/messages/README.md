# Message cases

Every message the library can give a person, with the smallest definition that gives it. `docs/messages.md` is the standard they are written to, and `test/messages.test.ts` checks them.

A case has the `code` the definition reports, the exact `message`, and `marks`, the text its range covers (absent when it has no range). `severity` is there when it is not `error`, and `limit` names the row of `LIMITS` when the code is `not-supported`. `fixes` has each fix's title and the definition after it. `"libraries": []` runs a case without the extended math library, and `also` lists the codes of other errors the definition has.

One file holds one area of the source: `parse.json` is the parser and the parse phase, `drawing.json` is what a cell draws, and `limits.json` is what cannot run yet.

To change a message, change its source and the case. A new code, or a new row of `LIMITS`, fails the test until it has a case.
