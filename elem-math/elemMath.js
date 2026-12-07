// @ts-check
/* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
/* vim: set ts=4 et sw=4 tw=80: */
/* See the file ../LICENSE.txt for the LICENSE of this file. */

/**
 * Elementary MathML polyfill (MathML 4, 3.6): {@link https://w3c.github.io/mathml/#presm_mstack mstack},
 * {@link https://w3c.github.io/mathml/#presm_mlongdiv mlongdiv}, and the `msgroup`, `msrow`, `msline`,
 * `mscarries` and `mscarry` elements inside them. None of them are in MathML Core.
 *
 * OVERVIEW
 *
 * {@link transformElemMath} is registered for `mstack` and `mlongdiv`. For each one it builds a
 * model of rows and columns ({@link ElemMath}), draws the model as a CSS grid of HTML cells in a
 * shadow root, and puts the drawing in the page next to the original MathML, which stays in the
 * page for assistive technology such as MathCAT. The steps, in order:
 *
 * 1. Attributes. {@link MathMLAttrs} collects the attributes inherited from the `mstyle` and `math`
 *    ancestors (decimalcharacter, charspacing, mathcolor, ...); an `mstyle` inside the stack adds
 *    its own for just its rows. Keyword values are lowercased before use (MathML 4 compares them
 *    case-insensitively).
 *
 * 2. Rows. {@link ElemMath#processChildren} / {@link ElemMath#processChild} turn each child into
 *    a {@link TableRow} of {@link TableCell}s, one cell per column:
 *    - An `mn` is split into one cell per character. An `msrow` is flattened: its `mn`s are split,
 *      and every other child is one cell. So a number written as one `mn` per digit (as MathCAT
 *      writes it) gives the same cells as one `mn`.
 *    - A child that is a token (or a wrapper around one token) becomes text. Anything else (`msup`,
 *      `mfrac`, ...) is copied into its own `math` element in the cell, because the grid is HTML
 *      and MathML is only laid out as math inside a `math` element.
 *    - `msgroup` recurses, adding its `position` to its children and `shift` more for each one.
 *
 * 3. The alignment point. Every row records `nRight`: how many of its cells are right of its
 *    alignment point. Every `stackalign` value is reduced to such a point
 *    ({@link ElemMath#alignmentNRight}), so lining rows up is the same for all of them:
 *    {@link ElemMath#processShifts} pads each row with empty cells on the left and right until
 *    the points line up. Hard parts:
 *    - `decimalpoint` (the default) uses the first decimal character in the row. A row without one
 *      has an implied point right of its first number, so a trailing operator ("456+") is right of
 *      the point while a leading one ("+456") is left of it; separate `mn`s before the point are
 *      all integer digits.
 *    - "." and "," (and the decimal character) are separators: they get no padding and are
 *      centered, and a column that holds only separators stays narrow
 *      ({@link ElemMath#shrinkSeparatorColumns}). The neighbor classes are set per column so
 *      every row's cells in a column have the same width.
 *    - `position` and `shift` are applied as padding: a positive value pads on the right, which
 *      moves the row left (toward the tens place); a negative one pads on the left and moves the
 *      alignment point too. A value that isn't a number counts as 0.
 *
 * 4. Carries. An `mscarries` row isn't drawn as a row: {@link ElemMath#add} merges each carry
 *    into the cell below it ({@link mergeCarry}), and crossouts wrap the digit they cross out
 *    ({@link addCrossouts}). Hard parts:
 *    - The carry rows are lined up against the row below them first, so a carry goes over the
 *      right digit for every `stackalign` value.
 *    - An `mscarry` takes `location` and `crossout` from its `mscarries` unless it has its own.
 *    - Carries take no width (MathML 4, 3.6.1.1). `n` and `s` carries are blocks above or below
 *      the digit; the other six locations are positioned with CSS against the digit, because the
 *      carry is a MathML element and Chrome lays one out as a block outside `math`. Since they take
 *      no width, a corner carry would run into the next digit, so without a `charspacing` a stack
 *      with one uses `loose` ({@link ElemMath#charSpacing}, which is only known after the rows
 *      are made).
 *    - Two `mscarries` in a row: the first is merged into the second (as if `location="n"`),
 *      which is then merged into the digits. The merged carry stays inline so the two still stack.
 *    - An empty cell under a carry gets a hidden "0", so the carry has a digit to sit beside.
 *    - An `mscarries` followed by an `msline` annotates the line, so it is drawn as a row of its
 *      own (carries written above the sum's line) and is not merged into the row after the line.
 *
 * 5. Lines. An `msline` underlines the row before it: the whole row for `length="0"`, or `length`
 *    cells placed as if they were a number with that many digits (so `position` and `stackalign`
 *    apply to it). The line is drawn as the top border of the cells of an empty spacer row that
 *    follows the underlined row, not as the bottom border of the underlined cells: the cells are
 *    aligned on their baselines, so a cell that goes lower than the rest of its row (an `mfrac`)
 *    would put its part of the line lower and break it. The top of the next grid row is below
 *    every cell. Lines that long division draws with no space after them get a spacer row of zero
 *    height. `leftoverhang` and `rightoverhang` are extra lines positioned against the end cells;
 *    when one sticks out past the first or last column, the grid is padded to make room. The
 *    color defaults to `currentColor`, so lines match the digits.
 *
 * 6. Long division. The children after the divisor and result are laid out as an `mstack` first;
 *    then {@link ElemMath#addOnLongDivParts} makes rows for the divisor and result and attaches
 *    them for the `longdivstyle`:
 *    - `lefttop` / `stackedleftlinetop`: the result is a new top row whose underline spans both
 *      the result and the dividend (they can differ in width, e.g. 15.1 over 101), and the divisor
 *      is put left of the dividend's row. `lefttop` draws its curved bracket in an extra cell
 *      after the divisor, plus a short line over that cell so the bracket meets the top line.
 *    - The `stacked...right` and `stackedleftleft` styles add a column of cells with a vertical
 *      rule; those cells count as right of the alignment point, so other rows don't shift.
 *    - The one-line styles (`left/\right`, `left)(right`, `:right=right`) put everything after
 *      the dividend in one cell ({@link trailingCell}) that spans to a flexible last column, so a
 *      long result doesn't widen the dividend's columns.
 *    Known limit: a divisor or result taller than one row uses only its first row.
 *
 * 7. Drawing. {@link ElemMath#expandMStackElement} makes the grid: one `max-content` column per
 *    cell, padding and alignment set inline on each cell (half the `charspacing` on each side),
 *    borders for lines, absolutely positioned elements for overhangs and the curved bracket. Each
 *    drawn cell is marked with the `id` of the MathML element it draws (`data-source-id`) and, for
 *    one digit of a number, which character it is (`data-nav-offset`), so a page can highlight
 *    what MathCAT is navigating ({@link setSourceId}).
 *
 * 8. Placement and accessibility ({@link transformElemMath}). The drawing's host is `aria-hidden`
 *    and takes the stack's font, size and color, and always lays out left to right (MathML 4 says
 *    elementary math does, even with `dir="rtl"`). The original MathML is never removed:
 *    - When the stack is the whole `math`, the `math` is hidden only visually (still in the
 *      accessibility tree, with clean markup for MathCAT) and the drawing goes next to it in a
 *      wrapper that takes the math's place: inline for inline math, so a sentence isn't broken,
 *      and a centered block for `display="block"`.
 *    - When the stack shares its `math` with other content, the drawing has to stay inside the
 *      math, and MathML Core only lays out HTML inside a token, so it goes in an `mtext` just
 *      before the stack, which is hidden visually.
 *
 * 9. Vertical alignment ({@link alignStack}). `align` picks which point of the stack (or of one
 *    of its rows) goes on the surrounding baseline; the default centers the stack. CSS can't say
 *    that, so the drawing is measured once it is in the page and moved with `vertical-align`, and
 *    measured again when web fonts have loaded. It isn't applied to a stack that is a whole
 *    `display="block"` math, which has no surrounding text to align with.
 *
 * @module elem-math/elemMath
 */

import { _MathTransforms, MATHML_NS, cloneElementWithShadowRoot } from '../common/math-transforms.js';

