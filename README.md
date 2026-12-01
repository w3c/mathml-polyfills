# MathML polyfills

[This repository](https://github.com/w3c/mathml-polyfills/) contains polyfills for features from the
[MathML specification](https://w3c.github.io/mathml/), relying only
on [MathML Core](https://w3c.github.io/mathml-core/) and other
web technologies natively implemented in browsers.
See discussion on [wiki](https://github.com/w3c/mathml-polyfills/wiki/MathML-Polyfill-Task-Force-Guidelines)

## Packages to use in your project

The set of polyfills, as referenced by [all-polyfills.js](all-polyfills.js) can be used as a simple script element
in HTML pages, as module for ES6 or as an NPM package.
See [README in rollup](rollup/).

## Demo

[demo.html](https://w3c.github.io/mathml-polyfills/demo.html) — type or paste MathML and see it rendered with all of the polyfills.

## Test pages

* [acid-test.html](https://w3c.github.io/mathml-polyfills/acid-test.html) — combined examples at the repository root for many polyfills (button to apply transforms)
* [bevelled/index.html](https://w3c.github.io/mathml-polyfills/bevelled/index.html) — `bevelled` attribute on `mfrac`
* [elem-math/index.html](https://w3c.github.io/mathml-polyfills/elem-math/index.html) — elementary math (`mstack`, `mlongdiv`, etc.)
* [href/index.html](https://w3c.github.io/mathml-polyfills/href/index.html) — `href` on MathML elements
* [linebreaking/index.html](https://w3c.github.io/mathml-polyfills/linebreaking/index.html) — forced and automatic linebreaks and indentation, combined with other polyfills (loads `all-polyfills.js`)
* [maction/index.html](https://w3c.github.io/mathml-polyfills/maction/index.html) — `maction` selection, toggle, and tooltip
* [malign/index.html](https://w3c.github.io/mathml-polyfills/malign/index.html) — `maligngroup` / `malignmark` alignment inside `mtable` (before / after transform)
* [mathvariant/index.html](https://w3c.github.io/mathml-polyfills/mathvariant/index.html) — `mathvariant` → Unicode math alphanumerics
* [menclose/index.html](https://w3c.github.io/mathml-polyfills/menclose/index.html) — `menclose` notations
* [mfenced/index.html](https://w3c.github.io/mathml-polyfills/mfenced/index.html) — `mfenced`
* [mtable/index.html](https://w3c.github.io/mathml-polyfills/mtable/index.html) — `mtable` presentation attributes and [`mlabeledtr`](https://w3c.github.io/mathml-polyfills/mtable/index.html#mlabeledtr)
* [ms/index.html](https://w3c.github.io/mathml-polyfills/ms/index.html) — `ms` quotes
* [mstyle/index.html](https://w3c.github.io/mathml-polyfills/mstyle/index.html) — MathML 3 `mstyle` attribute defaults on MathML Core (before / after transform)
* [namedspace/index.html](https://w3c.github.io/mathml-polyfills/namedspace/index.html) — named MathML spaces
* [scriptshift/index.html](https://w3c.github.io/mathml-polyfills/scriptshift/index.html) — `subscriptshift` / `superscriptshift` on `msub`, `msup`, `msubsup`
* [semantics/index.html](https://w3c.github.io/mathml-polyfills/semantics/index.html) — `semantics` presentation order

-----

[Source Repository](https://github.com/w3c/mathml-polyfills)

