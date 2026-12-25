# Literals and strings

Numbers, imaginary numbers, booleans and strings, with placeholders.

## Number {#number}

- **Form:** `2, 0.5, 1e-3, 3i`
- **In short:** decimal, imaginary, boolean

Numbers are decimal with an optional exponent; a number followed directly by `i` is imaginary, and `true` and `false` are booleans.

A trailing dot, `_` between digits and hex are not numbers. There is no complex literal: `1 + 2i` is a sum, which folds into one complex value.

```samples
source: y = 1e-3 * x
reads as: y = 0.001 * x
status: draws

source: w := 1 + 2i
reads as: w := 1 + 2i
status: defines

source: 1. + 2
status: error
error: `1.` needs a digit after the point
```

## String {#string}

- **Form:** `'text', "text"`
- **In short:** text in quotes

A string is text in single or double quotes and a value like any other; `text` and `tex` draw one.

A string ends only at its own quote, on the line it starts on. A backslash escapes three things: the string's quote (`'it\'s'`), a backslash and a dollar sign. Every other backslash is itself, so TeX reads as written: `tex('\frac{1}{2}', p)`.

```samples
source: "hello"
reads as: "hello"
status: not-drawn
note: A string alone has no drawing.

source: text('it\'s', (0, 1))
reads as: text("it's", (0, 1))
status: draws
note: A backslash escapes the quote: the label reads it's.
```

See also: [Label a point, a value or the plot](/guide/labels)

## Placeholder {#placeholder}

- **Form:** `'a = ${a}'`
- **In short:** a value shown in a string

`${e}` in a string shows the value of `e`, which may be any real or complex expression, or a tuple of them, shown as `(x, y)`, and follows its sliders.

In a set, each member gets its own value. The display property `digits` sets the significant digits of a drawn text, and [`format`](/language/literals?s=number-format) writes one number another way. Write `\${` for the characters themselves.

```samples
source: text('a = ${a}', (a, 1))
with: a := 1
reads as: text("a = ${a}", (a, 1))
status: draws
note: The text shows the value of `a`.

source: text('${x}', (0, 0))
reads as: text("${x}", (0, 0))
status: error
error: a point, a set or a drawing whose position reads the axes is not supported yet (a placeholder `${…}` reads x)
note: A placeholder has one value for the whole text.

source: text('a = ${a', (0, 0))
status: error
error: has no closing
```

Limits:

- A placeholder that reads the axes: use a set over a stepped parameter. ([Limits today](/language/limits?s=limit-field-of-points))

## Number format {#number-format}

- **Form:** `format(v, '.2f')`
- **In short:** a number as text, written your way

`format(v, s)` is the number `v` as a string, written as `s` says. Use it in a placeholder, or anywhere a string goes. `s` is a [d3-format](https://d3js.org/d3-format) specifier:

| `s`      | `format(1234.5, s)` |                                        |
| -------- | ------------------- | -------------------------------------- |
| `'.2f'`  | `1234.50`           | two decimals                           |
| `',.0f'` | `1,235`             | no decimals, with thousands            |
| `'.3g'`  | `1.23e+3`           | three significant digits               |
| `'.2e'`  | `1.23e+3`           | with an exponent                       |
| `'.0%'`  | `123450%`           | a percentage                           |
| `'+.1f'` | `+1234.5`           | always with its sign                   |
| `'9.1f'` | `···1234.5`         | at least nine characters, spaces first |
| `'.3~f'` | `1234.5`            | no trailing zeros                      |

In a tuple each number is written so, and in a complex number each part. `digits` does not change it.

```samples
source: text('L = ${format(L, '.3f')}', (0, 0))
with: L := 2
reads as: text("L = ${format(L, ".3f")}", (0, 0))
status: draws
note: The label reads L = 2.000.

source: text(format(1, '%3f'), (0, 0))
reads as: text(format(1, "%3f"), (0, 0))
status: error
error: '%3f' is not a number format
note: The precision comes first, after a point: `'.3f'`.
```

Limits:

- A format built or chosen when it runs: choose between the strings, `if(c, format(v, '.1f'), format(v, '.2f'))`. ([Limits today](/language/limits?s=limit-format-chosen))
- Comparing a string made with `format`, or reading it as a color: use the number. ([Limits today](/language/limits?s=limit-formatted-string-use))

See also: [Label a point, a value or the plot](/guide/labels)

## Joining and comparing strings {#string-operators}

- **Form:** `s + t, s == t`
- **In short:** join; compare as text

`s + t` joins two strings, and `==` and `!=` compare them as text; a placeholder holds the shortest text that reads back as its number.

Those are the only string operators: `'a' + 1` is an error (write `'a${1}'`), and strings have no order.

```samples
source: text("a" + "b", (0, 0))
reads as: text("a" + "b", (0, 0))
status: draws
note: Strings join with `+`.

source: '${1/3}' == '0.3333'
reads as: "${1 / 3}" == "0.3333"
status: not-drawn
note: False: the text of 1/3 is 0.3333333333333333. `digits` rounds only a drawn text.
```

```samples hidden
source: { circle((k, 0), 0.2) : k in 1..5, '${k}' == '${a}' }
with: a := 3
reads as: { circle((k, 0), 0.2) : k in 1..5, "${k}" == "${a}" }
status: draws

source: '${a}${a}' == '${a}${a}'
with: a := 1
reads as: "${a}${a}" == "${a}${a}"
status: not-drawn
```

Limits:

- Comparing strings whose placeholders touch by the index of a sum in a field: put text between them. ([Limits today](/language/limits?s=limit-string-compare-per-pixel))