/** CSS for the grid container (`.elem-math`) and cells; concatenated into the global polyfill stylesheet. */
const ELEM_MATH_CSS = `
div.elem-math {
    display: inline-grid;
    grid-auto-flow: row;
    /* Use baseline so plain-digit cells line up with merged-carry cells whose digit sits below the carry. */
    align-items: baseline;
    grid-auto-columns: max-content;
    gap: 0;
}

.elem-math-cell {
    display: inline-block;
    /* IMPORTANT: do not set 'align-self: stretch' on every cell -- that overrides 'align-items: baseline'
       from the grid. Exception: cells that only draw a vertical rule (border-left/right) must stretch to
       the row height so the rule meets rows where neighbors use border-bottom (msline); otherwise the
       rule ends short by the border-bottom width. */
    position: relative;
    overflow: visible;
}

.elem-math-cell.elem-math-vrule-cell {
    align-self: stretch;
    box-sizing: border-box;
}

/* Empty rows added after underlines need explicit height (no content to give them one).
   Their cells' top borders draw the underlines. */
.elem-math-spacer {
    align-self: stretch;
    height: .5ex;
}
/* A spacer row that only draws a line (long division lines with no space after them). */
.elem-math-spacer.elem-math-line-only {
    height: 0;
}
/* A vertical rule continued through a spacer row fills the row, which the underlines' borders make taller. */
.elem-math-spacer.elem-math-vrule-cell {
    height: auto;
}

/* Curved bracket: absolutely positioned child so placement is relative to the cell box, not the grid item. */
.elem-math-cell .curved-line {
    position: absolute;
    top: 0;
    left: 0;
    width: 0.75em;
    border: 0.3ex solid;  /* match border bottom */
    transform: translate(0.48em, -0.15em);
    border-radius: 70%;
    clip-path: inset(0.1em 0 0 0.45em);
    box-sizing: border-box;
    margin-left: -0.85em;
    margin-right: 0.75em;
}

/* .precedes-separator / .separator / .follows-separator: horizontal padding set in JS (expandMStackElement). */

.carry {
    font-size: 60%;
    line-height: 90%;
    width: 1px;
    overflow: visible;
}

/* A digit with a carry beside it (location e, w, or a corner). The carry is positioned against the
   digit, so it takes no width (MathML 4, 3.6.1.1) and can overflow its column. */
.carry-beside {
    position: relative;
    display: inline-block;
}
.carry-beside > .carry {
    position: absolute;
    width: auto;
    line-height: 1;
    white-space: nowrap;
}
.carry-ne, .carry-e, .carry-se { left: 100%; }
.carry-nw, .carry-w, .carry-sw { right: 100%; }
.carry-ne, .carry-nw { bottom: 50%; }
.carry-se, .carry-sw { top: 50%; }
.carry-e, .carry-w { top: 50%; transform: translateY(-50%); }

/* msline leftoverhang / rightoverhang: the line continued past the first or last underlined cell.
   It is in a spacer cell, and bottom: 100% puts it where that cell's border-top is. */
.elem-math-overhang {
    position: absolute;
    bottom: 100%;
    height: 0;
}

.hidden-digit {
    visibility: hidden;
}

.crossout-horiz, .crossout-vert, .crossout-up, .crossout-down{
    position: relative;
    display: inline-block;
}
.crossout-horiz::before {
    content: '';
    border-bottom: .3ex solid currentColor;
    width: 140%;
    position: absolute;
    right: -20%;
    top: 40%;
}

.crossout-vert::before {
    content: '';
    border-left: .3ex solid currentColor;
    height: 100%;
    position: absolute;
    right: 35%;
    top: 0%;
}

.crossout-up::before {
    content: '';
    width: 100%;
    position: absolute;
    right: 0;
    top: 40%;
    border-bottom: .2em solid currentColor;
    transform: skewY(-60deg);
}

.crossout-down::after {
    content: '';
    width: 100%;
    position: absolute;
    right: 0;
    top: 40%;
    border-bottom: .2em solid currentColor;
    transform: skewY(60deg);
}
`;

/** `msline` / `mslinethickness="thin"` resolved length. */
const MSLINETHICKNESS_THIN = '.1ex';
/** Default `mslinethickness="medium"`. */
const MSLINETHICKNESS_MEDIUM = '.35ex';
/** `mslinethickness="thick"`. */
const MSLINETHICKNESS_THICK = '.65ex';

/** `charspacing="tight"` on `mstack` / `mlongdiv`. */
const MSTACK_TIGHT = '0em';
/** `charspacing="medium"` (default). */
const MSTACK_MEDIUM = '.2em';
/** `charspacing="loose"`. */
const MSTACK_LOOSE = '.4em';

/** `mslinethickness` keywords. Any other value is used as a CSS length. */
const MSLINETHICKNESS = new Map([
    ['thin', MSLINETHICKNESS_THIN],
    ['medium', MSLINETHICKNESS_MEDIUM],
    ['thick', MSLINETHICKNESS_THICK],
]);

/** `charspacing` keywords. Any other value is used as a CSS length. */
const CHARSPACING = new Map([
    ['tight', MSTACK_TIGHT],
    ['medium', MSTACK_MEDIUM],
    ['loose', MSTACK_LOOSE],
]);

/** The `longdivstyle` values. */
const LONGDIV_STYLES = [
    'lefttop', 'stackedrightright', 'mediumstackedrightright', 'shortstackedrightright', 'righttop',
    'left/\\right', 'left)(right', ':right=right', 'stackedleftleft', 'stackedleftlinetop',
];

const NON_BREAKING_SPACE = '\u00A0';
/** Hair space (U+200A); placeholder in padded / empty cells so columns and borders lay out consistently. */
const NO_SPACE = '\u200A';

/**
 * A CSS border value for a line, for example `.35ex solid black`.
 * @param {string} thickness
 * @param {string} color
 * @returns {string}
 */
function line(thickness, color) {
    return `${thickness} solid ${color}`;
}

/**
 * CSS for one border of a cell, for example `border-left: .35ex solid black;`.
 * @param {'top' | 'right' | 'bottom' | 'left'} side
 * @param {string} thickness
 * @param {string} color
 * @returns {string}
 */
function border(side, thickness, color) {
    return `border-${side}: ${line(thickness, color)};`;
}

/**
 * Inherited MathML attributes gathered from ancestor `mstyle` and `math` (first wins per name).
 */
class MathMLAttrs {
    /**
     * @param {Element} el - Starting node (`mstack`, `mlongdiv`, or `mstyle` when merging).
     * @param {Record<string, string>} [previousAttrs] - Copy-on-write base when `el` is `mstyle`.
     */
    constructor(el, previousAttrs) {
        this.attrs = {};
        if (!previousAttrs) {
            while (el && el.localName !== 'math') {
                if (el.localName === 'mstyle') {
                    this.addAttrs(el);
                }
                el = el.parentElement;
            }
            if (el && el.localName === 'math') {
                this.addAttrs(el);
            }
        } else {
            this.attrs = Object.assign({}, previousAttrs);
            if (el.localName === 'mstyle') {
                for (const attr of el.attributes) {
                    this.attrs[attr.name] = attr.value;
                }
            }
        }
    }

    /**
     * Records attributes from `el` only for names not already in `this.attrs`.
     * @param {Element} el
     */
    addAttrs(el) {
        for (const attr of el.attributes) {
            if (!Object.hasOwn(this.attrs, attr.name)) {
                this.attrs[attr.name] = attr.value;
            }
        }
    }

    /**
     * The value of `name` on `el`, else the inherited value, else `defaultVal`.
     * An inherited empty value counts as unset.
     * @param {Element} el
     * @param {string} name
     * @param {string} defaultVal
     * @returns {string}
     */
    getAttr(el, name, defaultVal) {
        if (el.hasAttribute(name)) {
            return el.getAttribute(name);
        }
        return this.attrs[name] || defaultVal;
    }
}

/**
 * Part of an `msline` that continues past the first or last cell it underlines.
 * @typedef {Object} Overhang
 * @property {'left' | 'right'} side
 * @property {string} length - CSS length (`leftoverhang` / `rightoverhang`).
 * @property {string} thickness - CSS border width.
 * @property {string} color
 */

/**
 * The overhangs of an `msline`: one for each side whose length isn't zero.
 * @param {string} left - `leftoverhang`.
 * @param {string} right - `rightoverhang`.
 * @param {string} thickness
 * @param {string} color
 * @returns {Overhang[]}
 */
function overhangs(left, right, thickness, color) {
    /** @type {Overhang[]} */
    const result = [];
    if (parseFloat(left)) result.push({ side: 'left', length: left, thickness, color });
    if (parseFloat(right)) result.push({ side: 'right', length: right, thickness, color });
    return result;
}

/** Metadata for one `mscarry` merged into a digit cell. */
class Carry {
    /**
     * @param {string} location - `mscarry` `location` (e.g. `n`, `nw`, `s`).
     * @param {string} crossout - `crossout` token(s).
     * @param {number} scriptsizemultiplier - Size of the carry relative to the digits (e.g. 0.6).
     */
    constructor(location, crossout, scriptsizemultiplier) {
        this.location = location;
        this.crossout = crossout;
        this.scriptsizemultiplier = scriptsizemultiplier;
    }
}

/**
 * One column cell in the internal grid (digit, padding, carry wrapper, etc.).
 */
class TableCell {
    /**
     * @param {string | Element} value - Digit string, or element for `mscarry`.
     * @param {string} [style=''] - Extra inline CSS for the rendered cell.
     * @param {Carry} [carry] - If set, `value` must be an `Element`.
     */
    constructor(value, style, carry) {
        if (carry) {
            if (typeof value !== 'object') {
                throw new Error("Elementary math mscarry isn't an 'object'");
            }
            this.data = document.createElement((carry.location === 'n' || carry.location === 's') ? 'div' : 'span');
            // Copy so the source mscarry stays in the light DOM for MathCAT.
            this.data.appendChild(isTokenLike(value) ? value.cloneNode(true) : mathCellContent(value));
            this.data.className = 'carry';
            this.data.style.fontSize = `${Math.round(100 * carry.scriptsizemultiplier)}%`;
            // The carry is drawn inside the cell of the digit it goes with, so it is marked on its own.
            setSourceId(this.data, value.id);
        } else if (typeof value === 'object') {
            this.data = value;      // MathML that isn't a token (see mathCellContent)
        } else {
            // `<none/>` in `msrow` yields `''`; empty text collapses line height and breaks row `border-bottom` alignment.
            this.data = document.createTextNode(value === '' ? NO_SPACE : value);
        }
        /** @type {Carry | undefined} */
        this.carry = carry;
        this.style = style || '';
        /** CSS for a vertical rule on the cell's left or right side. Kept apart from `style` so spacer rows can repeat it. */
        this.verticalRule = '';
        /**
         * A line under the cell, as a CSS border value ('' for none). It is drawn by the spacer row
         * after the cell's row (see {@link ElemMath#expandMStackElement}).
         */
        this.underline = '';
        /** Class names for the rendered cell (for example `separator`). */
        this.classes = new Set();
        /** Draw the curved bracket of `longdivstyle="lefttop"` in this cell. */
        this.curvedLine = false;
        /**
         * Set for a cell that draws a run of characters across the rest of its row without
         * setting those columns' widths (see {@link trailingCell}).
         * @type {TableCell[] | null}
         */
        this.inlineCells = null;
        /** @type {Overhang[]} Parts of an msline that stick out past this cell. */
        this.overhangs = [];
        /** `id` of the MathML element this cell draws ('' if none). See {@link setSourceId}. */
        this.sourceId = '';
        /** Which character of that element the cell draws (1 is the first), or 0 for all of it. */
        this.sourceOffset = 0;
    }

