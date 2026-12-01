// @ts-check
/***
 * Draws menclose (MathML 4, 3.3.9), which MathML Core doesn't include:
 * https://w3c.github.io/mathml/#presm_menclose
 *
 * When the browser draws every notation an element asks for (Firefox and Safari draw most of them),
 * the element is left alone. Otherwise it is replaced by an mrow whose padding makes room for the
 * notations and whose background is SVG images that draw them. The images' coordinates are
 * percentages of the mrow's size, so nothing has to be measured, and the drawing still fits if the
 * size changes later. 'radical' becomes an msqrt.
 *
 * A background image can't inherit the text color or font size, so the polyfill reads them when it
 * runs: a later change of color (on hover, for example) doesn't recolor the lines.
 ***/
/* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
/* vim: set ts=4 et sw=4 tw=80: */
/* See the file ../LICENSE.txt for the LICENSE of this file. */

import { _MathTransforms, MATHML_NS } from '../common/math-transforms.js'

/** Thickness of the lines in em. It and the paddings below are the values MathJax uses. */
const LINE = 0.067;
const HALF_LINE = LINE / 2;

/** For horizontal and vertical lines: line them up with the pixels, as CSS borders are, instead of blurring them. */
const CRISP = `shape-rendering='crispEdges'`;

// The sides of the box, drawn just inside it. A nested <svg> at x or y = 100% moves the origin to
// the right or bottom side, so that the line can be placed by its distance from that side.
const TOP = `<line x1='0' y1='${HALF_LINE}em' x2='100%' y2='${HALF_LINE}em' ${CRISP}/>`;
const BOTTOM = `<svg y='100%' overflow='visible'><line x1='0' y1='-${HALF_LINE}em' x2='100%' y2='-${HALF_LINE}em' ${CRISP}/></svg>`;
const LEFT = `<line x1='${HALF_LINE}em' y1='0' x2='${HALF_LINE}em' y2='100%' ${CRISP}/>`;
const RIGHT = `<svg x='100%' overflow='visible'><line x1='-${HALF_LINE}em' y1='0' x2='-${HALF_LINE}em' y2='100%' ${CRISP}/></svg>`;

/**
 * The outline of a shape that fills the box, drawn just inside it: a line twice as thick, clipped
 * to the shape.
 * @param {string} id
 * @param {string} shape an SVG element without its closing '/>', such as "ellipse cx='50%' …"
 * @returns {string}
 */
function inside(id, shape) {
    return `<clipPath id='${id}'><${shape}/></clipPath><${shape} stroke-width='${2 * LINE}em' clip-path='url(#${id})'/>`;
}

/**
 * A length in em, rounded so that sums such as 0.2 + 0.0335 don't print as 0.23350000000000001.
 * @param {number} amount
 * @returns {string}
 */
function em(amount) {
    return `${+amount.toFixed(4)}em`;
}

/**
 * A line across the box between points given in percentages of its size (0, 50 or 100), with the
 * ends at 0% and 100% moved `inset` em in from the sides. A coordinate can't be 100% minus a
 * length, so the line is drawn `inset` further right and down (at 2 × inset instead of 0%) and a
 * nested <svg> moves it back.
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} inset
 * @returns {string}
 */
function insetLine(x1, y1, x2, y2, inset) {
    const dx = x1 === x2 ? 0 : inset;    // a vertical line stays where it is
    const dy = y1 === y2 ? 0 : inset;
    const at = (/** @type {number} */ percent, /** @type {number} */ shift) =>
        percent === 0 && shift ? em(2 * shift) : `${percent}%`;
    return `<svg x='${em(-dx)}' y='${em(-dy)}' overflow='visible'>` +
        `<line x1='${at(x1, dx)}' y1='${at(y1, dy)}' x2='${at(x2, dx)}' y2='${at(y2, dy)}'` +
        `${dx === 0 || dy === 0 ? ` ${CRISP}` : ''}/></svg>`;
}

/**
 * A strike across the box. Its ends are on the middle of the lines of a box drawn with it, so that
 * they don't stick out of the box's corners.
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {string}
 */
function strike(x1, y1, x2, y2) {
    return insetLine(x1, y1, x2, y2, HALF_LINE);
}

/**
 * Room around the box for arrowheads, in em. The SVG can't draw outside the mrow, so when there
 * is an arrow, the mrow gets this much more padding and the other notations are drawn this far
 * inside it. Arrows go between the corners (or the middles of the sides) of that smaller box, and
 * their heads stick out past it, as in MathJax.
 */
