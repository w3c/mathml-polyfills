// @ts-check
/***
 * Converts the text of a token element that has a mathvariant attribute other
 * than 'normal' into the corresponding math-style characters, and removes the
 * attribute when every character was converted. The character mapping is in
 * math-alphanumerics.js; mathvarianttest.js checks it against an explicit table.
 ***/
/* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
/* vim: set ts=4 et sw=4 tw=80: */

/* See the file ../LICENSE.txt for the LICENSE of this file. */

import { _MathTransforms } from '../common/math-transforms.js'
import { MATHVARIANT_STYLES, getMathAlphanumeric } from './math-alphanumerics.js'

/** MathML whitespace (MathML 4, 2.1.7): space, tab, newline, carriage return. */
const WHITESPACE = /^[ \t\n\r]$/

/**
 * Replaces the characters of `el`'s text by their math-style characters. Only text
 * directly in `el` is changed; child elements, such as the img that the mglyph
 * polyfill puts in a token, are left alone.
 * @param {Element} el - A token element with a mathvariant attribute.
 */
const convertMathvariant = (el) => {
    // Enumerated attribute values are ASCII case-insensitive (MathML 4, 2.1.5.1).
    const mathvariant = (el.getAttribute('mathvariant') || '').trim().toLowerCase()
    const mathStyle = MATHVARIANT_STYLES.get(mathvariant)
    if (!mathStyle || mathStyle == 'mup')
        return

    let allConverted = true
    for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE)
            continue
        const text = /** @type {Text} */ (node)
        let converted = ''
        for (const ch of text.data) {
            const styled = getMathAlphanumeric(ch, mathStyle)
            // Whitespace is trimmed from tokens, so it doesn't need a math style.
            if (styled == ch && !WHITESPACE.test(ch))
                allConverted = false        // No math-style character in Unicode
            converted += styled
        }
        text.data = converted
    }
    if (allConverted)
        el.removeAttribute('mathvariant')
}

// mathvariant is only converted on token elements. On mstyle and math it is an
// inherited default: the mstyle polyfill copies it onto the token elements inside.
// (Converting an mstyle's text would replace all of its child elements.)
const TOKEN_ELEMENTS_WITH_MATHVARIANT = 'mi[mathvariant], mn[mathvariant], mo[mathvariant], mtext[mathvariant], ms[mathvariant]'

_MathTransforms.add(TOKEN_ELEMENTS_WITH_MATHVARIANT, convertMathvariant);