    /**
     * Records `el` as the MathML element that this cell draws.
     * @param {Element} el
     * @param {number} [offset=0] - The character of `el` that the cell draws (1 is the first), or 0 for all of it.
     * @returns {TableCell} this cell
     */
    drawing(el, offset = 0) {
        this.sourceId = el.id;
        this.sourceOffset = offset;
        return this;
    }

    /**
     * Draws a vertical rule (part of a long division bracket) on one side of the cell.
     * @param {'left' | 'right'} side
     * @param {string} color
     */
    addVerticalRule(side, color) {
        this.verticalRule += border(side, MSLINETHICKNESS_MEDIUM, color);
    }
}

/**
 * Marks a drawn element with the `id` of the MathML element it draws, as `data-source-id`, and,
 * when it draws one character of that element (a digit of a number), which one as `data-nav-offset`
 * (1 is the first). The drawing is in a shadow root and numbers are split into cells, so a page that
 * wants to show where a MathML element is (for example, to highlight it while navigating, which
 * MathCAT reports as an id and an offset) can't use the `id` itself: it looks for the elements whose
 * `data-source-id` is that `id` (or a descendant's `id`) and, for an offset, whose `data-nav-offset` matches.
 * @param {HTMLElement} el
 * @param {string} id - Nothing is set if this is ''.
 * @param {number} [offset=0] - Not set if this is 0.
 */
function setSourceId(el, id, offset = 0) {
    if (id) {
        el.dataset.sourceId = id;
        if (offset > 0) {
            el.dataset.navOffset = String(offset);
        }
    }
}

/**
 * `n` empty cells, for padding a row.
 * @param {number} n
 * @returns {TableCell[]}
 */
function emptyCells(n) {
    return Array.from({ length: n }, () => new TableCell(NO_SPACE));
}

/**
 * One row of {@link TableCell}s after `msgroup` / `position` shifts are applied.
 */
class TableRow {
    /**
     * @param {TableCell[]} cells - Cells left to right.
     * @param {number} [nRight=0] - Cells right of the row's alignment point (see {@link ElemMath#alignmentNRight}).
     * @param {number} [shift=0] - `msgroup`/`position` shift in columns. Positive pads on the right, so the
     *   row moves left; negative pads on the left and moves the alignment point with it, so the row moves right.
     */
    constructor(cells, nRight = 0, shift = 0) {
        if (shift > 0) {
            cells = this.padOnRight(cells, shift);
        } else if (shift < 0) {
            cells = this.padOnLeft(cells, -shift);
            nRight -= shift;
        }
        this.data = cells;
        this.nRight = nRight;
        this.shift = shift;
        /** A line under every cell of the row, as a CSS border value ('' for none). See {@link TableCell#underline}. */
        this.underline = '';
        /** Insert a spacer grid row after this one (e.g. after `msline` underline). */
        this.addSpacingAfterRow = false;
        /** @type {Overhang[]} Overhangs of a full-width underline; drawn at the row's first and last cells. */
        this.overhangs = [];
        /**
         * A full-width `msline` under this row, drawn by {@link ElemMath#drawStackUnderlines} once the
         * stack's columns are known.
         * @type {{thickness: string, color: string, overhangs: Overhang[]} | null}
         */
        this.stackUnderline = null;
    }

    /**
     * Records a full-width `msline` (no `length`) under this row. It spans the stack's columns, which
     * for an `mlongdiv` are only the dividend's, not the divisor's or the bracket's; those are added
     * later, so the line is drawn by {@link ElemMath#drawStackUnderlines} before then.
     * @param {string} thickness - CSS border width.
     * @param {string} color
     * @param {Overhang[]} lineOverhangs
     */
    addStackUnderline(thickness, color, lineOverhangs) {
        this.stackUnderline = { thickness, color, overhangs: lineOverhangs };
        this.addSpacingAfterRow = true;
    }

    /**
     * A line under every cell of this row.
     * @param {string} lineUnderThickness - CSS border width (e.g. `.35ex`).
     * @param {string} color - `mathcolor` / resolved color.
     * @param {Overhang[]} [lineOverhangs]
     */
    addUnderline(lineUnderThickness, color, lineOverhangs = []) {
        this.underline = line(lineUnderThickness, color);
        this.overhangs.push(...lineOverhangs);
        this.addSpacingAfterRow = true;
    }

    /**
     * Underline a run of cells (finite `msline length`).
     * The run ends `shift` cells left of the row's alignment point (a negative `shift` ends it right of the point).
     * The row is padded if the run goes past either end of it.
     * @param {number} shift - Column index offset (`msline` / `position`).
     * @param {number} length - Number of cells to underline.
     * @param {string} thickness - CSS border width.
     * @param {string} color - Border color.
     * @param {Overhang[]} [lineOverhangs]
     */
    addUnderlineToCells(shift, length, thickness, color, lineOverhangs = []) {
        const nLeftOfAlignPt = this.data.length - this.nRight;
        let right = nLeftOfAlignPt - shift;
        if (right < length) {
            this.data = this.padOnLeft(this.data, length - right);
            right = length;
        }
        if (right > this.data.length) {
            const nExtra = right - this.data.length;
            this.data = this.padOnRight(this.data, nExtra);
            this.nRight += nExtra;
        }

        for (let i = right - length; i < right; i++) {
            this.data[i].underline = line(thickness, color);
        }
        for (const overhang of lineOverhangs) {
            this.data[overhang.side === 'left' ? right - length : right - 1].overhangs.push(overhang);
        }
        this.addSpacingAfterRow = true;
    }

    /**
     * @param {TableCell[]} arr
     * @param {number} amount
     * @returns {TableCell[]}
     */
    padOnLeft(arr, amount) {
        return emptyCells(amount).concat(arr);
    }

    /**
     * @param {TableCell[]} arr
     * @param {number} amount
     * @returns {TableCell[]}
     */
    padOnRight(arr, amount) {
        return arr.concat(emptyCells(amount));
    }
}


/**
 * One cell that draws `cells` in a row, for what follows the dividend on the first line of the
 * one-line long division styles (`left/\right`, `left)(right`, `:right=right`). The cell spans
 * the rest of the grid row, including a flexible column at the end, and CSS grid gives the width
 * of an item that crosses a flexible column only to that column. So the columns under it are
 * sized by the rows below (a comma there stays narrow), and the flexible column grows only
 * when the run is wider than those columns.
 * @param {TableCell[]} cells
 * @returns {TableCell}
 */
function trailingCell(cells) {
    const cell = new TableCell(cells.map(c => c.data.textContent).join(''));
    cell.inlineCells = cells;
    return cell;
}

/** CSS class for each `crossout` value. */
const CROSSOUT_CLASSES = new Map([
    ['updiagonalstrike', 'crossout-up'],
    ['downdiagonalstrike', 'crossout-down'],
    ['verticalstrike', 'crossout-vert'],
    ['horizontalstrike', 'crossout-horiz'],
]);

/** The `location` values for a carry beside its digit rather than above (`n`) or below (`s`) it. */
const CARRY_BESIDE_LOCATIONS = new Set(['ne', 'e', 'se', 'sw', 'w', 'nw']);

/**
 * Wraps `cell`'s content in a span for each value in `crossouts`.
 * @param {TableCell} cell
 * @param {string} crossouts - Space-separated `crossout` values.
 */
function addCrossouts(cell, crossouts) {
    for (const crossout of crossouts.split(/\s+/)) {
        if (crossout === 'none' || crossout === '') {
            continue;
        }
        let className = CROSSOUT_CLASSES.get(crossout);
        if (!className) {
            console.warn(`Unknown mscarry crossout value '${crossout}'`);
            className = 'crossout-up';
        }
        const span = document.createElement('span');
        span.className = className;
        span.appendChild(cell.data);
        cell.data = span;
    }
}

/**
 * Whether `el` is drawn as text in a cell: a token, or an element (such as an `mscarry` or `mrow`)
 * around a single token. Anything else (`msup`, `mfrac`, ...) is drawn as MathML.
 * A wrapper with a `style` is drawn as MathML too: another polyfill may have drawn something with it
 * (the menclose polyfill turns `<menclose notation="bottom">` into an `mrow` with the line as a
 * background image), and MathML is only laid out as math inside a `math` element.
 * @param {Element} el
 * @returns {boolean}
 */