const ARROW_ROOM = 0.2;

/** How far an arrow's ends are from the sides of the mrow: on the middle of the lines of a box. */
const ARROW_END = ARROW_ROOM + HALF_LINE;

/**
 * How far the line of an arrow stops short of the arrowhead's point, in em. There the arrowhead is
 * wider than the line, even with the line's square end.
 */
const ARROW_GAP = 2 * LINE;

/**
 * Half of an arrow: a line from one end (given in percentages of the box: 0, 50 or 100) to the
 * middle of the box, with an arrowhead at that end if 'head'. Placing it in a nested <svg> whose
 * origin is the side of the box nearest that end lets both points be single lengths.
 *
 * The arrowhead's point is exactly at the end. A gap at the start of the line's dash pattern stops
 * the line before the point, inside the arrowhead, and the line has square ends so that the two
 * halves of the arrow overlap in the middle instead of leaving a seam.
 * @param {number} x
 * @param {number} y
 * @param {boolean} head
 * @returns {string}
 */
function halfArrow(x, y, head) {
    // [the origin, the end, the middle of the box] on one axis
    const axis = (/** @type {number} */ percent) =>
        percent === 50 ? ['0', '50%', '50%'] :
        percent === 0 ? ['0', em(ARROW_END), '50%'] : ['100%', em(-ARROW_END), '-50%'];
    const [x0, x1, x2] = axis(x);
    const [y0, y1, y2] = axis(y);
    return `<svg x='${x0}' y='${y0}' overflow='visible'><line x1='${x1}' y1='${y1}' x2='${x2}' y2='${y2}'` +
        (x === 50 || y === 50 ? ` ${CRISP}` : '') +
        (head ? ` marker-start='url(#head)' stroke-linecap='square' stroke-dasharray='999em ${em(ARROW_GAP)}' stroke-dashoffset='999em'` : '') +
        '/></svg>';
}

/**
 * An arrow across the box, between points given in percentages of its size (0, 50 or 100).
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} arrowheads 1 (at the end) or 2 (at both ends)
 * @returns {string}
 */
function arrow(x1, y1, x2, y2, arrowheads) {
    return halfArrow(x1, y1, arrowheads === 2) + halfArrow(x2, y2, true);
}

// An arrowhead 6 line thicknesses long and wide, with its point at the end of the line. It points
// away from the start of the line (from the middle of the box to the end of the arrow).
const ARROWHEAD = `<marker id='head' viewBox='0 0 10 10' refX='10' refY='5' markerWidth='6' markerHeight='6' ` +
    `orient='auto-start-reverse'><path d='M0,0 L10,5 L0,10 z' fill='currentColor' stroke='none'/></marker>`;

// The curve of 'longdiv', 0.3em wide and as tall as the box. The viewBox stretches the path to
// fit; 'non-scaling-stroke' keeps the line from being stretched with it.
const LONGDIV_CURVE = `<svg width='0.3em' viewBox='0 0 10 10' preserveAspectRatio='none' overflow='visible'>` +
    `<path d='M0,0 C13,3 13,7 0,10' vector-effect='non-scaling-stroke'/></svg>`;

/**
 * The notations the polyfill draws: the SVG that draws each one, and the padding it needs around
 * the content in em, as [top, right, bottom, left]. Without a padding, it is 0.2em on every side.
 * @type {Record<string, {svg: string, padding?: number[]}>}
 */
