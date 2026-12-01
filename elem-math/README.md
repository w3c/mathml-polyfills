# Elementary math polyfill (mstack, mlongdiv)

This polyfill draws the MathML [elementary math elements](https://w3c.github.io/mathml/#presm_elementary)
(`mstack`, `mlongdiv`, `msgroup`, `msrow`, `msline`, `mscarries` and `mscarry`), which MathML Core
doesn't include.

## Using it

Load it with the other polyfills through `all-polyfills.js` (or one of the bundles in `rollup/`),
which runs them on every `math` element when the page loads:

    <script type="module" src="all-polyfills.js"></script>

To use it on its own, import it and run the transforms yourself:

    <script type="module">
      import { _MathTransforms } from './common/math-transforms.js'
      import './elem-math/elemMath.js'
      window.addEventListener('DOMContentLoaded', () => {
        document.head.appendChild(_MathTransforms.getCSSStyleSheet())
        _MathTransforms.transform(document.body)
      })
    </script>

The pages need to be served over HTTP: browsers block module imports from `file://` URLs.

## How it works

Each stack is laid out as rows of columns (one digit per column), and drawn as a CSS grid of HTML
cells in a shadow root. Content that isn't a single token, such as an `msup` or `mfrac`, is drawn as
MathML in its own `math` element inside its cell.

The original MathML stays in the page for assistive technology such as MathCAT; only the drawing is
hidden from it (`aria-hidden`):

- When the stack is the whole `math`, the `math` is hidden visually but stays in the accessibility
  tree, and the drawing goes next to it: inline for inline math, a centered block for `display="block"`.
- When the stack shares its `math` with other content, the drawing goes in an `mtext` just before the
  stack, inside the math, and the stack is hidden visually.

The drawing uses the stack's font, size and color.

## What it supports

- `mstack` and `mlongdiv`: `stackalign`, `charalign`, `charspacing`, `align` (including a row number),
  and all ten `longdivstyle` values.
- `msgroup` `position` and `shift`, and `msrow` `position`.
- `msline` `length`, `position`, `mslinethickness`, `leftoverhang` and `rightoverhang`.
- `mscarries` and `mscarry` `location` (all eight), `crossout`, `position` and `scriptsizemultiplier`,
  with an `mscarry` inheriting `location` and `crossout` from its `mscarries`.
- `decimalcharacter` (and MathML 3's `decimalpoint`) from `mstyle` or `math`.
- Keyword values are matched case-insensitively, as MathML 4 requires.
- Without a `charspacing`, a stack with a carry at a corner of its digit (`ne`, `se`, `sw`, `nw`) uses
  `loose`, since carries take no width and would otherwise run into the next digit.

## Known limits

- An `mlongdiv` divisor or result taller than one row: only its first row is used.
- An underline in a row with a taller cell (a fraction, say) is lower under that cell.
- `align` is applied by measuring the drawing once it is in the page (and again when web fonts have
  loaded), so later changes in size aren't followed.
- An `mscarries` as the last child is drawn rather than treated as an error.

## Tests

[index.html](https://w3c.github.io/mathml-polyfills/elem-math/) is a large test page for checking by
eye; most cases say what they should look like. `stackalign-tests.html` checks the column layout for
`stackalign` and reports how many of its cases pass.