function isTokenLike(el) {
    return el.childElementCount === 0 ||
           (el.childElementCount === 1 && ['mscarry', 'mrow', 'mstyle'].includes(el.localName) &&
            !el.hasAttribute('style') && isTokenLike(el.children[0]));
}

/**
 * A copy of `el` in its own `math` element. The grid is HTML, and MathML is only laid out as math
 * inside a `math` element.
 * @param {Element} el
 * @returns {Element}
 */
function mathCellContent(el) {
    const math = document.createElementNS(MATHML_NS, 'math');
    math.appendChild(cloneElementWithShadowRoot(el));
    return math;
}

/**
 * Puts the carry from `carryCell` (the cell above, from an `mscarries` row) into `cell` next to its digit.
 * An empty cell gets a hidden 0 so the carry has a digit to sit beside.
 * @param {TableCell} cell
 * @param {TableCell} carryCell
 */
function mergeCarry(cell, carryCell) {
    let data = cell.data;
    if (data.textContent === NO_SPACE) {
        const span = document.createElement('span');
        span.appendChild(data);
        data.textContent = '0';
        span.className = 'hidden-digit';
        data = span;
    }
    if (cell.sourceId) {
        // The cell now also holds the carry, so mark just the digit as drawing the cell's MathML.
        const digit = document.createElement('span');
        digit.appendChild(data);
        setSourceId(digit, cell.sourceId, cell.sourceOffset);
        cell.sourceId = '';
        cell.sourceOffset = 0;
        data = digit;
    }
    const location = carryCell.carry.location;
    const merged = document.createElement('span');
    if (!cell.carry) {
        // An inline-table's baseline is its first line (the digit, above an 's' carry); an
        // inline-block's is its last (the digit, below an 'n' carry). A carry merged into another
        // carry (two mscarries in a row) stays inline, so the two still stack.
        merged.style.display = location === 's' ? 'inline-table' : 'inline-block';
    }
    merged.appendChild(data);
    const carry = /** @type {HTMLElement} */ (carryCell.data);
    if (location === 'n') {
        merged.prepend(carry);      // a div, so it is on its own line above the digit
    } else if (location === 's') {
        merged.appendChild(carry);  // a div, below the digit
    } else if (CARRY_BESIDE_LOCATIONS.has(location)) {
        // Positioned by CSS. Putting the carry in the line next to the digit doesn't work: the carry
        // is a MathML element, and outside a math element Chrome lays it out as a block.
        merged.className = 'carry-beside';
        carry.classList.add(`carry-${location}`);
        merged.appendChild(carry);
    } else {
        console.warn(`Unknown mscarry location '${location}'`);
    }
    cell.data = merged;
}

/**
 * Expands one `mstack` or `mlongdiv` into a grid DOM. Methods take and return {@link TableRow} arrays; only the grid
 * row of each row is kept on the instance (`gridRows`, for {@link alignStack}).
 */
class ElemMath {
    /**
     * @param {Element} mstackOrLongDiv - `mstack` or `mlongdiv` element.
     */
    constructor(mstackOrLongDiv) {
        this.stack = mstackOrLongDiv;
        this.attrs = new MathMLAttrs(mstackOrLongDiv);

        this.stackAlign = this.getKeyword(mstackOrLongDiv, 'stackalign', 'decimalpoint');
        if (!['left', 'center', 'right', 'decimalpoint'].includes(this.stackAlign)) {
            console.warn(`Unknown mstack stackalign attr value: "${this.stackAlign}"; using "decimalpoint"`);
            this.stackAlign = 'decimalpoint';
        }
        this.charAlign = this.getKeyword(mstackOrLongDiv, 'charalign', 'right');
        if (!['left', 'center', 'right'].includes(this.charAlign)) {
            console.warn(`Unknown mstack charalign attr value: "${this.charAlign}"; using "right"`);
            this.charAlign = 'right';
        }
        /** The `charspacing` value, or '' if none is given (see {@link ElemMath#charSpacing}). */
        this.charSpacingAttr = this.getKeyword(mstackOrLongDiv, 'charspacing', '');
        /** Set when a carry with content is at a corner of its digit (ne, se, sw, nw). */
        this.hasCornerCarry = false;

        this.longdivstyle = '';
        if (mstackOrLongDiv.localName === 'mlongdiv') {
            this.longdivstyle = this.getKeyword(mstackOrLongDiv, 'longdivstyle', 'lefttop');
            if (!LONGDIV_STYLES.includes(this.longdivstyle)) {
                console.warn(`Unknown mlongdiv longdivstyle attr value: "${this.longdivstyle}"; using "lefttop"`);
                this.longdivstyle = 'lefttop';
            }
        }

        /**
         * Decimal points and digit-group separators: ".", ",", and the stack's decimal character.
         * They are laid out alike: no padding, and centered in their column.
         */
        this.separators = new Set(['.', ',', this.decimalCharacter(mstackOrLongDiv)]);

        /** The grid row of each row of the stack, set by {@link ElemMath#expandMStackElement}. @type {number[]} */
        this.gridRows = [];
    }

    /**
     * The decimal point character for `el`: MathML 4's `decimalcharacter`, else MathML 3's
     * `decimalpoint`, else ".". Both are inherited from `mstyle` and `math`.
     * @param {Element} el
     * @returns {string}
     */
    decimalCharacter(el) {
        return this.getAttr(el, 'decimalcharacter', '') || this.getAttr(el, 'decimalpoint', '.');
    }

    /**
     * The cells for an `mn`, one per character, and how many of them are at or right of its decimal point.
     * @param {Element} mn
     * @returns {[TableCell[], number]}
     */
    numberCells(mn) {
        const chars = Array.from(mn.textContent.trim());
        const iDecimalPt = chars.indexOf(this.decimalCharacter(mn));
        return [chars.map((c, i) => new TableCell(c).drawing(mn, i + 1)), iDecimalPt < 0 ? 0 : chars.length - iDecimalPt];
    }

    /**
     * @param {Element} el
     * @param {string} name
     * @param {string} defaultVal
     * @returns {string}
     */
    getAttr(el, name, defaultVal) {
        return this.attrs.getAttr(el, name, defaultVal);
    }

    /**
     * The space between columns, as a CSS length. Without a `charspacing`, it is `medium`, or `loose`
     * when a carry is at a corner of its digit: carries take no width, so with less room a corner
     * carry runs into the next digit.
     * @returns {string}
     */
    charSpacing() {
        const value = this.charSpacingAttr || (this.hasCornerCarry ? 'loose' : 'medium');
        return CHARSPACING.get(value) ?? value;
    }

    /**
     * {@link ElemMath#getAttr} for an attribute whose values are keywords, which MathML 4 compares
     * ASCII case-insensitively (2.1.5.1), so they are trimmed and lowercased.
     * @param {Element} el
     * @param {string} name
     * @param {string} defaultVal
     * @returns {string}
     */
    getKeyword(el, name, defaultVal) {
        return this.getAttr(el, name, defaultVal).trim().replace(/[A-Z]/g, c => c.toLowerCase());
    }

    /**
     * The number of a row's cells that are right of its alignment point (`TableRow.nRight`).
     * Every `stackalign` value is handled as an alignment point inside each row, and
     * {@link ElemMath#processShifts} lines those points up:
     * - `decimalpoint`: the decimal point (or the implied one right of the first number) -- `nRightOfDecimalPt`
     * - `right`: right of the last cell
     * - `left`: left of the first cell
     * - `center`: right of the middle cell (for an even count, the cell right of the middle)
     * @param {number} nCells - Cells in the row before any `position`/`shift` padding.
     * @param {number} nRightOfDecimalPt - Cells from the decimal point (inclusive) to the end of the row.
     * @returns {number}
     */
    alignmentNRight(nCells, nRightOfDecimalPt) {
        switch (this.stackAlign) {
            case 'right':
                return 0;
            case 'left':
                return nCells;
            case 'center':
                return nCells === 0 ? 0 : nCells - (Math.floor(nCells / 2) + 1);
            default:
                return nRightOfDecimalPt;
        }
    }

    /**
     * A row with one empty cell, used where a layout needs a row that the MathML doesn't have.
     * @returns {TableRow}
     */
    emptyRow() {
        return new TableRow([new TableCell(NO_SPACE)], this.alignmentNRight(1, 0), 0);
    }