const NOTATIONS = {
    longdiv: { svg: TOP + LONGDIV_CURVE, padding: [0.05 + LINE, 0.2, 0, 0.433] },
    actuarial: { svg: TOP + RIGHT, padding: [0.01, 0.1, 0, 0] },
    phasorangle: { svg: BOTTOM + `<line x1='0' y1='100%' x2='0.7em' y2='0'/>`, padding: [0.2, 0.2, LINE, 0.7] },
    box: { svg: TOP + RIGHT + BOTTOM + LEFT },
    roundedbox: { svg: inside('rounded', `rect width='100%' height='100%' rx='0.267em'`), padding: [0.267, 0.267, 0.267, 0.267] },
    circle: { svg: inside('circle', `ellipse cx='50%' cy='50%' rx='50%' ry='50%'`), padding: [0.267, 0.267, 0.267, 0.267] },
    left: { svg: LEFT },
    right: { svg: RIGHT },
    top: { svg: TOP },
    bottom: { svg: BOTTOM },
    madruwb: { svg: RIGHT + BOTTOM, padding: [0, 0.2, 0.2, 0] },
    updiagonalstrike: { svg: strike(0, 100, 100, 0) },
    downdiagonalstrike: { svg: strike(0, 0, 100, 100) },
    verticalstrike: { svg: strike(50, 0, 50, 100) },
    horizontalstrike: { svg: strike(0, 50, 100, 50) },
    uparrow: { svg: arrow(50, 100, 50, 0, 1) },
    downarrow: { svg: arrow(50, 0, 50, 100, 1) },
    rightarrow: { svg: arrow(0, 50, 100, 50, 1) },
    leftarrow: { svg: arrow(100, 50, 0, 50, 1) },
    northeastarrow: { svg: arrow(0, 100, 100, 0, 1) },
    southeastarrow: { svg: arrow(0, 0, 100, 100, 1) },
    northwestarrow: { svg: arrow(100, 100, 0, 0, 1) },
    southwestarrow: { svg: arrow(100, 0, 0, 100, 1) },
    updownarrow: { svg: arrow(50, 100, 50, 0, 2) },
    leftrightarrow: { svg: arrow(0, 50, 100, 50, 2) },
    northeastsouthwestarrow: { svg: arrow(0, 100, 100, 0, 2) },
    northwestsoutheastarrow: { svg: arrow(0, 0, 100, 100, 2) },
};

/** MathML 3 names for notations that MathML 4 renamed. */
const OLD_NAMES = new Map([['updiagonalarrow', 'northeastarrow']]);

/**
 * The notations in a notation attribute that the polyfill knows: lowercased (MathML 4 compares
 * them ASCII case-insensitively), renamed from MathML 3, and without repeats. Renderers may
 * ignore values they don't know.
 * @param {string} notation
 * @returns {string[]}
 */
function knownNotations(notation) {
    const names = notation.toLowerCase().split(/[ \t\n\r]+/).map(name => OLD_NAMES.get(name) || name);
    return [...new Set(names)].filter(name => name === 'radical' || Object.hasOwn(NOTATIONS, name));
}

/**
 * The width and height of some MathML, laid out off screen.
 * @param {string} mathml the content of a math element
 * @returns {number[]}
 */
function measure(mathml) {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'position:fixed; left:0; top:0; visibility:hidden; width:max-content;';
    const math = document.createElementNS(MATHML_NS, 'math');
    math.innerHTML = mathml;
    wrapper.appendChild(math);
    document.body.appendChild(wrapper);
    const { width, height } = math.getBoundingClientRect();
    wrapper.remove();
    return [width, height];
}

/**
 * Whether two sizes are the same, allowing for rounding.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {boolean}
 */
function sameSize(a, b) {
    return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;
}

/** @type {boolean | undefined} */
let canStyleMathML;

/**
 * Whether CSS padding on an mrow takes up space. The polyfill can't draw anything without it.
 * @returns {boolean}
 */
function paddingWorks() {
    if (canStyleMathML === undefined) {
        canStyleMathML = !sameSize(measure('<mrow><mi>x</mi></mrow>'), measure('<mrow style="padding:8px"><mi>x</mi></mrow>'));
    }
    return canStyleMathML;
}

/** Whether the browser draws a notation itself, for each notation tested so far. @type {Map<string, boolean>} */
const drawnNatively = new Map();

/**
 * Whether the browser draws a notation itself. A browser without menclose lays it out as an mrow,
 * so a notation that adds no space around the content isn't drawn. Browsers that have menclose
 * may not have the MathML 4 arrows or phasorangle, so those are tested separately; the strikes
 * add no space even where they are drawn, so they are assumed to come with 'box'.
 * @param {string} notation
 * @returns {boolean}
 */
function drawsNatively(notation) {
    if (notation === 'radical') {
        return false;   // the polyfill always uses msqrt (Firefox doesn't draw 'radical')
    }
    const test = notation.endsWith('arrow') ? 'rightarrow' : notation === 'phasorangle' ? 'phasorangle' : 'box';
    let drawn = drawnNatively.get(test);
    if (drawn === undefined) {
        drawn = !sameSize(measure('<mi>x</mi>'), measure(`<menclose notation="${test}"><mi>x</mi></menclose>`));
        drawnNatively.set(test, drawn);
    }
    return drawn;
}