    /**
     * Appends `newRow`, or merges it into the previous row when that row is `mscarries`.
     * @param {TableRow[]} rows
     * @param {TableRow} newRow
     * @returns {void}
     */
    add(rows, newRow) {
        const previousRow = rows[rows.length - 1];

        // A carries row followed by an msline annotates the line, not the row after it: it is
        // drawn as a row of its own above the line instead of being merged into the next row.
        if (rows.length === 0 || previousRow.addSpacingAfterRow ||
            !previousRow.data.some(cell => cell.carry)) {
            rows.push(newRow);
            return;
        }

        if (this.stackAlign === 'left' || this.stackAlign === 'center') {
            // For "decimalpoint" and "right", the last carry is just left of the alignment point of the row below.
            // For "left" and "center", that point isn't at the right end of the row, so move the carries' point
            // so that their right end lines up with the row's right end. As for the other values, that is the
            // end of the row before its own `position` moved it.
            const nShiftedRight = newRow.shift < 0 ? -newRow.shift : 0;
            previousRow.nRight += newRow.nRight - nShiftedRight;
        }

        const extraToAddOnLeft = (newRow.data.length - newRow.nRight) - (previousRow.data.length - previousRow.nRight);
        if (extraToAddOnLeft !== 0) {
            if (extraToAddOnLeft < 0) {
                newRow.data = newRow.padOnLeft(newRow.data, -extraToAddOnLeft);
            } else {
                previousRow.data = previousRow.padOnLeft(previousRow.data, extraToAddOnLeft);
            }
        }

        const extraToAddOnRight = newRow.nRight - previousRow.nRight;
        if (extraToAddOnRight !== 0) {
            if (extraToAddOnRight < 0) {
                newRow.data = newRow.padOnRight(newRow.data, -extraToAddOnRight);
                newRow.nRight = previousRow.nRight;
            } else {
                previousRow.data = previousRow.padOnRight(previousRow.data, extraToAddOnRight);
                previousRow.nRight += extraToAddOnRight;
                newRow.nRight = previousRow.nRight;
            }
        }

        for (let i=0; i < newRow.data.length; i++) {
            const prevCell = previousRow.data[i];
            const cell = newRow.data[i];
            if (prevCell.carry) {
                addCrossouts(cell, prevCell.carry.crossout);
                mergeCarry(cell, prevCell);
            }
        }
        rows[rows.length - 1] = newRow;
    }

    /**
     * Flattens `msrow` / `mstyle` row content into cells.
     * `nRight` counts cells from the alignment point through the end of the row.
     * That point is the first decimal point. Sibling `mn`s before it are integer digits
     * (a number split into one `mn` per digit stays left of the point). With no decimal
     * point, only content after the number — a trailing operator, for example — is on the right.
     * @param {Element} msrow
     * @returns {[TableCell[], number]} Cells and `nRight` when `stackalign === 'decimalpoint'`.
     */
    processMsrow(msrow) {
        let foundNumber = false;
        // After this, every later cell is at or to the right of the alignment point.
        let pastAlignPoint = false;
        let nDigitsRightOfDecimalPt = 0;
        /** @type {TableCell[]} */
        let cells = [];
        for (let i=0; i<msrow.children.length; i++) {
            const child = msrow.children[i];
            if (child.localName === 'mn') {
                const [numberCells, nAtOrRightOfDecimalPt] = this.numberCells(child);
                cells = cells.concat(numberCells);
                if (pastAlignPoint) {
                    nDigitsRightOfDecimalPt += numberCells.length;
                } else if (nAtOrRightOfDecimalPt > 0) {
                    nDigitsRightOfDecimalPt += nAtOrRightOfDecimalPt;
                    pastAlignPoint = true;
                }
                foundNumber = true;
            } else {
                // everything should be in one column.
                let text = child.textContent.trim();
                if (text === '-') {
                    text = '\u2212';  // use proper minus sign
                }
                cells.push( new TableCell(isTokenLike(child) ? text : mathCellContent(child)).drawing(child) );
                // A decimal token, or anything after the number (such as "+"), starts the right side.
                // Leading operators and `<none/>` stay to the left.
                if (pastAlignPoint || foundNumber || text === this.decimalCharacter(child)) {
                    nDigitsRightOfDecimalPt += 1;
                    pastAlignPoint = true;
                }
            }
        }
        return [cells, this.alignmentNRight(cells.length, nDigitsRightOfDecimalPt)];
    }

    /**
     * @param {Element} row - `mscarries` element.
     * @param {string} location - Default `mscarry` `location`.
     * @param {string} crossout - Default `mscarry` `crossout`.
     * @param {number} scriptsizemultiplier - Size of the carries relative to the digits (e.g. 0.6).
     * @returns {TableCell[]}
     */
    processMscarries(row, location, crossout, scriptsizemultiplier) {
        const cells = [];
        let child = row.children[0];
        while (child) {
            const nextChild = child.nextElementSibling;
            let cellLocation = location;
            let cellCrossout = crossout;
            if (child.localName === 'mscarry') {
                // An mscarry's own location and crossout override the ones it inherits from its
                // mscarries (which already include any from an mstyle).
                if (child.hasAttribute('location')) {
                    cellLocation = this.getKeyword(child, 'location', location);
                }
                if (child.hasAttribute('crossout')) {
                    cellCrossout = this.getKeyword(child, 'crossout', crossout);
                }
            }
            if (['ne', 'se', 'sw', 'nw'].includes(cellLocation) && child.textContent.trim() !== '') {
                this.hasCornerCarry = true;
            }
            cells.push( new TableCell(child, '', new Carry(cellLocation, cellCrossout, scriptsizemultiplier)) );
            child = nextChild;
        }
        return cells;
    }

    /**
     * Adds the rows for `node`'s children to `rows`, starting at `firstChild`. Each child is
     * shifted `rowShift` more columns than the one before it (an `msgroup`'s `shift`).
     * @param {Element} node - `mstack`, `mlongdiv`, or `msgroup`.
     * @param {TableRow[]} rows - Changed in place.
     * @param {number} position - Base column offset from ancestor `msgroup`s.
     * @param {number} [rowShift=0] - Per-`msgroup` `shift`.
     * @param {number} [firstChild=0] - Index of the first child to process.
     */
    processChildren(node, rows, position, rowShift, firstChild = 0) {
        rowShift = rowShift || 0;     // also turns NaN from a bad shift attribute into 0

        for (let i = firstChild; i < node.children.length; i++) {
            this.processChild(node.children[i], rows, position);
            position += rowShift;
        }
    }

    /**
     * Adds the rows for `child` to `rows`.
     * @param {Element} child
     * @param {TableRow[]} rows - Changed in place.
     * @param {number} position
     */
    processChild(child, rows, position) {
        // A `position` (or msline `length`) that isn't a number counts as 0.
        const shift = position + (parseInt(this.getAttr(child, 'position', '0')) || 0);
        switch (child.localName) {
            case 'mn': {
                const [cells, nAtOrRightOfDecimalPt] = this.numberCells(child);
                this.add(rows, new TableRow(cells, this.alignmentNRight(cells.length, nAtOrRightOfDecimalPt), shift) );
                break;
            }

            case 'msgroup':
                this.processChildren(child, rows, shift, parseInt(this.getAttr(child, 'shift', '0')));
                break;

            case 'msline': {
                const length = parseInt(this.getAttr(child, 'length', '0')) || 0;
                const thicknessAttr = this.getKeyword(child, 'mslinethickness', 'medium');
                const thickness = MSLINETHICKNESS.get(thicknessAttr) ?? thicknessAttr;

                if (rows.length === 0) {
                    this.add(rows, new TableRow([]) );
                }
                const previousRow = rows[rows.length-1];
                // currentColor is the stack's color, which includes CSS and a mathcolor on the math.
                const mathcolor = this.getAttr(child, 'mathcolor', 'currentColor');
                const lineOverhangs = overhangs(this.getAttr(child, 'leftoverhang', '0').trim(),
                                                this.getAttr(child, 'rightoverhang', '0').trim(), thickness, mathcolor);
                if (length === 0) {
                    previousRow.addStackUnderline(thickness, mathcolor, lineOverhangs);
                } else {
                    // The line is placed as if it were a number with `length` digits, so it has
                    // the same alignment point a row of `length` cells would have.
                    previousRow.addUnderlineToCells(shift - this.alignmentNRight(length, 0), length, thickness, mathcolor, lineOverhangs);
                }
                break;
            }

            case 'mscarries': {
                const location = this.getKeyword(child, 'location', 'n');
                const crossout = this.getKeyword(child, 'crossout', 'none');
                const scriptsizemultiplier = parseFloat(this.getAttr(child, 'scriptsizemultiplier', '0.6'));
                this.add(rows, new TableRow(this.processMscarries(child, location, crossout, scriptsizemultiplier), 0, shift));
                break;
            }

            case 'mstyle': {
                const oldAttrs = this.attrs;
                this.attrs = new MathMLAttrs(child, oldAttrs.attrs);
                if (child.children.length === 1 && child.children[0].localName === 'msline') {
                    // The schema doesn't allow mstyle around msline, but it is the natural way to
                    // change an msline's mathcolor, so it is supported.
                    this.processChild(child.children[0], rows, shift);
                } else {
                    const [cells, nRight] = this.processMsrow(child);
                    this.add(rows, new TableRow(cells, nRight, shift));
                }
                // The mstyle's attributes apply only inside it, not to the rows after it.
                this.attrs = oldAttrs;
                break;
            }

            default: {
                let cells;
                let nRight;
                if (child.localName === 'msrow') {
                    [cells, nRight] = this.processMsrow(child);
                } else {
                    cells = [new TableCell(isTokenLike(child) ? child.textContent.trim() : mathCellContent(child)).drawing(child)];
                    nRight = this.alignmentNRight(1, 0);
                }
                this.add(rows, new TableRow(cells, nRight, shift));
                break;
            }
        }
    }

    /**
     * Pads every row to a common width so that the rows' alignment points line up.
     * Each row's alignment point comes from `stackalign` (see {@link ElemMath#alignmentNRight}),
     * so this works the same way for every `stackalign` value.
     * @param {TableRow[]} rows - Changed in place.
     */
    processShifts(rows) {
        let maxLeftOfAlignPt = 0;
        let maxRightOfAlignPt = 0;

        for (const row of rows) {
            maxLeftOfAlignPt = Math.max(maxLeftOfAlignPt, row.data.length - row.nRight);
            maxRightOfAlignPt = Math.max(maxRightOfAlignPt, row.nRight);
        }

        for (const row of rows) {
            row.data = row.padOnLeft(row.data, maxLeftOfAlignPt - (row.data.length - row.nRight));
            row.data = row.padOnRight(row.data, maxRightOfAlignPt - row.nRight);
            row.nRight = maxRightOfAlignPt;
        }
    }

    /**
     * Draws the full-width `msline`s ({@link TableRow#addStackUnderline}) under every cell their rows
     * have now. Called once the stack's rows are lined up and before an `mlongdiv`'s divisor and
     * result are attached, so the lines cover the stack's columns and no others.
     * @param {TableRow[]} rows
     */
    drawStackUnderlines(rows) {
        for (const row of rows) {
            const stackLine = row.stackUnderline;
            if (!stackLine || row.data.length === 0) {
                continue;
            }
            for (const cell of row.data) {
                cell.underline = line(stackLine.thickness, stackLine.color);
            }
            for (const overhang of stackLine.overhangs) {
                row.data[overhang.side === 'left' ? 0 : row.data.length - 1].overhangs.push(overhang);
            }
            row.stackUnderline = null;
        }
    }

    /**
     * The rows for one child on its own (an `mlongdiv` divisor or result), or one empty row if there is no child.
     * @param {Element | null} child
     * @returns {TableRow[]}
     */
    rowsFor(child) {
        /** @type {TableRow[]} */
        const rows = [];
        if (child) {
            this.processChild(child, rows, 0);
        } else {
            rows.push(this.emptyRow());
        }
        return rows;
    }

    /**
     * Merges `mlongdiv` divisor/result rows and delimiters per `longdivstyle`.
     * @param {Element | null} divisor - First child of `mlongdiv` (may be null).
     * @param {Element | null} result - Second child.
     * @param {TableRow[]} stackRows - Main stack body (from child 2 onward); its rows are changed.
     * @returns {TableRow[]} The rows to draw. For some styles this is a new array that also holds the result row.
     */
    addOnLongDivParts(divisor, result, stackRows) {
        /**
         * @param {TableRow} row
         * @returns {number} Count of trailing `NO_SPACE` cells from the right.
         */
        function countPaddingOnRight(row) {
            for (let i = row.data.length-1; i>=0; i--) {
                const cell = row.data[i];
                if (cell.data.textContent !== NO_SPACE) {
                    return row.data.length - 1 - i;
                }
            }
            return row.data.length;
        }
        /**
         * @param {TableRow} row
         * @param {number} nKeep - Trailing empty cells to retain.
         * @returns {TableRow}
         */
        function removePaddingOnRight(row, nKeep) {
            let nDeletedRight = 0;

            for (let i = row.data.length-1; i>=0; i--) {
                const cell = row.data[i];
                if (cell.data.textContent !== NO_SPACE) {
                    break;
                }
                if (nKeep > 0) {
                    nKeep--;
                } else {
                    row.data.pop();
                    nDeletedRight++;
                }
            }

            row.data.push(...emptyCells(nKeep));

            row.nRight -= nDeletedRight - nKeep;
            return row;
        }

        const mathcolor = this.getAttr(this.stack, 'mathcolor', 'currentColor');

        if (stackRows.length == 0) {
            stackRows.push( this.emptyRow() );
        }

        // TODO: a divisor or result taller than one row isn't supported; only its first row is used.
        const divisorRows = this.rowsFor(divisor);
        const divisorRow = divisorRows[0];
        let iLastDivisorDigit = divisorRow.data.length-1;

        const resultRows = this.rowsFor(result);
        const resultRow = resultRows[0];

        switch (this.longdivstyle) {
            case 'left/\\right':
            case 'left)(right': {
                // Easy case -- everything goes on first line
                const leftDelim = new TableCell( this.longdivstyle === 'left/\\right' ? '/' : ')' );
                const rightDelim = new TableCell( this.longdivstyle === 'left/\\right' ? '\\' : '(' );
                stackRows[0].data = divisorRow.data.concat(
                    [leftDelim],
                    removePaddingOnRight(stackRows[0], 0).data,
                    [trailingCell([rightDelim].concat(resultRow.data))]);
                stackRows[0].nRight += 1;
                break;
            }

            case ':right=right': {
                // Easy case -- everything goes on first line
                stackRows[0].data = removePaddingOnRight(stackRows[0], 0).data.concat(
                    [trailingCell([new TableCell(':')].concat(divisorRow.data, [new TableCell('=')], resultRow.data))]);
                stackRows[0].nRight += 1;
                break;
            }

            case 'stackedrightright':
            case 'mediumstackedrightright':
            case 'shortstackedrightright': {
                // mstack on left, vertical line down right side of mstack; divisor to the right of that, horizontal line, then result underneath
                // need to assure there are at least two rows in the stack (already made sure there is one)
                if (stackRows.length == 1) {
                    stackRows.push( this.emptyRow() );
                    this.processShifts(stackRows);
                }

                if (this.longdivstyle !== 'stackedrightright') {
                    const nLine1Padding = countPaddingOnRight(stackRows[0]);
                    const nLine2Padding = countPaddingOnRight(stackRows[1]);
                    const nRemove = Math.min(nLine1Padding, nLine2Padding);
                    stackRows[0] = removePaddingOnRight(stackRows[0], nLine1Padding - nRemove);
                    stackRows[1] = removePaddingOnRight(stackRows[1], nLine2Padding - nRemove);
                }
                const verticalLineLength = this.longdivstyle === 'shortstackedrightright' ? 1 :
                                           this.longdivstyle === 'mediumstackedrightright' ? 2 : stackRows.length;
                // Rows 0 and 1 (which get the divisor and result) and every row the line runs down get
                // a cell for the line's column. It is right of the row's alignment point; if it were
                // counted on the left, processShifts would shift every other row one column right.
                for (let i = 0; i < Math.max(verticalLineLength, 2); i++) {
                    const newCell = new TableCell(NO_SPACE);
                    if (i < verticalLineLength) {
                        newCell.addVerticalRule('right', mathcolor);
                    }
                    stackRows[i].data.push(newCell);
                    stackRows[i].nRight += 1;
                }

                // Add some padding on the left to the divisor and result to separate them from the line.
                // Only for stackedrightright: in the other styles the divisor and result share columns with
                // the stack, so the padding would widen those columns too. TODO: column spans might avoid that.
                if (this.longdivstyle === 'stackedrightright') {
                    divisorRow.data[0].style += 'padding-left: 0.5em;';
                    resultRow.data[0].style += 'padding-left: 0.5em;';
                }

                const nCellsLargerResultThanDivisor = resultRow.data.length - divisorRow.data.length;
                if (nCellsLargerResultThanDivisor > 0) {
                    divisorRow.data = divisorRow.padOnRight(divisorRow.data, nCellsLargerResultThanDivisor);
                }
                divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                divisorRow.addSpacingAfterRow = false;
                stackRows[0].data = stackRows[0].data.concat(divisorRow.data);
                stackRows[0].nRight += divisorRow.data.length;

                stackRows[1].data = stackRows[1].data.concat(resultRow.data);
                stackRows[1].nRight += resultRow.data.length;
                break;
            }

            case 'stackedleftleft': {
                // mstack on right, vertical line down left side of mstack; divisor to the left of that, horizontal line, then result underneath
                // we need at least two stack elements for this layout
                if (stackRows.length == 1) {
                    stackRows.push( this.emptyRow() );
                    this.processShifts(stackRows);
                }

                // First, add a row of padding on left and put a line down the right side of them
                for (let i = 0; i < stackRows.length; i++) {
                    const newCell = new TableCell('');
                    newCell.addVerticalRule('left', mathcolor);
                    stackRows[i].data.unshift(newCell);
                }

                divisorRow.data[divisorRow.data.length-1].style += 'padding-right: 0.5em;';
                resultRow.data[resultRow.data.length-1].style += 'padding-right: 0.5em;';

                const nCellsLargerResultThanDivisor = resultRow.data.length - divisorRow.data.length;
                if (nCellsLargerResultThanDivisor > 0) {
                    divisorRow.data = divisorRow.padOnLeft(divisorRow.data, nCellsLargerResultThanDivisor);
                }
                divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                divisorRow.addSpacingAfterRow = false;
                stackRows[0].data = divisorRow.data.concat(stackRows[0].data);

                stackRows[1].data = resultRow.data.concat(stackRows[1].data);
                break;
            }

            case 'righttop': {
                resultRow.addUnderline(MSLINETHICKNESS_MEDIUM, mathcolor);
                resultRow.addSpacingAfterRow = false;
                stackRows = resultRows.concat(stackRows);
                this.processShifts(stackRows);

                divisorRow.data[0].addVerticalRule('left', mathcolor);
                divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                stackRows[1].data = stackRows[1].data.concat(divisorRow.data);
                stackRows[1].nRight += divisorRow.data.length;
                break;
            }

            case 'lefttop':
            case 'stackedleftlinetop': {
                // left top -- divisor to left of stack, result new row on top (part of stack and underlined)
                // First, put the result on top with a line underneath.
                // The line spans the result and the stack (whose rows processShifts already lined up).
                const nLineLeft = Math.max(resultRow.data.length - resultRow.nRight, stackRows[0].data.length - stackRows[0].nRight);
                const nLineRight = Math.max(resultRow.nRight, stackRows[0].nRight);
                resultRow.addUnderlineToCells(-nLineRight, nLineLeft + nLineRight, MSLINETHICKNESS_MEDIUM, mathcolor);
                resultRow.addSpacingAfterRow = false;
                stackRows = resultRows.concat(stackRows);
                this.processShifts(stackRows);

                if (this.longdivstyle === 'stackedleftlinetop') {
                    divisorRow.data[divisorRow.data.length-1].addVerticalRule('right', mathcolor);
                    divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                } else {
                    divisorRow.data = divisorRow.padOnRight(divisorRow.data, 1);
                    iLastDivisorDigit += 1;

                    divisorRow.data[iLastDivisorDigit].curvedLine = true;
                    divisorRow.data[iLastDivisorDigit].style = '';
                }
                stackRows[1].data = divisorRow.data.concat(stackRows[1].data);
                break;
            }
        }
        this.processShifts(stackRows);
        if (this.longdivstyle === 'lefttop') {
            stackRows[0].data[iLastDivisorDigit].underline = line(MSLINETHICKNESS_MEDIUM, mathcolor);
        }
        return stackRows;
    }