/**
 * An mrow with el's attributes (except notation) and children. The children are moved, not
 * copied, so that event listeners other polyfills added to them (maction's, for example) still work.
 * @param {Element} el
 * @returns {Element}
 */
function mrowFor(el) {
    const mrow = document.createElementNS(MATHML_NS, 'mrow');
    for (const attribute of el.attributes) {
        if (attribute.localName !== 'notation') {
            mrow.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
        }
    }
    mrow.append(...el.childNodes);
    return mrow;
}

/**
 * The CSS that pads the mrow and draws the notations as its background.
 * @param {string[]} notations notations other than 'radical'
 * @param {CSSStyleDeclaration} style the computed style of the menclose
 * @returns {string}
 */
function drawingStyle(notations, style) {
    const padding = [0, 0, 0, 0];
    let shapes = '';
    let arrows = '';
    for (const notation of notations) {
        let { svg, padding: notationPadding = [0.2, 0.2, 0.2, 0.2] } = NOTATIONS[notation];
        // 'phasorangle' is the only notation that depends on the direction.
        if (notation === 'phasorangle' && style.direction === 'rtl') {
            svg = `<svg x='100%' overflow='visible'><g transform='scale(-1 1)'>${svg}</g></svg>`;
            notationPadding = [notationPadding[0], notationPadding[3], notationPadding[2], notationPadding[1]];
        }
        notationPadding.forEach((amount, side) => { padding[side] = Math.max(padding[side], amount); });
        if (notation.endsWith('arrow')) {
            arrows += svg;
        } else {
            shapes += svg;
        }
    }
    const room = arrows ? ARROW_ROOM : 0;
    /** @type {string[][]} [image, position, size] for each background layer */
    const layers = [];
    const image = (/** @type {string} */ drawing) => 'url("data:image/svg+xml,' + encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' color='${style.color}' font-size='${style.fontSize}' ` +
        `fill='none' stroke='currentColor' stroke-width='${LINE}em'>${drawing}</svg>`) + '")';
    if (shapes) {
        layers.push([image(shapes), `${em(room)} ${em(room)}`, `calc(100% - ${em(2 * room)}) calc(100% - ${em(2 * room)})`]);
    }
    if (arrows) {
        layers.push([image(`<defs>${ARROWHEAD}</defs>${arrows}`), '0 0', '100% 100%']);
    }
    // Longhands, so that a background color (from mathbackground, for example) is kept.
    return `padding: ${padding.map(amount => em(amount + room)).join(' ')}; ` +
        `background-image: ${layers.map(layer => layer[0]).join(', ')}; ` +
        `background-position: ${layers.map(layer => layer[1]).join(', ')}; ` +
        `background-size: ${layers.map(layer => layer[2]).join(', ')}; ` +
        'background-repeat: no-repeat;';
}

/**
 * @param {Element} el a menclose element
 * @returns {Element} the mrow that replaces it, or el itself when the browser draws it
 */
function transformMEnclose(el) {
    const notations = knownNotations(el.getAttribute('notation') || '');

    // MathML 4: with no notation (or none it knows), menclose draws nothing. MathML 3 drew
    // 'longdiv', and a native implementation may still do that, so make it an mrow.
    if (notations.length === 0) {
        return mrowFor(el);
    }

    if (notations.every(drawsNatively) || !paddingWorks()) {
        // Give the browser the cleaned-up list, since it may compare names case-sensitively.
        if (el.getAttribute('notation') !== notations.join(' ')) {
            el.setAttribute('notation', notations.join(' '));
        }
        return el;
    }

    const style = getComputedStyle(el);
    const mrow = mrowFor(el);
    if (notations.includes('radical')) {
        const msqrt = document.createElementNS(MATHML_NS, 'msqrt');
        msqrt.append(...mrow.childNodes);
        mrow.appendChild(msqrt);
    }
    const drawn = notations.filter(notation => notation !== 'radical');
    if (drawn.length > 0) {
        const userStyle = mrow.getAttribute('style');
        mrow.setAttribute('style', (userStyle ? userStyle.trim().replace(/;?$/, '; ') : '') + drawingStyle(drawn, style));
    }
    return mrow;
}

_MathTransforms.add('menclose', transformMEnclose);