    /**
     * Marks commas and decimal points (class `separator`) and the cells next to them
     * (`precedes-separator`, `follows-separator`) so {@link ElemMath#expandMStackElement} can
     * drop the padding between them. A column that holds only separators and blank cells is a
     * separator column, and all its cells are marked. The neighbor classes apply to whole
     * columns, so a column has the same width in every row.
     * @param {TableRow[]} stackRows
     */
    shrinkSeparatorColumns(stackRows) {
        /** @param {string} text */
        const isSeparator = (text) => this.separators.has(text);

        /** Columns whose cells precede or follow a separator. */
        const precedes = new Set();
        const follows = new Set();
        for (const row of stackRows) {
            row.data.forEach((cell, i) => {
                if (isSeparator(cell.data.textContent)) {
                    cell.classes.add('separator');
                    if (i > 0) {
                        precedes.add(i - 1);
                    }
                    if (i + 1 < row.data.length) {
                        follows.add(i + 1);
                    }
                }
            });
        }

        const nColumns = Math.max(0, ...stackRows.map(row => row.data.length));
        for (let i = 0; i < nColumns; i++) {
            // A trailing cell (see trailingCell) doesn't set column widths, so it doesn't count here.
            const texts = stackRows.filter(row => i < row.data.length && !row.data[i].inlineCells)
                .map(row => row.data[i].data.textContent);
            if (texts.some(isSeparator) && texts.every(text => isSeparator(text) || text === NO_SPACE)) {
                stackRows.forEach(row => row.data[i]?.classes.add('separator'));
                if (i > 0) {
                    precedes.add(i - 1);
                }
            }
        }

        for (const [columns, className] of [[precedes, 'precedes-separator'], [follows, 'follows-separator']]) {
            for (const i of columns) {
                stackRows.forEach(row => row.data[i]?.classes.add(className));
            }
        }
    }

    /**
     * Serializes the laid-out {@link TableRow} model into a grid container (HTML `div.elem-math`) and cell `div`s.
     * @param {Element} el - `mstack` or `mlongdiv`.
     * @returns {HTMLDivElement} Root element with class `elem-math`.
     */
    expandMStackElement(el) {
        // Each cell gets half the character spacing on each side. A function, because the spacing can
        // depend on the carries, which are known only once the rows are made.
        const charSpacing = () => `calc(${this.charSpacing()} / 2)`;

        /**
         * Padding and alignment for a cell. Separators get no horizontal padding, and neither do the
         * sides of their neighbors that face them. This is set inline (not in the stylesheet) so the
         * cascade in the shadow root can't drop it.
         * @param {TableCell} cell
         * @returns {string}
         */
        const cellBoxStyle = (cell) => {
            if (cell.curvedLine) {
                return 'padding-top: .1ex; padding-right: 0; padding-bottom: 0; padding-left: 0;';
            }
            if (cell.inlineCells) {
                return 'padding: 0;';     // the boxes inside it have the padding
            }
            const isSeparator = cell.classes.has('separator');
            const pl = isSeparator || cell.classes.has('follows-separator') ? '0' : charSpacing();
            const pr = isSeparator || cell.classes.has('precedes-separator') ? '0' : charSpacing();
            const textAlign = this.separators.has(cell.data.textContent) ? 'center' : this.charAlign;
            return `padding-top: .1ex; padding-right: ${pr}; padding-bottom: 0; padding-left: ${pl}; text-align: ${textAlign};`;
        };

        /**
         * The boxes for a trailing cell's characters (see {@link trailingCell}): one per character,
         * padded like the grid's cells, with separators kept tight.
         * @param {TableCell[]} cells
         * @returns {HTMLDivElement[]}
         */
        const inlineBoxes = (cells) => {
            cells.forEach((cell, i) => {
                if (this.separators.has(cell.data.textContent)) {
                    cell.classes.add('separator');
                    cells[i - 1]?.classes.add('precedes-separator');
                    cells[i + 1]?.classes.add('follows-separator');
                }
            });
            return cells.map(cell => {
                const box = document.createElement('div');
                box.className = 'elem-math-cell';
                box.setAttribute('style', `${cellBoxStyle(cell)}${cell.style}`);
                setSourceId(box, cell.sourceId, cell.sourceOffset);
                box.appendChild(cell.data);
                return box;
            });
        };

        /** @type {TableRow[]} */
        let stackRows = [];
        const isLongDiv = el.localName === 'mlongdiv';
        // mlongdiv's first two children are the divisor and the result; addOnLongDivParts places them.
        this.processChildren(el, stackRows, 0, 0, isLongDiv ? 2 : 0);
        this.processShifts(stackRows);
        this.drawStackUnderlines(stackRows);
        if (isLongDiv) {
            stackRows = this.addOnLongDivParts(el.children[0], el.children[1], stackRows);
        }

        if (stackRows.length > 0) {
            stackRows[stackRows.length-1].addSpacingAfterRow = false;
        }

        this.shrinkSeparatorColumns(stackRows);

        const gridRoot = document.createElement('div');
        gridRoot.setAttribute('class', 'elem-math');

        const maxColumns = stackRows.reduce((max, row) => Math.max(max, row.data.length), 0);
        if (maxColumns > 0) {
            // A trailing cell spans into an extra flexible column (see trailingCell).
            const hasTrailingCell = stackRows.some(row => row.data.some(cell => cell.inlineCells));
            gridRoot.style.gridTemplateColumns = `repeat(${maxColumns}, max-content)${hasTrailingCell ? ' minmax(0, 1fr)' : ''}`;
        }

        // Overhangs that stick out past the first or last column; the grid is padded to make room.
        const outerOverhangs = { left: ['0px'], right: ['0px'] };

        let rowIndex = 1;
        for (const row of stackRows) {
            this.gridRows.push(rowIndex);
            for (let colIndex = 0; colIndex < row.data.length; colIndex++) {
                const cellData = row.data[colIndex];
                const htmlCell = document.createElement('div');
                htmlCell.className = 'elem-math-cell';
                if (cellData.verticalRule) {
                    htmlCell.classList.add('elem-math-vrule-cell');
                }
                if (cellData.curvedLine) {
                    const curve = document.createElement('div');
                    curve.className = 'curved-line';
                    curve.textContent = NON_BREAKING_SPACE;
                    htmlCell.appendChild(curve);
                    cellData.data.textContent = NON_BREAKING_SPACE;
                    htmlCell.appendChild(cellData.data);
                } else if (cellData.inlineCells) {
                    htmlCell.append(...inlineBoxes(cellData.inlineCells));
                } else {
                    htmlCell.appendChild(cellData.data);
                }

                htmlCell.setAttribute('style', `${cellBoxStyle(cellData)}${cellData.style}${cellData.verticalRule}`);
                if (!cellData.curvedLine) {
                    htmlCell.classList.add(...cellData.classes);
                }
                setSourceId(htmlCell, cellData.sourceId, cellData.sourceOffset);
                htmlCell.style.gridRow = rowIndex.toString();
                if (cellData.inlineCells) {
                    // Span to the end of the grid; the rest of this row is only padding.
                    htmlCell.style.display = 'flex';
                    htmlCell.style.alignItems = 'baseline';
                    htmlCell.style.gridColumn = `${colIndex + 1} / -1`;
                    gridRoot.appendChild(htmlCell);
                    break;
                }
                htmlCell.style.gridColumn = (colIndex + 1).toString();
                gridRoot.appendChild(htmlCell);
            }

            // The row's underlines are the top borders of a spacer row after it, so that they are
            // straight even when a cell (an mfrac, say) goes lower than the rest of the row.
            const hasUnderline = !!row.underline || row.data.some(cell => cell.underline);
            if (row.addSpacingAfterRow || hasUnderline) {
                const spacerRow = rowIndex + 1;
                for (let colIndex = 0; colIndex < row.data.length; colIndex++) {
                    const cellData = row.data[colIndex];
                    const newCell = document.createElement('div');
                    newCell.className = 'elem-math-cell elem-math-spacer';
                    if (!row.addSpacingAfterRow) {
                        newCell.classList.add('elem-math-line-only');
                    }
                    if (cellData.verticalRule) {
                        // Continue the vertical rule through the spacer row.
                        newCell.classList.add('elem-math-vrule-cell');
                        newCell.setAttribute('style', cellData.verticalRule);
                    }
                    const underline = cellData.underline || row.underline;
                    if (underline) {
                        newCell.style.borderTop = underline;
                    }
                    const cellOverhangs = cellData.overhangs.concat(row.overhangs.filter(overhang =>
                        overhang.side === 'left' ? colIndex === 0 : colIndex === row.data.length - 1));
                    for (const overhang of cellOverhangs) {
                        const overhangLine = document.createElement('div');
                        overhangLine.className = 'elem-math-overhang';
                        overhangLine.style.width = overhang.length;
                        overhangLine.style.borderTop = line(overhang.thickness, overhang.color);
                        overhangLine.style[overhang.side === 'left' ? 'right' : 'left'] = '100%';
                        newCell.appendChild(overhangLine);
                        if (overhang.side === 'left' ? colIndex === 0 : colIndex === maxColumns - 1) {
                            outerOverhangs[overhang.side].push(overhang.length);
                        }
                    }
                    newCell.style.gridColumn = (colIndex + 1).toString();
                    newCell.style.gridRow = spacerRow.toString();
                    gridRoot.appendChild(newCell);
                }
                rowIndex += 1;
            }

            rowIndex += 1;
        }

        gridRoot.style.paddingLeft = `max(${outerOverhangs.left.join(', ')})`;
        gridRoot.style.paddingRight = `max(${outerOverhangs.right.join(', ')})`;
        return gridRoot;
    }
}

/** Axis height in em, for `align="axis"`: about where the math axis is in common math fonts. */
const AXIS_HEIGHT = 0.25;

/**
 * Applies the `align` attribute of an `mstack` or `mlongdiv` (MathML 4, 3.6.1.2, which uses
 * mtable's values): which point of the stack goes on the surrounding baseline. `top`, `bottom`
 * and `center` place that edge or the center of the stack, `baseline` (the default) also centers
 * it, and `axis` centers it on the math axis. With a row number (negative counts from the
 * bottom), the point is in that row, and `baseline` and `axis` use the row's baseline.
 * CSS can't express these, so the grid is measured once it's in the document, and again when
 * web fonts have loaded.
 * @param {Element} el - `mstack` or `mlongdiv`.
 * @param {HTMLElement} gridRoot
 * @param {number[]} gridRows - The grid row of each row of the stack.
 */
function alignStack(el, gridRoot, gridRows) {
    let [keyword, rowNumber] = (el.getAttribute('align') || '').trim().replace(/[A-Z]/g, c => c.toLowerCase()).split(/\s+/);
    if (!['top', 'bottom', 'center', 'baseline', 'axis'].includes(keyword)) {
        if (keyword) console.warn(`Unknown mstack align attr value: "${keyword}"; using "baseline"`);
        keyword = 'baseline';
    }
    // A row number that isn't an integer or is out of range is ignored.
    const n = /^[+-]?\d+$/.test(rowNumber || '') ? parseInt(rowNumber) : 0;
    const iRow = n > 0 ? n - 1 : gridRows.length + n;
    const row = n !== 0 && iRow >= 0 && iRow < gridRows.length ? String(gridRows[iRow]) : '';

    /** A zero-size box at the end of `parent`'s line: its bottom is that line's baseline. */
    const baselineOf = (/** @type {Element} */ parent) => {
        const probe = document.createElement('span');
        probe.style.cssText = 'display: inline-block; width: 0; height: 0;';
        parent.appendChild(probe);
        const y = probe.getBoundingClientRect().bottom;
        probe.remove();
        return y;
    };
    const align = () => {
        gridRoot.style.verticalAlign = '';
        const box = gridRoot.getBoundingClientRect();
        if (box.height === 0) {
            return;     // not displayed
        }
        const baseline = baselineOf(/** @type {Element} */ (gridRoot.parentNode));
        const cells = row ? Array.from(gridRoot.children).filter(cell => /** @type {HTMLElement} */ (cell).style.gridRow === row) : [];
        const top = cells.length ? Math.min(...cells.map(cell => cell.getBoundingClientRect().top)) : box.top;
        const bottom = cells.length ? Math.max(...cells.map(cell => cell.getBoundingClientRect().bottom)) : box.bottom;
        const target = keyword === 'top' ? top : keyword === 'bottom' ? bottom :
                       cells.length && keyword !== 'center' ? baselineOf(cells[0]) : (top + bottom) / 2;
        // vertical-align raises the grid; raise it so `target` lands on the baseline (or the axis).
        const axis = keyword === 'axis' && !cells.length ? AXIS_HEIGHT : 0;
        gridRoot.style.verticalAlign = `calc(${target - baseline}px + ${axis}em)`;
    };
    align();
    document.fonts?.ready.then(align);
}

/**
 * Keep {@code el} available to MathCAT while drawing the grid. Clipping leaves
 * the element in the accessibility tree; aria-hidden would remove it.
 * @param {HTMLElement} el
 */
function hideFromSight(el) {
    el.style.position = 'absolute';
    el.style.width = '1px';
    el.style.height = '1px';
    el.style.padding = '0';
    el.style.margin = '-1px';
    el.style.overflow = 'hidden';
    el.style.clipPath = 'inset(50%)';
    el.style.whiteSpace = 'nowrap';
    el.style.border = '0';
}

/**
 * Like {@link hideFromSight}, for an element that stays inside a math element next to other content.
 * Absolute positioning is not used: Firefox moves the MathML that follows an absolutely positioned
 * MathML child onto a new line. Zero size plus clip-path hides it in Chrome and Firefox (Firefox does
 * not clip MathML with overflow alone) and keeps it in the accessibility tree.
 * @param {HTMLElement} el
 */
function hideFromSightInMath(el) {
    el.style.width = '0';
    el.style.height = '0';
    el.style.padding = '0';
    el.style.margin = '0';
    el.style.border = '0';
    el.style.overflow = 'hidden';
    el.style.clipPath = 'inset(50%)';
}

/**
 * Draws `mstack` / `mlongdiv` as a CSS grid in an aria-hidden shadow host.
 * The original element stays in the document so MathCAT can serialize it.
 *
 * @param {Element} el - `mstack` or `mlongdiv` node still in the document.
 * @returns {null}
 */
function transformElemMath(el) {
    const gridHost = document.createElement('span');
    gridHost.setAttribute('aria-hidden', 'true');
    // Draw with the stack's own font, size and color (from its math, mstyle, mathsize, mathcolor or CSS),
    // since the grid may end up outside the math. Elementary math is always laid out left to right
    // (MathML 4, 3.6), even in a right-to-left math.
    const stackStyle = getComputedStyle(el);
    gridHost.style.fontFamily = stackStyle.fontFamily;
    gridHost.style.fontSize = stackStyle.fontSize;
    gridHost.style.color = stackStyle.color;
    gridHost.style.direction = 'ltr';
    const shadowRoot = gridHost.attachShadow({ mode: 'open' });
    shadowRoot.appendChild(_MathTransforms.getCSSStyleSheet());
    const elemMath = new ElemMath(el);
    const gridRoot = elemMath.expandMStackElement(el);
    gridRoot.setAttribute('aria-hidden', 'true');
    shadowRoot.appendChild(gridRoot);

    // When the stack is the whole math, keep that math's markup free of the
    // visual host. MathCAT serializes the math element NVDA lands on.
    const mathAncestor = el.closest('math');
    const soleChild = mathAncestor && mathAncestor.childElementCount === 1 && mathAncestor.firstElementChild === el;
    if (mathAncestor && !soleChild) {
        // The stack shares the math with other content, so the drawing has to stay
        // inside the math. MathML Core only renders HTML inside a token element such
        // as mtext (an HTML span directly in MathML is not rendered at all). The
        // original stack stays next to it, clipped but still in the accessibility tree.
        const mtext = document.createElementNS(MATHML_NS, 'mtext');
        mtext.setAttribute('aria-hidden', 'true');
        mtext.appendChild(gridHost);
        el.before(mtext);
        hideFromSightInMath(/** @type {HTMLElement} */ (el));
        alignStack(el, gridRoot, elemMath.gridRows);
        return null;
    }

    // The stack is the whole math (or isn't in one). The drawing goes next to it in a wrapper that
    // takes the math's place in the page: inline for inline math, so a sentence isn't broken, and a
    // centered block for display="block", as MathML Core lays out block math.
    const anchor = soleChild ? mathAncestor : el;
    const isBlock = soleChild && getComputedStyle(mathAncestor).display.startsWith('block');
    const wrap = document.createElement(isBlock ? 'div' : 'span');
    wrap.style.position = 'relative';
    if (isBlock) {
        wrap.style.textAlign = 'center';
    } else {
        wrap.style.display = 'inline-block';
    }
    anchor.before(wrap);
    wrap.append(anchor, gridHost);
    hideFromSight(/** @type {HTMLElement} */ (anchor));
    if (!isBlock) {
        // A display="block" math on its own has no surrounding text to align with.
        alignStack(el, gridRoot, elemMath.gridRows);
    }

    return null;
}

_MathTransforms.add('mstack', transformElemMath, ELEM_MATH_CSS);
/** `mlongdiv` reuses the same transform; styles are registered once on `mstack`. */
_MathTransforms.add('mlongdiv', transformElemMath);
